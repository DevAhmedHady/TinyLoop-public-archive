/**
 * TinyLoop's agent loop inside the desktop app (TinyLoop G3.4).
 *
 * Registers a turn engine with `dsh-agent-loop`: sessions whose agent preset is
 * `preset` (default `tinyloop`) run every turn on TinyLoop's own loop, tools,
 * guards and frozen prefix, with TinyLoop's own HTTP client sending the exact
 * request bytes the CLI sends. Other sessions keep the standard loop.
 * @module @deepseek-ai/dsh-agent-tinyloop
 */

import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-agent-loop'
import type {} from '@deepseek-ai/dsh-llm-pi-ai'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { resolveRgPath } from '@deepseek-ai/dsh-util-ripgrep'
import { createTinyLoopEngine } from './engine-turn.ts'
import { registerTinyLoopCommands } from './commands.ts'
import { ConversationStore } from './store.ts'
import { DEFAULT_CONFIG } from 'tinyloop/src/config.ts'
import { prefixFor } from 'tinyloop/src/prefix.ts'

import { TinyLoopHub } from './hub.ts'
import { PlanRuns } from './plan-runs.ts'
import { ProjectStore } from './projects.ts'
import { Desk } from './desk.ts'
import { ENGINE_VERSION } from './engine-version.ts'
import { RunFiles } from './stats.ts'

/** This machine's TinyLoop prefix: its OS and default shell (TinyLoop src/prefix.ts prefixFor). */
const PREFIX = prefixFor(DEFAULT_CONFIG.shell)

export { createTinyLoopEngine, inputText } from './engine-turn.ts'
export { ChunkTranslator, toTokenUsage } from './stream.ts'
export { configFor, isLocal, UnsupportedRouteError } from './connection.ts'
export { ConversationStore } from './store.ts'
export { TinyLoopHub, type SessionPanelData } from './hub.ts'
export type { ServerStatus } from './server-status.ts'
export { computeWorkHours, DEFAULT_IDLE_GAP_MS, type DayWorkHours, type RequestRecord, type RunStats, type WorkHoursReport } from './stats.ts'
export type { ChangedFile, WorkdirInfo } from './changes.ts'
export type { PlanActivity, PlanRunView, PlanStepInfo, PlanStepResult } from './plan-runs.ts'
export { parseProjects, ProjectError, ProjectStore, type Project, type ProjectFileInfo, type ProjectFolder, type ProjectPatch, type ProjectsState } from './projects.ts'
export {
  Desk, type BlockedPolicy, type BlockedPolicyView, type EngineInfo, type FolderInfo,
  type LiveShell, type PlanCheck, type PlanFile, type RouteInfo, type RouteTest, type TodoPlacement,
} from './desk.ts'

/** TinyLoop's frozen prefix hash, as the CLI reports it. */
export const PREFIX_SHA256 = PREFIX.sha256

/** Cordis plugin name. */
export const name = 'agent-tinyloop'

/** Services the engine needs. */
export const inject = ['agentLoop']

/** Plugin config. */
export interface Config {
  /** Agent preset whose sessions run on TinyLoop. */
  preset: string
  /** Model requests per user message before the turn stops. */
  maxTurns: number
  /** Stop when one request's prompt plus output exceeds this many tokens. */
  tokenBudget: number
  /** Wall-clock limit of one user message, in seconds. */
  wallClockS: number
  /** Folder for snapshots and run files; empty means `<DSH_HOME>/tinyloop`. */
  dataDir: string
  /** Provider route whose model server the sidebar status card shows. */
  statusProvider: string
}

/** Runtime schema. */
export const Config: z<Config> = z.object({
  preset: z.string().default('tinyloop'),
  maxTurns: z.natural().min(1).default(200),
  tokenBudget: z.natural().min(1000).default(100000),
  wallClockS: z.natural().min(10).default(3600),
  dataDir: z.string().default(''),
  statusProvider: z.string().default('ninfer'),
})

/**
 * Register the TinyLoop turn engine for the plugin's lifetime.
 * @param ctx - plugin context.
 * @param config - preset, limits and storage.
 */
export function apply(ctx: Context, config: Config): void {
  const dataDir = config.dataDir === '' ? join(resolveDshHome(), 'tinyloop') : config.dataDir
  const runFiles = new RunFiles(join(dataDir, 'runs'), config.maxTurns)
  const planRuns = new PlanRuns(dataDir)
  const projects = new ProjectStore(dataDir)
  const store = new ConversationStore(join(dataDir, 'sessions'))
  const limits = { maxTurns: config.maxTurns, tokenBudget: config.tokenBudget, wallClockS: config.wallClockS }
  const desk = new Desk(ctx, limits, ENGINE_VERSION, dataDir)
  const hub = new TinyLoopHub(ctx, runFiles, planRuns, config.statusProvider, projects, desk)
  ctx.provide('tinyloop', hub)
  registerTinyLoopCommands(ctx, { desk, store, runFiles, dataDir, rgPath: resolveRgPath })
  const engine = createTinyLoopEngine(ctx, {
    preset: config.preset,
    limits,
    dataDir,
    rgPath: resolveRgPath,
    runFiles,
    planRuns,
    projects,
    desk,
    store,
    contextWindow: () => hub.serverStatus().then(status => status?.contextWindow ?? null).catch(() => null),
    onActivity: (sessionId) => { hub.noteActivity(sessionId) },
    onLiveRate: (sessionId, tokS) => { hub.noteLiveRate(sessionId, tokS) },
    onWorkdir: (sessionId, workdir) => { hub.noteWorkdir(sessionId, workdir) },
  })
  ctx.effect(() => ctx.agentLoop.setTurnEngine(engine), 'agent-tinyloop.engine')
  ctx.logger.info(`tinyloop: engine ready for preset "${config.preset}" (prefix ${PREFIX.sha256.slice(0, 8)}, data ${dataDir})`)
}
