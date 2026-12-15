/**
 * Chat tabs and split view (like Claude Desktop): a tab strip of open chats
 * over up to three chats side by side, each a full conversation with its own
 * composer. A chat opens as a tab by Ctrl (Cmd) click or middle click in the
 * sidebar, from its right-click menu, or from the header's Tabs button; chats
 * dragged from the sidebar or the tab strip drop onto a pane or the split zone.
 * The state lives in `tabs.ts`.
 */

import { useCallback, useEffect, useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent } from 'react'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ConversationViewsProps, WorkspaceSelectedHandler } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {
  InjectFace, PropsRenderFactories, PropsRenderSlots, PropsRuntime,
} from '@deepseek-ai/dsh-client-ui-slots/client'
import { useCell, type Cell } from './data.ts'
import type { SessionRow, Source } from './Projects.tsx'
import { useSource } from './desk.ts'
import {
  closePane, closeTab, focusPane, MAX_PANES, onlyFocusedPane, resizePanes, showInPane, showTab, splitNext, splitTab,
  type ChatTabs,
} from './tab-state.ts'
import css from './tabs.module.css'

/** Main panel id of the tabs view. */
export const TABS_PANEL = 'tinyloop-tabs'

/** Drag-and-drop MIME type of a chat row or tab (same as the sidebar's). */
const CHAT_DRAG_TYPE = 'application/x-tinyloop-chat'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    tinyloopTabs: unknown
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /** One chat of the tabs view, bound to that chat's Session. */
    'tinyloop.tabs.conversation': { kind: 'single'; scope: 'session'; inject: TabConversationInjected }
  }
}

/** Navigation injected into each pane's conversation. */
export interface TabConversationInjected {
  /** Open a Workspace's blank chat from the new-chat folder picker. */
  readonly openWorkspace: WorkspaceSelectedHandler
}

/** Registration share of the tabs view. */
export interface TabsInjected {
  readonly tabs: ChatTabs
  /** Session references of the open tabs, by chat id. */
  readonly references: Cell<ReadonlyMap<string, SessionReference>>
  readonly sessions: Source<{ readonly byId: Readonly<Record<string, SessionRow>> }>
  /** Leave the tabs view and show one chat in the normal view. */
  readonly openFull: (sessionId: string) => void
}

type PageProps = PropsRuntime<'main'> & PropsRenderSlots<'tinyloop.tabs.conversation'> & InjectFace<TabsInjected>

const title = (row: SessionRow | undefined): string => row === undefined || row.displayTitle === '' ? 'New chat' : row.displayTitle

function dragged(event: DragEvent): boolean {
  return event.dataTransfer.types.includes(CHAT_DRAG_TYPE)
}

function droppedChat(event: DragEvent): string | null {
  event.preventDefault()
  const id = event.dataTransfer.getData(CHAT_DRAG_TYPE)
  return id === '' ? null : id
}

/**
 * The tabs view: tab strip, panes and the split drop zone.
 * @param props - tab state, references and the pane conversation slot.
 * @returns the view.
 */
