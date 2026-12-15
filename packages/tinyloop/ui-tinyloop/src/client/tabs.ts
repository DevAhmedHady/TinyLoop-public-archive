/**
 * Chat tabs and split view (like Claude Desktop): which chats are open as
 * tabs, which of them the side-by-side panes show, and which pane has focus.
 * The state is a plain value changed only through the pure functions below;
 * `ChatTabs` holds it in a cell and keeps it in `localStorage`.
 */

import { Cell } from './data.ts'

/** Most panes shown side by side. */
export const MAX_PANES = 3

/** Narrowest share of the row a pane may be resized to. */
export const MIN_PANE_SHARE = 0.15

/** Open tabs and the panes that show them. */
export interface TabsState {
  /** Open chats, in tab-strip order. */
  readonly tabs: readonly string[]
  /** The chat each pane shows, left to right; every entry is in `tabs`. Empty only when `tabs` is. */
  readonly panes: readonly string[]
  /** Index of the focused pane. */
  readonly focus: number
  /** Width share of each pane; same length as `panes`, sums to 1. */
  readonly sizes: readonly number[]
}

/** No tabs open. */
export const EMPTY_TABS: TabsState = { tabs: [], panes: [], focus: 0, sizes: [] }

const even = (count: number): number[] => Array.from({ length: count }, () => 1 / count)

function withPanes(state: TabsState, panes: readonly string[], focus: number): TabsState {
  const sizes = panes.length === state.panes.length ? state.sizes : even(panes.length)
  return { ...state, panes, focus: Math.max(0, Math.min(focus, panes.length - 1)), sizes }
}

/**
 * Show a chat in the focused pane, adding it as a tab when it is not one.
 * A chat already shown in another pane gets the focus there instead.
 * @param state - current state.
 * @param id - chat to show.
 * @returns the next state.
 */
export function showTab(state: TabsState, id: string): TabsState {
  const tabs = state.tabs.includes(id) ? state.tabs : [...state.tabs, id]
  const shownAt = state.panes.indexOf(id)
  if (shownAt >= 0) return { ...state, tabs, focus: shownAt }
  if (state.panes.length === 0) return { tabs, panes: [id], focus: 0, sizes: [1] }
  const panes = state.panes.map((pane, index) => index === state.focus ? id : pane)
  return { ...state, tabs, panes }
}

/**
 * Show a chat in the focused pane in place of that pane's tab, as a plain
 * click on a link does in a browser tab. A chat that is already a tab is
 * shown as `showTab` shows it.
 * @param state - current state.
 * @param id - chat to show.
 * @returns the next state.
 */
export function replaceTab(state: TabsState, id: string): TabsState {
  const current = state.panes[state.focus]
  if (current === undefined || state.tabs.includes(id)) return showTab(state, id)
  const tabs = state.tabs.map(tab => tab === current ? id : tab)
  return { ...state, tabs, panes: state.panes.map((pane, index) => index === state.focus ? id : pane) }
}

/**
 * Show a chat in a new pane to the right of the focused one.
 * With all panes in use, the chat replaces the rightmost pane's.
 * @param state - current state.
 * @param id - chat to show.
 * @returns the next state.
 */
export function splitTab(state: TabsState, id: string): TabsState {
  if (state.panes.length === 0) return showTab(state, id)
  const tabs = state.tabs.includes(id) ? state.tabs : [...state.tabs, id]
  const shownAt = state.panes.indexOf(id)
  if (shownAt >= 0) return { ...state, tabs, focus: shownAt }
  if (state.panes.length >= MAX_PANES) {
    const last = state.panes.length - 1
    return { ...state, tabs, panes: state.panes.map((pane, index) => index === last ? id : pane), focus: last }
  }
  const at = state.focus + 1
  const panes = [...state.panes.slice(0, at), id, ...state.panes.slice(at)]
  return withPanes({ ...state, tabs }, panes, at)
}

/**
 * Add a pane that shows the next tab not on screen, or nothing when every tab is shown.
 * @param state - current state.
 * @returns the next state.
 */
export function splitNext(state: TabsState): TabsState {
  if (state.panes.length >= MAX_PANES) return state
  const hidden = state.tabs.filter(id => !state.panes.includes(id))
  const start = state.tabs.indexOf(state.panes[state.focus] ?? '')
  const next = hidden.find(id => state.tabs.indexOf(id) > start) ?? hidden[0]
  return next === undefined ? state : splitTab(state, next)
}

/**
 * Close a pane; its chat stays open as a tab. The last pane cannot be closed this way.
 * @param state - current state.
 * @param index - pane index.
 * @returns the next state.
 */
export function closePane(state: TabsState, index: number): TabsState {
  if (state.panes.length <= 1 || index < 0 || index >= state.panes.length) return state
  const panes = state.panes.filter((_, at) => at !== index)
  const focus = state.focus > index ? state.focus - 1 : state.focus === index ? Math.max(0, index - 1) : state.focus
  return withPanes(state, panes, focus)
}

/**
 * Close every pane but the focused one; their chats stay open as tabs.
 * @param state - current state.
 * @returns the next state.
 */
export function onlyFocusedPane(state: TabsState): TabsState {
  const focused = state.panes[state.focus]
  if (focused === undefined || state.panes.length === 1) return state
  return { ...state, panes: [focused], focus: 0, sizes: [1] }
}

