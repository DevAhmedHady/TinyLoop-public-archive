import { describe, expect, it } from 'vitest'
import {
  closePane, closeTab, EMPTY_TABS, MAX_PANES, MIN_PANE_SHARE, onlyFocusedPane, parseTabs, replaceTab,
  resizePanes, showInPane, showTab, splitNext, splitTab, type TabsState,
} from '../src/client/tab-state.ts'

const open = (...ids: string[]): TabsState => ids.reduce(showTab, EMPTY_TABS)

describe('chat tabs', () => {
  it('opens a chat as a tab in the focused pane', () => {
    const state = open('a', 'b')
    expect(state.tabs).toEqual(['a', 'b'])
    expect(state.panes).toEqual(['b'])
  })

  it('focuses the pane that already shows a chat instead of showing it twice', () => {
    const state = showTab(splitTab(open('a'), 'b'), 'a')
    expect(state.panes).toEqual(['a', 'b'])
    expect(state.focus).toBe(0)
  })

  it('replaces the focused tab on a plain open, keeping other tabs', () => {
    const state = replaceTab(open('a', 'b'), 'c')
    expect(state.tabs).toEqual(['a', 'c'])
    expect(state.panes).toEqual(['c'])
  })

  it('splits to the right of the focused pane, up to the limit', () => {
    let state = splitTab(splitTab(open('a'), 'b'), 'c')
    expect(state.panes).toEqual(['a', 'b', 'c'])
    expect(state.focus).toBe(2)
    expect(state.sizes).toHaveLength(MAX_PANES)
    state = splitTab(state, 'd')
    expect(state.panes).toEqual(['a', 'b', 'd'])
    expect(state.tabs).toEqual(['a', 'b', 'c', 'd'])
  })

  it('splits with the next tab that is not on screen', () => {
    const state = splitNext(open('a', 'b', 'c'))
    expect(state.panes).toEqual(['c', 'a'])
    expect(splitNext(splitNext(state))).toEqual(splitNext(state))
  })

  it('closing a shown tab shows a hidden one in its pane, or closes the pane', () => {
    const base = splitTab(open('a', 'b', 'c'), 'a')
    expect(base.panes).toEqual(['c', 'a'])
    const swapped = closeTab(base, 'c')
    expect(swapped.panes).toEqual(['b', 'a'])
    const collapsed = closeTab(swapped, 'b')
    expect(collapsed.panes).toEqual(['a'])
    expect(collapsed.sizes).toEqual([1])
    expect(closeTab(collapsed, 'a')).toEqual(EMPTY_TABS)
  })

  it('closing a pane keeps its tab', () => {
    const state = closePane(splitTab(open('a'), 'b'), 1)
    expect(state.panes).toEqual(['a'])
    expect(state.tabs).toEqual(['a', 'b'])
    expect(closePane(state, 0)).toBe(state)
  })

  it('keeps only the focused pane', () => {
    const state = onlyFocusedPane(splitTab(splitTab(open('a'), 'b'), 'c'))
    expect(state.panes).toEqual(['c'])
    expect(state.focus).toBe(0)
  })

  it('swaps panes when a shown chat is dropped on another pane', () => {
    const state = showInPane(splitTab(open('a'), 'b'), 'b', 0)
    expect(state.panes).toEqual(['b', 'a'])
    expect(state.focus).toBe(0)
  })

  it('resizes two neighbouring panes within the minimum share', () => {
    const state = resizePanes(splitTab(open('a'), 'b'), 0, 0.9)
    expect(state.sizes[0]).toBeCloseTo(1 - MIN_PANE_SHARE)
    expect(state.sizes[1]).toBeCloseTo(MIN_PANE_SHARE)
  })

  it('restores a saved state and drops what does not fit', () => {
    expect(parseTabs(null)).toEqual(EMPTY_TABS)
    const state = parseTabs({ tabs: ['a', 'b', 'a', 3], panes: ['b', 'x'], focus: 7, sizes: [0.1, 0.9] })
    expect(state).toEqual({ tabs: ['a', 'b'], panes: ['b'], focus: 0, sizes: [1] })
  })
})