export function TabsPage({ tabs, references, sessions, openFull, SessionProvider, renderSlot }: PageProps) {
  const state = useCell(tabs.state)
  const refs = useCell(references)
  const byId = useSource(sessions).byId
  const [dropPane, setDropPane] = useState<number | 'split' | 'strip' | null>(null)
  const panesRef = useRef<HTMLDivElement>(null)
  const dragging = useChatDrag()
  const hidden = state.tabs.filter(id => !state.panes.includes(id))
  const canSplit = state.panes.length < MAX_PANES && hidden.length > 0

  const dropTarget = (key: number | 'split' | 'strip', onDrop: (id: string) => void) => ({
    onDragOver: (event: DragEvent) => {
      if (!dragged(event)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
      setDropPane(key)
    },
    onDragLeave: (event: DragEvent) => {
      if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
      setDropPane(current => current === key ? null : current)
    },
    onDrop: (event: DragEvent) => {
      setDropPane(null)
      const id = droppedChat(event)
      if (id !== null) onDrop(id)
    },
    'data-drop': dropPane === key ? '' : undefined,
  })

  const startResize = (index: number) => (event: ReactPointerEvent<HTMLDivElement>) => {
    const row = panesRef.current
    if (event.button !== 0 || row === null) return
    event.preventDefault()
    const handle = event.currentTarget
    handle.setPointerCapture(event.pointerId)
    let last = event.clientX
    const width = row.getBoundingClientRect().width
    const move = (moveEvent: PointerEvent) => {
      const delta = (moveEvent.clientX - last) / width
      last = moveEvent.clientX
      if (delta !== 0) tabs.update(current => resizePanes(current, index, delta))
    }
    const end = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', end)
      handle.removeEventListener('pointercancel', end)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', end)
    handle.addEventListener('pointercancel', end)
  }

  return (
    <div className={css.root} data-tinyloop-tabs="" data-dragging={dragging ? '' : undefined}>
      <div className={css.strip} role="tablist" aria-label="Open chats" {...dropTarget('strip', (id) => { tabs.update(current => showTab(current, id)) })}>
        <div className={css.tabList}>
          {state.tabs.map((id) => {
            const pane = state.panes.indexOf(id)
            const row = byId[id]
            return (
              <div
                key={id}
                role="tab"
                className={css.tab}
                aria-selected={pane >= 0}
                data-focused={pane >= 0 && pane === state.focus ? '' : undefined}
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.setData(CHAT_DRAG_TYPE, id)
                  event.dataTransfer.effectAllowed = 'copyMove'
                }}
                onAuxClick={(event) => { if (event.button === 1) tabs.update(current => closeTab(current, id)) }}
                title={title(row)}
              >
                <button type="button" className={css.tabLabel} onClick={() => { tabs.update(current => showTab(current, id)) }}>
                  {row?.running === true && <span className={css.pulseDot} />}
                  <span className={css.clip}>{title(row)}</span>
                  {pane >= 0 && state.panes.length > 1 && <span className={css.paneNo}>{pane + 1}</span>}
                </button>
                <button type="button" className={css.tabClose} aria-label={`Close tab ${title(row)}`} onClick={() => { tabs.update(current => closeTab(current, id)) }}>
                  <CloseGlyph />
                </button>
              </div>
            )
          })}
        </div>
        <div className={css.stripActions}>
          <button
            type="button"
            className={css.stripButton}
            disabled={!canSplit}
            title={state.panes.length >= MAX_PANES ? `Up to ${MAX_PANES} chats side by side` : hidden.length === 0 ? 'Open another tab to split' : 'Show the next tab beside this one'}
            onClick={() => { tabs.update(splitNext) }}
          >
            <SplitGlyph /> Split
          </button>
          {state.panes.length > 1 && (
            <button type="button" className={css.stripButton} title="Keep only the focused pane" onClick={() => { tabs.update(onlyFocusedPane) }}>
              One pane
            </button>
          )}
        </div>
      </div>
      {state.panes.length === 0
        ? (
          <div className={css.empty}>
            <span className={css.emptyTitle}>No tabs open</span>
            <span>
              Ctrl click (Cmd click on a Mac) or middle click a chat in the sidebar, or right-click it and choose
              Open in new tab. Drag a chat here to open it.
            </span>
          </div>
        )
        : (
          <div ref={panesRef} className={css.panes}>
            {state.panes.map((id, index) => {
              const reference = refs.get(id)
              const row = byId[id]
              return (
                <div key={id} className={css.paneSlot} style={{ flexGrow: state.sizes[index] ?? 1 }}>
                  {index > 0 && <div className={css.resize} role="separator" aria-orientation="vertical" aria-label="Resize panes" onPointerDown={startResize(index - 1)} />}
                  <section
                    className={css.pane}
                    data-focused={state.panes.length > 1 && index === state.focus ? '' : undefined}
                    onPointerDownCapture={() => { tabs.update(current => focusPane(current, index)) }}
                    onFocusCapture={() => { tabs.update(current => focusPane(current, index)) }}
                    {...dropTarget(index, (dropped) => { tabs.update(current => showInPane(current, dropped, index)) })}
                  >
                    <header className={css.paneHead}>
                      {row?.running === true && <span className={css.pulseDot} />}
                      <span className={css.paneTitle}>{title(row)}</span>
                      <button type="button" className={css.paneButton} aria-label="Open in full view" title="Open in full view" onClick={() => { openFull(id) }}>
                        <ExpandGlyph />
                      </button>
                      {state.panes.length > 1 && (
                        <button type="button" className={css.paneButton} aria-label="Close pane" title="Close pane (the tab stays open)" onClick={() => { tabs.update(current => closePane(current, index)) }}>
                          <CloseGlyph />
                        </button>
                      )}
                    </header>
                    <div className={css.paneBody}>
                      {reference === undefined
                        ? null
                        : (
                          <SessionProvider session={reference}>
                            {renderSlot('tinyloop.tabs.conversation', {})}
                          </SessionProvider>
                        )}
                    </div>
                  </section>
                </div>
              )
            })}
            {state.panes.length < MAX_PANES && (
              <div className={css.splitZone} {...dropTarget('split', (dropped) => { tabs.update(current => splitTab(current, dropped)) })}>
                <span>Drop to split</span>
              </div>
            )}
          </div>
        )}
    </div>
  )
}

