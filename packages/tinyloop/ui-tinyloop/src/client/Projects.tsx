/**
 * Projects screen (like claude.ai and Claude Desktop): a project is its own
 * item with a name, instructions, files and chats; its chats may run in any of
 * the folders on disk it lists. Sidebar folders (categories) group projects,
 * and pinned projects lead. Instructions and files are added to the first
 * message of each new TinyLoop chat in the project (Host: agent-tinyloop
 * `projects.ts`).
 */

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type DragEvent, type ReactNode, type SyntheticEvent } from 'react'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { TinyLoopProject, TinyLoopProjectFile, TinyLoopProjectFolder, TinyLoopWorkHours } from '../types.ts'
import { useCell, type Panels } from './data.ts'
import { decimalHours, tildePath, workDuration } from './format.ts'
import css from './tl.module.css'

/** What the page reads of a Workspace row (ctx.workspaces.list). */
export interface WorkspaceRow {
  readonly workspaceId: string
  readonly path: string
  readonly title: string
  readonly sessionIds: readonly string[]
}

/** What the page reads of the Workspace registry snapshot. */
export interface WorkspaceListSnapshot {
  readonly items: readonly WorkspaceRow[]
  readonly archivedSessionIds: readonly string[]
  readonly pinnedSessionIds: readonly string[]
}

/** What the page reads of a Session list row (ctx.sessions.list). */
export interface SessionRow {
  readonly displayTitle: string
  readonly updatedAt: number
  readonly blank: boolean
  readonly running: boolean
  readonly origin?: string
  readonly retainedBy?: { readonly mainView?: number }
}

/** A snapshot source as dsh's client services expose it. */
export interface Source<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

/** Registration share. */
export interface ProjectsInjected {
  panels: Panels
  workspaces: Source<WorkspaceListSnapshot>
  sessions: Source<{ readonly byId: Readonly<Record<string, SessionRow>> }>
  openSession: (sessionId: string) => void
  /**
   * Start a chat in a folder and put it in the project.
   * @returns the error message, or null when it worked.
   */
  newChat: (workspaceId: string, projectId: string) => Promise<string | null>
  /**
   * Register a folder on disk as a Workspace.
   * @returns its canonical path, or an error message.
   */
  addFolder: (path: string) => Promise<{ readonly path: string } | { readonly error: string }>
}

type PageProps = PropsRuntime<'main'> & InjectFace<ProjectsInjected>

const DRAG_TYPE = 'application/x-tinyloop-project'
const CHAT_DRAG_TYPE = 'application/x-tinyloop-chat'
const NO_FOLDER = ''

/**
 * Sidebar glyph of the Projects panel.
 * @param props - requested size.
 * @returns the icon.
 */
export function ProjectsIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <FolderGlyph size={size} />
}

function FolderGlyph({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
      <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
      <path d="M3.5 11h17" />
    </svg>
  )
}

function useSource<T>(source: Source<T>): T {
  const subscribe = useCallback((listener: () => void) => source.subscribe(listener), [source])
  const read = useCallback(() => source.getSnapshot(), [source])
  return useSyncExternalStore(subscribe, read, read)
}

function ago(ms: number, now: number): string {
  const s = Math.max(0, (now - ms) / 1000)
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)} min`
  if (s < 86400) return `${Math.floor(s / 3600)} h`
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} d`
  return new Date(ms).toLocaleDateString()
}

function bytes(n: number | null): string {
  if (n === null) return '–'
  return n < 1000 ? `${n} B` : `${(n / 1000).toFixed(1)} KB`
}

const caseInsensitive = typeof navigator !== 'undefined' && /Win|Mac/u.test(navigator.platform)
/** Comparable form of a folder path. */
export function pathKey(path: string): string {
  const trimmed = path.replace(/[\\/]+$/u, '')
  return caseInsensitive ? trimmed.toLowerCase() : trimmed
}
const baseName = (path: string): string => path.replace(/[\\/]+$/u, '').split(/[\\/]/u).at(-1) ?? path

