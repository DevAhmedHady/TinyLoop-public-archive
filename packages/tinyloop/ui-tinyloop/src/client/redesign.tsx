/**
 * Chat Redesign, second pass: registers the sidebar top (search, Chats / Plans /
 * History), the header's VS Code and terminal buttons, compact tool rows, the
 * Thinking chip and follow-up hint, the new-session folder list, and the
 * Tools & shell, Limits, Keyboard and About settings pages.
 */

import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ShortcutCatalogEntry } from '@deepseek-ai/dsh-client-shortcuts/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type { Panels } from './data.ts'
import type { DeskData } from './desk.ts'
import {
  EditToolRow, ExtraToolRow, FollowUpHint, ModeChip, ModelMenuToggles, OpenInButtons,
  ReadToolRow, SearchToolRow, ShellToolRow, TodoCheckpoints, TodoToolRow,
} from './Chat.tsx'
import { AgentsChip, HeroFolders } from './Hero.tsx'
import type { ProjectsInjected, Source } from './Projects.tsx'
import { AboutIcon, AboutPage, KeyboardIcon, KeyboardPage, LimitsIcon, LimitsPage, ToolsIcon, ToolsPage } from './SettingsPages.tsx'
import { SidebarTop } from './Sidebar.tsx'
import { ContextRing, SubSessionButton } from './ContextRing.tsx'
import type { ChatTabs } from './tab-state.ts'

/** What the redesign needs from the client entry. */
export interface RedesignDeps {
  readonly panels: Panels
  readonly desk: DeskData
  readonly startChat: (workspaceId: string | undefined, prompt?: string) => void
  readonly openPlans: (runId: string | null) => void
  readonly openProject: (projectId: string | null) => void
  readonly tabs: ChatTabs
  /** Open a chat from the sidebar: in the tabs view when it shows or `newTab` is set, else normally. */
  readonly openChat: (sessionId: string, newTab?: boolean) => void
}

/** TinyLoop's tools, each drawn as one compact row. Stock views of the same names are shadowed (priority -1). */
const TOOL_VIEWS = [
  ['read', ReadToolRow],
  ['grep', SearchToolRow],
  ['glob', SearchToolRow],
  ['edit', EditToolRow],
  ['write', EditToolRow],
  ['shell', ShellToolRow],
  ['list', ExtraToolRow],
  ['fetch', ExtraToolRow],
  ['todo', TodoToolRow],
  ['subagent', ExtraToolRow],
  ['ask_user', ExtraToolRow],
  ['new_session', ExtraToolRow],
] as const

const SETTINGS_PAGES = [
  ['tinyloop-tools', 'Tools & shell', 30, ToolsPage, ToolsIcon],
  ['tinyloop-limits', 'Limits', 31, LimitsPage, LimitsIcon],
  ['tinyloop-keyboard', 'Keyboard', 32, KeyboardPage, KeyboardIcon],
  ['tinyloop-about', 'About', 90, AboutPage, AboutIcon],
] as const

/**
 * Register the redesign's controls.
 * @param ctx - client context with the `tinyloopPanels` namespace mounted.
 * @param deps - shared panel data and navigation.
 */
