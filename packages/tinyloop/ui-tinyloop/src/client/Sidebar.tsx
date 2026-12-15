/**
 * Sidebar top (Chat Redesign): the round New session button, the search box
 * (Ctrl K), the Chats / Plans / History switch and the section under it.
 *
 * Chats is the design's flat list: RUNNING, the PROJECTS list, then TODAY and
 * EARLIER. The stock Workspace tree and its panel rows (Projects, Automation
 * tasks, More) sit one step away under "Folders, automation and more" (tab
 * `folders`). Plans and History are TinyLoop's own lists. The section under
 * the switch is the keyed slot `tinyloop.sidebar.section` (key = tab id), so
 * another TinyLoop plugin can fill a tab; with no occupant the views here show.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type ReactNode } from 'react'
import type { InjectFace, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TinyLoopPlanCheck, TinyLoopPlanFile, TinyLoopPlanRun } from '../types.ts'
import { useCell, useSessionData, type Panels } from './data.ts'
import { samePath, useSource, type DeskData } from './desk.ts'
import { clock, since, tildePath } from './format.ts'
import type { SessionRow, Source, WorkspaceListSnapshot } from './Projects.tsx'
import type { ChatTabs } from './tab-state.ts'
import { TABS_PANEL } from './Tabs.tsx'
import css from './redesign.module.css'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /**
     * Content of one sidebar section under the Chats / Plans / History switch,
     * keyed by the tab id. Without an occupant, `chats` shows the stock
     * Workspace list and `plans` / `history` show TinyLoop's own lists.
     */
    'tinyloop.sidebar.section': { kind: 'keyed'; scope: 'root'; owner: SidebarSectionOwnerProps }
  }
}

/** Owner share of a sidebar section occupant. */
export interface SidebarSectionOwnerProps {
  /** Text in the sidebar search box ('' when empty). */
  readonly query: string
}

/** Registration share. */
export interface SidebarInjected {
  panels: Panels
  desk: DeskData
  workspaces: Source<WorkspaceListSnapshot>
  sessions: Source<{ readonly byId: Readonly<Record<string, SessionRow>> }>
  panelInfo: Source<{ readonly activePanelId: string | null }>
  /** Open a chat; `newTab` opens it as a tab of the tabs view (Ctrl or Cmd click, middle click). */
  openSession: (sessionId: string, newTab?: boolean) => void
  /** Chat tabs, for the highlighted row while the tabs view shows. */
  tabs: ChatTabs
  openPlans: (runId: string | null) => void
  startChat: (workspaceId: string | undefined, prompt?: string) => void
  /** Open the Projects page, on one project or on the list (null). */
  openProject: (projectId: string | null) => void
}

type Props = InjectFace<SidebarInjected> & PropsRenderSlots<'tinyloop.sidebar.section'> & { wide: boolean; children?: ReactNode }

const TABS = [
  { id: 'chats', label: 'Chats', icon: <path d="M4 5h16v11H9l-5 4z" /> },
  { id: 'plans', label: 'Plans', icon: <><path d="M9 6h11M9 12h11M9 18h11" /><path d="m3.5 6 1.2 1.2L7 5M3.5 12l1.2 1.2L7 11" /><circle cx="5" cy="18" r="1.3" /></> },
  { id: 'history', label: 'History', icon: <><circle cx="12" cy="12" r="8" /><path d="M12 8v4l3 2" /></> },
] as const


function ago(ms: number, now: number): string {
  const s = Math.max(0, Math.round((now - ms) / 1000))
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  if (s < 86400 * 7) return new Date(ms).toLocaleDateString(undefined, { weekday: 'short' })
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function useNow(active: boolean, every = 1000): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => { setNow(Date.now()) }, every)
    return () => { clearInterval(timer) }
  }, [active, every])
  return now
}

/** When each running session was first seen running in this window. */
const runningSince = new Map<string, number>()

/**
 * The sidebar top: New session, search, section switch and the section.
 * @param props - data sources, navigation, and the stock New session button as children.
 * @returns the controls.
 */
