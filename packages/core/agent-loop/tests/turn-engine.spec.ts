import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import LlmRuntime, { createUserMessage, type StreamChunk } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import SessionStore from '@deepseek-ai/dsh-session-store'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import AgentRegistry, { type Agent, type AssistantStreamFrame } from '@deepseek-ai/dsh-agent'
import AgentLoop, { type TurnEngine, type TurnEngineRun } from '@deepseek-ai/dsh-agent-loop'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import { MockAdapter, textResponse } from './mock-adapter.ts'

async function harness(adapter: MockAdapter) {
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
  ctx.llm.registerAdapter(['mock'], adapter)
  return ctx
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

function send(agent: Agent, text: string) {
  agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
}

function textChunks(text: string): StreamChunk[] {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
}

/** An engine that answers with one tool step and one text step, recording what it saw. */
function scriptedEngine(seen: TurnEngineRun[], accept = true): TurnEngine {
  return {
    name: 'scripted',
    accepts: () => accept,
    async runTurn(run) {
      seen.push(run)
      const first = run.beginStep()
      const a = first.attempt()
      a.push({ type: 'block-start', index: 0, blockType: 'tool-call' })
      a.push({ type: 'tool-call-delta', index: 0, id: brandString<ToolCallId>('c1'), name: 'read', argumentsDelta: '{"path":"a"}' })
      a.push({ type: 'block-end', index: 0, block: { type: 'tool-call', id: brandString<ToolCallId>('c1'), name: 'read', arguments: '{"path":"a"}' } })
      a.push({ type: 'finish', reason: { kind: 'tool-calls' } })
      a.commit({ provider: 'mock', model: 'mock' }, { inputTokens: 10, outputTokens: 2 })
      first.toolCall('c1', 'read', '{"path":"a"}')
      first.toolResult('c1', '1\thello', false)
      first.end()
      const second = run.beginStep()
      second.note('Continue with the task, or give your final summary.')
      const b = second.attempt()
      for (const chunk of textChunks('done')) b.push(chunk)
      b.commit({ provider: 'mock', model: 'mock' })
      return { kind: 'completed' }
    },
  }
}

describe('turn engine seam', () => {
  it('runs accepted turns through the engine and records standard events', async () => {
    const adapter = new MockAdapter([textResponse('loop reply')])
    const ctx = await harness(adapter)
    const seen: TurnEngineRun[] = []
    const dispose = ctx.agentLoop.setTurnEngine(scriptedEngine(seen))
    const agent = await ctx.agentLoop.create(brandString<SessionId>('engine-turn'), { provider: 'mock', model: 'mock' })
    const frames: AssistantStreamFrame[] = []
    ctx.on('agent/assistant-stream', ({ agent: subject, frame }) => { if (subject === agent) frames.push(frame) })

    send(agent, 'hello engine')
    await waitForIdle(ctx, agent)

    expect(seen).toHaveLength(1)
    expect(seen[0]!.turn).toBe(1)
    expect(seen[0]!.selection).toMatchObject({ provider: 'mock', model: 'mock' })
    expect(seen[0]!.messages.map(m => m.content)).toEqual([[{ type: 'text', text: 'hello engine' }]])
    const types = agent.session.snapshotEvents().map(e => e.type)
      .filter(t => /^(turn|step|user|assistant|tool)\//.test(t))
    expect(types).toEqual([
      'turn/start', 'step/start', 'user/message', 'assistant/message', 'tool/call', 'tool/result', 'step/end',
      'step/start', 'user/message', 'assistant/message', 'step/end', 'turn/end',
    ])
    const turnEnd = agent.session.snapshotEvents().find(e => e.type === 'turn/end')
    expect(turnEnd?.data).toMatchObject({ reason: { kind: 'completed' } })
    const note = agent.session.snapshotEvents().filter(e => e.type === 'user/message').at(-1)
    expect(note?.type === 'user/message' && note.data.source).toEqual({ kind: 'turn-engine-note', engine: 'scripted' })
    expect(frames.filter(f => f.type === 'start')).toHaveLength(2)
    expect(frames.filter(f => f.type === 'end').map(f => f.type === 'end' && f.outcome.kind)).toEqual(['committed', 'committed'])
    // The loop's own model adapter was never called.
    expect(adapter.requests).toHaveLength(0)

    // Unregistered: the next turn uses the loop's own steps again.
    dispose()
    send(agent, 'back to the loop')
    await waitForIdle(ctx, agent)
    expect(adapter.requests).toHaveLength(1)
  })

  it('leaves turns the engine does not accept to the loop', async () => {
    const adapter = new MockAdapter([textResponse('loop reply')])
    const ctx = await harness(adapter)
    const seen: TurnEngineRun[] = []
    ctx.agentLoop.setTurnEngine(scriptedEngine(seen, false))
    const agent = await ctx.agentLoop.create(brandString<SessionId>('engine-declined'), { provider: 'mock', model: 'mock' })
    send(agent, 'hi')
    await waitForIdle(ctx, agent)
    expect(seen).toHaveLength(0)
    expect(adapter.requests).toHaveLength(1)
  })

  it('cancel aborts the engine, keeps streamed text as an interrupted message and closes open tool calls', async () => {
    const ctx = await harness(new MockAdapter([]))
    let started!: () => void
    const running = new Promise<void>((resolve) => { started = resolve })
    ctx.agentLoop.setTurnEngine({
      name: 'slow',
      accepts: () => true,
      async runTurn(run) {
        const step = run.beginStep()
        step.toolCall('c9', 'shell', '{"command":"sleep"}')
        step.end()
        const next = run.beginStep()
        const attempt = next.attempt()
        attempt.push({ type: 'block-start', index: 0, blockType: 'text' })
        attempt.push({ type: 'text-delta', index: 0, text: 'partial ans' })
        started()
        try {
          await new Promise((_resolve, reject) => {
            run.signal.addEventListener('abort', () => { reject(new Error('aborted')) }, { once: true })
          })
        } finally {
          attempt.fail()
        }
        return { kind: 'completed' }
      },
    })
    const agent = await ctx.agentLoop.create(brandString<SessionId>('engine-cancel'), { provider: 'mock', model: 'mock' })
    send(agent, 'long task')
    await running
    const idle = waitForIdle(ctx, agent)
    agent.cancel({ kind: 'user' })
    await idle
    const events = agent.session.snapshotEvents()
    const interrupted = events.find(e => e.type === 'assistant/message')
    expect(interrupted?.type === 'assistant/message' && interrupted.data.interrupted).toBe(true)
    const closed = events.find(e => e.type === 'tool/result')
    expect(closed?.type === 'tool/result' && closed.data.message.isError).toBe(true)
    expect(events.find(e => e.type === 'turn/end')?.data).toMatchObject({ reason: { kind: 'aborted' } })
    expect(events.filter(e => e.type === 'step/start')).toHaveLength(events.filter(e => e.type === 'step/end').length)
  })
})
