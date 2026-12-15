/**
 * TinyLoop's loop as a dsh turn engine (TinyLoop G3.4).
 *
 * Every turn of a session in TinyLoop mode runs `runTurns` from TinyLoop's own
 * sources (synced into `./engine`): its frozen prefix, its append-only request
 * body, its six tools, guards and limits. This file is the only place that
 * maps TinyLoop's events onto the turn-engine seam of `dsh-agent-loop`.
 * @module @deepseek-ai/dsh-agent-tinyloop/engine-turn
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { TurnEngine, TurnEngineAttempt, TurnEngineRun, TurnEngineStep } from '@deepseek-ai/dsh-agent-loop'
import type { Session, TurnEndReason, UserMessage } from '@deepseek-ai/dsh-session'
import { createSession, runTurns, skipCall, type Limits, type LoopEvents, type Session as LoopSession } from 'tinyloop/src/loop.ts'
import { prefixFor } from 'tinyloop/src/prefix.ts'
import type { AskUserAnswer, AskUserQuestion, TodoItem } from 'tinyloop/src/tools/types.ts'
import { ChunkTranslator } from './stream.ts'
import { DecodeMeter } from './live-rate.ts'
import { resolveConnection, type TurnConnection } from './connection.ts'
import { ConversationStore } from './store.ts'
import { parsePlanCommand, runPlanTurn } from './plan.ts'
import type { PlanRuns } from './plan-runs.ts'
import type { ProjectStore } from './projects.ts'
import type { Desk } from './desk.ts'
import { RunFiles } from './stats.ts'
import { writeContextUsage } from './session-ops.ts'
import { recordBaseline } from './changes.ts'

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
  /** Streaming decode rate of the request in flight, updated while it runs. */
  readonly onLiveRate?: (sessionId: string, tokS: number) => void
  /** Projects: instructions and files added to the first message of a new chat. */
  readonly projects?: ProjectStore
  /** Called when a session's turn starts, with its working folder. */
  readonly onWorkdir?: (sessionId: string, workdir: string) => void
  /** Live output of running shell calls, for the chat's tool rows (display only). */
  readonly desk?: Desk
  /** Shared conversation snapshot store (also used by `/compact` and `/clear`). */
  readonly store?: ConversationStore
  /** Optional live model context window in tokens (used to scale Pi-style compaction). */
  readonly contextWindow?: () => Promise<number | null>
  /** A session's turn started (true) or ended (false). */
  readonly onRunning?: (sessionId: string, running: boolean) => void
  /** A compaction started (true) or ended (false). */
  readonly onCompacting?: (sessionId: string, compacting: boolean) => void
  /** Polled before each request: the user asked to compact this session now. */
  readonly compactRequested?: (sessionId: string) => boolean
  /** While a turn runs: how to skip its running tool call (null when the turn ends). */
  readonly onSkipper?: (sessionId: string, skip: ((callId: string) => boolean) | null) => void
  /** Start a sub-session from a session (the `new_session` tool). Returns the new session id. */
  readonly startSubSession?: (parentId: string, workdir: string, title: string, task: string) => Promise<string>
}

/** The plain text of the user's input (TinyLoop is text only). */
export function inputText(messages: readonly UserMessage[]): string {
  return messages
    .map(message => message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join(''))
    .filter(text => text !== '')
    .join('\n\n')
}

