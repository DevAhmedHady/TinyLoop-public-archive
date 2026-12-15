/**
 * Settings pages of the Chat Redesign: Tools & shell, Limits, Keyboard and
 * About. Every value is read from the engine (agent-tinyloop `desk.ts`) or
 * from the app's shortcut catalog; nothing here changes the request bytes.
 */

import { useState } from 'react'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ShortcutCatalogEntry } from '@deepseek-ai/dsh-client-shortcuts/client'
import { useCell, type Panels } from './data.ts'
import { useSource, type DeskData } from './desk.ts'
import { modelName, tokens } from './format.ts'
import type { Source } from './Projects.tsx'
import css from './redesign.module.css'

/** Registration share. */
export interface SettingsPagesInjected {
  panels: Panels
  desk: DeskData
  shortcuts: Source<readonly ShortcutCatalogEntry[]> | null
}

type Props = InjectFace<SettingsPagesInjected>

function Page({ title, intro, children }: { title: string; intro: string; children: React.ReactNode }) {
  return (
    <div className={css.page}>
      <h2 className={css.pageTitle}>{title}</h2>
      <p className={css.pageIntro}>{intro}</p>
      {children}
    </div>
  )
}

function Rows({ rows }: { rows: readonly (readonly [string, React.ReactNode])[] }) {
  return (
    <div className={css.rows}>
      {rows.map(([label, value]) => (
        <div key={label} className={css.row}>
          <span className={css.rowLabel}>{label}</span>
          <span className={css.rowValue}>{value}</span>
        </div>
      ))}
    </div>
  )
}

/**
 * Tools & shell: the six tools the model gets, the shell and the commands the policy blocks.
 * @param props - engine facts.
 * @returns the page.
 */
