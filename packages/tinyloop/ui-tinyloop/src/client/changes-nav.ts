/**
 * Navigation and actions shared by the Changes view and the inline Inspector:
 * open the Changes view on one file, and confirm-then-revert files.
 * @module @deepseek-ai/dsh-client-ui-tinyloop/client/changes-nav
 */

import type { Panels } from './data.ts'
import { selectViewTab } from './dom.ts'

const focusListeners = new Set<(path: string) => void>()
let pendingFocus: string | null = null

/**
 * Open the Changes view on one file (it scrolls to the file and opens it).
 * @param path - the changed file.
 */
export function focusChange(path: string): void {
  pendingFocus = path
  for (const listener of focusListeners) listener(path)
  selectViewTab('Changes')
}

/**
 * Listen for focus requests; a request made before the view mounted is delivered at once.
 * @returns the unsubscribe function.
 */
export function onFocusChange(listener: (path: string) => void): () => void {
  if (pendingFocus !== null) {
    const path = pendingFocus
    pendingFocus = null
    listener(path)
  }
  const wrapped = (path: string): void => {
    pendingFocus = null
    listener(path)
  }
  focusListeners.add(wrapped)
  return () => { focusListeners.delete(wrapped) }
}

/** Confirm and revert files: to HEAD in a repository, else to how they were before this chat. */
export async function confirmRevert(panels: Panels, sessionId: string, paths: readonly string[], isRepo: boolean): Promise<void> {
  if (paths.length === 0) return
  const what = paths.length === 1 ? paths[0] : `${paths.length} files`
  const target = isRepo ? 'the last commit' : 'how it was before this chat changed it'
  if (!globalThis.confirm(`Revert ${what} to ${target}? Files this chat created are deleted.`)) return
  await panels.revert(sessionId, [...paths])
}
