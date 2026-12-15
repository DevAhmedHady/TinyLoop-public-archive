/**
 * Client side of the Chat Redesign controls: folder git facts, plan files,
 * live shell output, provider route checks and engine facts, all read from
 * the Host's `tinyloopPanels` namespace (agent-tinyloop `desk.ts`).
 */

import { useCallback, useEffect, useSyncExternalStore } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-tinyloop/remote'
import type {
  TinyLoopChatMode, TinyLoopEngineInfo, TinyLoopFolderInfo, TinyLoopLiveShell,
  TinyLoopPlanCheck, TinyLoopPlanFile, TinyLoopRouteInfo, TinyLoopRouteTest, TinyLoopTodoPlacement,
} from '../types.ts'
import { Cell, useCell } from './data.ts'

interface Result<T> { readonly ok: boolean; readonly value?: T; readonly error?: { readonly message: string } }

const FOLDER_TTL_MS = 5000

/** Shared state and Host calls of the redesign controls. */
export class DeskData {
  /** Git facts by folder path. */
  readonly folders = new Cell<ReadonlyMap<string, TinyLoopFolderInfo>>(new Map())
  /** Plan run the Plans screen shows (picked in the sidebar). */
  readonly selectedPlan = new Cell<string | null>(null)
  /** Sidebar section: chats, plans or history. */
  readonly sidebarTab = new Cell<string>('chats')
  /** Sidebar search text. */
  readonly query = new Cell<string>('')
  private readonly folderAt = new Map<string, number>()
  private readonly engineCache = new Map<string, Cell<TinyLoopEngineInfo | null>>()
  private readonly routeCache = new Map<string, Cell<TinyLoopRouteInfo | null>>()

  constructor(private readonly ctx: Context) {}