export function ToolsPage({ desk }: Props) {
  const info = useCell(desk.engine(null))
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const policy = info?.blockedPolicy
  const disabledNames = policy === undefined ? [] : policy.builtIn.filter(rule => !rule.enabled).map(rule => rule.name)
  const extraPatterns = policy === undefined ? [] : policy.extra
  const hasOverrides = disabledNames.length > 0 || extraPatterns.length > 0

  async function save(nextDisabled: readonly string[], nextExtra: readonly string[]): Promise<boolean> {
    setBusy(true)
    setError(null)
    const err = await desk.saveBlockedPolicy(nextDisabled, nextExtra)
    setBusy(false)
    if (err !== null) {
      setError(err)
      return false
    }
    return true
  }

  function toggleBuiltIn(name: string, enabled: boolean) {
    const next = enabled
      ? [...disabledNames, name]
      : disabledNames.filter(item => item !== name)
    void save(next, extraPatterns)
  }

  function addExtra() {
    const trimmed = draft.trim()
    if (trimmed === '') return
    if (extraPatterns.includes(trimmed)) {
      setDraft('')
      return
    }
    void save(disabledNames, [...extraPatterns, trimmed]).then((ok) => { if (ok) setDraft('') })
  }

  function removeExtra(pattern: string) {
    void save(disabledNames, extraPatterns.filter(item => item !== pattern))
  }

  function resetDefaults() {
    void save([], [])
  }

  return (
    <Page
      title="Tools & shell"
      intro="The model gets eleven built-in tools. Their definitions are part of the frozen request prefix, so they stay cached."
    >
      {info === null ? <p className={css.pageIntro}>Loading…</p> : (
        <>
          <h3 className={css.groupHead}>TOOLS</h3>
          <div className={css.rows}>
            {info.tools.map(tool => (
              <div key={tool.name} className={css.row}><span className={`${css.rowLabel} ${css.mono}`}>{tool.name}</span><span className={css.rowValue}>{tool.description}</span></div>
            ))}
          </div>
          <h3 className={css.groupHead}>SHELL</h3>
          <Rows rows={[
            ['Shell', info.shell === 'powershell' ? 'Windows PowerShell' : info.shell],
            ['Timeout', `${info.shellTimeoutS.default} s by default, at most ${info.shellTimeoutS.max} s per command`],
            ['Pagers', 'off (git and other pagers print straight to the output)'],
            ['Output', 'the last 200 lines or 8,000 characters; the rest goes to a file in the run folder'],
            [
              'Task list',
              <button
                key="todo-placement"
                type="button"
                className={css.smallButton}
                disabled={busy}
                onClick={() => {
                  const next = info.todoPlacement === 'sidebar' ? 'inline' : 'sidebar'
                  setBusy(true)
                  void desk.saveTodoPlacement(next).finally(() => { setBusy(false) })
                }}
              >
                {info.todoPlacement === 'sidebar' ? 'In the Inspector' : 'Own card above the composer'}
              </button>,
            ],
          ]} />
          <div className={css.groupHeadRow}>
            <h3 className={css.groupHead}>BLOCKED COMMANDS</h3>
            {hasOverrides && (
              <button type="button" className={css.linkButton} disabled={busy} onClick={resetDefaults}>Reset defaults</button>
            )}
          </div>
          <div className={css.rows}>
            {info.blockedPolicy.builtIn.map(rule => (
              <div key={rule.name} className={css.ruleRow}>
                <span className={css.ruleName} data-off={rule.enabled ? undefined : 'true'}>{rule.name}</span>
                <button
                  type="button"
                  className={css.ruleToggle}
                  data-off={rule.enabled ? undefined : 'true'}
                  disabled={busy}
                  onClick={() => { toggleBuiltIn(rule.name, rule.enabled) }}
                >
                  {rule.enabled ? 'Blocked' : 'Allowed'}
                </button>
              </div>
            ))}
            {info.blockedPolicy.extra.map(pattern => (
              <div key={pattern} className={css.ruleRow}>
                <span className={`${css.ruleName} ${css.mono}`}>
                  {pattern}
                  <span className={css.ruleTag}>custom</span>
                </span>
                <button
                  type="button"
                  className={css.smallButton}
                  disabled={busy}
                  onClick={() => { removeExtra(pattern) }}
                >
                  Remove
                </button>
              </div>
            ))}
            <div className={css.ruleAdd}>
              <input
                type="text"
                className={css.ruleInput}
                value={draft}
                disabled={busy}
                placeholder="Add command or regex to block (e.g. \bcurl\b)"
                onChange={(event) => { setDraft(event.target.value) }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    addExtra()
                  }
                }}
              />
              <button type="button" className={css.smallButton} disabled={busy || draft.trim() === ''} onClick={addExtra}>Add</button>
            </div>
          </div>
          {error !== null && <p className={css.badText}>{error}</p>}
          <p className={css.pageIntro}>
            Destructive and external commands are blocked by default. Toggle built-in rules or add custom patterns above;
            a folder can also add rules with tinyloop.config.yaml.
          </p>
        </>
      )}
    </Page>
  )
}

/**
 * Limits: chat limits of the engine and the plan defaults.
 * @param props - engine facts.
 * @returns the page.
 */
export function LimitsPage({ desk }: Props) {
  const info = useCell(desk.engine(null))
  return (
    <Page title="Limits" intro="When a chat or a plan step reaches a limit, TinyLoop stops it and says why.">
      {info === null ? <p className={css.pageIntro}>Loading…</p> : (
        <>
          <h3 className={css.groupHead}>CHAT (EACH MESSAGE)</h3>
          <Rows rows={[
            ['Model requests', info.limits.maxTurns > 0 ? String(info.limits.maxTurns) : 'no cap (loop guards stop real loops)'],
            ['Token budget', `${tokens(info.limits.tokenBudget)} per request (prompt + output)`],
            ['Auto-compact', `${info.autoCompact ? 'on' : 'off'} · Pi-style: summarizes when context is within 16K tokens of the window, keeps the last 20K verbatim (/autocompact)`],
            ['Wall clock', `${Math.round(info.limits.wallClockS / 60)} min`],
            ['Repeats', 'stops after 5 identical calls, or 6 rewordings of one command'],
          ]} />
          <h3 className={css.groupHead}>PLAN STEPS (DEFAULTS)</h3>
          <Rows rows={[
            ['Model requests', String(info.planDefaults.maxTurns)],
            ['Token budget', tokens(info.planDefaults.tokenBudget)],
            ['Repairs', `${info.planDefaults.repairAttempts} attempts after a failed check`],
            ['Wall clock', `${Math.round(info.planDefaults.wallClockS / 60)} min`],
            ['Verify timeout', `${info.planDefaults.verifyTimeoutS} s`],
          ]} />
          <p className={css.pageIntro}>A plan can set its own values under defaults: or per step.</p>
        </>
      )}
    </Page>
  )
}