export function SidebarTop(props: Props) {
  const { wide, children, desk, panels, renderSlot } = props
  const tab = useCell(desk.sidebarTab)
  const query = useCell(desk.query)
  const plansRunning = (useCell(panels.overview)?.plans ?? []).some(plan => plan.state === 'running')
  useEffect(() => {
    document.documentElement.dataset['tlTab'] = query.trim() === '' ? tab : 'search'
  }, [tab, query])
  if (!wide) return <>{children}</>
  const content = query.trim() !== ''
    ? <SearchResults {...props} query={query.trim()} />
    : renderSlot('tinyloop.sidebar.section', { query }, {
      entryKey: tab,
      fallback: tab === 'plans'
        ? <PlansSection {...props} />
        : tab === 'history'
          ? <HistorySection {...props} />
          : tab === 'folders' ? <FoldersSection desk={desk} /> : <ChatsSection {...props} />,
    })
  return (
    <div className={css.sideTop}>
      <span className={css.newChat} data-tl-newchat="">{children}</span>
      <SearchBox desk={desk} />
      <div className={css.seg} role="tablist" aria-label="Sections">
        {TABS.map(item => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id || (item.id === 'chats' && tab === 'folders')}
            className={css.segTab}
            onClick={() => {
              desk.sidebarTab.set(item.id)
              desk.query.set('')
              if (item.id === 'plans') props.openPlans(null)
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">{item.icon}</svg>
            {item.label}
            {item.id === 'plans' && plansRunning && <span className={css.segPulse} aria-label="A plan is running" />}
          </button>
        ))}
      </div>
      <div className={css.sideSection}>{content}</div>
    </div>
  )
}

function SearchBox({ desk }: { desk: DeskData }) {
  const query = useCell(desk.query)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    // Ctrl/Cmd+K focuses this box (it replaces the stock sidebar search).
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.code === 'KeyK') {
        event.preventDefault()
        event.stopImmediatePropagation()
        input.current?.focus()
        input.current?.select()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => { window.removeEventListener('keydown', onKey, true) }
  }, [])
  return (
    <label className={css.search}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
      <input
        ref={input}
        type="search"
        placeholder="Search"
        aria-label="Search chats and plans"
        value={query}
        onChange={(event) => { desk.query.set(event.target.value) }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            desk.query.set('')
            input.current?.blur()
          }
        }}
      />
      <span className={css.kbd}>Ctrl K</span>
    </label>
  )
}

/** Session rows with their Workspace title. */
function useChats(props: Props) {
  const list = useSource(props.workspaces)
  const byId = useSource(props.sessions).byId
  return useMemo(() => {
    const workspaceOf = new Map<string, string>()
    for (const item of list.items) for (const id of item.sessionIds) workspaceOf.set(id, item.title)
    const archived = new Set(list.archivedSessionIds)
    return Object.entries(byId)
      .filter(([, row]) => !row.blank && row.origin !== 'subagent')
      .map(([id, row]) => ({ id, row, workspace: workspaceOf.get(id) ?? '', archived: archived.has(id) }))
      .sort((a, b) => b.row.updatedAt - a.row.updatedAt)
  }, [list, byId])
}

function RunningGroup(props: Props & { chats: ReturnType<typeof useChats> }) {
  const chats = props.chats
  const now = useNow(chats.length > 0)
  for (const chat of chats) if (!runningSince.has(chat.id)) runningSince.set(chat.id, Date.now())
  for (const id of runningSince.keys()) if (!chats.some(chat => chat.id === id)) runningSince.delete(id)
  if (chats.length === 0) return null
  return (
    <div className={css.group}>
      <span className={css.groupLabel}>RUNNING</span>
      {chats.map(chat => (
        <RunningCard
          key={chat.id}
          {...props}
          id={chat.id}
          title={chat.row.displayTitle}
          workspace={chat.workspace}
          seconds={(now - (runningSince.get(chat.id) ?? now)) / 1000}
        />
      ))}
    </div>
  )
}

/** Active session id when a chat is in the main view (null when a panel like Projects/Plans is open). */
function useActiveSessionId(props: Props): string | null {
  const activePanelId = useSource(props.panelInfo).activePanelId
  const byId = useSource(props.sessions).byId
  const tabs = useCell(props.tabs.state)
  if (activePanelId === TABS_PANEL) return tabs.panes[tabs.focus] ?? null
  if (activePanelId !== null) return null
  for (const [id, row] of Object.entries(byId)) {
    if ((row.retainedBy?.mainView ?? 0) > 0) return id
  }
  return null
}

