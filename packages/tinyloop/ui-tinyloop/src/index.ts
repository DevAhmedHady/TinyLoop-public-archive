/**
 * Host half of the TinyLoop panels: the `tinyloopPanels` Remote namespace over
 * `ctx.tinyloop` (agent-tinyloop's hub). Everything here reads; the two
 * actions are a revert of files the session's own tool calls wrote and a stop
 * of a plan run, both asked for by the user in the app. Model servers are only
 * ever read with GET requests on their status endpoints.
 * @module @deepseek-ai/dsh-client-ui-tinyloop
 */

import type { Context } from '@deepseek-ai/cordis'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-agent-tinyloop'
import type {} from '@deepseek-ai/dsh-api-remote-access'
import type {
  TinyLoopLocalServer, TinyLoopOverview, TinyLoopProjectFile, TinyLoopProjectFolder, TinyLoopProjectPatch, TinyLoopProjects,
  TinyLoopProject, TinyLoopRequest, TinyLoopServerStatus, TinyLoopSession, TinyLoopWorkHours, TinyLoopCompactResult, TinyLoopSkipKind,
  TinyLoopEngineInfo, TinyLoopChatMode, TinyLoopFolderInfo, TinyLoopLiveShell,
  TinyLoopPlanCheck, TinyLoopPlanFile, TinyLoopRouteInfo, TinyLoopRouteTest, TinyLoopTodoPlacement,
} from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'tinyloop/unavailable': { readonly reason: string }
  }
}

