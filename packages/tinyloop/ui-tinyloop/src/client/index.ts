/**
 * TinyLoop look and panels (Chat Redesign): palette, window layout, the
 * model-server card, the Plans screen, the Changes and Raw requests views, the
 * run inspector, the new-session headline and starters, and live status in
 * Settings › Models. Every number shown comes from the Host (`tinyloopPanels`).
 */

import type { Context } from '@deepseek-ai/cordis'
import remote from '@deepseek-ai/dsh-client-ui-tinyloop/remote'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings-models/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import { Cell, Panels } from './data.ts'
import { DeskData } from './desk.ts'
import { registerRedesign } from './redesign.tsx'
import { TinyLoopMark, TinyLoopName } from './Brand.tsx'
import { HeroHeadline, NoMark, StartersFrame } from './Hero.tsx'
import { Inspector } from './Inspector.tsx'
import { PlansPage } from './Plans.tsx'
import { ProjectsIcon, ProjectsPage, type ProjectsInjected } from './Projects.tsx'
import { LocalServers, NinferCardStatus } from './Settings.tsx'
import { TINYLOOP_TOKENS } from './theme.ts'
import { ChangesView, HeaderInfo } from './Views.tsx'
import { TABS_PANEL, TabConversation, TabsHeaderButton, TabsIcon, TabsPage, type TabConversationInjected, type TabsInjected } from './Tabs.tsx'
import { ChatTabs, replaceTab, showTab, splitTab } from './tabs.ts'
import './tinyloop.css'
import './redesign.css'

/** Services the plugin needs before it mounts its Remote namespace. */
export const inject = ['slots', 'theme', 'remote', 'sidebarRight', 'sidebarRightTabs', 'uiWorkspace', 'layout', 'workspaces', 'sessions', 'contextMenus']

const ID = '@deepseek-ai/dsh-client-ui-tinyloop'
const PLANS_PANEL = 'tinyloop-plans'
const PROJECTS_PANEL = 'tinyloop-projects'
const INSPECTOR_KIND = 'tinyloop-inspector'
/** First-open width of the right panel when the inspector opens it (the design's column). */
/** Row id of the NInfer provider route (apps/desktop-host/cordis.patch.yml). */
const NINFER_ROW = 'llm-pi-ai-ninfer'
const PI_AI_NS = 'llm-pi-ai'
/** Stand-in while the Workspace registry is missing (tests, a stripped build). */
const NO_WORKSPACES = { items: [], archivedSessionIds: [], pinnedSessionIds: [] }
const EMPTY_WORKSPACES: ProjectsInjected['workspaces'] = {
  getSnapshot: () => NO_WORKSPACES,
  subscribe: () => () => undefined,
}

/**
 * Mount the `tinyloopPanels` Remote namespace, then the look and panels that call it.
 * @param ctx - client root context.
 * @returns disposer withdrawing the panels before the namespace.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  ctx.effect(() => ctx.theme.overrideTokens(ID, TINYLOOP_TOKENS), 'ui-tinyloop: palette')
  const unmountRemote = await ctx.remote.$mount(remote)
  const ui = ctx.inject(['remote.tinyloopPanels', ...inject], registerPanels)
  return async () => {
    await ui.dispose()
    await unmountRemote()
  }
}

/**
 * Register every panel.
 * @param ctx - context with the mounted namespace.
 */
