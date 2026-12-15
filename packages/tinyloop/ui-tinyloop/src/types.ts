/**
 * Wire shapes of the `tinyloopPanels` Remote namespace, shared by the Host
 * service and the browser panels. They mirror the Host data of
 * `@deepseek-ai/dsh-agent-tinyloop` (its `ctx.tinyloop` hub).
 * @module @deepseek-ai/dsh-client-ui-tinyloop/types
 */

/** The model server behind a provider route, from its read-only status endpoints. */
export interface TinyLoopServerStatus {
  readonly provider: string
  readonly baseUrl: string
  /** host:port shown in the panels. */
  readonly address: string
  readonly online: boolean
  readonly version: string | null
  readonly model: string | null
  readonly contextWindow: number | null
  /** NInfer host-memory prompt cache tier, in bytes. */
  readonly hostUsedBytes: number | null
  readonly hostCapacityBytes: number | null
  /** Decode rate of the running request, else the last one measured. */
  readonly decodeTokS: number | null
  readonly busy: boolean
  /** Share of prompt tokens served from cache since the server started. */
  readonly cachedShare: number | null
  readonly checkedAt: string
  readonly error: string | null
}

/** Another local server the Models settings list (Ollama, LM Studio). */
export interface TinyLoopLocalServer {
  readonly id: string
  readonly name: string
  readonly baseUrl: string
  readonly online: boolean
  readonly models: number | null
}

/** One model request of a session, from TinyLoop's transcript. */
export interface TinyLoopRequest {
  readonly seq: number
  readonly time: string
  readonly prefix: string
  readonly messages: number
  readonly requestBytes: number | null
  readonly promptTokens: number | null
  readonly cachedTokens: number | null
  readonly completionTokens: number | null
  readonly firstByteMs: number | null
  readonly totalMs: number | null
  readonly toolCalls: number
  readonly finishReason: string | null
  readonly hasBody: boolean
}

/** Token counts of one request. */
export interface TinyLoopContext {
  readonly prompt: number
  readonly cached: number
  readonly fresh: number
  readonly output: number
}

/** Totals of a session's requests. */
export interface TinyLoopTotals {
  readonly prompt: number
  readonly cached: number
  readonly output: number
}

/** What the inspector shows for a session. */
export interface TinyLoopRunStats {
  readonly sessionId: string
  readonly prefix: string
  readonly prefixStableRequests: number
  readonly requests: number
  readonly toolCalls: number
  readonly context: TinyLoopContext
  readonly totals: TinyLoopTotals
  readonly lastFirstByteMs: number | null
  readonly lastDecodeTokS: number | null
  readonly maxTurns: number
}

/** A file the session's tool calls wrote, as git sees it now. */
export interface TinyLoopChangedFile {
  readonly path: string
  readonly added: number | null
  readonly removed: number | null
  readonly status: 'modified' | 'added' | 'deleted' | 'unchanged' | 'unknown'
}

/** The session's working folder. */
export interface TinyLoopWorkdir {
  readonly workdir: string
  readonly branch: string | null
  readonly isRepo: boolean
}

/** One local calendar day of active working time. */
export interface TinyLoopDayWorkHours {
  readonly date: string
  readonly activeMs: number
  readonly sessions: number
}

/** Per-day active working hours report for a session or project. */
export interface TinyLoopWorkHours {
  readonly totalMs: number
  readonly idleGapMinutes: number
  readonly days: readonly TinyLoopDayWorkHours[]
}

/** One progress checkpoint recorded by the model via `todo`. */
export interface TinyLoopTodoItem {
  readonly title: string
  readonly status: 'pending' | 'in_progress' | 'done'
}

/** Context meter of one session: what the usage ring shows. */
export interface TinyLoopContextUsage {
  readonly tokens: number
  readonly window: number
  readonly threshold: number
  readonly keepRecent: number
  readonly autoCompact: boolean
  readonly compactions: number
  readonly lastCompact: { readonly at: string; readonly reason: string; readonly before: number; readonly after: number } | null
  readonly compacting: boolean
  readonly pending: boolean
  readonly updatedAt: string
}

