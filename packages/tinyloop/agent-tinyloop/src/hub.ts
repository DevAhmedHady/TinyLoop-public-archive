/**
 * `ctx.tinyloop`: the Host data the TinyLoop panels show (TinyLoop GUI
 * redesign). It reads only files the engine writes and the model server's
 * read-only status endpoints; `revertFiles` and `stopPlan` are the only
 * actions, both started by the user from the app.
 * @module @deepseek-ai/dsh-agent-tinyloop/hub
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-llm-pi-ai'
import { DEFAULT_CONFIG } from 'tinyloop/src/config.ts'
import { prefixFor } from 'tinyloop/src/prefix.ts'

import { ENGINE_VERSION } from './engine-version.ts'
import { changedFiles, fileDiff, revertFiles, workdirInfo, type ChangedFile, type WorkdirInfo } from './changes.ts'
import type { PlanRuns, PlanRunView } from './plan-runs.ts'
import type { ProjectStore } from './projects.ts'
import type { Desk } from './desk.ts'
import { ServerProbe, type ServerStatus } from './server-status.ts'
import type { TodoItem } from 'tinyloop/src/tools/types.ts'
import type { RequestRecord, RunFiles, RunStats, WorkHoursReport } from './stats.ts'

/** This machine's TinyLoop prefix: its OS and default shell (TinyLoop src/prefix.ts prefixFor). */
const PREFIX = prefixFor(DEFAULT_CONFIG.shell)

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** TinyLoop panel data (sessions, model server, plan runs). */
    tinyloop: TinyLoopHub
  }
}

/** What the chat header and inspector show for one session. */
export interface SessionPanelData {
  readonly sessionId: string
  /** Whether TinyLoop's engine has run this session. */
  readonly engine: boolean
  readonly workdir: WorkdirInfo | null
  readonly stats: RunStats
  readonly workHours: WorkHoursReport
  readonly todos: readonly TodoItem[]
  readonly changes: readonly ChangedFile[]
  /** Bumped on every engine response for the session. */
  readonly revision: number
}

/** Host data service. */
export class TinyLoopHub {
  /** TinyLoop's frozen prefix hash. */
  readonly prefix: string = PREFIX.sha256
  /** TinyLoop release of the engine copy. */
  readonly version: string = ENGINE_VERSION
  private readonly probes = new Map<string, ServerProbe>()
  private readonly cache = new Map<string, { at: number; value: Promise<ServerStatus> }>()
  private readonly revisions = new Map<string, number>()
  /** Decode rate of each session's request in flight, until its response is recorded. */
  private readonly liveRates = new Map<string, number>()
  private globalRevision = 0

  constructor(
    private readonly ctx: Context,
    private readonly runFiles: RunFiles,
    private readonly planRuns: PlanRuns,
    /** Provider whose server the sidebar card shows. */
    private readonly statusProvider: string,
    /** Projects: folders (categories), projects with instructions, files, folders on disk and chats. */
    readonly projects: ProjectStore,
    /** Redesign controls: folder git status, open in apps, plan files, live shell output, route checks. */
    readonly desk: Desk,
  ) {
    planRuns.onChange(() => { this.globalRevision++ })
    projects.onChange(() => { this.globalRevision++ })
  }

  /** Counter that changes whenever any panel data may have changed. */
  revision(): number {
    return this.globalRevision
  }

