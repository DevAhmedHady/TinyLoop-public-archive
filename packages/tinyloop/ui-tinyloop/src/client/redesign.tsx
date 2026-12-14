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
import { EditToolRow, FollowUpHint, OpenInButtons, ReadToolRow, SearchToolRow, ShellToolRow, ThinkingChip } from './Chat.tsx'
import { AgentsChip, HeroFolders } from './Hero.tsx'
import type { ProjectsInjected, Source } from './Projects.tsx'
import { AboutIcon, AboutPage, KeyboardIcon, KeyboardPage, LimitsIcon, LimitsPage, ToolsIcon, ToolsPage } from './SettingsPages.tsx'
import { SidebarTop } from './Sidebar.tsx'

/** What the redesign needs from the client entry. */
export interface RedesignDeps {
  readonly panels: Panels
  readonly desk: DeskData
  readonly startChat: (workspaceId: string | undefined, prompt?: string) => void
  readonly openPlans: (runId: string | null) => void
  readonly openProject: (projectId: string | null) => void
}

/** TinyLoop's tools, each drawn as one compact row. Stock views of the same names are shadowed (priority -1). */
const TOOL_VIEWS = [
  ['read', ReadToolRow],
  ['grep', SearchToolRow],
  ['glob', SearchToolRow],
  ['edit', EditToolRow],
  ['write', EditToolRow],
  ['shell', ShellToolRow],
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
  const openSession = (sessionId: string) => { ctx.uiWorkspace.openSession(sessionId as SessionId) }

  if (workspaces !== undefined && sessions !== undefined) {
    ctx.slots.inject('sidebar.session.action', () => ctx.slots.register({
      name: 'sidebar.session.action',
      id: 'tinyloop-sidebar-top',
      children: { 'tinyloop.sidebar.section': { kind: 'keyed', scope: 'root' } },
      inject: () => ({
        panels, desk, workspaces: workspaces.list, sessions: sessions.list,
        openSession, openPlans: deps.openPlans, startChat: deps.startChat, openProject: deps.openProject,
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

    ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
      name: 'conversation.composer.dock',
      id: 'tinyloop-follow-up',
      inject: (sessionId: SessionId) => ({ sessions: sessions.list, sessionId }),
    }, FollowUpHint))
  }

  ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
    name: 'conversation.session.header.utilities',
    id: 'tinyloop-open-in',
    order: -10,
    inject: (sessionId: SessionId) => ({ panels, desk, sessionId }),
  }, OpenInButtons))

  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left',
    id: 'tinyloop-thinking',
    order: 50,
    inject: (sessionId: SessionId) => ({ panels, desk, sessionId }),
  }, ThinkingChip))

  for (const [key, view] of TOOL_VIEWS) {
    ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
      name: 'tool.call.toolview',
      key,
      priority: -1,
      inject: (sessionId: SessionId) => ({ desk, sessionId }),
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