/** Other local servers the Models settings check, besides the configured routes. */
const LOCAL_SERVERS: readonly { id: string; name: string; baseUrl: string }[] = [
  { id: 'ollama', name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1' },
  { id: 'lmstudio', name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1' },
]

/** Remote face of the TinyLoop hub. */
export class TinyLoopPanelsService extends TypertRemoteService {
  static inject = ['tinyloop', 'typert']

  /** @param ctx - Host context with `ctx.tinyloop`. */
  constructor(ctx: Context) {
    super(ctx, 'tinyloopPanels', { namespace: 'tinyloopPanels' })
  }

  /**
   * The sidebar server card and the plan list.
   * @returns server status, plan runs and a change counter.
   */
  @Remote
  async overview(): Promise<TinyLoopOverview> {
    const hub = this.ctx.tinyloop
    let server: TinyLoopServerStatus | null = null
    try {
      server = await hub.serverStatus()
    } catch (error) {
      this.ctx.logger.debug(`tinyloop: server status failed: ${String(error)}`)
    }
    return {
      server,
      plans: hub.plans(),
      revision: hub.revision(),
      startTokens: hub.startTokens(),
      prefix: hub.prefix,
      version: hub.version,
    }
  }

  /**
   * Panel data of one session.
   * @param sessionId - Session identity.
   * @returns working folder, stats and changed files.
   */
  @Remote
  async session(sessionId: string): Promise<TinyLoopSession> {
    return this.guard(() => this.ctx.tinyloop.session(sessionId))
  }

  /**
   * Compact a session's context now (the usage ring's action): before the next
   * step of a running turn, or at once for an idle session.
   * @param sessionId - Session identity.
   * @returns what happened, as a line for the user.
   */
  @Remote
  async compact(sessionId: string): Promise<TinyLoopCompactResult> {
    return this.guard(() => this.ctx.tinyloop.requestCompact(sessionId))
  }

  /**
   * Start a sub-session from a chat: a new TinyLoop chat in the same workspace, started with the brief.
   * @param sessionId - the parent chat.
   * @param title - short title.
   * @param task - self-contained brief.
   * @returns the new session id.
   */
  @Remote
  async startSubSession(sessionId: string, title: string, task: string): Promise<string> {
    return this.guard(() => this.ctx.tinyloop.startSubSession(sessionId, title, task))
  }

  /**
   * Skip a tool call from its row: cancel a running one, mark an orphaned one, or tell the agent to move past a failed one.
   * @param sessionId - Session identity.
   * @param callId - the tool call.
   * @param kind - running, orphaned or failed.
   * @param what - the command or call, for the failed-call message.
   * @returns what happened, as a line for the user.
   */
  @Remote
  async skipCall(sessionId: string, callId: string, kind: TinyLoopSkipKind, what: string): Promise<TinyLoopCompactResult> {
    return this.guard(async () => ({ ...await this.ctx.tinyloop.skipCall(sessionId, callId, kind, what), queued: false }))
  }

  /**
   * The session's model requests, oldest first.
   * @param sessionId - Session identity.
   * @returns one record per request.
   */
  @Remote
  async requests(sessionId: string): Promise<TinyLoopRequest[]> {
    return this.guard(() => Promise.resolve(this.ctx.tinyloop.requests(sessionId)))
  }

  /**
   * The exact JSON body of one request, when it was kept.
   * @param sessionId - Session identity.
   * @param seq - request number, from 1.
   * @returns the body text, or null.
   */
  @Remote
  async requestBody(sessionId: string, seq: number): Promise<string | null> {
    return this.guard(() => Promise.resolve(this.ctx.tinyloop.requestBody(sessionId, seq)))
  }

  /**
   * Diff of one file the session changed, against HEAD.
   * @param sessionId - Session identity.
   * @param path - path relative to the working folder.
   * @returns unified diff text.
   */
  @Remote
  async diff(sessionId: string, path: string): Promise<string> {
    return this.guard(() => this.ctx.tinyloop.diff(sessionId, path))
  }

  /**
   * Put back files the session's tool calls wrote (git checkout for tracked files, delete for new ones).
   * @param sessionId - Session identity.
   * @param paths - paths relative to the working folder; only paths the session wrote are touched.
   * @returns the paths reverted.
   */
  @Remote
  async revert(sessionId: string, paths: string[]): Promise<string[]> {
    return this.guard(() => this.ctx.tinyloop.revert(sessionId, paths))
  }

  /**
   * Stop a plan run now, or after the step it is on.
   * @param id - plan run id.
   * @param afterStep - wait for the current step to finish.
   * @returns whether the run was still going.
   */
  @Remote
  stopPlan(id: string, afterStep: boolean): Promise<boolean> {
    return Promise.resolve(this.ctx.tinyloop.stopPlan(id, afterStep))
  }

  /**
   * Other local model servers that answer on their usual ports (read-only GET of /v1/models).
   * @returns one entry per known server.
   */
  @Remote
  async localServers(): Promise<TinyLoopLocalServer[]> {
    return Promise.all(LOCAL_SERVERS.map(async (server): Promise<TinyLoopLocalServer> => {
      try {
        const response = await fetch(`${server.baseUrl}/models`, { signal: AbortSignal.timeout(1500) })
        if (!response.ok) return { ...server, online: false, models: null }
        const body = await response.json() as { data?: unknown }
        return { ...server, online: true, models: Array.isArray(body.data) ? body.data.length : null }
      } catch {
        return { ...server, online: false, models: null }
      }
    }))
  }

  /**
   * Sidebar folders and every project.
   * @returns the projects store.
   */
  @Remote
  async projects(): Promise<TinyLoopProjects> {
    return this.guard(() => Promise.resolve(this.ctx.tinyloop.projects.all()))
  }

  /**
   * Create a project.
   * @param name - project name.
   * @param workspace - a first folder for its chats, or '' for none.
   * @returns the new project.
   */
  @Remote
  async createProject(name: string, workspace: string): Promise<TinyLoopProject> {
    return this.guard(() => Promise.resolve(this.ctx.tinyloop.projects.create(name, workspace)))
  }

  /**
   * Change a project's name, folder, instructions, files, folders on disk or pin.
   * @param id - project id.
   * @param patch - fields to change.
   * @returns the saved project.
   */
  @Remote
  async saveProject(id: string, patch: TinyLoopProjectPatch): Promise<TinyLoopProject> {
    return this.guard(() => Promise.resolve(this.ctx.tinyloop.projects.update(id, patch)))
  }

  /**
   * Delete a project; its chats and folders on disk stay.
   * @param id - project id.
   */
  @Remote
  async deleteProject(id: string): Promise<void> {
    return this.guard(() => {
      this.ctx.tinyloop.projects.remove(id)
      return Promise.resolve()
    })
  }

  /**
   * Put a chat in a project, or out of every project.
   * @param sessionId - the chat.
   * @param projectId - target project, or null.
   */
  @Remote
  async assignChat(sessionId: string, projectId: string | null): Promise<void> {
    return this.guard(() => {
      this.ctx.tinyloop.projects.assign(sessionId, projectId)
      return Promise.resolve()
    })
  }

  /**
   * Put the next new chat started in a folder in a project.
   * @param projectId - target project.
   * @param workspace - folder the chat will run in.
   */
  @Remote
  async expectChat(projectId: string, workspace: string): Promise<void> {
    return this.guard(() => {
      this.ctx.tinyloop.projects.expectChat(projectId, workspace)
      return Promise.resolve()
    })
  }

  /**
   * The project's files, their size and whether chats get them.
   * @param id - project id.
   * @returns one entry per file.
   */
  @Remote
  async projectFiles(id: string): Promise<TinyLoopProjectFile[]> {
    return this.guard(() => Promise.resolve(this.ctx.tinyloop.projects.fileInfo(id)))
  }

  /**
   * Per-day active working hours across all sessions in a project.
   * @param id - project id.
   * @returns working hours report, newest day first.
   */
  @Remote
  async projectWorkHours(id: string): Promise<TinyLoopWorkHours> {
    return this.guard(() => Promise.resolve(this.ctx.tinyloop.projectWorkHours(id)))
  }

  /**
   * Add a sidebar folder.
   * @param name - folder name.
   * @returns the new folder.
   */
  @Remote
  async createFolder(name: string): Promise<TinyLoopProjectFolder> {
    return this.guard(() => Promise.resolve(this.ctx.tinyloop.projects.createFolder(name)))
  }

  /**
   * Rename a sidebar folder.
   * @param id - folder id.
   * @param name - new name.
   */
  @Remote
  async renameFolder(id: string, name: string): Promise<void> {
    return this.guard(() => {
      this.ctx.tinyloop.projects.renameFolder(id, name)
      return Promise.resolve()
    })
  }

  /**
   * Delete a sidebar folder; its projects stay, outside any folder.
   * @param id - folder id.
   */
  @Remote
  async deleteFolder(id: string): Promise<void> {
    return this.guard(() => {
      this.ctx.tinyloop.projects.deleteFolder(id)
      return Promise.resolve()
    })
  }

  /**
   * Move a sidebar folder before another one, or to the end.
   * @param id - folder id.
   * @param beforeId - folder to go before, or null for the end.
   */
  @Remote
  async moveFolder(id: string, beforeId: string | null): Promise<void> {
    return this.guard(() => {
      this.ctx.tinyloop.projects.moveFolder(id, beforeId)
      return Promise.resolve()
    })
  }

  // ---- Chat Redesign controls ----

  /**
   * Branch, changed-file count and AGENTS.md presence of Workspace folders.
   * @param paths - folder paths.
   * @returns one entry per path.
   */
  @Remote
  async folderInfo(paths: string[]): Promise<TinyLoopFolderInfo[]> {
    return this.guard(() => this.ctx.tinyloop.desk.folderInfo(paths))
  }

  /**
   * Open a folder in VS Code, a terminal or the file manager.
   * @param app - which application.
   * @param path - the folder.
   */
  @Remote
  async openFolder(app: 'code' | 'terminal' | 'files', path: string): Promise<void> {
    return this.guard(() => this.ctx.tinyloop.desk.openFolder(app, path))
  }

  /**
   * Check a plan file without running it.
   * @param file - plan file path.
   * @returns name, step count and issues.
   */
  @Remote
  async checkPlan(file: string): Promise<TinyLoopPlanCheck> {
    return this.guard(() => Promise.resolve(this.ctx.tinyloop.desk.checkPlan(file)))
  }

  /**
   * Plan files in the usual places of the given folders.
   * @param folders - Workspace folders.
   * @returns files, newest first.
   */
  @Remote
  async findPlans(folders: string[]): Promise<TinyLoopPlanFile[]> {
    return this.guard(() => Promise.resolve(this.ctx.tinyloop.desk.findPlans(folders)))
  }

  /**
   * Output so far of the shell call a session is running.
   * @param sessionId - Session identity.
   * @returns the call's output, or null.
   */
  @Remote
  liveShell(sessionId: string): Promise<TinyLoopLiveShell | null> {
    return Promise.resolve(this.ctx.tinyloop.desk.liveShell(sessionId))
  }

  /**
   * Endpoint and key presence of a provider route (the key never leaves the Host).
   * @param provider - route id.
   * @returns route facts.
   */
  @Remote
  async routeInfo(provider: string): Promise<TinyLoopRouteInfo> {
    return this.guard(() => this.ctx.tinyloop.desk.routeInfo(provider))
  }

  /**
   * Test a route with one GET of its `/models`.
   * @param provider - route id.
   * @returns status, model count and time.
   */
  @Remote
  async testRoute(provider: string): Promise<TinyLoopRouteTest> {
    return this.guard(() => this.ctx.tinyloop.desk.testRoute(provider))
  }

  /**
   * Engine facts for a folder: tools, limits, policy, thinking, versions.
   * @param workdir - folder, or null for the defaults.
   * @param local - whether the chat's server is local.
   * @returns the facts.
   */
  @Remote
  async engineInfo(workdir: string | null, local: boolean): Promise<TinyLoopEngineInfo> {
    return this.guard(() => Promise.resolve(this.ctx.tinyloop.desk.engineInfo(workdir, local)))
  }

  /**
   * Save user overrides for blocked shell commands and return updated engine facts.
   * @param disabled - built-in rule names disabled by the user.
   * @param extra - extra regex or command patterns to block.
   * @returns refreshed engine facts.
   */
  @Remote
  async saveBlockedPolicy(disabled: string[], extra: string[]): Promise<TinyLoopEngineInfo> {
    return this.guard(() => {
      this.ctx.tinyloop.desk.savePolicy({ disabled, extra })
      return Promise.resolve(this.ctx.tinyloop.desk.engineInfo(null, true))
    })
  }

  /**
   * Toggle thinking (`on` or `off`) for TinyLoop chats and return updated engine facts.
   * @param thinking - desired thinking state.
   * @returns refreshed engine facts.
   */
  @Remote
  async saveThinking(thinking: 'on' | 'off'): Promise<TinyLoopEngineInfo> {
    return this.guard(() => {
      this.ctx.tinyloop.desk.saveThinking(thinking)
      return Promise.resolve(this.ctx.tinyloop.desk.engineInfo(null, true))
    })
  }

  /**
   * Switch chat mode (`agent`, `plan`, or `ask`) and return updated engine facts.
   * @param mode - desired mode.
   * @returns refreshed engine facts.
   */
  @Remote
  async saveMode(mode: TinyLoopChatMode): Promise<TinyLoopEngineInfo> {
    return this.guard(() => {
      this.ctx.tinyloop.desk.saveMode(mode)
      return Promise.resolve(this.ctx.tinyloop.desk.engineInfo(null, true))
    })
  }

  /**
   * Toggle optional sub-agent delegation and return updated engine facts.
   * @param enabled - true to enable sub-agents, false to disable.
   * @returns refreshed engine facts.
   */
  @Remote
  async saveSubagents(enabled: boolean): Promise<TinyLoopEngineInfo> {
    return this.guard(() => {
      this.ctx.tinyloop.desk.saveSubagents(enabled)
      return Promise.resolve(this.ctx.tinyloop.desk.engineInfo(null, true))
    })
  }

  /**
   * Save where session task checkpoints appear (`inline` or `sidebar`).
   * @param placement - desired placement.
   * @returns refreshed engine facts.
   */
  @Remote
  async saveTodoPlacement(placement: TinyLoopTodoPlacement): Promise<TinyLoopEngineInfo> {
    return this.guard(() => {
      this.ctx.tinyloop.desk.saveTodoPlacement(placement)
      return Promise.resolve(this.ctx.tinyloop.desk.engineInfo(null, true))
    })
  }

  private async guard<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work()
    } catch (error) {
      throw new RemoteError('tinyloop/unavailable', error instanceof Error ? error.message : String(error), {
        reason: error instanceof Error ? error.message : String(error),
      })
    }
  }
}

export default TinyLoopPanelsService