function registerPanels(ctx: Context): void {
  const panels = new Panels(ctx)
  const desk = new DeskData(ctx)
  ctx.effect(() => panels.start(), 'ui-tinyloop: poll panel data')
  const injected = () => ({ panels, desk })
  const workspacesSource = ctx.get('workspaces') as { readonly list: ProjectsInjected['workspaces'] } | undefined
  const startChat = (workspaceId: string | undefined, prompt?: string) => {
    ctx.uiWorkspace.startSession(workspaceId as Parameters<typeof ctx.uiWorkspace.startSession>[0], prompt === undefined ? {} : { prompt, whenDraftExists: 'replace' })
  }

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: PLANS_PANEL,
    inject: () => ({
      panels,
      desk,
      openSession: (sessionId: string) => { ctx.uiWorkspace.openSession(sessionId as SessionId) },
      workspaces: workspacesSource?.list ?? EMPTY_WORKSPACES,
      startChat,
    }),
  }, PlansPage))
  const tabs = new ChatTabs()
  const openChat = registerTabs(ctx, tabs)
  // The Plans screen opens from the sidebar's Chats / Plans / History switch (redesign.tsx), not a panel row.
  registerRedesign(ctx, {
    tabs,
    openChat,
    panels,
    desk,
    startChat,
    openPlans: (runId) => {
      if (runId !== null) desk.selectedPlan.set(runId)
      ctx.layout.selectPanel(PLANS_PANEL as Parameters<typeof ctx.layout.selectPanel>[0])
    },
    openProject: (projectId) => {
      if (projectId !== null) panels.selectedProject.set(projectId)
      ctx.layout.selectPanel(PROJECTS_PANEL as Parameters<typeof ctx.layout.selectPanel>[0])
    },
  })

  registerProjects(ctx, panels)

  ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
    name: 'conversation.session.header.actions', id: 'tinyloop-workdir', order: 5, inject: injected,
  }, HeaderInfo))
  ctx.slots.inject('conversation.view', () => ctx.slots.register({
    name: 'conversation.view', id: 'tinyloop-changes', order: 1, label: () => 'Changes', inject: injected,
  }, ChangesView))

  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: ID, kind: INSPECTOR_KIND, keepMounted: true, priority: 'builtin',
    title: () => 'Inspector',
    guide: [{ id: 'inspector', order: -100, title: () => 'Run inspector', description: () => 'Context, cache, speed, changed files and the model server' }],
  }), 'ui-tinyloop: inspector tab type')
  ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab', key: ID, inject: injected,
  }, Inspector))

  ctx.slots.inject('conversation.hero.headline', () => ctx.slots.register({
    name: 'conversation.hero.headline', id: 'tinyloop-headline', inject: injected,
  }, HeroHeadline))
  ctx.slots.inject('conversation.hero.frame', () => ctx.slots.register({
    name: 'conversation.hero.frame', id: 'tinyloop-starters',
    inject: () => ({ start: (prompt: string) => { ctx.uiWorkspace.startSession(undefined, { prompt, whenDraftExists: 'replace' }) } }),
  }, StartersFrame))
  ctx.slots.inject('sidebar.brand.mark', () => ctx.slots.register({ name: 'sidebar.brand.mark' }, TinyLoopMark))
  ctx.slots.inject('sidebar.brand.name', () => ctx.slots.register({ name: 'sidebar.brand.name', inject: injected }, TinyLoopName))
  ctx.slots.inject('conversation.hero.brand.mark', () => ctx.slots.register({ name: 'conversation.hero.brand.mark' }, NoMark))

  // Shipped pi-ai rows are keyed by their own row id; rows added in the app share the adapter's namespace.
  // DeepSeek's own provider rows (official API key) get the same key line and Add / Replace key button.
  for (const key of [NINFER_ROW, PI_AI_NS, 'llm-deepseek', 'llm-deepseek-api-key']) {
    ctx.slots.inject('settings.models.provider-card', () => ctx.slots.register({
      name: 'settings.models.provider-card', key, inject: injected,
    }, NinferCardStatus))
  }
  ctx.slots.inject('settings.models.footer', () => ctx.slots.register({
    name: 'settings.models.footer', id: 'tinyloop-local-servers', inject: injected,
  }, LocalServers))
}

/** What the tabs view reads of the Session list (ctx.sessions). */
interface TabSessions {
  readonly list: TabsInjected['sessions']
  retain(target: SessionId, options: { readonly source: 'tinyloopTabs'; readonly facets: { readonly conversation: true } }): SessionReference
}

/**
 * Chat tabs and split view: the main panel, its sidebar row, the header's
 * Tabs button and "Open in new tab" / "Open beside" in each chat menu. Each
 * open tab holds a Session reference from the first time the view shows
 * until the tab closes.
 * @param ctx - context with the mounted namespace.
 * @param tabs - the window's tab state.
 * @returns how the sidebar opens a chat: in the tabs view when it shows or a new tab is asked for, else normally.
 */