/** A chat of a project as the page lists it. */
interface ChatView {
  readonly id: string
  readonly session: SessionRow
  /** Folder the chat runs in, when it is registered. */
  readonly folder: WorkspaceRow | undefined
}

/** One project as the page lists it. */
interface ProjectView {
  readonly project: TinyLoopProject
  readonly chats: readonly ChatView[]
  /** The project's folders on disk, with their Workspace row when registered. */
  readonly folders: readonly { readonly path: string; readonly row: WorkspaceRow | undefined }[]
  readonly lastActive: number
}

/**
 * The Projects main panel.
 * @param props - data sources and navigation.
 * @returns the page.
 */
export function ProjectsPage({ panels, workspaces, sessions, openSession, newChat, addFolder }: PageProps) {
  const store = useCell(panels.projects)
  const selectedId = useCell(panels.selectedProject)
  const list = useSource(workspaces)
  const byId = useSource(sessions).byId
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState<'folder' | 'project' | null>(null)
  const [draft, setDraft] = useState('')
  const [draftFolder, setDraftFolder] = useState('')
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const now = Date.now()

  useEffect(() => { void panels.loadProjects() }, [panels])

  const views = useMemo((): ProjectView[] => {
    const archived = new Set(list.archivedSessionIds)
    const rowOfSession = new Map<string, WorkspaceRow>()
    for (const row of list.items) for (const id of row.sessionIds) rowOfSession.set(id, row)
    const rowOfPath = new Map(list.items.map(row => [pathKey(row.path), row]))
    return (store?.projects ?? []).map((project) => {
      const chats = project.sessionIds.flatMap((id): ChatView[] => {
        const session = byId[id]
        if (session === undefined || archived.has(id)) return []
        return [{ id, session, folder: rowOfSession.get(id) }]
      }).sort((a, b) => b.session.updatedAt - a.session.updatedAt)
      return {
        project,
        chats,
        folders: project.workspaces.map(path => ({ path, row: rowOfPath.get(pathKey(path)) })),
        lastActive: chats.reduce((m, c) => Math.max(m, c.session.updatedAt), 0),
      }
    })
  }, [store, list, byId])

  const folders = store?.folders ?? []
  const selected = views.find(v => v.project.id === selectedId) ?? views[0]
  const report = setError
  const toggleFolder = useCallback((id: string) => {
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const dropProps = (folderId: string | null) => ({
    onDragOver: (event: DragEvent) => {
      const hasProject = event.dataTransfer.types.includes(DRAG_TYPE)
      const hasChat = event.dataTransfer.types.includes(CHAT_DRAG_TYPE)
      if (!hasProject && !hasChat) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'
      setDropTarget(folderId ?? NO_FOLDER)
    },
    onDragLeave: () => { setDropTarget(null) },
    onDrop: (event: DragEvent) => {
      event.preventDefault()
      setDropTarget(null)
      const projectId = event.dataTransfer.getData(DRAG_TYPE)
      if (projectId !== '') {
        void panels.saveProject(projectId, { folderId }).then(report)
        return
      }
      const chatId = event.dataTransfer.getData(CHAT_DRAG_TYPE)
      if (chatId === '') return
      if (folderId === null) {
        void panels.assignChat(chatId, null).then(report)
        return
      }
      const target = views.find(v => v.project.folderId === folderId)?.project
      if (target !== undefined) {
        void panels.assignChat(chatId, target.id).then(report)
        return
      }
      const folder = folders.find(f => f.id === folderId)
      if (folder === undefined) return
      void panels.createProject(folder.name, '').then((err) => {
        if (err !== null) { report(err); return }
        const created = panels.projects.get()?.projects.at(-1)
        if (created === undefined) return
        void panels.saveProject(created.id, { folderId }).then(report)
        void panels.assignChat(chatId, created.id).then(report)
      })
    },
    'data-drop': dropTarget === (folderId ?? NO_FOLDER) ? '' : undefined,
  })

  const projectItem = (view: ProjectView) => (
    <button
      key={view.project.id}
      type="button"
      className={css.planItem}
      data-on={view === selected ? '' : undefined}
      data-drop={dropTarget === `project:${view.project.id}` ? '' : undefined}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(DRAG_TYPE, view.project.id)
        event.dataTransfer.effectAllowed = 'move'
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(CHAT_DRAG_TYPE)) return
        event.preventDefault()
        event.stopPropagation()
        event.dataTransfer.dropEffect = 'move'
        setDropTarget(`project:${view.project.id}`)
      }}
      onDragLeave={() => { setDropTarget(current => current === `project:${view.project.id}` ? null : current) }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes(CHAT_DRAG_TYPE)) return
        event.preventDefault()
        event.stopPropagation()
        setDropTarget(null)
        const chatId = event.dataTransfer.getData(CHAT_DRAG_TYPE)
        if (chatId !== '') void panels.assignChat(chatId, view.project.id).then(report)
      }}
      onClick={() => { panels.selectedProject.set(view.project.id) }}
    >
      <span className={css.planName}>
        {view.project.pinned && <Pin />}
        <span className={css.ellipsis}>{view.project.name}</span>
        {view.project.instructions.trim() !== '' && <span className={css.badge} title="Has instructions">i</span>}
      </span>
      <span className={css.planMeta}>
        {view.chats.length} {view.chats.length === 1 ? 'chat' : 'chats'}
        {view.lastActive > 0 ? ` · ${ago(view.lastActive, now)}` : ''}
      </span>
    </button>
  )

  // A pinned project shows once, under Pinned (as starred items do in Claude Desktop).
  const pinned = views.filter(v => v.project.pinned)
  const inFolder = (id: string | null) => views.filter(v => !v.project.pinned && (id !== null
    ? v.project.folderId === id
    : v.project.folderId === null || folders.every(f => f.id !== v.project.folderId)))

  const submitDraft = async (event: SyntheticEvent) => {
    event.preventDefault()
    const value = draft.trim()
    if (value === '') { setAdding(null); return }
    const message = adding === 'folder' ? await panels.createFolder(value) : await panels.createProject(value, draftFolder)
    report(message)
    if (message === null) {
      setAdding(null)
      setDraft('')
    }
  }
  const startAdding = (kind: 'folder' | 'project') => {
    setAdding(kind)
    setDraft('')
    setDraftFolder('')
  }

  return (
    <div className={css.plans}>
      <div className={css.plansLayout}>
        <div className={css.plansList}>
          <div className={css.projectsHead}>
            <span className={css.planTitle}>Projects</span>
            <span className={css.grow} />
            <button type="button" className={css.iconButton} title="New folder" aria-label="New folder" onClick={() => { startAdding('folder') }}>
              <FolderGlyph size={16} />
            </button>
            <button type="button" className={css.iconButton} title="New project" aria-label="New project" onClick={() => { startAdding('project') }}>＋</button>
          </div>
          {adding !== null && (
            <form className={css.newForm} onSubmit={(event) => { void submitDraft(event) }}>
              <input
                className={css.input}
                autoFocus
                value={draft}
                placeholder={adding === 'folder' ? 'Folder name' : 'Project name'}
                onChange={(event) => { setDraft(event.target.value) }}
                onKeyDown={(event) => { if (event.key === 'Escape') setAdding(null) }}
              />
              {adding === 'project' && (
                <select className={css.select} value={draftFolder} onChange={(event) => { setDraftFolder(event.target.value) }} aria-label="First folder">
                  <option value="">No folder on disk yet</option>
                  {list.items.map(row => <option key={row.workspaceId} value={row.path}>{row.title}</option>)}
                </select>
              )}
              <button type="submit" className={`${css.button} ${css.buttonAccent}`}>Create</button>
            </form>
          )}
          {error !== null && <div className={css.warn}><span>⚠</span><span>{error}</span></div>}

          {pinned.length > 0 && (
            <>
              <div className={css.section}>Pinned</div>
              {pinned.map(projectItem)}
            </>
          )}

          {folders.map((folder, index) => {
            const members = inFolder(folder.id)
            const open = !collapsed.has(folder.id)
            return (
              <div key={folder.id} className={css.folder} {...dropProps(folder.id)}>
                <FolderHeader
                  folder={folder}
                  previousId={folders[index - 1]?.id ?? null}
                  count={members.length}
                  open={open}
                  panels={panels}
                  report={report}
                  onToggle={toggleFolder}
                />
                {open && (members.length === 0
                  ? <div className={css.note} style={{ padding: '2px 14px 6px' }}>Drag projects here.</div>
                  : members.map(projectItem))}
              </div>
            )
          })}

          <div className={css.folder} {...dropProps(null)}>
            <div className={css.section}>{folders.length > 0 ? 'Not in a folder' : 'All projects'}</div>
            {inFolder(null).map(projectItem)}
            {views.length === 0 && <div className={css.note}>No projects yet. Create one with ＋.</div>}
          </div>
        </div>

        {selected === undefined
          ? (
            <div className={css.empty}>
              A project keeps instructions, files and chats together. Its chats can run in any of its folders on disk.
            </div>
          )
          : (
            <ProjectDetail
              key={selected.project.id}
              view={selected}
              folders={folders}
              registered={list.items}
              panels={panels}
              now={now}
              openSession={openSession}
              newChat={newChat}
              addFolder={addFolder}
              report={report}
            />
          )}
      </div>
    </div>
  )
}

