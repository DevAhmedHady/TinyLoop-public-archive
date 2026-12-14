/** Settings › Models: live status on the NInfer card and the other local servers. */

import { useEffect, useRef, useState } from 'react'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings-models/client'
import { useCell, type Panels } from './data.ts'
import type { DeskData } from './desk.ts'
import type { TinyLoopRouteTest, TinyLoopServerStatus } from '../types.ts'
import rd from './redesign.module.css'
import { gib, modelName } from './format.ts'
import { tierShare } from './ServerCard.tsx'
import css from './tl.module.css'

/** Registration share. */
export interface SettingsInjected {
  panels: Panels
  desk: DeskData
}

type CardProps = PropsRuntime<'settings.models.provider-card'> & InjectFace<SettingsInjected>
type FooterProps = PropsRuntime<'settings.models.footer'> & InjectFace<SettingsInjected>

/**
 * Live status line on the card of the provider the panels probe (NInfer by default).
 * @param props - panel data and the card's row.
 * @returns the line.
 */
export function NinferCardStatus({ panels, desk, provider, keyConfigured }: CardProps) {
  const server = useCell(panels.overview)?.server ?? null
  return (
    <>
      <RouteExtras
        desk={desk}
        provider={provider.provider}
        keyConfigured={keyConfigured}
        isDefault={server?.provider === provider.provider}
      />
      {server?.provider === provider.provider && <ServerLine server={server} />}
    </>
  )
}

/**
 * Endpoint, key state and the Test / Replace key buttons of one provider row
 * (Chat Redesign); also marks the row local or hosted for the grouped list.
 */
interface RouteExtrasProps { desk: DeskData; provider: string; keyConfigured: boolean; isDefault: boolean }

function RouteExtras({ desk, provider, keyConfigured, isDefault }: RouteExtrasProps) {
  const info = useCell(useState(() => desk.route(provider))[0])
  const [test, setTest] = useState<TinyLoopRouteTest | 'testing' | null>(null)
  const here = useRef<HTMLDivElement>(null)
  const edit = () => {
    const row = here.current?.closest('li')
    const button = row?.querySelector<HTMLButtonElement>('button[aria-label^="Edit "]')
    button?.click()
    // The editor opens on the next render; put the focus on its key field.
    setTimeout(() => {
      const field = row?.querySelector<HTMLElement>('button[aria-label="Replace API key"], input[type="password"]')
      field?.focus()
      field?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }, 120)
  }
  if (info === null) return <div ref={here} data-tl-route="" />
  // DeepSeek's own rows are not pi-ai routes: they have no base URL here, only the official endpoint.
  const official = info.baseUrl === null && provider.includes('deepseek')
  const host = info.baseUrl === null ? (official ? 'api.deepseek.com' : 'no base URL') : info.baseUrl.replace(/^https?:\/\//u, '')
  const key = info.local && !info.hasKey
    ? 'no key'
    : info.hasKey || keyConfigured
      ? `Key ${info.keyHint === null ? 'set' : `••••${info.keyHint}`} · stored encrypted`
      : 'No key yet'
  return (
    <div ref={here} className={rd.routeLine} data-tl-route="" data-tl-local={info.local ? '' : undefined} data-tl-default={isDefault ? '' : undefined}>
      {isDefault && <span className={rd.defaultTag}>Default</span>}
      <span className={rd.routeText}>
        <span className={rd.mono}>{host}</span> · {key}
        {test !== null && test !== 'testing' && (
          <span className={test.ok ? rd.okText : rd.badText}>
            {' · '}{test.ok ? `answered in ${test.ms} ms${test.models !== null ? `, ${test.models} model${test.models === 1 ? '' : 's'}` : ''}` : `failed: ${test.error ?? 'no answer'}`}
          </span>
        )}
        {test === 'testing' && <span> · testing…</span>}
      </span>
      {info.baseUrl !== null && (
        <button type="button" className={rd.smallButton} disabled={test === 'testing'} onClick={() => { setTest('testing'); void desk.testRoute(provider).then(setTest) }}>Test</button>
      )}
      {!info.local && <button type="button" className={rd.smallButton} onClick={edit}>{info.hasKey || keyConfigured ? 'Replace key' : 'Add key'}</button>}
    </div>
  )
}

function ServerLine({ server }: { server: TinyLoopServerStatus }) {
  const tier = tierShare(server)
  return (
    <div className={css.cardExtra}>
      <span className={`${css.dot} ${server.online ? css.dotOn : css.dotOff}`} />
      <span>{server.online ? 'Running' : 'Not running'}</span>
      <span className={css.mono}>{server.address}</span>
      {server.version !== null && <span>· {server.version.split('+')[0]}</span>}
      {server.model !== null && <span>· {modelName(server.model)}</span>}
      {server.contextWindow !== null && <span>· {Math.round(server.contextWindow / 1024)}K context</span>}
      {tier !== null && <span>· Host tier {gib(server.hostUsedBytes)} / {gib(server.hostCapacityBytes)} GiB</span>}
    </div>
  )
}

/**
 * Local servers besides the configured ones, with whether they answer.
 * @param props - panel data.
 * @returns the block.
 */
export function LocalServers({ panels }: FooterProps) {
  const servers = useCell(panels.local)
  useEffect(() => { void panels.loadLocal() }, [panels])
  return (
    <div className={css.settingsBlock}>
      <div className={css.section}>Other local servers</div>
      {servers === null
        ? <div className={css.note}>Checking…</div>
        : servers.map(server => (
          <div key={server.id} className={css.serverRow}>
            <span className={`${css.dot} ${server.online ? css.dotOn : ''}`} />
            <span className={css.grow}>
              <strong>{server.name}</strong>
              <span className={css.dim}> · <span className={css.mono}>{server.baseUrl}</span></span>
            </span>
            <span className={server.online ? css.green : css.dim}>
              {server.online ? `running${server.models !== null ? ` · ${server.models} model${server.models === 1 ? '' : 's'}` : ''}` : 'not running'}
            </span>
          </div>
        ))}
      <div className={css.note}>
        Add one with “Add provider” above (OpenAI-compatible, its base URL); local servers need no key. Keys for hosted
        providers are stored encrypted with Windows (DPAPI) and never written in plain text.
      </div>
      <button type="button" className={css.link} style={{ alignSelf: 'flex-start' }} onClick={() => { void panels.loadLocal() }}>Check again</button>
    </div>
  )
}