/**
 * Close a tab. A pane that showed it shows a neighbouring tab that is not on
 * screen, or closes when there is none.
 * @param state - current state.
 * @param id - chat to close.
 * @returns the next state.
 */
export function closeTab(state: TabsState, id: string): TabsState {
  const at = state.tabs.indexOf(id)
  if (at < 0) return state
  const tabs = state.tabs.filter(tab => tab !== id)
  const shownAt = state.panes.indexOf(id)
  if (shownAt < 0) return { ...state, tabs }
  const hidden = tabs.filter(tab => !state.panes.includes(tab))
  const replacement = hidden.find(tab => tabs.indexOf(tab) >= at) ?? hidden.at(-1)
  if (replacement !== undefined) {
    return { ...state, tabs, panes: state.panes.map(pane => pane === id ? replacement : pane), focus: shownAt }
  }
  if (tabs.length === 0) return EMPTY_TABS
  return closePane({ ...state, tabs }, shownAt)
}

/**
 * Focus a pane.
 * @param state - current state.
 * @param index - pane index.
 * @returns the next state, or the same state when nothing changes.
 */
export function focusPane(state: TabsState, index: number): TabsState {
  if (index === state.focus || index < 0 || index >= state.panes.length) return state
  return { ...state, focus: index }
}

/**
 * Put a chat in a given pane (drag and drop). A chat shown in another pane swaps places with this pane's.
 * @param state - current state.
 * @param id - chat to show.
 * @param index - target pane.
 * @returns the next state.
 */
export function showInPane(state: TabsState, id: string, index: number): TabsState {
  if (index < 0 || index >= state.panes.length) return showTab(state, id)
  const tabs = state.tabs.includes(id) ? state.tabs : [...state.tabs, id]
  const from = state.panes.indexOf(id)
  const current = state.panes[index] as string
  const panes = state.panes.map((pane, at) => at === index ? id : at === from ? current : pane)
  return { ...state, tabs, panes, focus: index }
}

/**
 * Move the border between pane `index` and pane `index + 1`.
 * @param state - current state.
 * @param index - left pane of the border.
 * @param delta - change of the left pane's share (the right pane takes the opposite).
 * @returns the next state.
 */
export function resizePanes(state: TabsState, index: number, delta: number): TabsState {
  const left = state.sizes[index]
  const right = state.sizes[index + 1]
  if (left === undefined || right === undefined) return state
  const pair = left + right
  const nextLeft = Math.min(pair - MIN_PANE_SHARE, Math.max(MIN_PANE_SHARE, left + delta))
  const sizes = state.sizes.map((size, at) => at === index ? nextLeft : at === index + 1 ? pair - nextLeft : size)
  return { ...state, sizes }
}

/**
 * Read a saved state, dropping anything malformed.
 * @param value - parsed JSON.
 * @returns a consistent state.
 */
export function parseTabs(value: unknown): TabsState {
  if (typeof value !== 'object' || value === null) return EMPTY_TABS
  const raw = value as { tabs?: unknown; panes?: unknown; focus?: unknown; sizes?: unknown }
  const strings = (list: unknown): string[] => Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string' && item !== '') : []
  const tabs = [...new Set(strings(raw.tabs))]
  const panes = [...new Set(strings(raw.panes))].filter(id => tabs.includes(id)).slice(0, MAX_PANES)
  if (tabs.length === 0) return EMPTY_TABS
  if (panes.length === 0) panes.push(tabs[0] as string)
  const sizes = Array.isArray(raw.sizes) && raw.sizes.length === panes.length
    && raw.sizes.every(size => typeof size === 'number' && size >= MIN_PANE_SHARE)
    ? raw.sizes as number[]
    : even(panes.length)
  const total = sizes.reduce((sum, size) => sum + size, 0)
  const focus = typeof raw.focus === 'number' && Number.isInteger(raw.focus) ? raw.focus : 0
  return {
    tabs,
    panes,
    focus: Math.max(0, Math.min(focus, panes.length - 1)),
    sizes: sizes.map(size => size / total),
  }
}

const STORAGE_KEY = 'tinyloop.chatTabs.v1'

/** The tab state of this window, saved in `localStorage`. */
export class ChatTabs {
  /** Current state. */
  readonly state = new Cell<TabsState>(EMPTY_TABS)

  constructor() {
    try {
      const saved = typeof localStorage === 'undefined' ? null : localStorage.getItem(STORAGE_KEY)
      if (saved !== null) this.state.set(parseTabs(JSON.parse(saved)))
    } catch (error) {
      // A missing or unreadable store starts with no tabs.
      console.debug('ui-tinyloop: chat tabs not restored', error)
    }
  }

  /**
   * Apply a change and save the result.
   * @param change - one of this module's state functions.
   */
  update(change: (state: TabsState) => TabsState): void {
    const before = this.state.get()
    const after = change(before)
    if (after === before) return
    this.state.set(after)
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, JSON.stringify(after))
    } catch (error) {
      // Quota or private mode: the tabs still work for this window.
      console.debug('ui-tinyloop: chat tabs not saved', error)
    }
  }

  /** The chat in the focused pane, or null with no tabs. */
  focused(): string | null {
    const state = this.state.get()
    return state.panes[state.focus] ?? null
  }
}