export function registerRedesign(ctx: Context, deps: RedesignDeps): void {
  const { panels, desk } = deps
  const workspaces = ctx.get('workspaces') as { readonly list: ProjectsInjected['workspaces']; create(input: { path: string }): Promise<{ readonly path: string }> } | undefined
  const sessions = ctx.get('sessions') as { readonly list: ProjectsInjected['sessions'] } | undefined

  if (workspaces !== undefined && sessions !== undefined) {
    ctx.slots.inject('sidebar.session.action', () => ctx.slots.register({
      name: 'sidebar.session.action',
      id: 'tinyloop-sidebar-top',
      children: { 'tinyloop.sidebar.section': { kind: 'keyed', scope: 'root' } },
      inject: () => ({
        panels, desk, workspaces: workspaces.list, sessions: sessions.list, panelInfo: ctx.layout.panelInfo,
        openSession: deps.openChat, tabs: deps.tabs, openPlans: deps.openPlans, startChat: deps.startChat, openProject: deps.openProject,
      }),
    }, SidebarTop))

    ctx.slots.inject('conversation.hero.options', () => ctx.slots.register({
      name: 'conversation.hero.options',
      id: 'tinyloop-folders',
      order: -100,
      inject: (sessionId: SessionId) => ({
        panels,
        desk,
        sessionId,
        workspaces: workspaces.list,
        openFolder: (workspaceId: string) => { deps.startChat(workspaceId) },
        addFolder: async () => {
          const path = await ctx.uiWorkspace.pickDirectory()
          if (path === null) return
          const created = await workspaces.create({ path })
          const item = workspaces.list.getSnapshot().items.find(row => row.path === created.path)
          deps.startChat(item?.workspaceId)
        },
      }),
    }, HeroFolders))

    ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
      name: 'conversation.input.left',
      id: 'tinyloop-agents-md',
      order: 40,
      inject: (sessionId: SessionId) => ({ panels, desk, sessionId, workspaces: workspaces.list, sessions: sessions.list }),
    }, AgentsChip))

    // Above the composer card, under the last message (`conversation.composer.dock` is below the box).
    ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
      name: 'conversation.input.dock',
      id: 'tinyloop-todos',
      order: -10,
      inject: (sessionId: SessionId) => ({ panels, desk, sessionId }),
    }, TodoCheckpoints))

    ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
      name: 'conversation.composer.dock',
      id: 'tinyloop-follow-up',
      inject: (sessionId: SessionId) => ({ sessions: sessions.list, sessionId }),
    }, FollowUpHint))
  }

  // Right of the chat box: Sub-session button, then the context usage ring.
  ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
    name: 'conversation.input.right',
    id: 'tinyloop-subsession',
    order: -20,
    inject: (sessionId: SessionId) => ({ panels, desk, sessionId, openSession: (id: string) => { deps.openChat(id) } }),
  }, SubSessionButton))
  ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
    name: 'conversation.input.right',
    id: 'tinyloop-context-ring',
    order: -10,
    inject: (sessionId: SessionId) => ({ panels, desk, sessionId, openSession: (id: string) => { deps.openChat(id) } }),
  }, ContextRing))

  ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
    name: 'conversation.session.header.utilities',
    id: 'tinyloop-open-in',
    order: -10,
    inject: (sessionId: SessionId) => ({ panels, desk, sessionId }),
  }, OpenInButtons))

  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left',
    id: 'tinyloop-mode',
    order: 30,
    inject: (sessionId: SessionId) => ({ panels, desk, sessionId }),
  }, ModeChip))

  const modelSlots = ctx.get('slots') as {
    inject(name: string, fn: () => () => void): void
    register(
      meta: {
        name: string
        id: string
        order: number
        inject: (sessionId: SessionId) => { panels: Panels; desk: DeskData; sessionId: SessionId }
      },
      component: typeof ModelMenuToggles,
    ): () => void
  } | undefined
  modelSlots?.inject('conversation.input.model.options', () => modelSlots.register({
    name: 'conversation.input.model.options',
    id: 'tinyloop-model-options',
    order: 10,
    inject: (sessionId: SessionId) => ({ panels, desk, sessionId }),
  }, ModelMenuToggles))

  for (const [key, view] of TOOL_VIEWS) {
    ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
      name: 'tool.call.toolview',
      key,
      priority: -1,
      inject: (sessionId: SessionId) => ({ desk, sessionId, panels }),
    }, view))
  }

  const shortcuts = (ctx.get('shortcuts') as { readonly catalog: Source<readonly ShortcutCatalogEntry[]> } | undefined)?.catalog ?? null
  for (const [id, label, order, page, icon] of SETTINGS_PAGES) {
    ctx.slots.inject('settings.section.icon', () => ctx.slots.register({ name: 'settings.section.icon', id }, icon))
    ctx.slots.inject('settings.section', () => ctx.slots.register({
      name: 'settings.section',
      id,
      order,
      label: () => label,
      inject: () => ({ panels, desk, shortcuts }),
    }, page))
  }
}
