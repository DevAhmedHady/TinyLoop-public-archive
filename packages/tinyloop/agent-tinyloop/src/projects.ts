/**
 * Projects (like claude.ai and Claude Desktop): a project is its own item with
 * a name, instructions, files and chats. Its chats may run in any number of
 * folders (Workspaces); the project lists the folders it uses. Projects sit in
 * sidebar folders (categories) or under Pinned. A chat belongs to at most one
 * project. Stored in `<dataDir>/projects.json`.
 *
 * The engine adds a project's instructions and files to the **first user
 * message** of each new chat in it (`preamble`): the frozen request prefix is
 * unchanged and the server's prefix cache still applies.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'

/** A sidebar folder (category) that groups projects. */
export interface ProjectFolder {
  readonly id: string
  readonly name: string
}

/** One project. */
export interface Project {
  readonly id: string
  readonly name: string
  /** Sidebar folder id, or null for projects outside any folder. */
  readonly folderId: string | null
  /** Instructions added to the first message of each new chat. */
  readonly instructions: string
  /** Files added to the first message: absolute, or relative to the project's first folder. */
  readonly files: readonly string[]
  /** Folders (Workspace paths) the project's chats run in; the first is the default. */
  readonly workspaces: readonly string[]
  /** Chats in the project, newest assignment last. */
  readonly sessionIds: readonly string[]
  readonly pinned: boolean
  readonly createdAt: string
}

/** Fields a save may change. */
export type ProjectPatch = Partial<Pick<Project, 'name' | 'folderId' | 'instructions' | 'files' | 'workspaces' | 'pinned'>>

/** The whole store. */
export interface ProjectsState {
  readonly folders: readonly ProjectFolder[]
  readonly projects: readonly Project[]
}

/** One project file as the project page lists it. */
export interface ProjectFileInfo {
  readonly path: string
  readonly exists: boolean
  readonly bytes: number | null
  /** Whether it is added to chats (a text file under the size caps). */
  readonly included: boolean
  readonly reason: string | null
}

/** Caps for what one chat's first message can carry. */
export const MAX_INSTRUCTIONS = 8000
export const MAX_FILES = 20
export const MAX_FILE_BYTES = 24_000
export const MAX_TOTAL_FILE_BYTES = 48_000
const MAX_NAME = 80

export class ProjectError extends Error {}

const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin'
/** Path key: resolved, no trailing separator, case folded where the file system ignores case. */
export function pathKey(path: string): string {
  const resolved = resolve(path).replace(/[\\/]+$/u, '')
  return caseInsensitive ? resolved.toLowerCase() : resolved
}

function looksBinary(buffer: Buffer): boolean {
  return buffer.subarray(0, 8000).includes(0)
}

const newId = (prefix: string): string => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
const strings = (value: unknown): string[] => Array.isArray(value) ? (value as unknown[]).filter((v): v is string => typeof v === 'string') : []
const cleanName = (name: string): string => {
  const clean = name.trim().slice(0, MAX_NAME)
  if (clean === '') throw new ProjectError('name is empty')
  return clean
}

/** Read a stored document, including the first format (one project per folder, keyed by path). */
export function parseProjects(raw: unknown): ProjectsState {
  if (typeof raw !== 'object' || raw === null) return { folders: [], projects: [] }
  const doc = raw as { folders?: unknown; projects?: unknown }
  const folders = (Array.isArray(doc.folders) ? doc.folders as unknown[] : []).flatMap((f): ProjectFolder[] => {
    const v = f as Partial<ProjectFolder> | null
    return typeof v?.id === 'string' && typeof v.name === 'string' ? [{ id: v.id, name: v.name }] : []
  })
  const folderIds = new Set(folders.map(f => f.id))
  const entries: [string | null, unknown][] = Array.isArray(doc.projects)
    ? (doc.projects as unknown[]).map(p => [null, p])
    : typeof doc.projects === 'object' && doc.projects !== null ? Object.entries(doc.projects) : []
  const seen = new Set<string>()
  const projects = entries.flatMap(([legacyPath, value], index): Project[] => {
    if (typeof value !== 'object' || value === null) return []
    const v = value as Record<string, unknown>
    const id = typeof v['id'] === 'string' ? v['id'] : `p-legacy-${index}`
    if (seen.has(id)) return []
    seen.add(id)
    const workspaces = legacyPath === null ? strings(v['workspaces']) : [legacyPath]
    const folderId = typeof v['folderId'] === 'string' && folderIds.has(v['folderId']) ? v['folderId'] : null
    return [{
      id,
      name: typeof v['name'] === 'string' && v['name'].trim() !== '' ? v['name'] : basename(workspaces[0] ?? '') || 'Project',
      folderId,
      instructions: typeof v['instructions'] === 'string' ? v['instructions'] : '',
      files: strings(v['files']),
      workspaces,
      sessionIds: strings(v['sessionIds']),
      pinned: v['pinned'] === true,
      createdAt: typeof v['createdAt'] === 'string' ? v['createdAt'] : new Date(0).toISOString(),
    }]
  })
  return { folders, projects }
}