function registerTabs(ctx: Context, tabs: ChatTabs): (sessionId: string, newTab?: boolean) => void {
  const sessions = ctx.get('sessions') as TabSessions | undefined
  const openNormally = (sessionId: string) => { ctx.uiWorkspace.openSession(sessionId as SessionId) }
  if (sessions === undefined) return openNormally
  const onTabs = () => ctx.layout.panelInfo.getSnapshot().activePanelId === TABS_PANEL
  /** Show the tabs view; from a chat in the normal view, that chat becomes a tab first. */
  const enter = (current: string | undefined) => {
    if (!onTabs() && current !== undefined && sessions.list.getSnapshot().byId[current]?.blank !== true) {
      tabs.update(state => state.tabs.includes(current) ? state : showTab(state, current))
    }
    ctx.layout.selectPanel(TABS_PANEL as Parameters<typeof ctx.layout.selectPanel>[0])
  }
  const onScreen = (): string | undefined =>
    ctx.layout.panelInfo.getSnapshot().activePanelId === null ? ctx.sidebarRight.mounted.getSnapshot() : undefined

  const references = new Cell<ReadonlyMap<string, SessionReference>>(new Map())
  ctx.effect(() => {
    let held = new Map<string, SessionReference>()
    let started = false
    const sync = () => {
      started ||= onTabs()
      if (!started) return
      const next = new Map<string, SessionReference>()
      for (const id of tabs.state.get().tabs) {
        next.set(id, held.get(id) ?? sessions.retain(id as SessionId, { source: 'tinyloopTabs', facets: { conversation: true } }))
      }
      for (const [id, reference] of held) if (!next.has(id)) reference.release()
      held = next
      references.set(next)
    }
    sync()
    const offTabs = tabs.state.subscribe(sync)
    const offPanel = ctx.layout.panelInfo.subscribe(sync)
    return () => {
      offTabs()
      offPanel()
      for (const reference of held.values()) reference.release()
      held = new Map()
    }
  }, 'ui-tinyloop: tab Session references')

  const conversationInjected: TabConversationInjected = {
    openWorkspace: (workspaceId, adopt) => ctx.uiWorkspace.openWorkspace(workspaceId, adopt),
  }
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: TABS_PANEL,
    children: { 'tinyloop.tabs.conversation': { kind: 'single', scope: 'session', inject: conversationInjected } },
    inject: (): TabsInjected => ({ tabs, references, sessions: sessions.list, openFull: openNormally }),
  }, TabsPage))
  ctx.slots.inject('tinyloop.tabs.conversation', () => ctx.slots.register({ name: 'tinyloop.tabs.conversation' }, TabConversation))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: TABS_PANEL, order: 3, label: () => 'Tabs',
  }, TabsIcon))
  ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
    name: 'conversation.session.header.utilities', id: 'tinyloop-tabs', order: -5,
    inject: (sessionId: SessionId) => ({ tabs, sessionId, openTabs: (id: string) => {
      tabs.update(state => showTab(state, id))
      ctx.layout.selectPanel(TABS_PANEL as Parameters<typeof ctx.layout.selectPanel>[0])
    } }),
  }, TabsHeaderButton))

  const menus = ctx.get('contextMenus') as ContextMenus | undefined
  const newTab = (sessionId: string) => {
    enter(onScreen())
    tabs.update(state => showTab(state, sessionId))
  }
  if (menus !== undefined) {
    ctx.effect(() => menus.register({
      id: 'tinyloop.tabs', target: 'session', order: 40,
      resolve: ({ sessionId }) => [
        { id: 'open-in-tab', label: 'Open in new tab', run: () => { newTab(sessionId) } },
        { id: 'open-beside', label: 'Open beside (split view)', run: () => {
          enter(onScreen())
          tabs.update(state => splitTab(state, sessionId))
        } },
      ],
    }), 'ui-tinyloop: chat tabs menu')
  }

  return (sessionId, asNewTab = false) => {
    if (asNewTab) newTab(sessionId)
    else if (onTabs()) tabs.update(state => replaceTab(state, sessionId))
    else openNormally(sessionId)
  }
}

/** What Projects needs of the Workspace registry (ctx.workspaces), typed locally. */
interface WorkspacesService {
  readonly list: ProjectsInjected['workspaces']
  create(input: { path: string }): Promise<{ readonly path: string }>
}

/** A menu action as ui-context-menu takes it, typed locally. */
interface MenuItem {
  readonly id: string
  readonly label: string
  readonly run?: () => void | Promise<void>
  readonly children?: readonly MenuItem[]
}

/** The context-menu registry (ui-context-menu), typed locally for the Workspace and chat menus. */
interface ContextMenus {
  register(contribution: {
    id: string
    target: 'workspace'
    order: number
    resolve: (target: { readonly path: string }) => readonly MenuItem[]
  } | {
    id: string
    target: 'session'
    order: number
    resolve: (target: { readonly sessionId: string; readonly displayTitle: string }) => readonly MenuItem[]
  }): () => void
}

/**
 * The Projects screen: sidebar entry, main panel, "Move to project" in each
 * chat menu and "New project from this folder" in each Workspace menu.
 * @param ctx - context with the mounted namespace.
 * @param panels - panel data.
 */