  /** Engine hook: a session's turn started in this folder. */
  noteWorkdir(sessionId: string, workdir: string): void {
    const dir = this.runFiles.dir(sessionId)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'info.json'), `${JSON.stringify({ workdir })}\n`)
  }

  /** Engine hook: a response of this session was recorded. */
  noteActivity(sessionId: string): void {
    // The response is on disk now: its recorded rate replaces the live estimate.
    this.liveRates.delete(sessionId)
    this.revisions.set(sessionId, (this.revisions.get(sessionId) ?? 0) + 1)
    this.globalRevision++
    const stats = this.runFiles.stats(sessionId)
    if (stats.lastDecodeTokS !== null) this.probes.get(this.statusProvider)?.noteDecodeRate(stats.lastDecodeTokS)
  }

  /** Engine hook: decode rate of the request that is still streaming. */
  noteLiveRate(sessionId: string, tokS: number): void {
    this.liveRates.set(sessionId, tokS)
    this.probes.get(this.statusProvider)?.noteDecodeRate(tokS)
    this.revisions.set(sessionId, (this.revisions.get(sessionId) ?? 0) + 1)
    this.globalRevision++
  }

  private workdirOf(sessionId: string): string | undefined {
    try {
      const file = join(this.runFiles.dir(sessionId), 'info.json')
      if (!existsSync(file)) return undefined
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as { workdir?: unknown }
      return typeof parsed.workdir === 'string' ? parsed.workdir : undefined
    } catch {
      return undefined
    }
  }

  private transcript(sessionId: string): string {
    return join(this.runFiles.dir(sessionId), 'transcript.jsonl')
  }

  private todosOf(sessionId: string): readonly TodoItem[] {
    try {
      const file = join(this.runFiles.dir(sessionId), 'todos.json')
      if (!existsSync(file)) return []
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

  async session(sessionId: string): Promise<SessionPanelData> {
    const workdir = this.workdirOf(sessionId)
    const recorded = this.runFiles.stats(sessionId)
    const live = this.liveRates.get(sessionId)
    const stats = live === undefined ? recorded : { ...recorded, lastDecodeTokS: Math.round(live) }
    return {
      sessionId,
      engine: workdir !== undefined || stats.requests > 0,
      workdir: workdir === undefined ? null : await workdirInfo(workdir),
      stats,
      workHours: this.runFiles.workHours([sessionId]),
      todos: this.todosOf(sessionId),
      changes: workdir === undefined ? [] : await changedFiles(this.transcript(sessionId), workdir),
      revision: this.revisions.get(sessionId) ?? 0,
    }
  }

  requests(sessionId: string): RequestRecord[] {
    return this.runFiles.requests(sessionId)
  }

  /**
   * Per-day active working hours aggregated across all sessions in a project.
   * @param projectId - project identity.
   * @returns working hours report, newest day first.
   */
  projectWorkHours(projectId: string): WorkHoursReport {
    const project = this.projects.all().projects.find(item => item.id === projectId)
    return this.runFiles.workHours(project?.sessionIds ?? [])
  }

  requestBody(sessionId: string, seq: number): string | null {
    return this.runFiles.body(sessionId, seq) ?? null
  }

  async diff(sessionId: string, path: string): Promise<string> {
    const workdir = this.workdirOf(sessionId)
    if (workdir === undefined) throw new Error('tinyloop: no working folder recorded for this session')
    return fileDiff(this.transcript(sessionId), workdir, path)
  }

  async revert(sessionId: string, paths: readonly string[]): Promise<string[]> {
    const workdir = this.workdirOf(sessionId)
    if (workdir === undefined) throw new Error('tinyloop: no working folder recorded for this session')
    const done = await revertFiles(this.transcript(sessionId), workdir, paths)
    this.ctx.logger.info(`tinyloop: reverted ${done.length} file(s) in ${workdir} for ${sessionId}`)
    this.noteActivity(sessionId)
    return done
  }

  startTokens(): number | null {
    return this.runFiles.startTokens()
  }

  plans(): PlanRunView[] {
    return this.planRuns.list()
  }

  stopPlan(id: string, afterStep: boolean): boolean {
    return this.planRuns.stop(id, afterStep)
  }

  /** Status of the model server behind a provider route (default: the sidebar's), cached for 2 s. */
  async serverStatus(provider: string = this.statusProvider): Promise<ServerStatus | null> {
    const cached = this.cache.get(provider)
    if (cached !== undefined && Date.now() - cached.at < 2000) return cached.value
    const value = (async (): Promise<ServerStatus | null> => {
      const route = await this.ctx.serial('llm-pi-ai/route-connection', provider)
      if (route === undefined) return null
      const known = this.probes.get(provider)
      const baseUrl = route.baseURL ?? ''
      const probe = known !== undefined && known.baseUrl === baseUrl
        ? known
        : new ServerProbe(provider, baseUrl, route.apiKey === undefined ? route.headers : { ...route.headers, authorization: `Bearer ${route.apiKey}` })
      this.probes.set(provider, probe)
      return probe.sample()
    })()
    this.cache.set(provider, { at: Date.now(), value: value as Promise<ServerStatus> })
    return value
  }
}