/** Chats: RUNNING, PROJECTS, then TODAY and EARLIER (archived chats are in History). */
function ChatsSection(props: Props) {
  const chats = useChats(props).filter(chat => !chat.archived)
  const activeSessionId = useActiveSessionId(props)
  const now = useNow(true, 60_000)
  const today = new Date(now).setHours(0, 0, 0, 0)
  const idle = chats.filter(chat => !chat.row.running)
  const groups = [
    { label: 'TODAY', items: idle.filter(chat => chat.row.updatedAt >= today) },
    { label: 'EARLIER', items: idle.filter(chat => chat.row.updatedAt < today) },
  ]
  return (
    <>
      <RunningGroup {...props} chats={chats.filter(chat => chat.row.running)} />
      <ProjectsGroup {...props} />
      {chats.length === 0 && <div className={css.sideNote}>No chats yet. Pick a folder and start one.</div>}
      {groups.filter(group => group.items.length > 0).map(group => (
        <div key={group.label} className={css.group}>
          <span className={css.groupLabel}>{group.label}</span>
          {group.items.slice(0, 150).map(chat => (
            <ChatRow key={chat.id} chat={chat} now={now} active={chat.id === activeSessionId} open={props.openSession} />
          ))}
        </div>
      ))}
      <button type="button" className={css.openPlan} onClick={() => { props.desk.sidebarTab.set('folders') }}>
        Folders, automation and more
      </button>
    </>
  )
}

/** Drag-and-drop MIME type for moving a chat into a project or folder. */
export const CHAT_DRAG_TYPE = 'application/x-tinyloop-chat'

/** The projects (pinned first, then the most recently used), each opening its page. */
function ProjectsGroup(props: Props) {
  const { panels, openProject } = props
  const store = useCell(panels.projects)
  const selectedProject = useCell(panels.selectedProject)
  const activePanelId = useSource(props.panelInfo).activePanelId
  const activeProjectId = activePanelId === 'tinyloop-projects' ? selectedProject : null
  const byId = useSource(props.sessions).byId
  const [dropId, setDropId] = useState<string | null>(null)
  useEffect(() => { if (panels.projects.get() === null) void panels.loadProjects() }, [panels])
  const folders = store?.folders ?? []
  const projects = useMemo(() => {
    const last = (ids: readonly string[]) => ids.reduce((max, id) => Math.max(max, byId[id]?.updatedAt ?? 0), 0)
    return (store?.projects ?? [])
      .map(project => ({
        project,
        last: last(project.sessionIds),
        chats: project.sessionIds.filter(id => byId[id] !== undefined).length,
      }))
      .sort((a, b) => Number(b.project.pinned) - Number(a.project.pinned)
        || b.last - a.last || a.project.name.localeCompare(b.project.name))
  }, [store, byId])

  const chatDrop = (key: string, onDropChat: (sessionId: string) => void) => ({
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes(CHAT_DRAG_TYPE)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'
      setDropId(key)
    },
    onDragLeave: () => { setDropId(current => current === key ? null : current) },
    onDrop: (event: DragEvent) => {
      event.preventDefault()
      setDropId(null)
      const sessionId = event.dataTransfer.getData(CHAT_DRAG_TYPE)
      if (sessionId !== '') onDropChat(sessionId)
    },
    'data-drop': dropId === key ? '' : undefined,
  })

  return (
    <div className={css.group}>
      <span className={css.groupLabel}>
        PROJECTS
        <button type="button" className={css.groupAction} onClick={() => { openProject(null) }}>{projects.length === 0 ? 'New' : 'All'}</button>
      </span>
      {projects.length === 0 && folders.length === 0 && <div className={css.sideNote}>Group chats, folders, instructions and files.</div>}
      {folders.map((folder) => {
        const firstProject = projects.find(entry => entry.project.folderId === folder.id)?.project
        return (
          <button
            key={folder.id}
            type="button"
            className={css.sideItem}
            title="Drop a chat here to move it into this folder"
            {...chatDrop(`folder:${folder.id}`, (sessionId) => {
              if (firstProject !== undefined) {
                void panels.assignChat(sessionId, firstProject.id)
                return
              }
              void panels.createProject(folder.name, '').then(() => {
                const created = panels.projects.get()?.projects.at(-1)
                if (created === undefined) return
                void panels.saveProject(created.id, { folderId: folder.id })
                void panels.assignChat(sessionId, created.id)
              })
            })}
            onClick={() => { openProject(firstProject?.id ?? null) }}
          >
            <span className={css.sideItemTitle}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
              </svg>
              <span className={css.clip}>{folder.name}</span>
            </span>
            <span className={css.sideItemMeta}>folder</span>
          </button>
        )
      })}
      {projects.slice(0, 6).map(({ project, chats }) => (
        <button
          key={project.id}
          type="button"
          className={css.sideItem}
          aria-current={project.id === activeProjectId ? 'page' : undefined}
          {...chatDrop(`project:${project.id}`, (sessionId) => { void panels.assignChat(sessionId, project.id) })}
          onClick={() => { openProject(project.id) }}
        >
          <span className={css.sideItemTitle}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
            </svg>
            {project.pinned && <span className={css.pin} aria-label="Pinned">•</span>}
            <span className={css.clip}>{project.name}</span>
          </span>
          <span className={css.sideItemMeta}>{chats} {chats === 1 ? 'chat' : 'chats'}</span>
        </button>
      ))}
    </div>
  )
}