/**
 * Whether a chat row or tab is being dragged anywhere on the page.
 * @returns true from dragstart to dragend or drop.
 */
function useChatDrag(): boolean {
  const [dragging, setDragging] = useState(false)
  useEffect(() => {
    const start = (event: globalThis.DragEvent) => { setDragging(event.dataTransfer?.types.includes(CHAT_DRAG_TYPE) === true) }
    const end = () => { setDragging(false) }
    document.addEventListener('dragstart', start)
    document.addEventListener('dragend', end)
    document.addEventListener('drop', end)
    return () => {
      document.removeEventListener('dragstart', start)
      document.removeEventListener('dragend', end)
      document.removeEventListener('drop', end)
    }
  }, [])
  return dragging
}

/** Fixed Chat selection of a pane's conversation. */
function ChatOnlyView(props: ConversationViewsProps) {
  return <>{props.renderSlot('conversation.session', { view: 'chat' })}</>
}

const PANE_SLOTS = { views: ChatOnlyView }

/** Props of one pane's conversation. */
export type TabConversationProps = PropsRuntime<'tinyloop.tabs.conversation'> & PropsRenderFactories

/**
 * One pane's conversation: the stock content with its composer, chat view only.
 * @param props - the bound Session's hooks and the content factory.
 * @returns the conversation.
 */
export function TabConversation({
  sessionId, useSession, useConversation, useSessions, renderFactorySlot, openWorkspace,
}: TabConversationProps) {
  const session = useSession(value => value)
  const conversation = useConversation(value => value)
  const active = conversation.activeTargets.size > 0
    || (!session.blank && !session.awaitingFirstTurn)
    || session.running
  const shellPhase = active ? 'active' : session.promptAttempted ? 'engaging' : 'blank'
  const summaryBlank = useSessions(state => state.byId[sessionId]?.blank)
  const settling = shellPhase === 'blank' && session.openState === 'loading' && summaryBlank !== true
  const hero = shellPhase === 'blank' && (session.openState === 'open' || summaryBlank === true)
  const phase = settling ? 'settling' : hero ? 'hero' : 'active'
  return renderFactorySlot('conversation.content', { variant: 'embedded', phase, hero, onWorkspaceSelected: openWorkspace }, {
    slots: PANE_SLOTS,
  })
}

/** Registration share of the header's Tabs button. */
export interface TabsButtonInjected {
  readonly tabs: ChatTabs
  readonly sessionId: string
  /** Open the tabs view with this chat in it. */
  readonly openTabs: (sessionId: string) => void
}

/**
 * Header button that moves the open chat into the tabs view.
 * @param props - tab state and the chat on screen.
 * @returns the button.
 */
export function TabsHeaderButton({ tabs, sessionId, openTabs }: InjectFace<TabsButtonInjected>) {
  const count = useCell(tabs.state).tabs.length
  const open = useCallback(() => { openTabs(sessionId) }, [openTabs, sessionId])
  const label = count === 0 ? 'Open in tabs and split view' : `Open in tabs (${count} open)`
  return (
    <button type="button" className={css.headerButton} aria-label={label} title={label} onClick={open}>
      <SplitGlyph />
      {count > 0 && <span className={css.headerCount}>{count}</span>}
    </button>
  )
}

/**
 * Sidebar glyph of the tabs view.
 * @param props - requested size.
 * @returns the icon.
 */
export function TabsIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <SplitGlyph size={size} />
}

function SplitGlyph({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
      <path d="M12 4.5v15" />
    </svg>
  )
}

function CloseGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="m6 6 12 12M18 6 6 18" />
    </svg>
  )
}

function ExpandGlyph() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" />
    </svg>
  )
}