  private async call<T>(work: () => Promise<Result<T>>): Promise<{ value?: T; error?: string }> {
    try {
      const result = await work()
      return result.ok ? { ...result.value === undefined ? {} : { value: result.value } } : { error: result.error?.message ?? 'failed' }
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) }
    }
  }

  /**
   * Load git facts of folders not read in the last few seconds.
   * @param paths - folder paths.
   */
  async loadFolders(paths: readonly string[]): Promise<void> {
    const now = Date.now()
    const due = paths.filter(path => now - (this.folderAt.get(path) ?? 0) > FOLDER_TTL_MS)
    if (due.length === 0) return
    for (const path of due) this.folderAt.set(path, now)
    const { value } = await this.call(() => this.ctx.remote.tinyloopPanels.folderInfo([...due]))
    if (value === undefined) return
    const next = new Map(this.folders.get())
    for (const info of value) next.set(info.path, info)
    this.folders.set(next)
  }

  /**
   * Open a folder in VS Code, a terminal or the file manager.
   * @returns an error message, or null.
   */
  async openFolder(app: 'code' | 'terminal' | 'files', path: string): Promise<string | null> {
    return (await this.call(() => this.ctx.remote.tinyloopPanels.openFolder(app, path))).error ?? null
  }

  /** Check a plan file without running it. */
  async checkPlan(file: string): Promise<TinyLoopPlanCheck | string> {
    const { value, error } = await this.call(() => this.ctx.remote.tinyloopPanels.checkPlan(file))
    return value ?? error ?? 'failed'
  }

  /** Plan files in the usual places of the given folders. */
  async findPlans(folders: readonly string[]): Promise<readonly TinyLoopPlanFile[]> {
    return (await this.call(() => this.ctx.remote.tinyloopPanels.findPlans([...folders]))).value ?? []
  }

  /** Output so far of the shell call a session is running. */
  async liveShell(sessionId: string): Promise<TinyLoopLiveShell | null> {
    return (await this.call(() => this.ctx.remote.tinyloopPanels.liveShell(sessionId))).value ?? null
  }

  /** Test a provider route with one GET of its `/models`. */
  async testRoute(provider: string): Promise<TinyLoopRouteTest> {
    const { value, error } = await this.call(() => this.ctx.remote.tinyloopPanels.testRoute(provider))
    return value ?? { ok: false, status: null, models: null, ms: 0, error: error ?? 'failed' }
  }

  /** Route facts, cached per route and refreshed on each call. */
  route(provider: string): Cell<TinyLoopRouteInfo | null> {
    let cell = this.routeCache.get(provider)
    if (cell === undefined) {
      cell = new Cell<TinyLoopRouteInfo | null>(null)
      this.routeCache.set(provider, cell)
    }
    const target = cell
    void this.call(() => this.ctx.remote.tinyloopPanels.routeInfo(provider)).then(({ value }) => {
      if (value !== undefined) target.set(value)
    })
    return cell
  }

  /** Engine facts of a folder, cached per folder. */
  engine(workdir: string | null, local = true): Cell<TinyLoopEngineInfo | null> {
    const key = `${workdir ?? ''}|${local}`
    let cell = this.engineCache.get(key)
    if (cell === undefined) {
      const created = new Cell<TinyLoopEngineInfo | null>(null)
      cell = created
      this.engineCache.set(key, created)
      void this.call(() => this.ctx.remote.tinyloopPanels.engineInfo(workdir, local)).then(({ value }) => {
        if (value !== undefined) created.set(value)
      })
    }
    return cell
  }

  /**
   * Save user overrides for blocked shell commands and refresh cached engine info.
   * @param disabled - built-in rule names disabled by the user.
   * @param extra - extra regex or command patterns to block.
   * @returns an error message, or null on success.
   */
  async saveBlockedPolicy(disabled: readonly string[], extra: readonly string[]): Promise<string | null> {
    const { value, error } = await this.call(() => this.ctx.remote.tinyloopPanels.saveBlockedPolicy([...disabled], [...extra]))
    if (error !== undefined) return error
    if (value !== undefined) {
      for (const [key, cell] of this.engineCache) {
        if (key === '|true') cell.set(value)
        else {
          const prev = cell.get()
          if (prev !== null) cell.set({ ...prev, blocked: value.blocked, blockedPolicy: value.blockedPolicy })
        }
      }
    }
    return null
  }

  /**
   * Save the user's thinking toggle (`on` or `off`) and refresh cached engine info.
   * @param thinking - desired thinking state.
   * @returns an error message, or null on success.
   */
  async saveThinking(thinking: 'on' | 'off'): Promise<string | null> {
    const { value, error } = await this.call(() => this.ctx.remote.tinyloopPanels.saveThinking(thinking))
    if (error !== undefined) return error
    if (value !== undefined) {
      for (const [, cell] of this.engineCache) {
        const prev = cell.get()
        if (prev !== null) cell.set({ ...prev, thinking: value.thinking })
      }
    }
    return null
  }

  /**
   * Save the active chat mode (`agent`, `plan`, or `ask`) and refresh cached engine info.
   * @param mode - desired mode.
   * @returns an error message, or null on success.
   */
  async saveMode(mode: TinyLoopChatMode): Promise<string | null> {
    const { value, error } = await this.call(() => this.ctx.remote.tinyloopPanels.saveMode(mode))
    if (error !== undefined) return error
    if (value !== undefined) {
      for (const [, cell] of this.engineCache) {
        const prev = cell.get()
        if (prev !== null) cell.set({ ...prev, mode: value.mode })
      }
    }
    return null
  }

  /**
   * Toggle optional sub-agent delegation and refresh cached engine info.
   * @param enabled - true to enable sub-agents.
   * @returns an error message, or null on success.
   */
  async saveSubagents(enabled: boolean): Promise<string | null> {
    const { value, error } = await this.call(() => this.ctx.remote.tinyloopPanels.saveSubagents(enabled))
    if (error !== undefined) return error
    if (value !== undefined) {
      for (const [, cell] of this.engineCache) {
        const prev = cell.get()
        if (prev !== null) cell.set({ ...prev, subagents: value.subagents })
      }
    }
    return null
  }

  /**
   * Save where session task checkpoints appear (`inline` or `sidebar`) and refresh cached engine info.
   * @param placement - desired placement.
   * @returns an error message, or null on success.
   */
  async saveTodoPlacement(placement: TinyLoopTodoPlacement): Promise<string | null> {
    const { value, error } = await this.call(() => this.ctx.remote.tinyloopPanels.saveTodoPlacement(placement))
    if (error !== undefined) return error
    if (value !== undefined) {
      for (const [, cell] of this.engineCache) {
        const prev = cell.get()
        if (prev !== null) cell.set({ ...prev, todoPlacement: value.todoPlacement })
      }
    }
    return null
  }
}

/**
 * Git facts of folders, refreshed while mounted.
 * @param desk - redesign data.
 * @param paths - folder paths.
 * @returns facts by path.
 */
export function useFolders(desk: DeskData, paths: readonly string[]): ReadonlyMap<string, TinyLoopFolderInfo> {
  const key = paths.join('\n')
  useEffect(() => {
    const list = key === '' ? [] : key.split('\n')
    void desk.loadFolders(list)
    const timer = setInterval(() => { void desk.loadFolders(list) }, FOLDER_TTL_MS + 500)
    return () => { clearInterval(timer) }
  }, [desk, key])
  return useCell(desk.folders)
}

/** A snapshot source as dsh's client services expose it. */
export interface SnapshotSource<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

/**
 * Read a dsh snapshot source in a component.
 * @param source - the source.
 * @returns its current snapshot.
 */
export function useSource<T>(source: SnapshotSource<T>): T {
  const subscribe = useCallback((listener: () => void) => source.subscribe(listener), [source])
  const read = useCallback(() => source.getSnapshot(), [source])
  return useSyncExternalStore(subscribe, read, read)
}

/** Compare folder paths the way the OS does. */
export function samePath(a: string, b: string): boolean {
  const norm = (path: string) => {
    const trimmed = path.replace(/[\\/]+$/u, '').replaceAll('\\', '/')
    return /Win/u.test(navigator.platform) ? trimmed.toLowerCase() : trimmed
  }
  return norm(a) === norm(b)
}
