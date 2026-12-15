/**
 * Browser copy of the TinyLoop panel data. The overview (server card, plan
 * runs) is polled every 2 s while the window is visible; a session's data is
 * read while a panel shows it, again when the Host's change counter moves.
 */

import { useEffect, useSyncExternalStore } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-tinyloop/remote'
import type {
  TinyLoopLocalServer, TinyLoopOverview, TinyLoopProjectFile, TinyLoopProjectPatch,
  TinyLoopProjects, TinyLoopRequest, TinyLoopSession, TinyLoopSkipKind, TinyLoopWorkHours,
} from '../types.ts'

/** A value that panels can watch. */
export class Cell<T> {
  private readonly listeners = new Set<() => void>()
  constructor(private value: T) {}
  get = (): T => this.value
  set(value: T): void {
    this.value = value
    for (const listener of this.listeners) listener()
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
}

/** Read a cell in a component. */
export function useCell<T>(cell: Cell<T>): T {
  return useSyncExternalStore(cell.subscribe, cell.get, cell.get)
}

/** One session's panel data and requests. */
export interface SessionCellValue {
  readonly data: TinyLoopSession | null
  readonly requests: readonly TinyLoopRequest[]
  readonly error: string | null
}

const EMPTY_SESSION: SessionCellValue = { data: null, requests: [], error: null }
const POLL_MS = 2000

/** Remote result as the generated client returns it. */
interface Result<T> { readonly ok: boolean; readonly value?: T; readonly error?: { readonly message: string } }

/** The panel data service handed to every component. */
export class Panels {
  readonly overview = new Cell<TinyLoopOverview | null>(null)
  readonly local = new Cell<readonly TinyLoopLocalServer[] | null>(null)
  /** Project folders and settings; read at start and when the Host's change counter moves. */
  readonly projects = new Cell<TinyLoopProjects | null>(null)
  /** Id of the project the Projects page shows. */
  readonly selectedProject = new Cell<string | null>(null)
  private projectsRevision: number | null = null
  private readonly sessions = new Map<string, { cell: Cell<SessionCellValue>; watchers: number; revision: number | null }>()
  private timer: ReturnType<typeof setInterval> | undefined
  private polling = false

  constructor(private readonly ctx: Context) {}

  /** Start polling; returns the stop function. */
  start(): () => void {
    void this.poll()
    this.timer = setInterval(() => { void this.poll() }, POLL_MS)
    return () => { clearInterval(this.timer) }
  }

  private async call<T>(work: () => Promise<Result<T>>): Promise<T | undefined> {
    try {
      const result = await work()
      return result.ok ? result.value : undefined
    } catch {
      return undefined
    }
  }

  private async poll(): Promise<void> {
    if (this.polling || document.visibilityState === 'hidden') return
    this.polling = true
    try {
      const overview = await this.call(() => this.ctx.remote.tinyloopPanels.overview())
      if (overview !== undefined) this.overview.set(overview)
      if (overview === undefined || overview.revision !== this.projectsRevision) {
        this.projectsRevision = overview?.revision ?? null
        await this.loadProjects()
      }
      for (const [id, entry] of this.sessions) {
        if (entry.watchers > 0 && (overview === undefined || entry.revision !== overview.revision)) {
          await this.loadSession(id, overview?.revision ?? null)
        }
      }
    } finally {
      this.polling = false
    }
  }

  private async loadSession(id: string, revision: number | null): Promise<void> {
    const entry = this.sessions.get(id)
    if (entry === undefined) return
    const [data, requests] = await Promise.all([
      this.call(() => this.ctx.remote.tinyloopPanels.session(id)),
      this.call(() => this.ctx.remote.tinyloopPanels.requests(id)),
    ])
    entry.revision = revision
    entry.cell.set({ data: data ?? null, requests: requests ?? [], error: data === undefined ? 'unavailable' : null })
  }

  /**
   * Compact a session's context now, then refresh its data.
   * @returns the line to show, or null when the Host could not be reached.
   */
  async compact(id: string): Promise<{ ok: boolean; queued: boolean; text: string } | null> {
    const result = await this.call(() => this.ctx.remote.tinyloopPanels.compact(id))
    void this.loadSession(id, null)
    return result ?? null
  }

