/**
 * Session operations shared by the engine, the slash commands and the panels:
 * the context meter (`context.json` per session), compaction of an idle
 * session's saved conversation, and sub-sessions (a new TinyLoop chat in the
 * parent's workspace, started with a brief and linked to its parent).
 * @module @deepseek-ai/dsh-agent-tinyloop/session-ops
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { DEFAULT_CONFIG } from 'tinyloop/src/config.ts'
import {
  compactSession, compactThreshold, contextTokens, createSession, effectiveWindow, keepRecentBudget,
  type CompactInfo, type Limits, type Session as LoopSession,
} from 'tinyloop/src/loop.ts'
import { prefixFor } from 'tinyloop/src/prefix.ts'
import { resolveConnection } from './connection.ts'
import type { ConversationStore } from './store.ts'

/** What the context ring shows for one session. */
export interface ContextUsage {
  /** Current context size in tokens (last usage plus an estimate of what was added since). */
  readonly tokens: number
  /** Window compaction works against (token budget capped by the model's window). */
  readonly window: number
  /** Size at which auto-compaction runs (window minus Pi's reserve). */
  readonly threshold: number
  /** Recent tokens kept verbatim by a compaction. */
  readonly keepRecent: number
  readonly autoCompact: boolean
  /** Compactions of this conversation so far. */
  readonly compactions: number
  readonly lastCompact: { readonly at: string; readonly reason: string; readonly before: number; readonly after: number } | null
  /** A compaction is running now. */
  readonly compacting: boolean
  /** A compaction was requested and waits for the next step of the running turn. */
  readonly pending: boolean
  readonly updatedAt: string
}

/** The persisted part of {@link ContextUsage}. */
type StoredUsage = Omit<ContextUsage, 'compacting' | 'pending'>

/** Read the saved context meter of a session. */
export function readContextUsage(runDir: string): StoredUsage | null {
  const file = join(runDir, 'context.json')
  if (!existsSync(file)) return null
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as StoredUsage
    return typeof raw.tokens === 'number' && typeof raw.window === 'number' ? raw : null
  } catch {
    return null
  }
}

/**
 * Save the context meter of a session after a response or a compaction.
 * @param runDir - the session's run folder.
 * @param loop - the loop session (for its current size).
 * @param limits - the turn's limits (window, reserve, keep).
 * @param compacted - the compaction that just ran, if any.
 */
export function writeContextUsage(runDir: string, loop: LoopSession, limits: Limits, compacted?: CompactInfo): StoredUsage {
  const prev = readContextUsage(runDir)
  const usage: StoredUsage = {
    tokens: contextTokens(loop),
    window: effectiveWindow(limits),
    threshold: compactThreshold(limits),
    keepRecent: keepRecentBudget(limits),
    autoCompact: limits.autoCompact !== false,
    compactions: (prev?.compactions ?? 0) + (compacted === undefined ? 0 : 1),
    lastCompact: compacted === undefined
      ? prev?.lastCompact ?? null
      : { at: new Date().toISOString(), reason: compacted.reason, before: compacted.beforeTokens, after: compacted.afterTokens },
    updatedAt: new Date().toISOString(),
  }
  mkdirSync(runDir, { recursive: true })
  writeFileSync(join(runDir, 'context.json'), `${JSON.stringify(usage, null, 2)}\n`, 'utf8')
  return usage
}

/** Dependencies of {@link compactStored}. */
export interface CompactStoredDeps {
  readonly store: ConversationStore
  readonly dataDir: string
  readonly rgPath: () => Promise<string>
  readonly limits: () => Promise<Limits>
}

/**
 * Compact the saved conversation of an idle session (`/compact`, the ring's
 * Compact action when no turn is running).
 * @returns a line for the user.
 */
export async function compactStored(
  ctx: Context,
  deps: CompactStoredDeps,
  sessionId: string,
  workdir: string,
  signal: AbortSignal,
  focus?: string,
): Promise<{ ok: boolean; text: string }> {
  const saved = deps.store.load(sessionId)
  if (saved === undefined || saved.messages.length === 0) return { ok: true, text: 'Nothing to compact yet.' }
  const selection = { provider: 'ninfer', model: saved.model || DEFAULT_CONFIG.model }
  const connection = await resolveConnection(ctx, selection, workdir).catch(() => ({
    config: { ...DEFAULT_CONFIG, baseUrl: saved.baseUrl || DEFAULT_CONFIG.baseUrl, model: saved.model || DEFAULT_CONFIG.model },
    connection: {},
    describe: saved.baseUrl,
  }))
  const rgPath = await deps.rgPath().catch(() => connection.config.rgPath)
  const runDir = join(deps.dataDir, 'runs', sessionId)
  const loop = createSession({
    config: { ...connection.config, rgPath },
    workdir,
    runDir,
    transcriptFile: join(runDir, 'transcript.jsonl'),
    connection: connection.connection,
    restore: saved.messages,
  })
  const limits = await deps.limits()
  let info: CompactInfo | null
  try {
    info = await compactSession(loop, signal, {}, focus, keepRecentBudget(limits), 'manual', effectiveWindow(limits))
    // A short conversation keeps everything in its tail; a manual compact then summarizes all but the latest step.
    info ??= await compactSession(loop, signal, {}, focus, 0, 'manual', effectiveWindow(limits))
  } catch (error) {
    return { ok: false, text: `Compaction failed: ${error instanceof Error ? error.message : String(error)}` }
  }
  if (info === null) return { ok: true, text: 'Nothing older to compact.' }
  deps.store.save(sessionId, {
    prefix: prefixFor(connection.config.shell).sha256,
    baseUrl: connection.config.baseUrl,
    model: connection.config.model,
    messages: loop.conversation.snapshot(),
  })
  writeContextUsage(runDir, loop, limits, info)
  return { ok: true, text: `Compacted ${info.summarized} older messages (kept ${info.kept}); ~${info.beforeTokens} → ~${info.afterTokens} tokens.` }
}