/** Result of the ring's Compact action. */
export interface TinyLoopCompactResult {
  readonly ok: boolean
  readonly queued: boolean
  readonly text: string
}

/** Panel data of one session. */
export interface TinyLoopSession {
  readonly sessionId: string
  /** Whether TinyLoop's engine has run this session. */
  readonly engine: boolean
  readonly workdir: TinyLoopWorkdir | null
  readonly stats: TinyLoopRunStats
  readonly workHours: TinyLoopWorkHours
  readonly todos: readonly TinyLoopTodoItem[]
  readonly changes: readonly TinyLoopChangedFile[]
  /** Context meter, or null before the first response. */
  readonly context: TinyLoopContextUsage | null
  /** The chat this one was started from, when it is a sub-session. */
  readonly parentSession: string | null
  /** Sub-sessions started from this chat. */
  readonly subSessions: readonly { readonly id: string; readonly title: string; readonly at: string }[]
  /** Whether a TinyLoop turn of this session runs now. */
  readonly running: boolean
  /** Tool calls the user skipped. */
  readonly skippedCalls: readonly string[]
  readonly revision: number
}

/** What Skip does with a tool call: cancel it (running), mark it (orphaned), or tell the agent to move on (failed). */
export type TinyLoopSkipKind = 'running' | 'orphaned' | 'failed'

/** A plan step as the plan file declares it. */
export interface TinyLoopPlanStep {
  readonly id: string
  readonly title: string
  readonly allowedPaths: readonly string[]
}

/** A step result from the run's status.jsonl. */
export interface TinyLoopStepResult {
  readonly step: string
  readonly result: string
  readonly repairs: number
  readonly turns: number
  readonly promptTokens: number
  readonly cachedTokens: number
  readonly completionTokens: number
  readonly seconds: number
  readonly commit: string | null
  readonly error: string | null
  readonly time: string
}

/** One live activity line of a plan run. */
export interface TinyLoopPlanActivity {
  readonly time: string
  readonly kind: string
  readonly text: string
}

/** A plan run started with /plan. */
export interface TinyLoopPlanRun {
  readonly id: string
  readonly plan: string
  readonly planFile: string
  readonly repo: string
  readonly sessionId: string
  readonly model: string
  readonly steps: readonly TinyLoopPlanStep[]
  readonly startedAt: string
  readonly runDir: string | null
  readonly worktree: string | null
  readonly branch: string | null
  readonly state: 'running' | 'ok' | 'failed' | 'stopped' | 'error'
  readonly exitCode: number | null
  readonly endedAt: string | null
  readonly current: string | null
  readonly error: string | null
  readonly results: readonly TinyLoopStepResult[]
  readonly activity: readonly TinyLoopPlanActivity[]
  readonly stopAfterStep: boolean
}

/** What every window polls: the server card and the plan list. */
export interface TinyLoopOverview {
  readonly server: TinyLoopServerStatus | null
  readonly plans: readonly TinyLoopPlanRun[]
  /** Changes whenever any session's data may have changed. */
  readonly revision: number
  /** Prompt tokens of a new session's first request (prefix and a short message), when one was measured. */
  readonly startTokens: number | null
  /** TinyLoop release of the engine. */
  readonly version: string
  readonly prefix: string
}

/** A sidebar folder (category) that groups projects. */
export interface TinyLoopProjectFolder {
  readonly id: string
  readonly name: string
}

/** One project: its own item with instructions, files, folders on disk and chats. */
export interface TinyLoopProject {
  readonly id: string
  readonly name: string
  readonly folderId: string | null
  readonly instructions: string
  /** Absolute, or relative to the project's first folder. */
  readonly files: readonly string[]
  /** Folders (Workspace paths) the project's chats run in; the first is the default. */
  readonly workspaces: readonly string[]
  readonly sessionIds: readonly string[]
  readonly pinned: boolean
  readonly createdAt: string
}