  /**
   * Start a sub-session from a chat.
   * @returns the new session id, or an error message.
   */
  async startSubSession(id: string, title: string, task: string): Promise<{ id: string } | { error: string }> {
    try {
      const result = await this.ctx.remote.tinyloopPanels.startSubSession(id, title, task)
      if (!result.ok) return { error: result.error.message }
      void this.loadSession(id, null)
      return { id: result.value }
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) }
    }
  }

  /** The cell of one session (created on first use). */
  session(id: string): Cell<SessionCellValue> {
    let entry = this.sessions.get(id)
    if (entry === undefined) {
      entry = { cell: new Cell(EMPTY_SESSION), watchers: 0, revision: null }
      this.sessions.set(id, entry)
    }
    return entry.cell
  }

  /** Keep a session's data fresh while a panel shows it. */
  watch(id: string): () => void {
    this.session(id)
    const entry = this.sessions.get(id)
    if (entry === undefined) return () => undefined
    entry.watchers++
    if (entry.watchers === 1) void this.loadSession(id, this.overview.get()?.revision ?? null)
    return () => { entry.watchers-- }
  }

  /** Read again now (after an action). */
  refresh(id?: string): void {
    if (id !== undefined) void this.loadSession(id, null)
    void this.poll()
  }

  async requestBody(sessionId: string, seq: number): Promise<string | null> {
    return (await this.call(() => this.ctx.remote.tinyloopPanels.requestBody(sessionId, seq))) ?? null
  }

  /** Skip a tool call from its row (cancel, mark, or tell the agent to move on). */
  async skipCall(sessionId: string, callId: string, kind: TinyLoopSkipKind, what: string): Promise<string> {
    const result = await this.call(() => this.ctx.remote.tinyloopPanels.skipCall(sessionId, callId, kind, what))
    this.refresh(sessionId)
    return result?.text ?? 'Could not skip it.'
  }

  async diff(sessionId: string, path: string): Promise<string> {
    return (await this.call(() => this.ctx.remote.tinyloopPanels.diff(sessionId, path))) ?? ''
  }

  async revert(sessionId: string, paths: string[]): Promise<readonly string[]> {
    const done = (await this.call(() => this.ctx.remote.tinyloopPanels.revert(sessionId, paths))) ?? []
    this.refresh(sessionId)
    return done
  }

  async stopPlan(id: string, afterStep: boolean): Promise<void> {
    await this.call(() => this.ctx.remote.tinyloopPanels.stopPlan(id, afterStep))
    this.refresh()
  }

  async loadProjects(): Promise<void> {
    const projects = await this.call(() => this.ctx.remote.tinyloopPanels.projects())
    if (projects !== undefined) this.projects.set(projects)
  }

  /**
   * Run a project action, then read the projects again.
   * @returns the error message, or null when it worked.
   */
  private async projectAction(work: () => Promise<Result<unknown>>): Promise<string | null> {
    let error: string | null = null
    try {
      const result = await work()
      if (!result.ok) error = result.error?.message ?? 'failed'
    } catch (reason) {
      error = reason instanceof Error ? reason.message : String(reason)
    }
    await this.loadProjects()
    return error
  }

  saveProject(id: string, patch: TinyLoopProjectPatch): Promise<string | null> {
    return this.projectAction(() => this.ctx.remote.tinyloopPanels.saveProject(id, patch))
  }

  /**
   * Create a project and show it.
   * @returns the error message, or null when it worked.
   */
  async createProject(name: string, workspace: string): Promise<string | null> {
    try {
      const result = await this.ctx.remote.tinyloopPanels.createProject(name, workspace)
      if (!result.ok) return result.error.message
      this.selectedProject.set(result.value.id)
      return null
    } catch (reason) {
      return reason instanceof Error ? reason.message : String(reason)
    } finally {
      await this.loadProjects()
    }
  }

  deleteProject(id: string): Promise<string | null> {
    return this.projectAction(() => this.ctx.remote.tinyloopPanels.deleteProject(id))
  }

  expectChat(projectId: string, workspace: string): Promise<string | null> {
    return this.projectAction(() => this.ctx.remote.tinyloopPanels.expectChat(projectId, workspace))
  }

  assignChat(sessionId: string, projectId: string | null): Promise<string | null> {
    return this.projectAction(() => this.ctx.remote.tinyloopPanels.assignChat(sessionId, projectId))
  }

  createFolder(name: string): Promise<string | null> {
    return this.projectAction(() => this.ctx.remote.tinyloopPanels.createFolder(name))
  }

  renameFolder(id: string, name: string): Promise<string | null> {
    return this.projectAction(() => this.ctx.remote.tinyloopPanels.renameFolder(id, name))
  }

  deleteFolder(id: string): Promise<string | null> {
    return this.projectAction(() => this.ctx.remote.tinyloopPanels.deleteFolder(id))
  }

  moveFolder(id: string, beforeId: string | null): Promise<string | null> {
    return this.projectAction(() => this.ctx.remote.tinyloopPanels.moveFolder(id, beforeId))
  }

  async projectFiles(id: string): Promise<readonly TinyLoopProjectFile[]> {
    return (await this.call(() => this.ctx.remote.tinyloopPanels.projectFiles(id))) ?? []
  }

  async projectWorkHours(id: string): Promise<TinyLoopWorkHours | null> {
    return (await this.call(() => this.ctx.remote.tinyloopPanels.projectWorkHours(id))) ?? null
  }

  async loadLocal(): Promise<void> {
    const servers = await this.call(() => this.ctx.remote.tinyloopPanels.localServers())
    this.local.set(servers ?? [])
  }
}

/** Watch and read one session's data in a component. */
export function useSessionData(panels: Panels, sessionId: string): SessionCellValue {
  useEffect(() => panels.watch(sessionId), [panels, sessionId])
  return useCell(panels.session(sessionId))
}