/** Props of a folder header. */
interface FolderHeaderProps {
  folder: TinyLoopProjectFolder
  /** Folder above this one, for Move up. */
  previousId: string | null
  count: number
  open: boolean
  panels: Panels
  report: (message: string | null) => void
  onToggle: (id: string) => void
}

function FolderHeader({ folder, previousId, count, open, panels, report, onToggle }: FolderHeaderProps) {
  const { id, name } = folder
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(name)
  if (editing) {
    const submit = (event: SyntheticEvent) => {
      event.preventDefault()
      setEditing(false)
      if (value.trim() !== name) void panels.renameFolder(id, value).then(report)
    }
    return (
      <form className={css.inlineForm} onSubmit={submit}>
        <input className={css.input} autoFocus value={value} onChange={(event) => { setValue(event.target.value) }}
          onKeyDown={(event) => { if (event.key === 'Escape') setEditing(false) }} onBlur={() => { setEditing(false) }} />
      </form>
    )
  }
  return (
    <div className={css.folderHead}>
      <button type="button" className={css.folderToggle} onClick={() => { onToggle(id) }} aria-expanded={open}>
        <span className={css.chevron} data-open={open ? '' : undefined}>›</span>
        <span className={css.ellipsis}>{name}</span>
        <span className={css.dim}>{count}</span>
      </button>
      <span className={css.folderActions}>
        {previousId !== null && (
          <button type="button" className={css.iconButton} title="Move up" aria-label={`Move ${name} up`}
            onClick={() => { void panels.moveFolder(id, previousId).then(report) }}>↑</button>
        )}
        <button type="button" className={css.iconButton} title="Rename" aria-label={`Rename ${name}`} onClick={() => { setValue(name); setEditing(true) }}>✎</button>
        <button type="button" className={css.iconButton} title="Delete folder (its projects stay)" aria-label={`Delete ${name}`}
          onClick={() => { void panels.deleteFolder(id).then(report) }}>×</button>
      </span>
    </div>
  )
}