/** Projects store with atomic writes. */
export class ProjectStore {
  private readonly file: string
  private state: ProjectsState
  private readonly listeners = new Set<() => void>()

  constructor(dataDir: string) {
    this.file = join(dataDir, 'projects.json')
    this.state = this.load()
  }

  private load(): ProjectsState {
    try {
      return existsSync(this.file) ? parseProjects(JSON.parse(readFileSync(this.file, 'utf8'))) : { folders: [], projects: [] }
    } catch {
      return { folders: [], projects: [] }
    }
  }

  private save(next: ProjectsState): void {
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`)
    renameSync(tmp, this.file)
    this.state = next
    for (const listener of this.listeners) listener()
  }

  /** Called after every change. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  all(): ProjectsState {
    return this.state
  }

  get(id: string): Project {
    const project = this.state.projects.find(p => p.id === id)
    if (project === undefined) throw new ProjectError('project not found')
    return project
  }

  /**
   * Create a project.
   * @param name - project name.
   * @param workspace - a first folder for its chats, if any.
   * @returns the new project.
   */
  create(name: string, workspace?: string): Project {
    const project: Project = {
      id: newId('p'),
      name: cleanName(name),
      folderId: null,
      instructions: '',
      files: [],
      workspaces: workspace === undefined || workspace.trim() === '' ? [] : [resolve(workspace)],
      sessionIds: [],
      pinned: false,
      createdAt: new Date().toISOString(),
    }
    this.save({ ...this.state, projects: [...this.state.projects, project] })
    return project
  }

  /**
   * Change a project.
   * @param id - project id.
   * @param patch - fields to change.
   * @returns the saved project.
   */
  update(id: string, patch: ProjectPatch): Project {
    const current = this.get(id)
    const next: Project = { ...current, ...patch, name: patch.name === undefined ? current.name : cleanName(patch.name) }
    if (next.instructions.length > MAX_INSTRUCTIONS) throw new ProjectError(`instructions are longer than ${MAX_INSTRUCTIONS} characters`)
    if (next.folderId !== null && !this.state.folders.some(f => f.id === next.folderId)) throw new ProjectError('folder not found')
    const files = [...new Set(next.files.map(f => f.trim()).filter(f => f !== ''))]
    if (files.length > MAX_FILES) throw new ProjectError(`a project can add at most ${MAX_FILES} files`)
    const workspaces: string[] = []
    for (const w of next.workspaces) {
      if (w.trim() !== '' && !workspaces.some(x => pathKey(x) === pathKey(w))) workspaces.push(resolve(w))
    }
    const saved: Project = { ...next, files, workspaces }
    this.save({ ...this.state, projects: this.state.projects.map(p => p.id === id ? saved : p) })
    return saved
  }

  /** Delete a project; its chats and folders on disk stay. */
  remove(id: string): void {
    this.get(id)
    this.save({ ...this.state, projects: this.state.projects.filter(p => p.id !== id) })
  }

  /**
   * Put a chat in a project (taking it out of any other), or out of all projects.
   * @param sessionId - the chat.
   * @param projectId - target project, or null.
   */
  assign(sessionId: string, projectId: string | null): void {
    if (projectId !== null) this.get(projectId)
    const projects = this.state.projects.map((p) => {
      const without = p.sessionIds.filter(s => s !== sessionId)
      return { ...p, sessionIds: p.id === projectId ? [...without, sessionId] : without }
    })
    this.save({ ...this.state, projects })
  }

  private expected: { projectId: string; workspace: string; until: number } | null = null

  /**
   * Put the next new chat started in a folder (within ten minutes) in a project:
   * the New chat button of a project page calls this before opening the draft.
   * @param projectId - target project.
   * @param workspace - folder the chat will run in.
   */
  expectChat(projectId: string, workspace: string): void {
    this.get(projectId)
    this.expected = { projectId, workspace: pathKey(workspace), until: Date.now() + 10 * 60_000 }
  }

  /**
   * Called on a chat's first turn: a chat in no project joins the expected one
   * when it runs in the expected folder.
   * @returns whether the chat joined a project.
   */
  claimNew(sessionId: string, workdir: string): boolean {
    const expected = this.expected
    if (expected === null || Date.now() > expected.until || this.projectOf(sessionId) !== undefined) return false
    if (pathKey(workdir) !== expected.workspace || !this.state.projects.some(p => p.id === expected.projectId)) return false
    this.expected = null
    this.assign(sessionId, expected.projectId)
    return true
  }

  /** The project a chat belongs to. */
  projectOf(sessionId: string): Project | undefined {
    return this.state.projects.find(p => p.sessionIds.includes(sessionId))
  }

  createFolder(name: string): ProjectFolder {
    const folder = { id: newId('f'), name: cleanName(name) }
    this.save({ ...this.state, folders: [...this.state.folders, folder] })
    return folder
  }

  renameFolder(id: string, name: string): void {
    const clean = cleanName(name)
    if (!this.state.folders.some(f => f.id === id)) throw new ProjectError('folder not found')
    this.save({ ...this.state, folders: this.state.folders.map(f => f.id === id ? { ...f, name: clean } : f) })
  }

  /** Delete a folder; its projects move out of it (nothing else is deleted). */
  deleteFolder(id: string): void {
    const projects = this.state.projects.map(p => p.folderId === id ? { ...p, folderId: null } : p)
    this.save({ folders: this.state.folders.filter(f => f.id !== id), projects })
  }

  /** Move a folder before another one (or to the end). */
  moveFolder(id: string, beforeId: string | null): void {
    const folder = this.state.folders.find(f => f.id === id)
    if (folder === undefined) throw new ProjectError('folder not found')
    const rest = this.state.folders.filter(f => f.id !== id)
    const at = beforeId === null ? -1 : rest.findIndex(f => f.id === beforeId)
    const folders = at < 0 ? [...rest, folder] : [...rest.slice(0, at), folder, ...rest.slice(at)]
    this.save({ ...this.state, folders })
  }

  private resolveFile(project: Project, file: string): string | null {
    if (isAbsolute(file)) return file
    const base = project.workspaces[0]
    return base === undefined ? null : resolve(base, file)
  }

  /** The project's files with their size and whether chats get them. */
  fileInfo(id: string): ProjectFileInfo[] {
    const project = this.get(id)
    let total = 0
    return project.files.map((file): ProjectFileInfo => {
      const abs = this.resolveFile(project, file)
      if (abs === null) return { path: file, exists: false, bytes: null, included: false, reason: 'add a folder or use a full path' }
      try {
        const stat = statSync(abs)
        if (!stat.isFile()) return { path: file, exists: true, bytes: null, included: false, reason: 'not a file' }
        if (stat.size > MAX_FILE_BYTES) return { path: file, exists: true, bytes: stat.size, included: false, reason: `over ${MAX_FILE_BYTES / 1000} KB` }
        if (total + stat.size > MAX_TOTAL_FILE_BYTES) {
          return { path: file, exists: true, bytes: stat.size, included: false, reason: `files over ${MAX_TOTAL_FILE_BYTES / 1000} KB in total` }
        }
        if (looksBinary(readFileSync(abs))) return { path: file, exists: true, bytes: stat.size, included: false, reason: 'binary file' }
        total += stat.size
        return { path: file, exists: true, bytes: stat.size, included: true, reason: null }
      } catch {
        return { path: file, exists: false, bytes: null, included: false, reason: 'not found' }
      }
    })
  }

  /**
   * Text added before the first user message of a chat in a project: its
   * instructions, then its files. Empty when the chat is in no project or the
   * project has neither.
   */
  preamble(sessionId: string): string {
    const project = this.projectOf(sessionId)
    if (project === undefined) return ''
    const parts: string[] = []
    if (project.instructions.trim() !== '') {
      parts.push(`<project name="${project.name.replace(/"/gu, "'")}">\n${project.instructions.trim()}\n</project>`)
    }
    for (const info of this.fileInfo(project.id)) {
      const abs = info.included ? this.resolveFile(project, info.path) : null
      if (abs === null) continue
      const text = readFileSync(abs, 'utf8').replace(/\r\n/gu, '\n')
      parts.push(`<project_file path="${info.path.split('\\').join('/')}">\n${text.replace(/\n$/u, '')}\n</project_file>`)
    }
    return parts.length === 0 ? '' : `${parts.join('\n\n')}\n\n`
  }
}