interface UserQuestionsLike {
  ask(request: {
    readonly agent?: unknown
    readonly questions: readonly {
      readonly id: string
      readonly question: string
      readonly header?: string
      readonly options?: readonly { readonly label: string; readonly description?: string }[]
      readonly multiSelect?: boolean
    }[]
    readonly signal?: AbortSignal
  }): Promise<{ readonly answers: readonly { readonly id: string; readonly selected: readonly string[]; readonly custom?: string }[] }>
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
  const store = options.store ?? new ConversationStore(join(options.dataDir, 'sessions'))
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
      // The chat box's Thinking switch wins: dsh's model selection nearly always carries an
      // effort (the model's default), which used to override the switch so it never worked.
      const thinking = policy?.thinking
        ?? (effort !== undefined ? (effort === 'none' ? 'off' : 'on') : connection.config.thinking)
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
      const mode = policy?.mode ?? 'agent'
      const subagents = policy?.subagents ?? false
      const autoCompact = policy?.autoCompact ?? true
      const modelWindow = await options.contextWindow?.().catch(() => null) ?? null
      const userQuestions = ctx.get('userQuestions') as UserQuestionsLike | undefined
      const askUser = userQuestions === undefined
        ? undefined
        : async (questions: readonly AskUserQuestion[], signal: AbortSignal): Promise<AskUserAnswer[]> => {
          const res = await userQuestions.ask({ agent: run.agent, questions, signal })
          return res.answers.map(answer => ({
            id: answer.id,
            selected: [...answer.selected],
            ...answer.custom === undefined ? {} : { custom: answer.custom },
          }))
        }
      const saved = store.load(run.agent.id)
      const startSubSession = options.startSubSession
      const loop = createSession({
        config,
        workdir,
        runDir,
        transcriptFile: join(runDir, 'transcript.jsonl'),
        connection: connection.connection,
        mode,
        subagents,
        ...askUser === undefined ? {} : { askUser },
        ...startSubSession === undefined ? {} : {
          startSession: async (title: string, task: string): Promise<string> => {
            const id = await startSubSession(run.agent.id, workdir, title, task)
            return `Started sub-session "${title}" (${id}). It runs on its own in a new chat in this folder; the user can open it from the sidebar. Continue with your own work; do not wait for it.`
          },
        },
        ...saved === undefined ? {} : { restore: saved.messages },
      })
      const savedTodos = loadTodos(runDir)
      if (savedTodos.length > 0) loop.todos.push(...savedTodos)
      ctx.logger.info(
        `tinyloop: turn ${run.turn} of ${run.agent.id} (${mode}${subagents ? '+subagents' : ''}) `
        + `on ${connection.describe}; prefix ${prefixFor(config.shell).sha256.slice(0, 8)}`,
      )
      const sink: Sink = {
        files: runFiles,
        seq: runFiles.requests(run.agent.id).length,
        notify: options.onActivity,
        liveRate: options.onLiveRate,
        desk: options.desk,
        runDir,
      }
      // A new conversation starts with its project's instructions and files (the prefix is unchanged).
      if (saved === undefined) options.projects?.claimNew(run.agent.id, workdir)
      const projectPreamble = saved === undefined ? options.projects?.preamble(run.agent.id) ?? '' : ''
      const todoHint = todoHintFor(loop.todos, saved === undefined, mode)
      const modeHint = mode === 'plan'
        ? '[Mode: Plan — read-only. Explore the codebase and produce a clear step-by-step plan without editing files. '
          + 'Whenever you need user decisions or clarification, call ask_user(questions) with clickable options instead of listing numbered choices in plain text.]\n\n'
        : mode === 'ask'
          ? '[Mode: Ask — read-only. Answer the user\'s question concisely without editing files or running shell commands.]\n\n'
          : ''
      const subagentHint = subagents
        ? '[Sub-agents enabled: delegate independent research or sub-tasks with subagent(task) to keep this chat lean.]\n\n'
        : '[Sub-agents are off: do not call subagent.]\n\n'
      const preamble = `${projectPreamble}${todoHint}${modeHint}${subagentHint}`
      const turnLimits: Limits = {
        ...options.limits,
        autoCompact,
        ...modelWindow !== null && modelWindow > 0 ? { contextWindow: modelWindow } : {},
      }
      options.onRunning?.(run.agent.id, true)
      options.onSkipper?.(run.agent.id, callId => skipCall(loop, callId))
      try {
        return await drive(ctx, run, loop, turnLimits, connection, store, sink, preamble, options)
      } finally {
        options.onSkipper?.(run.agent.id, null)
        options.onRunning?.(run.agent.id, false)
      }
    },
  }
}

/** Where a turn's side effects go: run files, panel refresh, live rate and shell output. */
interface Sink {
  files: RunFiles
  seq: number
  notify: ((sessionId: string) => void) | undefined
  liveRate?: ((sessionId: string, tokS: number) => void) | undefined
  desk: Desk | undefined
  runDir: string
}

