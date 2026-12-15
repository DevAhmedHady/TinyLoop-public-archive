/**
 * Default slash commands / skills for TinyLoop chats, inspired by Claude Code,
 * GitHub Copilot, and Antigravity (`/compact`, `/plan`, `/agent`, `/ask`,
 * `/subagents`, `/clear`, `/context`, `/review`, `/security`, `/explain`,
 * `/fix`, `/tests`, `/refactor`, `/init`, `/help`).
 * @module @deepseek-ai/dsh-agent-tinyloop/commands
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { Desk } from './desk.ts'
import type { TinyLoopHub } from './hub.ts'
import { compactStored } from './session-ops.ts'
import type { RunFiles } from './stats.ts'
import type { ConversationStore } from './store.ts'

interface CommandRegistryLike {
  register(def: {
    name: string
    description: string
    input?: { readonly hint?: string; readonly attachments?: boolean }
    handler: (invocation: {
      readonly agent: Agent
      readonly rawInput: string
      readonly signal: AbortSignal
    }) => { readonly kind: 'success' | 'error'; readonly text?: string } | Promise<{ readonly kind: 'success' | 'error'; readonly text?: string }>
  }): () => void
}

/** Dependencies for registering TinyLoop's default slash commands. */
export interface TinyLoopCommandsDeps {
  readonly desk: Desk
  readonly store: ConversationStore
  readonly runFiles: RunFiles
  readonly dataDir: string
  readonly rgPath: () => Promise<string>
  readonly hub: TinyLoopHub
  /** Start a sub-session from a chat; returns its id. */
  readonly startChild: (parentId: string, workdir: string, title: string, task: string) => Promise<string>
}

function steerPrompt(agent: Agent, text: string): void {
  agent.steer(createUserMessage({
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  }))
}

function formatDuration(ms: number): string {
  const mins = Math.round(ms / 60_000)
  if (mins < 1) return ms > 0 ? '< 1m' : '0m'
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return h > 0 ? (m > 0 ? `${h}h ${m}m` : `${h}h`) : `${m}m`
}

/**
 * Register TinyLoop's default slash commands whenever `ctx.commands` is composed.
 * Each command is registered safely so existing global commands are never collided with.
 * @param ctx - plugin context.
 * @param deps - desk, store, run files, and data dir.
 */