/** The stock Workspace tree and panel rows, one step behind Chats. */
function FoldersSection({ desk }: { desk: DeskData }) {
  // The marker tells the stylesheet to keep the stock Workspace list visible.
  return (
    <>
      <span data-tl-stock-list="" hidden />
      <button type="button" className={css.backLink} onClick={() => { desk.sidebarTab.set('chats') }}>‹ Chats</button>
    </>
  )
}

type RunningCardProps = Props & { id: string; title: string; workspace: string; seconds: number }

function RunningCard({ panels, openSession, id, title, workspace, seconds }: RunningCardProps) {
  const { data } = useSessionData(panels, id)
  const turn = data?.engine === true ? ` · turn ${data.stats.requests}` : ''
  return (
    <button
      type="button"
      className={css.runCard}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(CHAT_DRAG_TYPE, id)
        event.dataTransfer.effectAllowed = 'move'
      }}
      onClick={(event) => { openSession(id, event.ctrlKey || event.metaKey) }}
      onAuxClick={(event) => { if (event.button === 1) openSession(id, true) }}
    >
      <span className={css.runTitle}><span className={css.pulseDot} /><span className={css.clip}>{title === '' ? 'New chat' : title}</span></span>
      <span className={css.runMeta}>{workspace}{turn} · {clock(Math.round(seconds))}</span>
      <span className={css.shimmer} aria-hidden="true" />
    </button>
  )
}

function HistorySection(props: Props) {
  const chats = useChats(props)
  const activeSessionId = useActiveSessionId(props)
  const now = useNow(true, 60_000)
  const today = new Date(now).setHours(0, 0, 0, 0)
  const yesterday = today - 86_400_000
  const groups: { label: string; items: typeof chats }[] = [
    { label: 'TODAY', items: chats.filter(chat => chat.row.updatedAt >= today) },
    { label: 'YESTERDAY', items: chats.filter(chat => chat.row.updatedAt >= yesterday && chat.row.updatedAt < today) },
    { label: 'EARLIER', items: chats.filter(chat => chat.row.updatedAt < yesterday) },
  ]
  if (chats.length === 0) return <div className={css.sideNote}>No chats yet.</div>
  return (
    <>
      {groups.filter(group => group.items.length > 0).map(group => (
        <div key={group.label} className={css.group}>
          <span className={css.groupLabel}>{group.label}</span>
          {group.items.slice(0, 200).map(chat => (
            <ChatRow key={chat.id} chat={chat} now={now} active={chat.id === activeSessionId} open={props.openSession} />
          ))}
        </div>
      ))}
    </>
  )
}

function ChatRow({
  chat,
  now,
  active,
  open,
}: {
  chat: ReturnType<typeof useChats>[number]
  now: number
  active: boolean
  open: (sessionId: string, newTab?: boolean) => void
}) {
  const onClick = useCallback((event: MouseEvent) => { open(chat.id, event.ctrlKey || event.metaKey) }, [open, chat.id])
  const onAuxClick = useCallback((event: MouseEvent) => { if (event.button === 1) open(chat.id, true) }, [open, chat.id])
  return (
    <button
      type="button"
      className={css.sideItem}
      aria-current={active ? 'page' : undefined}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(CHAT_DRAG_TYPE, chat.id)
        event.dataTransfer.effectAllowed = 'move'
      }}
      onClick={onClick}
      onAuxClick={onAuxClick}
      data-archived={chat.archived ? '' : undefined}
    >
      <span className={css.sideItemTitle}>{chat.row.running && <span className={css.pulseDot} />}<span className={css.clip}>{chat.row.displayTitle === '' ? 'New chat' : chat.row.displayTitle}</span></span>
      <span className={css.sideItemMeta}>{chat.workspace}{chat.workspace === '' ? '' : ' · '}{ago(chat.row.updatedAt, now)}{chat.archived ? ' · archived' : ''}</span>
    </button>
  )
}

