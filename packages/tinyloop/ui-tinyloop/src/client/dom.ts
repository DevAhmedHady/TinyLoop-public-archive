/**
 * Shell controls that have no service a plugin can call, reached through the
 * page instead. Each is best-effort: when the control is not on the page the
 * call does nothing.
 */

/** Wait for an element, up to about a second. */
function waitFor<T extends Element>(find: () => T | undefined, then: (element: T) => void, tries = 25): void {
  const element = find()
  if (element !== undefined) then(element)
  else if (tries > 0) setTimeout(() => { waitFor(find, then, tries - 1) }, 40)
}

const byText = (selector: string, text: string) => (): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>(selector)].find(element => element.textContent.trim().startsWith(text))

/**
 * Open Settings on the Models page: the sidebar's settings button, or the
 * Settings item of the account menu that replaces it.
 */
export function openModelsSettings(): void {
  const showModels = (): void => {
    waitFor(byText('[role="dialog"] button, [role="dialog"] [role="tab"], [role="dialog"] [role="option"]', 'Models'), (nav) => { nav.click() })
  }
  const direct = [...document.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="dialog"]')]
    .find(button => button.className.includes('_trigger'))
  if (direct !== undefined) {
    direct.click()
    showModels()
    return
  }
  const menu = [...document.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="menu"]')]
    .find(button => button.className.includes('_trigger'))
  menu?.click()
  waitFor(byText('[role="menuitem"]', 'Settings'), (item) => {
    item.click()
    showModels()
  })
}

/** Select a conversation view tab by its label (e.g. "Changes"). */
export function selectViewTab(label: string): void {
  const tab = [...document.querySelectorAll<HTMLElement>('[role="tab"], button')]
    .find(element => element.textContent.trim().startsWith(label) && element.closest('header, [class*="_header"]') !== null)
  tab?.click()
}