export function registerTinyLoopCommands(ctx: Context, deps: TinyLoopCommandsDeps): void {
  ctx.inject(['commands'], (commandCtx) => {
    const registry = commandCtx.get('commands') as CommandRegistryLike | undefined
    if (registry === undefined) return
    const add = (
      name: string,
      description: string,
      handler: Parameters<CommandRegistryLike['register']>[0]['handler'],
      hint?: string,
    ): void => {
      try {
        commandCtx.effect(() => registry.register({
          name,
          description,
          ...hint === undefined ? {} : { input: { hint } },
          handler,
        }), `agent-tinyloop.cmd.${name}`)
      } catch {
        // Another plugin already owns this command name at global scope.
      }
    }

    add('compact', 'Summarize older history and keep the recent part (Pi-style compaction)', async ({ agent, rawInput, signal }) => {
      const focus = rawInput.trim()
      if (focus === '') {
        const result = await deps.hub.requestCompact(agent.id)
        return { kind: result.ok ? 'success' : 'error', text: result.text }
      }
      const workdir = agent.session.header.cwd ?? process.cwd()
      const result = await compactStored(ctx, {
        store: deps.store, dataDir: deps.dataDir, rgPath: deps.rgPath,
        limits: () => Promise.resolve({ ...deps.desk.engineInfo(null).limits, autoCompact: true }),
      }, agent.id, workdir, signal, focus)
      return { kind: result.ok ? 'success' : 'error', text: result.text }
    }, '[focus instructions]')

    add('subsession', 'Start a sub-session: a new chat in this folder that works on its own brief', async ({ agent, rawInput }) => {
      const task = rawInput.trim()
      if (task === '') return { kind: 'error', text: 'Usage: /subsession <brief for the new chat>' }
      const title = (task.split(/\r?\n/u)[0] ?? '').replace(/^#+\s*/u, '').slice(0, 60)
      try {
        const id = await deps.startChild(agent.id, agent.session.header.cwd ?? process.cwd(), title, task)
        return { kind: 'success', text: `Started sub-session "${title}" (${id}). Open it from the sidebar.` }
      } catch (error) {
        return { kind: 'error', text: `Could not start the sub-session: ${error instanceof Error ? error.message : String(error)}` }
      }
    }, '<brief>')

    add('plan', 'Switch to Plan mode (read-only planning) or run a plan file', ({ agent, rawInput }) => {
      const arg = rawInput.trim()
      if (/^(?:run|check|status)\b/iu.test(arg) || /\.ya?ml$/iu.test(arg)) {
        steerPrompt(agent, `/plan ${arg}`)
        return { kind: 'success', text: `Running /plan ${arg}` }
      }
      deps.desk.saveMode('plan')
      if (arg !== '') steerPrompt(agent, arg)
      return { kind: 'success', text: 'Switched to Plan mode (read-only). Use /agent to edit files.' }
    }, '[task or plan.yaml]')

    add('agent', 'Switch to Agent mode (full edit and shell tools)', ({ agent, rawInput }) => {
      deps.desk.saveMode('agent')
      const arg = rawInput.trim()
      if (arg !== '') steerPrompt(agent, arg)
      return { kind: 'success', text: 'Switched to Agent mode.' }
    }, '[task]')

    add('ask', 'Switch to Ask mode (read-only Q&A)', ({ agent, rawInput }) => {
      deps.desk.saveMode('ask')
      const arg = rawInput.trim()
      if (arg !== '') steerPrompt(agent, arg)
      return { kind: 'success', text: 'Switched to Ask mode (read-only).' }
    }, '[question]')

    add('autocompact', 'Toggle automatic context compaction (Pi-style, near the context window)', ({ rawInput }) => {
      const arg = rawInput.trim().toLowerCase()
      const current = deps.desk.policy().autoCompact ?? true
      const next = arg === 'on' || arg === 'true' ? true : arg === 'off' || arg === 'false' ? false : !current
      deps.desk.saveAutoCompact(next)
      return { kind: 'success', text: `Auto-compact ${next ? 'enabled' : 'disabled'}.` }
    }, '[on|off]')

    add('subagents', 'Toggle optional sub-agent delegation on or off', ({ rawInput }) => {
      const arg = rawInput.trim().toLowerCase()
      const current = deps.desk.policy().subagents ?? false
      const next = arg === 'on' || arg === 'true' ? true : arg === 'off' || arg === 'false' ? false : !current
      deps.desk.saveSubagents(next)
      return { kind: 'success', text: `Sub-agents ${next ? 'enabled' : 'disabled'}.` }
    }, '[on|off]')

    add('clear', 'Clear saved TinyLoop conversation context for this chat', ({ agent }) => {
      deps.store.clear(agent.id)
      return { kind: 'success', text: 'Cleared conversation context for this chat.' }
    })

    add('context', 'Show context usage, mode, thinking, and working hours', async ({ agent }) => {
      const stats = deps.runFiles.stats(agent.id)
      const hours = deps.runFiles.workHours([agent.id])
      const info = deps.desk.engineInfo(agent.session.header.cwd ?? null)
      const usage = (await deps.hub.session(agent.id)).context
      const contextLine = usage === null
        ? `Context: no request yet (budget ${info.limits.tokenBudget} tokens)`
        : `Context: ~${usage.tokens} / ${usage.window} tokens (${Math.round((usage.tokens / usage.window) * 100)}%), auto-compact at ${usage.threshold}; ${usage.compactions} compaction(s)`
      const lines = [
        `Mode: ${info.mode} · Thinking: ${info.thinking} · Sub-agents: ${info.subagents ? 'on' : 'off'} · Auto-compact: ${info.autoCompact ? 'on' : 'off'}`,
        `${contextLine} · ${stats.requests} requests, ${stats.toolCalls} tool calls`,
        `Working hours: ${formatDuration(hours.totalMs)} across ${hours.days.length} day(s)`,
      ]
      return { kind: 'success', text: lines.join('\n') }
    })

    const skill = (name: string, description: string, hint: string, buildPrompt: (arg: string) => string): void => {
      add(name, description, ({ agent, rawInput }) => {
        steerPrompt(agent, buildPrompt(rawInput.trim()))
        return { kind: 'success', text: `Running /${name}` }
      }, hint)
    }

    skill(
      'review',
      'Review pending git changes for bugs, edge cases, and tests',
      '[scope or file]',
      arg => `Review ${arg === '' ? 'the current git diff / uncommitted changes' : arg}. `
        + 'Check for bugs, regressions, edge cases, missing tests, and code quality. Cite exact file paths and line numbers.',
    )
    skill(
      'security',
      'Audit code or pending changes for security issues',
      '[scope or file]',
      arg => `Run a security review of ${arg === '' ? 'the current git diff and modified files' : arg}. `
        + 'Check for injection, path traversal, credential exposure, unsafe shell/eval calls, and missing validation.',
    )
    skill(
      'explain',
      'Explain how a file, symbol, or architecture works',
      '<file or topic>',
      arg => `Explain ${arg === '' ? 'the structure and key flows of this workspace' : arg} clearly and concisely, citing exact file paths.`,
    )
    skill(
      'fix',
      'Diagnose and fix a bug, failing test, or error',
      '<error or description>',
      arg => `Diagnose and fix: ${arg === '' ? 'the current build or test failure' : arg}. Reproduce first, fix the root cause, and verify.`,
    )
    skill(
      'tests',
      'Write or expand unit/integration tests and run them',
      '[file or feature]',
      arg => `Write thorough unit tests for ${arg === '' ? 'the recent changes' : arg}, covering normal and edge cases, then run the test suite.`,
    )
    skill(
      'refactor',
      'Refactor code for clarity and maintainability without changing behavior',
      '<file or target>',
      arg => `Refactor ${arg === '' ? 'the recently changed code' : arg} to improve clarity and maintainability without changing external behavior. Verify with tests.`,
    )
    skill(
      'init',
      'Inspect the repository and generate a concise AGENTS.md guide',
      '',
      () => 'Inspect this repository (build scripts, test commands, layout, conventions) and write a concise, accurate AGENTS.md at the root.',
    )

    add('help', 'List TinyLoop slash commands, modes, and tools', () => ({
      kind: 'success',
      text: [
        'Modes: /agent (full), /plan (read-only planning), /ask (read-only Q&A)',
        'Context: /compact [focus], /autocompact [on|off], /clear, /context, /subagents [on|off], /subsession <brief>',
        'Coding skills: /review, /security, /explain, /fix, /tests, /refactor, /init',
        'Tools: read, write, edit, grep, glob, shell, list, fetch, todo, subagent, ask_user, new_session',
      ].join('\n'),
    }))
  })
}