/** Props of the project detail. */
interface ProjectDetailProps {
  view: ProjectView
  folders: readonly TinyLoopProjectFolder[]
  /** Every registered Workspace, for adding folders and starting chats. */
  registered: readonly WorkspaceRow[]
  panels: Panels
  now: number
  openSession: ProjectsInjected['openSession']
  newChat: ProjectsInjected['newChat']
  addFolder: ProjectsInjected['addFolder']
  report: (message: string | null) => void
}

function ProjectDetail({ view, folders, registered, panels, now, openSession, newChat, addFolder, report }: ProjectDetailProps) {
  const { project } = view
  const [name, setName] = useState(project.name)
  const [renaming, setRenaming] = useState(false)
  const [instructions, setInstructions] = useState(project.instructions)
  const [files, setFiles] = useState<readonly TinyLoopProjectFile[]>([])
  const [workHours, setWorkHours] = useState<TinyLoopWorkHours | null>(null)
  const [fileDraft, setFileDraft] = useState('')
  const [folderDraft, setFolderDraft] = useState('')
  const [chatFolder, setChatFolder] = useState('')
  const [saved, setSaved] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const dirty = instructions !== project.instructions

  useEffect(() => { setInstructions(project.instructions) }, [project.instructions])
  useEffect(() => { setName(project.name) }, [project.name])
  const filesKey = `${project.files.join('\n')}|${project.workspaces[0] ?? ''}`
  const sessionsKey = project.sessionIds.join(',')
  const revision = useCell(panels.overview)?.revision ?? 0
  useEffect(() => {
    let live = true
    void panels.projectFiles(project.id).then((info) => { if (live) setFiles(info) })
    return () => { live = false }
  }, [panels, project.id, filesKey])
  useEffect(() => {
    let live = true
    void panels.projectWorkHours(project.id).then((report) => { if (live) setWorkHours(report) })
    return () => { live = false }
  }, [panels, project.id, sessionsKey, revision])

  const save = async (patch: Parameters<Panels['saveProject']>[1]) => {
    const message = await panels.saveProject(project.id, patch)
    report(message)
    return message === null
  }
  const linked = new Set(project.workspaces.map(pathKey))
  const unlinked = registered.filter(row => !linked.has(pathKey(row.path)))
  const startFolders = view.folders.flatMap(f => f.row === undefined ? [] : [f.row])
  const chatIn = startFolders.find(row => row.workspaceId === chatFolder) ?? startFolders[0]
  const included = files.filter(f => f.included)

  const addFolderDraft = async (event: SyntheticEvent) => {
    event.preventDefault()
    const value = folderDraft.trim()
    if (value === '') return
    const known = registered.find(row => pathKey(row.path) === pathKey(value))
    let path = known?.path
    if (path === undefined) {
      const added = await addFolder(value)
      if ('error' in added) { report(added.error); return }
      path = added.path
    }
    if (await save({ workspaces: [...project.workspaces, path] })) setFolderDraft('')
  }

  return (
    <div>
      <div className={css.planHead}>
        <div className={css.grow}>
          {renaming
            ? (
              <form className={css.inlineForm} onSubmit={(event) => {
                event.preventDefault()
                setRenaming(false)
                if (name.trim() !== project.name) void save({ name })
              }}>
                <input className={css.input} autoFocus value={name} onChange={(event) => { setName(event.target.value) }}
                  onKeyDown={(event) => { if (event.key === 'Escape') { setName(project.name); setRenaming(false) } }} />
              </form>
            )
            : (
              <button type="button" className={`${css.planTitle} ${css.ellipsis} ${css.titleButton}`} title="Rename" onClick={() => { setRenaming(true) }}>
                {project.name}
              </button>
            )}
          <div className={css.planSub}>
            {view.chats.length} {view.chats.length === 1 ? 'chat' : 'chats'} · {view.folders.length} {view.folders.length === 1 ? 'folder' : 'folders'}
          </div>
        </div>
        <label className={css.selectLabel}>
          <span className={css.dim}>In</span>
          <select className={css.select} value={project.folderId ?? ''} onChange={(event) => { void save({ folderId: event.target.value === '' ? null : event.target.value }) }}>
            <option value="">No folder</option>
            {folders.map(folder => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
          </select>
        </label>
        <button type="button" className={css.button} onClick={() => { void save({ pinned: !project.pinned }) }}>{project.pinned ? 'Unpin' : 'Pin'}</button>
        <button
          type="button"
          className={css.button}
          onClick={() => {
            if (!confirmDelete) { setConfirmDelete(true); return }
            void panels.deleteProject(project.id).then(report)
          }}
          onBlur={() => { setConfirmDelete(false) }}
          title="Chats and folders on disk stay"
        >
          {confirmDelete ? 'Confirm delete' : 'Delete'}
        </button>
      </div>

      <div className={css.projectGrid}>
        <div className={css.projectMain}>
          <Card
            title="Chats"
            extra={(
              <span className={css.inlineForm}>
                {startFolders.length > 1 && (
                  <select className={css.select} value={chatIn?.workspaceId ?? ''} onChange={(event) => { setChatFolder(event.target.value) }} aria-label="Folder for the new chat">
                    {startFolders.map(row => <option key={row.workspaceId} value={row.workspaceId}>{row.title}</option>)}
                  </select>
                )}
                <button
                  type="button"
                  className={`${css.button} ${css.buttonAccent}`}
                  disabled={chatIn === undefined}
                  title={chatIn === undefined ? 'Add a folder on disk first' : `New chat in ${chatIn.title}`}
                  onClick={() => { if (chatIn !== undefined) void newChat(chatIn.workspaceId, project.id).then(report) }}
                >
                  New chat
                </button>
              </span>
            )}
          >
            {view.chats.length === 0
              ? <div className={css.note} style={{ padding: '6px 0' }}>No chats yet. Start one here, or use Move to project in a chat's menu.</div>
              : view.chats.map(chat => (
                <div
                  key={chat.id}
                  className={`${css.row} ${css.rowButton}`}
                  role="button"
                  tabIndex={0}
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData(CHAT_DRAG_TYPE, chat.id)
                    event.dataTransfer.effectAllowed = 'move'
                  }}
                  onClick={() => { openSession(chat.id) }}
                  onKeyDown={(event) => { if (event.key === 'Enter') openSession(chat.id) }}
                >
                  {chat.session.running && <span className={`${css.dot} ${css.dotBusy}`} />}
                  <span className={`${css.grow} ${css.ellipsis}`}>{chat.session.displayTitle}</span>
                  {chat.folder !== undefined && view.folders.length > 1 && <span className={css.chip}>{chat.folder.title}</span>}
                  <span className={css.dim}>{ago(chat.session.updatedAt, now)}</span>
                  <button type="button" className={css.iconButton} aria-label={`Remove ${chat.session.displayTitle} from the project`} title="Remove from project (the chat stays)"
                    onClick={(event) => { event.stopPropagation(); void panels.assignChat(chat.id, null).then(report) }}>×</button>
                </div>
              ))}
          </Card>

          <Card
            title="Working hours"
            extra={workHours !== null && workHours.days.length > 0
              ? <span className={`${css.dim} ${css.mono}`}>{workDuration(workHours.totalMs)} ({decimalHours(workHours.totalMs)})</span>
              : undefined}
          >
            {workHours === null || workHours.days.length === 0
              ? <div className={css.note} style={{ padding: '6px 0' }}>No recorded activity yet. Active time per day appears after chats run in this project.</div>
              : (
                <>
                  {workHours.days.map(day => (
                    <div key={day.date} className={css.row}>
                      <span className={`${css.mono} ${css.grow}`}>{day.date}</span>
                      <span className={css.dim}>{day.sessions} {day.sessions === 1 ? 'chat' : 'chats'}</span>
                      <span className={css.mono} title={decimalHours(day.activeMs)}>{workDuration(day.activeMs)}</span>
                    </div>
                  ))}
                  <div className={css.note} style={{ marginTop: 6 }}>
                    Active development time per day (idle gaps over {workHours.idleGapMinutes} min excluded; overlapping chats merged).
                  </div>
                </>
              )}
          </Card>

          <Card title="Folders on disk" extra={<span className={css.dim}>chats can run in any of them</span>}>
            {view.folders.map((folder, index) => (
              <div key={folder.path} className={css.row}>
                <FolderGlyph size={14} />
                <span className={`${css.grow} ${css.ellipsis}`} title={folder.path}>
                  {folder.row?.title ?? baseName(folder.path)} <span className={`${css.dim} ${css.mono}`}>{tildePath(folder.path)}</span>
                </span>
                {index === 0 && view.folders.length > 1 && <span className={css.chip}>default</span>}
                {folder.row === undefined && <span className={css.orange}>not registered</span>}
                <button type="button" className={css.iconButton} aria-label={`Remove ${folder.path}`} title="Remove from the project (the folder stays)"
                  onClick={() => { void save({ workspaces: project.workspaces.filter(w => w !== folder.path) }) }}>×</button>
              </div>
            ))}
            <form className={css.inlineForm} style={{ marginTop: 8 }} onSubmit={(event) => { void addFolderDraft(event) }}>
              <input className={css.input} list={`tl-folders-${project.id}`} value={folderDraft} placeholder="Add a folder: pick one or type a path"
                onChange={(event) => { setFolderDraft(event.target.value) }} />
              <datalist id={`tl-folders-${project.id}`}>
                {unlinked.map(row => <option key={row.workspaceId} value={row.path}>{row.title}</option>)}
              </datalist>
              <button type="submit" className={css.button} disabled={folderDraft.trim() === ''}>Add</button>
            </form>
          </Card>
        </div>

        <div className={css.projectSide}>
          <Card title="Instructions" extra={<span className={css.dim}>{instructions.length} / 8000</span>}>
            <textarea
              className={css.textarea}
              value={instructions}
              maxLength={8000}
              placeholder="How TinyLoop should work in this project: conventions, commands to run, things to avoid."
              onChange={(event) => { setInstructions(event.target.value); setSaved(false) }}
            />
            <div className={css.cardFoot}>
              <span className={`${css.note} ${css.grow}`}>{saved && !dirty ? 'Saved.' : 'Added to the first message of each new chat here.'}</span>
              <button type="button" className={css.button} disabled={!dirty} onClick={() => { setInstructions(project.instructions) }}>Discard</button>
              <button type="button" className={`${css.button} ${css.buttonAccent}`} disabled={!dirty}
                onClick={() => { void save({ instructions }).then((ok) => { setSaved(ok) }) }}>Save</button>
            </div>
          </Card>

          <Card title="Files" extra={<span className={css.dim}>{included.length} of {files.length} added · {bytes(included.reduce((n, f) => n + (f.bytes ?? 0), 0))}</span>}>
            {files.map(file => (
              <div key={file.path} className={css.row}>
                <span className={`${css.mono} ${css.grow} ${css.ellipsis}`} title={file.path}>{file.path}</span>
                {file.included ? <span className={css.dim}>{bytes(file.bytes)}</span> : <span className={css.orange}>{file.reason}</span>}
                <button type="button" className={css.iconButton} aria-label={`Remove ${file.path}`} title="Remove"
                  onClick={() => { void save({ files: project.files.filter(f => f !== file.path) }) }}>×</button>
              </div>
            ))}
            <form className={css.inlineForm} style={{ marginTop: 8 }} onSubmit={(event) => {
              event.preventDefault()
              const value = fileDraft.trim()
              if (value === '') return
              void save({ files: [...project.files, value] }).then((ok) => { if (ok) setFileDraft('') })
            }}>
              <input className={`${css.input} ${css.mono}`} value={fileDraft} placeholder="docs/conventions.md or a full path"
                onChange={(event) => { setFileDraft(event.target.value) }} />
              <button type="submit" className={css.button} disabled={fileDraft.trim() === ''}>Add file</button>
            </form>
            <div className={css.note} style={{ marginTop: 6 }}>
              Text files up to 24 KB each, 48 KB in all. A short path is read from the project's first folder.
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}

function Pin() {
  return (
    <svg className={css.pin} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-label="pinned" role="img">
      <path d="M9 4h6l-1 6 3 3H7l3-3z" /><path d="M12 13v7" />
    </svg>
  )
}

function Card({ title, extra, children }: { title: string; extra?: ReactNode; children: ReactNode }) {
  return (
    <div className={css.card}>
      <div className={css.cardHead}>
        <span className={css.grow} style={{ fontWeight: 650 }}>{title}</span>
        {extra}
      </div>
      <div className={css.cardBody}>{children}</div>
    </div>
  )
}
