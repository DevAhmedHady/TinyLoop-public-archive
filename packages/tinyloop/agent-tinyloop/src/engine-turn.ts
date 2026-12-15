/**
 * TinyLoop's loop as a dsh turn engine (TinyLoop G3.4).
 *
 * Every turn of a session in TinyLoop mode runs `runTurns` from TinyLoop's own
 * sources (synced into `./engine`): its frozen prefix, its append-only request
 * body, its six tools, guards and limits. This file is the only place that
 * maps TinyLoop's events onto the turn-engine seam of `dsh-agent-loop`.
 * @module @deepseek-ai/dsh-agent-tinyloop/engine-turn
 */

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { TurnEngine, TurnEngineAttempt, TurnEngineRun, TurnEngineStep } from '@deepseek-ai/dsh-agent-loop'
import type { Session, TurnEndReason, UserMessage } from '@deepseek-ai/dsh-session'
import { createSession, runTurns, type Limits, type LoopEvents, type Session as LoopSession } from 'tinyloop/src/loop.ts'
import { prefixFor } from 'tinyloop/src/prefix.ts'
import { ChunkTranslator } from './stream.ts'
import { resolveConnection, type TurnConnection } from './connection.ts'
import { ConversationStore } from './store.ts'
import { parsePlanCommand, runPlanTurn } from './plan.ts'
import type { PlanRuns } from './plan-runs.ts'
import type { ProjectStore } from './projects.ts'
import type { Desk } from './desk.ts'
import { RunFiles } from './stats.ts'

/** Engine settings (plugin config). */
export interface EngineOptions {
  /** Agent preset whose sessions run on TinyLoop. */
  readonly preset: string
  readonly limits: Limits
  /** Folder for conversation snapshots, spill files and transcripts. */
  readonly dataDir: string
  /** ripgrep executable for the grep and glob tools. */
  readonly rgPath: () => Promise<string>
  /** Run files (stats, request bodies); defaults to `<dataDir>/runs`. */
  readonly runFiles?: RunFiles
  /** Registry of plan runs for the Plans screen. */
  readonly planRuns?: PlanRuns
  /** Called after each model response of a session (the panels refresh). */
  readonly onActivity?: (sessionId: string) => void
  /** Projects: instructions and files added to the first message of a new chat. */
  readonly projects?: ProjectStore
  /** Called when a session's turn starts, with its working folder. */
  readonly onWorkdir?: (sessionId: string, workdir: string) => void
  /** Live output of running shell calls, for the chat's tool rows (display only). */
  readonly desk?: Desk
}

/** The plain text of the user's input (TinyLoop is text only). */
export function inputText(messages: readonly UserMessage[]): string {
  return messages
    .map(message => message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join(''))
    .filter(text => text !== '')
    .join('\n\n')
}

/** Preset a session runs under: the durable header first, then the registry's record. */
function presetOf(ctx: Context, session: Session): string | undefined {
  if (session.header.agentPreset !== undefined) return session.header.agentPreset
  const registry = ctx.get('agentPresets') as { presetForSession(session: Session): string | null } | undefined
  return registry?.presetForSession(session) ?? undefined
}

/**
 * Create the engine.
 * @param ctx - plugin context (route lookup, logging, preset registry).
 * @param options - preset, limits and storage.
 * @returns a turn engine for `ctx.agentLoop.setTurnEngine()`.
 */
export function createTinyLoopEngine(ctx: Context, options: EngineOptions): TurnEngine {
  const store = new ConversationStore(join(options.dataDir, 'sessions'))
  const runFiles = options.runFiles ?? new RunFiles(join(options.dataDir, 'runs'), options.limits.maxTurns)
  return {
    name: 'tinyloop',
    accepts: agent => presetOf(ctx, agent.session) === options.preset,
    runTurn: async (run) => {
      const workdir = run.agent.session.header.cwd ?? process.cwd()
      const connection = await resolveConnection(ctx, run.selection, workdir)
      const rgPath = await options.rgPath().catch(() => connection.config.rgPath)
      const policy = options.desk?.policy()
      const effort = run.selection.reasoningEffort
      const thinking = effort !== undefined
        ? (effort === 'none' ? 'off' : 'on')
        : (policy?.thinking ?? connection.config.thinking)
      const config = {
        ...connection.config,
        rgPath,
        thinking,
        ...policy === undefined ? {} : {
          denyDisabled: [...new Set([...connection.config.denyDisabled, ...policy.disabled])],
          denyExtra: [...new Set([...connection.config.denyExtra, ...policy.extra])],
        },
      }
      options.onWorkdir?.(run.agent.id, workdir)
      const command = parsePlanCommand(inputText(run.messages))
      if (command !== undefined) return await runPlanTurn(run, command, { ...connection, config }, workdir, options.planRuns)
      const runDir = join(options.dataDir, 'runs', run.agent.id)
      mkdirSync(runDir, { recursive: true })
      const saved = store.load(run.agent.id)
      const loop = createSession({
        config,
        workdir,
        runDir,
        transcriptFile: join(runDir, 'transcript.jsonl'),
        connection: connection.connection,
        ...saved === undefined ? {} : { restore: saved.messages },
      })
      ctx.logger.info(`tinyloop: turn ${run.turn} of ${run.agent.id} on ${connection.describe}; prefix ${prefixFor(config.shell).sha256.slice(0, 8)}`)
      const sink = { files: runFiles, seq: runFiles.requests(run.agent.id).length, notify: options.onActivity, desk: options.desk }
      // A new conversation starts with its project's instructions and files (the prefix is unchanged).
      if (saved === undefined) options.projects?.claimNew(run.agent.id, workdir)
      const preamble = saved === undefined ? options.projects?.preamble(run.agent.id) ?? '' : ''
      return await drive(ctx, run, loop, options.limits, connection, store, sink, preamble)
    },
  }
}

