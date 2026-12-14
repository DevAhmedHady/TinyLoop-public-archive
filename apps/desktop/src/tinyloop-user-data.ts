/**
 * TinyLoop: keep Electron's per-user data under `%APPDATA%\TinyLoop` (and the
 * platform equivalent) instead of the folder derived from the package name
 * (`@deepseek-ai/dsh-desktop`). Imported first by main.ts so it runs before any
 * `app.getPath('userData')` read. An explicit `--user-data-dir` (development)
 * wins. A folder left by an earlier build moves over once, when the new one is
 * absent; a failed move keeps using the old folder rather than losing settings.
 */
import { existsSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'

const LEGACY = ['@deepseek-ai', 'dsh-desktop']

if (!app.commandLine.hasSwitch('user-data-dir')) {
  const appData = app.getPath('appData')
  const target = join(appData, 'TinyLoop')
  const legacy = join(appData, ...LEGACY)
  let chosen = target
  if (!existsSync(target) && existsSync(legacy)) {
    try {
      renameSync(legacy, target)
    } catch (error) {
      // A locked or cross-volume folder stays where it is; the next start retries.
      console.warn(`tinyloop: could not move ${legacy} to ${target}: ${String(error)}`)
      chosen = legacy
    }
  }
  app.setPath('userData', chosen)
}