/** Parent links of sub-sessions, persisted in `<dataDir>/subsessions.json`. */
export class SubSessions {
  private links: Record<string, { parent: string; title: string; at: string }> | null = null

  constructor(private readonly dataDir: string) {}

  private file(): string {
    return join(this.dataDir, 'subsessions.json')
  }

  private load(): Record<string, { parent: string; title: string; at: string }> {
    if (this.links !== null) return this.links
    let links: Record<string, { parent: string; title: string; at: string }> = {}
    try {
      if (existsSync(this.file())) {
        const raw = JSON.parse(readFileSync(this.file(), 'utf8')) as unknown
        if (typeof raw === 'object' && raw !== null) links = raw as typeof links
      }
    } catch {
      // A damaged file starts the list again.
    }
    this.links = links
    return links
  }

  /** Record that `child` was started from `parent`. */
  link(child: string, parent: string, title: string): void {
    const links = this.load()
    links[child] = { parent, title, at: new Date().toISOString() }
    mkdirSync(this.dataDir, { recursive: true })
    writeFileSync(this.file(), `${JSON.stringify(links, null, 2)}\n`, 'utf8')
  }

  /** The parent of a sub-session, or null. */
  parentOf(child: string): string | null {
    return this.load()[child]?.parent ?? null
  }

  /** Sub-sessions started from a session, oldest first. */
  childrenOf(parent: string): { id: string; title: string; at: string }[] {
    return Object.entries(this.load())
      .filter(([, link]) => link.parent === parent)
      .map(([id, link]) => ({ id, title: link.title, at: link.at }))
      .sort((a, b) => a.at.localeCompare(b.at))
  }
}

interface SessionControllerLike {
  create(request: { workspaceId?: string; cwd?: string; agentPreset?: string }): Promise<{ sessionId: string }>
}

interface WorkspaceRegistryLike {
  list(): readonly { readonly id: string; readonly sessionIds: readonly string[] }[]
}

interface AgentsLike {
  get(id: string): {
    followup(message: ReturnType<typeof createUserMessage>): void
    steer?(message: ReturnType<typeof createUserMessage>): void
  } | undefined
}

/**
 * Send a user message to a session: steering while its turn runs (read before the next step), else a new turn.
 * @param running - whether the session's turn runs now.
 */
export function messageSession(ctx: Context, sessionId: string, text: string, running: boolean): void {
  const agent = (ctx.get('agents') as AgentsLike | undefined)?.get(sessionId)
  if (agent === undefined) throw new Error(`session ${sessionId} is not loaded`)
  const message = createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
  if (running && agent.steer !== undefined) agent.steer(message)
  else agent.followup(message)
}

interface SessionTitleLike {
  rename(session: unknown, title: string): unknown
}

/**
 * Start a sub-session: a new chat with the TinyLoop preset in the parent's
 * workspace (or folder), titled and started with the brief. The child's
 * TinyLoop conversation starts fresh (only the brief), so it is cheap to run.
 * @returns the new session id.
 */
export async function startSubSession(
  ctx: Context,
  links: SubSessions,
  options: { parentId: string; workdir: string; preset: string; title: string; task: string },
): Promise<string> {
  const controller = ctx.get('sessionController') as SessionControllerLike | undefined
  if (controller === undefined) throw new Error('this app has no session controller; sub-sessions need the desktop app')
  const registry = ctx.get('workspaceRegistry') as WorkspaceRegistryLike | undefined
  const workspace = registry?.list().find(item => item.sessionIds.includes(options.parentId))
  const created = await controller.create({
    ...workspace === undefined ? { cwd: options.workdir } : { workspaceId: workspace.id },
    agentPreset: options.preset,
  })
  const childId = created.sessionId
  links.link(childId, options.parentId, options.title)
  const agents = ctx.get('agents') as AgentsLike | undefined
  const agent = agents?.get(childId)
  if (agent === undefined) throw new Error(`sub-session ${childId} was created but is not running`)
  try {
    const titles = ctx.get('sessionTitle') as SessionTitleLike | undefined
    const session = (agent as unknown as { session?: unknown }).session
    if (titles !== undefined && session !== undefined) titles.rename(session, `↳ ${options.title}`)
  } catch (error) {
    ctx.logger.warn(`tinyloop: could not title sub-session ${childId}: ${String(error)}`)
  }
  const brief = `[Sub-session started from chat ${options.parentId}. Work only on this brief; when done, reply with a short summary of what you changed and how you verified it.]\n\n${options.task}`
  agent.followup(createUserMessage({ content: [{ type: 'text', text: brief }], source: { kind: 'user' } }))
  return childId
}
