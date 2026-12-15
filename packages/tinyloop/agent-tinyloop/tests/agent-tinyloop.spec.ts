import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import LlmRuntime, { createUserMessage, type StreamChunk } from '@deepseek-ai/dsh-llm'
import type { SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import AgentRegistry, { type Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import type { PiAiRouteConnection } from '@deepseek-ai/dsh-llm-pi-ai'
import * as TinyLoopPlugin from '../src/index.ts'
import { ChunkTranslator, configFor, PREFIX_SHA256, UnsupportedRouteError } from '../src/index.ts'
import { parsePlanCommand } from '../src/plan.ts'

/** TinyLoop's prefix hash, pinned: a change here is a TinyLoop release event. */
const CLI_PREFIX = '60a8f428ae842f3fa26176d7a29e5919b262245299912123e6425d87873c2914'

interface Reply { content?: string; toolCalls?: { id: string; name: string; arguments: string }[] }

/** Minimal OpenAI-compatible streaming server that records request bodies and headers. */
interface FakeServer { url: string; bodies: string[]; auth: (string | undefined)[]; close: () => Promise<void> }

async function fakeServer(replies: Reply[]): Promise<FakeServer> {
  const bodies: string[] = []
  const auth: (string | undefined)[] = []
  let i = 0
  const server: Server = createServer((req, res) => {
    let body = ''
    req.on('data', (c: Buffer) => { body += c.toString('utf8') })
    req.on('end', () => {
      bodies.push(body)
      auth.push(req.headers.authorization)
      const reply = replies[Math.min(i++, replies.length - 1)]!
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const chunk = (delta: object, finish: string | null = null): void => {
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`)
      }
      if (reply.content !== undefined) {
        for (const piece of reply.content.match(/.{1,4}/gs) ?? []) chunk({ content: piece })
      }
      reply.toolCalls?.forEach((call, index) => {
        chunk({ tool_calls: [{ index, id: call.id, type: 'function', function: { name: call.name, arguments: '' } }] })
        chunk({ tool_calls: [{ index, function: { arguments: call.arguments } }] })
      })
      chunk({}, reply.toolCalls === undefined ? 'stop' : 'tool_calls')
      res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 60 } } })}\n\n`)
      res.end('data: [DONE]\n\n')
    })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address() as { port: number }
  return {
    url: `http://127.0.0.1:${address.port}/v1`,
    bodies,
    auth,
    close: () => new Promise<void>((resolve) => { server.close(() => { resolve() }) }),
  }
}

/** Session header fields for `agentLoop.create`, plus the preset the engine checks. */
function header(agentPreset: string, cwd?: string): Pick<SessionHeader, 'cwd'> {
  const fields: Pick<SessionHeader, 'cwd' | 'agentPreset'> = cwd === undefined ? { agentPreset } : { cwd, agentPreset }
  return fields
}

const closers: (() => Promise<void>)[] = []
afterEach(async () => {
  while (closers.length > 0) await closers.pop()!()
})

async function harness(route: Partial<PiAiRouteConnection> & { baseURL: string }) {
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt, { personaPrefix: '' })
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop, {})
  ctx.on('llm-pi-ai/route-connection', async provider => provider === 'local'
    ? { provider, api: 'openai-completions', headers: {}, apiKey: undefined, ...route }
    : undefined)
  const dataDir = mkdtempSync(join(tmpdir(), 'tinyloop-data-'))
  await ctx.plugin(TinyLoopPlugin, { preset: 'tinyloop', maxTurns: 10, tokenBudget: 100000, wallClockS: 60, dataDir, statusProvider: 'ninfer' })
  return { ctx, dataDir }
}

function waitForIdle(ctx: Context, agent: Agent): Promise<void> {
  return new Promise((resolve) => {
    const dispose = ctx.on('agent/status', ({ agent: subject, status }) => {
      if (subject === agent && status === 'idle') {
        dispose()
        resolve()
      }
    })
  })
}

async function chat(ctx: Context, agent: Agent, text: string): Promise<void> {
  const idle = waitForIdle(ctx, agent)
  agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
  await idle
}

describe('agent-tinyloop', () => {
  it('pins the frozen prefix hash shared with the CLI', () => {
    expect(PREFIX_SHA256).toBe(CLI_PREFIX)
  })

  it('runs a TinyLoop-mode turn on TinyLoop\'s own request bytes and tools, then resumes byte for byte', async () => {
    const srv = await fakeServer([
      { toolCalls: [{ id: 'c1', name: 'read', arguments: '{"path":"a.txt"}' }] },
      { content: 'It says hello.' },
      { content: 'Second answer.' },
    ])
    closers.push(srv.close)
    const workdir = mkdtempSync(join(tmpdir(), 'tinyloop-work-'))
    writeFileSync(join(workdir, 'a.txt'), 'hello\n')
    const { ctx, dataDir } = await harness({ baseURL: srv.url })
    const id = brandString<SessionId>('tinyloop-session')
    const agent = await ctx.agentLoop.create(id, { provider: 'local', model: 'Qwen4-35B-A3B' }, header('tinyloop', workdir))

    await chat(ctx, agent, 'What does a.txt say?')

    expect(srv.bodies).toHaveLength(2)
    const first = JSON.parse(srv.bodies[0]!) as { model: string; messages: { role: string; content: string }[]; tools: unknown[] }
    expect(first.model).toBe('Qwen4-35B-A3B')
    expect(first.tools).toHaveLength(11)
    expect(first.messages[0]!.role).toBe('system')
    expect(first.messages[1]).toEqual({ role: 'user', content: expect.stringContaining('What does a.txt say?') })
    // Append-only: the second request extends the first byte for byte.
    expect(srv.bodies[1]!.startsWith(srv.bodies[0]!.slice(0, -2))).toBe(true)
    expect(srv.auth[0]).toBeUndefined()

    const events = agent.session.snapshotEvents()
    const types = events.map(e => e.type).filter(t => /^(turn|step|assistant|tool)\//.test(t))
    expect(types).toEqual([
      'turn/start', 'step/start', 'assistant/message', 'tool/call', 'tool/result', 'step/end',
      'step/start', 'assistant/message', 'step/end', 'turn/end',
    ])
    const result = events.find(e => e.type === 'tool/result')
    expect(result?.type === 'tool/result' && result.data.message.content).toEqual([{ type: 'text', text: '1\thello' }])
    const last = events.filter(e => e.type === 'assistant/message').at(-1)
    expect(last?.type === 'assistant/message' && last.data.message.content).toEqual([{ type: 'text', text: 'It says hello.' }])
    expect(last?.type === 'assistant/message' && last.data.usage).toMatchObject({ inputTokens: 40, cacheReadTokens: 60, outputTokens: 5 })
    const transcript = readFileSync(join(dataDir, 'runs', id, 'transcript.jsonl'), 'utf8')
    expect(transcript).toContain(`"prefix":"${CLI_PREFIX}"`)

    // Every turn rebuilds TinyLoop's conversation from the saved snapshot (as after a restart).
    await chat(ctx, agent, 'And again?')
    expect(srv.bodies[2]!.startsWith(srv.bodies[1]!.slice(0, -2))).toBe(true)
    const saved = JSON.parse(readFileSync(join(dataDir, 'sessions', `${id}.json`), 'utf8')) as { messages: string[] }
    expect(saved.messages).toHaveLength(6)
  })

  it('leaves other presets to the standard loop', async () => {
    const srv = await fakeServer([{ content: 'unused' }])
    closers.push(srv.close)
    const { ctx } = await harness({ baseURL: srv.url })
    const agent = await ctx.agentLoop.create(brandString<SessionId>('standard-session'), { provider: 'local', model: 'm' }, header('standard'))
    await chat(ctx, agent, 'hi')
    expect(srv.bodies).toHaveLength(0)
    expect(agent.session.snapshotEvents().find(e => e.type === 'turn/end')?.data).toMatchObject({ reason: { kind: 'error' } })
  })

  it('sends a BYOK key as a header only and refuses non-OpenAI protocols', () => {
    const local = configFor({ provider: 'ninfer', api: 'openai-completions', baseURL: 'http://127.0.0.1:8080/v1', headers: { Authorization: 'Bearer local' }, apiKey: undefined }, 'Qwen4-35B-A3B', tmpdir())
    expect(local.connection).toEqual({ headers: { Authorization: 'Bearer local' } })
    expect(local.config.thinkingField).toBe('chat_template_kwargs')
    expect(local.config.thinking).toBe('on')
    const lan = configFor({ provider: 'custom-lan', api: 'openai-completions', baseURL: 'http://192.168.1.50:8080/v1', headers: {}, apiKey: undefined }, 'Qwen4-35B-A3B', tmpdir())
    expect(lan.config.thinkingField).toBe('chat_template_kwargs')
    expect(lan.config.thinking).toBe('on')
    const byok = configFor({ provider: 'byok', api: 'openai-completions', baseURL: 'https://api.example.com/v1', headers: { Authorization: 'Bearer local' }, apiKey: 'sk-x' }, 'gpt', tmpdir())
    expect(byok.connection).toEqual({ headers: {}, apiKey: 'sk-x' })
    expect(byok.config.thinkingField).toBe('none')
    expect(byok.describe).not.toContain('sk-x')
    expect(() => configFor({ provider: 'claude', api: 'anthropic-messages', baseURL: 'https://x', headers: {}, apiKey: 'k' }, 'm', tmpdir()))
      .toThrow(UnsupportedRouteError)
  })

  it('translates deltas into ordered blocks', () => {
    const chunks: StreamChunk[] = []
    const t = new ChunkTranslator((chunk) => { chunks.push(chunk) })
    t.push({ kind: 'text', text: 'Hi ' })
    t.push({ kind: 'text', text: 'there' })
    t.push({ kind: 'tool', index: 0, id: 'k1', name: 'read', argumentsDelta: '{"pa' })
    t.push({ kind: 'tool', index: 0, id: '', name: '', argumentsDelta: 'th":"a"}' })
    t.finish({ content: 'Hi there', reasoning: '', toolCalls: [{ id: 'k1', name: 'read', arguments: '{"path":"a"}' }], finishReason: 'tool_calls', usage: null, firstByteMs: 1, totalMs: 2, requestBytes: 3 })
    expect(chunks.filter(c => c.type === 'block-end').map(c => c.type === 'block-end' && c.block)).toEqual([
      { type: 'text', text: 'Hi there' },
      { type: 'tool-call', id: 'k1', name: 'read', arguments: '{"path":"a"}' },
    ])
    expect(chunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'tool-calls' } })
    expect(t.hasCall('k1')).toBe(true)
  })

  it('parses /plan commands', () => {
    expect(parsePlanCommand('/plan')).toBe('usage')
    expect(parsePlanCommand('/plan plans/a.yaml')).toEqual({ file: 'plans/a.yaml' })
    expect(parsePlanCommand('/plan "my plans/a.yaml" s2')).toEqual({ file: 'my plans/a.yaml', only: 's2' })
    expect(parsePlanCommand('/planet')).toBeUndefined()
    expect(parsePlanCommand('please /plan a.yaml')).toBeUndefined()
  })

  it('runs a plan from /plan in its own worktree and leaves the chat conversation alone', async () => {
    const srv = await fakeServer([
      { toolCalls: [{ id: 'e1', name: 'edit', arguments: '{"path":"a.txt","old_string":"one","new_string":"two"}' }] },
      { content: 'Replaced one with two.' },
    ])
    closers.push(srv.close)
    const repo = mkdtempSync(join(tmpdir(), 'tinyloop-repo-'))
    const git = (...args: string[]): string => execFileSync('git', args, { cwd: repo, encoding: 'utf8' })
    git('init', '-q', '-b', 'main')
    git('config', 'user.email', 'test@example.com')
    git('config', 'user.name', 'Test')
    writeFileSync(join(repo, 'a.txt'), 'one\n')
    git('add', 'a.txt')
    git('commit', '-q', '-m', 'init')
    const verify = 'node -e \\"process.exit(require(\'fs\').readFileSync(\'a.txt\',\'utf8\').includes(\'two\')?0:1)\\"'
    writeFileSync(join(repo, 'plan.yaml'), [
      'plan: demo', 'repo: .', 'steps:', '  - id: s1', '    title: Change one to two',
      '    instructions: In a.txt replace one with two.', '    allowed_paths: [a.txt]', `    verify: ["${verify}"]`, '',
    ].join('\n'))
    git('add', 'plan.yaml')
    git('commit', '-q', '-m', 'plan')
    const { ctx, dataDir } = await harness({ baseURL: srv.url })
    const id = brandString<SessionId>('plan-session')
    const agent = await ctx.agentLoop.create(id, { provider: 'local', model: 'Qwen4-35B-A3B' }, header('tinyloop', repo))

    await chat(ctx, agent, '/plan plan.yaml')

    const reply = agent.session.snapshotEvents().filter(e => e.type === 'assistant/message').at(-1)
    const text = reply?.type === 'assistant/message' ? JSON.stringify(reply.data.message.content) : ''
    expect(text).toContain('Plan \\"demo\\"')
    expect(text).toContain('s1: ok')
    expect(text).toContain('Exit code 0')
    expect(srv.bodies).toHaveLength(2)
    const firstStep = JSON.parse(srv.bodies[0]!) as { messages: { content: string }[] }
    expect(firstStep.messages[1]!.content).toContain('Change one to two')
    expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('one\n')
    expect(() => readFileSync(join(dataDir, 'sessions', `${id}.json`))).toThrow()
  })
})
