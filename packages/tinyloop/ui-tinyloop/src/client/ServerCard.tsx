/** Sidebar foot: the model server card ("NInfer online · model · tok/s", Host tier bar). */

import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { TinyLoopServerStatus } from '../types.ts'
import { useCell, type Panels } from './data.ts'
import { gib, modelName } from './format.ts'
import css from './tl.module.css'

/** Registration share. */
export interface ServerCardInjected {
  panels: Panels
  openSettings: () => void
}

type Props = PropsRuntime<'sidebar.footer.action'> & InjectFace<ServerCardInjected>

/** Display name of a provider route. */
export function serverName(server: TinyLoopServerStatus): string {
  return server.provider === 'ninfer' ? 'NInfer' : server.provider
}

/** Host tier share, when the server reports it. */
export function tierShare(server: TinyLoopServerStatus | null): number | null {
  if (server?.hostUsedBytes == null || server.hostCapacityBytes == null || server.hostCapacityBytes === 0) return null
  return server.hostUsedBytes / server.hostCapacityBytes
}

/**
 * Render the card, or a status dot on the collapsed rail.
 * @param props - column state and the panel data.
 * @returns the card.
 */
export function ServerCard({ wide, panels, openSettings }: Props) {
  const server = useCell(panels.overview)?.server ?? null
  if (server === null) return null
  const dot = !server.online ? css.dotOff : server.busy ? css.dotBusy : css.dotOn
  if (!wide) {
    return <div className={css.serverRail} title={`${serverName(server)} ${server.online ? 'online' : 'offline'}`}><span className={`${css.dot} ${dot}`} /></div>
  }
  const tier = tierShare(server)
  const rate = server.decodeTokS === null ? null : `${Math.round(server.decodeTokS)} tok/s`
  return (
    <div className={css.serverCard} data-tinyloop-server>
      <div className={css.serverHead}>
        <span className={`${css.dot} ${dot}`} />
        <div className={css.grow}>
          <div className={css.serverTitle}>{serverName(server)} {server.online ? (server.busy ? 'working' : 'online') : 'offline'}</div>
          <div className={css.serverSub}>
            {server.online ? [modelName(server.model), rate].filter(Boolean).join(' · ') : (server.error ?? server.address)}
          </div>
        </div>
        <button type="button" className={css.headerButton} title="Models settings" onClick={openSettings}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
          </svg>
        </button>
      </div>
      {tier !== null && (
        <div className={css.serverTier} title={`Host tier ${gib(server.hostUsedBytes)} / ${gib(server.hostCapacityBytes)} GiB`}>
          <span>Host tier</span>
          <div className={css.bar}><div className={`${css.barFill} ${tier > 0.9 ? css.barWarn : ''}`} style={{ width: `${Math.min(100, tier * 100)}%` }} /></div>
          <span className={tier > 0.9 ? css.orange : undefined}>{Math.round(tier * 100)}%</span>
        </div>
      )}
    </div>
  )
}