function planLine(run: TinyLoopPlanRun, now: number): string {
  const done = new Set(run.results.filter(r => r.result === 'ok' || r.result === 'already_done').map(r => r.step)).size
  if (run.state === 'running') {
    const index = run.current === null ? done : run.steps.findIndex(step => step.id === run.current) + 1
    return `Step ${index} of ${run.steps.length} · ${clock(since(run.startedAt, now))}`
  }
  const end = run.endedAt === null ? '' : ` · ${ago(Date.parse(run.endedAt), now)}`
  if (run.state === 'ok') return `${done} of ${run.steps.length} ok${end}`
  const at = [...run.results].reverse().find(r => r.result !== 'ok' && r.result !== 'already_done')?.step ?? run.current
  return `${run.state === 'stopped' ? 'Stopped' : 'Failed'}${at === null ? '' : ` at ${at}`}${end}`
}

function PlansSection(props: Props) {
  const plans = useCell(props.panels.overview)?.plans ?? []
  const selected = useCell(props.desk.selectedPlan)
  const running = plans.filter(plan => plan.state === 'running')
  const recent = plans.filter(plan => plan.state !== 'running')
  const now = useNow(running.length > 0)
  const name = (run: TinyLoopPlanRun) => run.planFile.split(/[\\/]/u).at(-1) ?? run.plan
  return (
    <>
      {running.length > 0 && (
        <div className={css.group}>
          <span className={css.groupLabel}>RUNNING</span>
          {running.map(run => (
            <button key={run.id} type="button" className={css.runCard} aria-current={selected === run.id ? 'page' : undefined} onClick={() => { props.openPlans(run.id) }}>
              <span className={css.runTitle}><span className={css.pulseDot} />{name(run)}</span>
              <span className={css.runMeta}>{planLine(run, now)}</span>
              <span className={css.shimmer} aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
      <div className={css.group}>
        <span className={css.groupLabel}>RECENT</span>
        {recent.length === 0 && <div className={css.sideNote}>No plan runs yet. Run one from a chat with /plan.</div>}
        {recent.slice(0, 30).map(run => (
          <button key={run.id} type="button" className={css.sideItem} aria-current={selected === run.id ? 'page' : undefined} onClick={() => { props.openPlans(run.id) }}>
            <span className={css.sideItemTitle}><span className={css.stateDot} data-state={run.state} />{name(run)}</span>
            <span className={css.sideItemMeta}>{planLine(run, now)}</span>
          </button>
        ))}
      </div>
      <OpenPlanFile {...props} />
    </>
  )
}

/**
 * "Open plan file…": plan files found in the Workspace folders, or a typed
 * path; each can be checked, or put into a new chat as `/plan <file>`.
 */
export function OpenPlanFile(props: Pick<SidebarInjected, 'desk' | 'workspaces' | 'startChat'>) {
  const { desk } = props
  const list = useSource(props.workspaces)
  const [open, setOpen] = useState(false)
  const [found, setFound] = useState<readonly TinyLoopPlanFile[] | null>(null)
  const [typed, setTyped] = useState('')
  const [check, setCheck] = useState<{ file: string; result: TinyLoopPlanCheck | string } | null>(null)
  const folders = list.items.map(item => item.path)
  const key = folders.join('\n')
  useEffect(() => {
    if (!open) return
    let live = true
    void desk.findPlans(key === '' ? [] : key.split('\n')).then((files) => { if (live) setFound(files) })
    return () => { live = false }
  }, [open, desk, key])
  const workspaceFor = (file: string) => list.items
    .filter(item => samePath(file.slice(0, item.path.length), item.path))
    .sort((a, b) => b.path.length - a.path.length)[0]
  const run = (file: string) => {
    const workspace = workspaceFor(file)
    const shown = workspace === undefined ? file : file.slice(workspace.path.length).replace(/^[\\/]+/u, '')
    props.startChat(workspace?.workspaceId, `/plan ${/\s/u.test(shown) ? `"${shown}"` : shown}`)
    setOpen(false)
  }
  const doCheck = async (file: string) => {
    setCheck({ file, result: 'Checking…' })
    setCheck({ file, result: await desk.checkPlan(file) })
  }
  if (!open) {
    return <button type="button" className={css.openPlan} onClick={() => { setOpen(true) }}>Open plan file…</button>
  }
  return (
    <div className={css.planPicker}>
      <div className={css.planPickerHead}>
        <span>Plan files</span>
        <button type="button" className={css.linkButton} onClick={() => { setOpen(false); setCheck(null) }}>Close</button>
      </div>
      {found === null && <div className={css.sideNote}>Looking in your folders…</div>}
      {found !== null && found.length === 0 && (
        <div className={css.sideNote}>No plan files in your folders' top level, plans/ or .tinyloop/plans/.</div>
      )}
      {found?.map(file => (
        <div key={file.file} className={css.planFile}>
          <span className={css.planFileName} title={file.file}>{tildePath(file.file)}</span>
          <span className={css.planFileActions}>
            <button type="button" className={css.linkButton} onClick={() => { void doCheck(file.file) }}>Check</button>
            <button type="button" className={css.linkButton} onClick={() => { run(file.file) }}>Run</button>
          </span>
        </div>
      ))}
      <form
        className={css.planPath}
        onSubmit={(event) => {
          event.preventDefault()
          if (typed.trim() !== '') void doCheck(typed.trim())
        }}
      >
        <input value={typed} placeholder="C:\path\to\plan.yaml" aria-label="Plan file path" onChange={(event) => { setTyped(event.target.value) }} />
        <button type="submit" className={css.linkButton} disabled={typed.trim() === ''}>Check</button>
        <button type="button" className={css.linkButton} disabled={typed.trim() === ''} onClick={() => { run(typed.trim()) }}>Run</button>
      </form>
      {check !== null && <PlanCheckResult check={check.result} />}
    </div>
  )
}

/** The outcome of a plan check. */
export function PlanCheckResult({ check }: { check: TinyLoopPlanCheck | string }) {
  if (typeof check === 'string') return <div className={css.sideNote}>{check}</div>
  return (
    <div className={css.checkResult} data-ok={check.ok ? '' : undefined}>
      <div className={css.checkHead}>
        {check.ok ? '✓' : '✕'} {check.plan ?? check.file.split(/[\\/]/u).at(-1)}
        {check.plan !== null && ` · ${check.steps} ${check.steps === 1 ? 'step' : 'steps'}`}
        {check.ok && check.issues.length === 0 && ' · no issues'}
      </div>
      {check.issues.map((issue, index) => (
        <div key={index} className={css.checkIssue} data-level={issue.level}>
          {issue.level === 'error' ? 'Error' : 'Warning'} · {issue.where}{issue.line === null ? '' : `:${issue.line}`} · {issue.message}
        </div>
      ))}
    </div>
  )
}

function SearchResults(props: Props & { query: string }) {
  const chats = useChats(props)
  const activeSessionId = useActiveSessionId(props)
  const plans = useCell(props.panels.overview)?.plans ?? []
  const now = useNow(true, 60_000)
  const needle = props.query.toLowerCase()
  const chatHits = chats.filter(chat => `${chat.row.displayTitle} ${chat.workspace}`.toLowerCase().includes(needle)).slice(0, 50)
  const planHits = plans.filter(run => `${run.plan} ${run.planFile}`.toLowerCase().includes(needle)).slice(0, 20)
  if (chatHits.length === 0 && planHits.length === 0) return <div className={css.sideNote}>Nothing matches “{props.query}”.</div>
  return (
    <>
      {chatHits.length > 0 && (
        <div className={css.group}>
          <span className={css.groupLabel}>CHATS</span>
          {chatHits.map(chat => (
            <ChatRow key={chat.id} chat={chat} now={now} active={chat.id === activeSessionId} open={props.openSession} />
          ))}
        </div>
      )}
      {planHits.length > 0 && (
        <div className={css.group}>
          <span className={css.groupLabel}>PLANS</span>
          {planHits.map(run => (
            <button key={run.id} type="button" className={css.sideItem} onClick={() => { props.desk.sidebarTab.set('plans'); props.desk.query.set(''); props.openPlans(run.id) }}>
              <span className={css.sideItemTitle}>
                <span className={css.stateDot} data-state={run.state} />{run.planFile.split(/[\\/]/u).at(-1)}
              </span>
              <span className={css.sideItemMeta}>{planLine(run, now)}</span>
            </button>
          ))}
        </div>
      )}
    </>
  )
}