const NONE: readonly ShortcutCatalogEntry[] = []
const NO_SHORTCUTS: Source<readonly ShortcutCatalogEntry[]> = { getSnapshot: () => NONE, subscribe: () => () => undefined }

/**
 * Keyboard: every app shortcut with its keys, from the app's catalog.
 * @param props - the catalog.
 * @returns the page.
 */
export function KeyboardPage({ shortcuts }: Props) {
  const rows = useSource(shortcuts ?? NO_SHORTCUTS)
  const shown = rows.filter(row => row.keys.length > 0)
  return (
    <Page title="Keyboard" intro="Shortcuts of the app. Ctrl K focuses the sidebar search.">
      <div className={css.rows}>
        <div className={css.row}>
          <span className={css.rowLabel}>Search chats and plans</span>
          <span className={css.rowValue}><kbd className={css.kbdKey}>Ctrl</kbd><kbd className={css.kbdKey}>K</kbd></span>
        </div>
        {shown.map(row => (
          <div key={row.id} className={css.row}>
            <span className={css.rowLabel}>{row.label}</span>
            <span className={css.rowValue}>{row.keys.map((key, index) => <kbd key={index} className={css.kbdKey}>{key}</kbd>)}</span>
          </div>
        ))}
      </div>
    </Page>
  )
}

/**
 * About: versions, the prefix, the model server and the credits.
 * @param props - engine facts and server status.
 * @returns the page.
 */
export function AboutPage({ desk, panels }: Props) {
  const info = useCell(desk.engine(null))
  const overview = useCell(panels.overview)
  const server = overview?.server ?? null
  return (
    <Page title="About" intro="TinyLoop: a lean local coding agent that runs small models and executes plans step by step.">
      <Rows rows={[
        ['TinyLoop engine', overview?.version ?? info?.version ?? '–'],
        ['Prefix hash', <span key="p" className={css.mono}>{(overview?.prefix ?? info?.prefix ?? '').slice(0, 8)}</span>],
        ['Model server', server === null ? '–' : `${server.online ? 'online' : 'offline'} · ${server.address}${server.version === null ? '' : ` · ${server.version.split('+')[0]}`}`],
        ['Model', server?.model == null ? '–' : modelName(server.model)],
      ]} />
      <h3 className={css.groupHead}>CREDITS</h3>
      <p className={css.pageIntro}>
        TinyLoop's desktop app is built on DeepSeek Harness (deepseek-ai/deepseek-harness) by DeepSeek, used under the MIT License.
        Copyright © DeepSeek. This build is not made or endorsed by DeepSeek.
      </p>
    </Page>
  )
}

/** Nav icons for the TinyLoop settings pages (16 px line icons, currentColor). */
function NavIcon({ size, d }: { size: number; d: readonly string[] }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {d.map(path => <path key={path} d={path} />)}
    </svg>
  )
}

const TOOLS_ICON = ['M4 17l6-6-6-6', 'M12 19h8'] as const
const LIMITS_ICON = ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'M12 6v6l4 2'] as const
const KEYBOARD_ICON = ['M3 6h18v12H3Z', 'M7 10h.01M11 10h.01M15 10h.01M7 14h10'] as const
const ABOUT_ICON = ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'M12 16v-4', 'M12 8h.01'] as const

export function ToolsIcon({ size }: { size: number }) { return <NavIcon size={size} d={TOOLS_ICON} /> }
export function LimitsIcon({ size }: { size: number }) { return <NavIcon size={size} d={LIMITS_ICON} /> }
export function KeyboardIcon({ size }: { size: number }) { return <NavIcon size={size} d={KEYBOARD_ICON} /> }
export function AboutIcon({ size }: { size: number }) { return <NavIcon size={size} d={ABOUT_ICON} /> }