/** Run the loop for the claimed input, then for any steering input that arrived meanwhile. */
async function drive(
  ctx: Context,
  run: TurnEngineRun,
  loop: LoopSession,
  limits: Limits,
  connection: TurnConnection,
  store: ConversationStore,
  sink: Sink,
  preamble = '',
  options: Pick<EngineOptions, 'onCompacting' | 'compactRequested'> = {},
): Promise<TurnEndReason> {
  const route = { provider: run.selection.provider, model: run.selection.model }
  let text = preamble + inputText(run.messages)
  let step: TurnEngineStep | undefined
  let attempt: TurnEngineAttempt | undefined
  let translator: ChunkTranslator | undefined
  const meter = new DecodeMeter((tokS) => { sink.liveRate?.(run.agent.id, tokS) })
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
      meter.reset()
    },
    onDelta: (delta) => {
      translator?.push(delta)
      if (delta.kind !== 'tool' ? delta.text !== '' : delta.argumentsDelta !== '') meter.push()
    },
    onTurn: (turn) => {
      translator?.finish(turn)
      attempt?.commit(route)
      attempt = undefined
      // The transcript's response line follows this event; refresh the panels after it is on disk.
      queueMicrotask(() => {
        try {
          writeContextUsage(sink.runDir, loop, limits)
        } catch (error) {
          ctx.logger.warn(`tinyloop: could not write the context meter: ${String(error)}`)
        }
        sink.notify?.(run.agent.id)
      })
    },
    // Text-fallback calls have no tool-call block in the reply; their results reach the model as a note.
    onToolStart: (call) => {
      if (call.name === 'shell') sink.desk?.shellStarted(run.agent.id, call.id)
      if (call.name === 'write' || call.name === 'edit') keepOriginal(ctx, sink.runDir, loop.workdir, call.arguments)
      if (translator?.hasCall(call.id) === true) step?.toolCall(call.id, call.name, call.arguments)
    },
    onToolOutput: (call, text) => { sink.desk?.shellOutput(run.agent.id, call.id, text) },
    onToolCall: (name, _args, result, call, _index, visible) => {
      sink.desk?.shellEnded(run.agent.id, call.id)
      if (name === 'todo' && !result.isError) {
        saveTodos(sink.runDir, loop.todos)
        sink.notify?.(run.agent.id)
      }
      if (translator?.hasCall(call.id) === true) step?.toolResult(call.id, visible, result.isError)
    },
    onNote: (note) => { step?.note(note) },
    onCompactStart: () => { options.onCompacting?.(run.agent.id, true) },
    onCompact: (info) => {
      // Persist the compacted history at once, so a crash or Stop keeps it.
      const { baseUrl, model } = connection.config
      const prefix = prefixFor(connection.config.shell).sha256
      store.save(run.agent.id, { prefix, baseUrl, model, messages: loop.conversation.snapshot() })
      writeContextUsage(sink.runDir, loop, limits, info)
      options.onCompacting?.(run.agent.id, false)
      sink.notify?.(run.agent.id)
    },
    compactRequested: () => options.compactRequested?.(run.agent.id) === true,
  }
  try {
    while (true) {
      await runTurns(loop, text, limits, run.signal, events)
      const { baseUrl, model } = connection.config
      const prefix = prefixFor(connection.config.shell).sha256
      store.save(run.agent.id, { prefix, baseUrl, model, messages: loop.conversation.snapshot() })
      writeContextUsage(sink.runDir, loop, limits)
      options.onCompacting?.(run.agent.id, false)
      if (loop.result !== 'final') break
      const steering = inputText(run.claimSteering())
      if (steering === '') break
      // New input mid-run may add requirements: ask for the checklist to be updated.
      text = todoHintFor(loop.todos, false, loop.mode) + steering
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
      throw new Error(`TinyLoop stopped: ${STOP_TEXT[loop.result ?? ''] ?? loop.result ?? 'unknown'}${loop.error === undefined ? '' : ` (${loop.error})`}. Send a message to continue; the conversation is saved.`)
  }
}

const STOP_TEXT: Record<string, string> = {
  max_turns: 'the per-message step limit was reached',
  budget_exceeded: 'the context is over the window and could not be compacted',
  timeout: 'the wall-clock limit was reached',
  model_error: 'the model server returned an error',
  stuck: 'the loop guard stopped a repeating loop',
}

/**
 * The checklist note added to a user message: how to use todo in a new chat,
 * and with an open checklist, to update it when the message adds work.
 */
export function todoHintFor(todos: readonly TodoItem[], fresh: boolean, mode: string): string {
  if (mode !== 'agent') return ''
  const open = todos.filter(item => item.status !== 'done')
  if (todos.length > 0 && open.length > 0) {
    const list = todos.map(item => `- [${item.status}] ${item.title}`).join('\n')
    return `[Current checklist:\n${list}\nIf this message adds requirements or actions, first call todo(items) with the updated full list (add new items, keep done ones), then continue.]\n\n`
  }
  if (fresh || todos.length > 0) {
    return '[For multi-step tasks, call todo(items) first with the steps (pending, in_progress, done) and update it as you go; when the user adds requirements, add them to the list.]\n\n'
  }
  return ''
}

function loadTodos(runDir: string): TodoItem[] {
  const file = join(runDir, 'todos.json')
  if (!existsSync(file)) return []
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown
    if (!Array.isArray(raw)) return []
    return raw.flatMap((entry): TodoItem[] => {
      if (typeof entry !== 'object' || entry === null) return []
      const item = entry as { title?: unknown; status?: unknown }
      if (typeof item.title !== 'string' || item.title.trim() === '') return []
      const status = item.status === 'done' || item.status === 'in_progress' ? item.status : 'pending'
      return [{ title: item.title, status }]
    })
  } catch {
    return []
  }
}

/** Keep the original of a file a write/edit call is about to change (Changes outside git). */
function keepOriginal(ctx: Context, runDir: string, workdir: string, rawArgs: string): void {
  try {
    const args = JSON.parse(rawArgs) as { path?: unknown }
    if (typeof args.path === 'string') recordBaseline(join(runDir, 'transcript.jsonl'), workdir, args.path)
  } catch (error) {
    // Bad JSON is the tool's error to report; a failed copy only costs the diff.
    if (!(error instanceof SyntaxError)) ctx.logger.warn(`tinyloop: could not keep the original of a file: ${String(error)}`)
  }
}

function saveTodos(runDir: string, todos: readonly TodoItem[]): void {
  mkdirSync(runDir, { recursive: true })
  writeFileSync(join(runDir, 'todos.json'), `${JSON.stringify(todos, null, 2)}\n`, 'utf8')
}