function registerProjects(ctx: Context, panels: Panels): void {
  const workspaces = ctx.get('workspaces') as WorkspacesService | undefined
  const sessions = ctx.get('sessions') as { readonly list: ProjectsInjected['sessions'] } | undefined
  if (workspaces === undefined || sessions === undefined) return
  const show = (projectId: string): void => {
    panels.selectedProject.set(projectId)
    ctx.layout.selectPanel(PROJECTS_PANEL as Parameters<typeof ctx.layout.selectPanel>[0])
  }
  const fail = (message: string | null): void => { if (message !== null) throw new Error(message) }
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: PROJECTS_PANEL,
    inject: (): ProjectsInjected => ({
      panels,
      workspaces: workspaces.list,
      sessions: sessions.list,
      openSession: (sessionId: string) => { ctx.uiWorkspace.openSession(sessionId as SessionId) },
      newChat: async (workspaceId: string, projectId: string) => {
        const row = workspaces.list.getSnapshot().items.find(item => item.workspaceId === workspaceId)
        if (row === undefined) return 'folder not found'
        const message = await panels.expectChat(projectId, row.path)
        if (message === null) ctx.uiWorkspace.startSession(workspaceId as Parameters<typeof ctx.uiWorkspace.startSession>[0])
        return message
      },
      addFolder: async (path: string) => {
        try {
          return { path: (await workspaces.create({ path })).path }
        } catch (error) {
          return { error: error instanceof Error ? error.message.replace(/^workspace create failed: [\w/-]+: /u, '') : String(error) }
        }
      },
    }),
  }, ProjectsPage))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: PROJECTS_PANEL, order: 4, label: () => 'Projects',
  }, ProjectsIcon))
  const menus = ctx.get('contextMenus') as ContextMenus | undefined
  if (menus === undefined) return
  ctx.effect(() => menus.register({
    id: 'tinyloop.projects', target: 'session', order: 50,
    resolve: ({ sessionId, displayTitle }) => {
      const store = panels.projects.get()
      if (store === null) return []
      const current = store.projects.find(p => p.sessionIds.includes(sessionId))
      const children: MenuItem[] = store.projects.filter(p => p !== current).map(p => ({
        id: `to-${p.id}`, label: p.name, run: async () => { fail(await panels.assignChat(sessionId, p.id)) },
      }))
      if (current !== undefined) {
        children.push({ id: 'out', label: `Remove from ${current.name}`, run: async () => { fail(await panels.assignChat(sessionId, null)) } })
      }
      children.push({
        id: 'new', label: 'New project with this chat', run: async () => {
          const folder = workspaces.list.getSnapshot().items.find(item => item.sessionIds.includes(sessionId))?.path ?? ''
          fail(await panels.createProject(displayTitle.trim() === '' ? 'New project' : displayTitle, folder))
          const created = panels.selectedProject.get()
          if (created !== null) fail(await panels.assignChat(sessionId, created))
          ctx.layout.selectPanel(PROJECTS_PANEL as Parameters<typeof ctx.layout.selectPanel>[0])
        },
      })
      const items: MenuItem[] = [{ id: 'move-to-project', label: current === undefined ? 'Move to project' : `Project: ${current.name}`, children }]
      if (current !== undefined) items.push({ id: 'open-project', label: 'Open project', run: () => { show(current.id) } })
      return items
    },
  }), 'ui-tinyloop: chat menu')
  ctx.effect(() => menus.register({
    id: 'tinyloop.projects', target: 'workspace', order: 50,
    resolve: ({ path }) => {
      const store = panels.projects.get()
      const key = path.replace(/[\\/]+$/u, '').toLowerCase()
      const using = store?.projects.filter(p => p.workspaces.some(w => w.replace(/[\\/]+$/u, '').toLowerCase() === key)) ?? []
      const name = path.replace(/[\\/]+$/u, '').split(/[\\/]/u).at(-1) ?? path
      return [
        ...using.map(p => ({ id: `open-${p.id}`, label: `Open project ${p.name}`, run: () => { show(p.id) } })),
        { id: 'new-project', label: 'New project from this folder', run: async () => {
          fail(await panels.createProject(name, path))
          ctx.layout.selectPanel(PROJECTS_PANEL as Parameters<typeof ctx.layout.selectPanel>[0])
        } },
      ]
    },
  }), 'ui-tinyloop: Workspace menu')
}