/** Fields a save may change. */
export interface TinyLoopProjectPatch {
  readonly name?: string
  readonly folderId?: string | null
  readonly instructions?: string
  readonly files?: readonly string[]
  readonly workspaces?: readonly string[]
  readonly pinned?: boolean
}

/** Sidebar folders and projects. */
export interface TinyLoopProjects {
  readonly folders: readonly TinyLoopProjectFolder[]
  readonly projects: readonly TinyLoopProject[]
}

/** One project file and whether chats get it. */
export interface TinyLoopProjectFile {
  readonly path: string
  readonly exists: boolean
  readonly bytes: number | null
  readonly included: boolean
  readonly reason: string | null
}

// ---- Chat Redesign controls (agent-tinyloop `desk.ts`) ----

/** Git facts of one Workspace folder. */
export interface TinyLoopFolderInfo {
  readonly path: string
  readonly exists: boolean
  readonly isRepo: boolean
  readonly branch: string | null
  /** Changed or untracked paths, or null outside git. */
  readonly changed: number | null
  readonly hasAgentsMd: boolean
}

/** A plan file checked without running it. */
export interface TinyLoopPlanCheck {
  readonly file: string
  readonly ok: boolean
  readonly plan: string | null
  readonly steps: number
  readonly issues: readonly { readonly level: 'error' | 'warning'; readonly where: string; readonly message: string; readonly line: number | null }[]
}

/** A plan file found in a Workspace folder. */
export interface TinyLoopPlanFile {
  readonly file: string
  readonly folder: string
}

/** Output so far of the shell call a session is running. */
export interface TinyLoopLiveShell {
  readonly callId: string
  readonly text: string
  readonly startedAt: number
}

/** What Settings shows of a provider route (never the key itself). */
export interface TinyLoopRouteInfo {
  readonly provider: string
  readonly baseUrl: string | null
  readonly api: string | null
  readonly local: boolean
  readonly hasKey: boolean
  readonly keyHint: string | null
}

/** Result of one read-only GET of a route's `/models`. */
export interface TinyLoopRouteTest {
  readonly ok: boolean
  readonly status: number | null
  readonly models: number | null
  readonly ms: number
  readonly error: string | null
}

/** Editable view of the blocked-command policy shown in Settings. */
export interface TinyLoopBlockedPolicy {
  readonly builtIn: readonly { readonly name: string; readonly enabled: boolean }[]
  readonly extra: readonly string[]
}

/** Chat mode selector (Copilot-style). */
export type TinyLoopChatMode = 'agent' | 'plan' | 'ask'

/** Where session task checkpoints render (`inline` above composer or `sidebar` in Inspector). */
export type TinyLoopTodoPlacement = 'inline' | 'sidebar'

/** Engine facts for the Settings pages and the Thinking chip. */
export interface TinyLoopEngineInfo {
  readonly version: string
  readonly prefix: string
  readonly shell: string
  readonly thinking: 'off' | 'on'
  readonly thinkingField: string
  readonly mode: TinyLoopChatMode
  readonly subagents: boolean
  readonly autoCompact: boolean
  readonly todoPlacement: TinyLoopTodoPlacement
  readonly configSource: string
  readonly tools: readonly { readonly name: string; readonly description: string }[]
  readonly blocked: readonly string[]
  readonly blockedPolicy: TinyLoopBlockedPolicy
  readonly limits: { readonly maxTurns: number; readonly tokenBudget: number; readonly wallClockS: number }
  readonly planDefaults: {
    readonly maxTurns: number
    readonly tokenBudget: number
    readonly repairAttempts: number
    readonly wallClockS: number
    readonly verifyTimeoutS: number
  }
  readonly shellTimeoutS: { readonly default: number; readonly max: number }
}