/** Run the loop for the claimed input, then for any steering input that arrived meanwhile. */
async function drive(
  ctx: Context,
  run: TurnEngineRun,
  loop: LoopSession,
  limits: Limits,
  connection: TurnConnection,
  store: ConversationStore,
  sink: { files: RunFiles; seq: number; notify: ((sessionId: string) => void) | undefined; desk: Desk | undefined },
  preamble = '',
): Promise<TurnEndReason> {
  const route = { provider: run.selection.provider, model: run.selection.model }
  let text = preamble + inputText(run.messages)
  let step: TurnEngineStep | undefined
  let attempt: TurnEngineAttempt | undefined
  let translator: ChunkTranslator | undefined
  const events: LoopEvents = {
    onRequest: () => {
      // The transcript's request line is written just before this event; keep the exact body it sends.
      sink.seq++
      try {
        sink.files.saveBody(run.agent.id, sink.seq, loop.conversation.body())
      } catch (error) {
        ctx.logger.warn(`tinyloop: could not keep request body ${sink.seq}: ${String(error)}`)
      }
      step?.end()
      step = run.beginStep()
      const current = step.attempt()
      attempt = current
      translator = new ChunkTranslator((chunk) => { current.push(chunk) })
    },
    onDelta: (delta) => { translator?.push(delta) },
    onTurn: (turn) => {
      translator?.finish(turn)
      attempt?.commit(route)
      attempt = undefined
      // The transcript's response line follows this event; refresh the panels after it is on disk.
      queueMicrotask(() => { sink.notify?.(run.agent.id) })
    },
    // Text-fallback calls have no tool-call block in the reply; their results reach the model as a note.
    onToolStart: (call) => {
      if (call.name === 'shell') sink.desk?.shellStarted(run.agent.id, call.id)
      if (translator?.hasCall(call.id) === true) step?.toolCall(call.id, call.name, call.arguments)
    },
    onToolOutput: (call, text) => { sink.desk?.shellOutput(run.agent.id, call.id, text) },
    onToolCall: (_name, _args, result, call, _index, visible) => {
      sink.desk?.shellEnded(run.agent.id, call.id)
      if (translator?.hasCall(call.id) === true) step?.toolResult(call.id, visible, result.isError)
    },
    onNote: (note) => { step?.note(note) },
  }
  try {
    while (true) {
      await runTurns(loop, text, limits, run.signal, events)
      const { baseUrl, model } = connection.config
      const prefix = prefixFor(connection.config.shell).sha256
      store.save(run.agent.id, { prefix, baseUrl, model, messages: loop.conversation.snapshot() })
      if (loop.result !== 'final') break
      const steering = inputText(run.claimSteering())
      if (steering === '') break
      text = steering
    }
  } finally {
    // A request that failed or was cancelled settles its live attempt.
    attempt?.fail()
    step?.end()
  }
  const totals = loop.totals
  ctx.logger.info(
    `tinyloop: ${run.agent.id} turn ${run.turn} ended ${loop.result ?? 'unknown'};`
    + ` tokens prompt ${totals.prompt}, cached ${totals.cached}, output ${totals.completion}`,
  )
  switch (loop.result) {
    case 'final':
      return { kind: 'completed' }
    case 'aborted':
      run.signal.throwIfAborted()
      throw new Error('TinyLoop: the turn was cancelled')
    default:
      throw new Error(`TinyLoop stopped: ${loop.result ?? 'unknown'}${loop.error === undefined ? '' : ` (${loop.error})`}`)
  }
}
