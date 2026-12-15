/** Right-sidebar run inspector: context, this run, changed files, server. */

import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { useCell, useSessionData, type Panels } from './data.ts'
import type { DeskData } from './desk.ts'
import { TodoCheckpoints } from './Chat.tsx'
import { selectViewTab } from './dom.ts'
import { decimalHours, gib, percent, tokens, workDuration } from './format.ts'
import { serverName, tierShare } from './ServerCard.tsx'
import css from './tl.module.css'

/** Registration share. */
export interface InspectorInjected {
  panels: Panels
  desk: DeskData
}

type Props = PropsRuntime<'sidebar.right.pane.tab'> & InjectFace<InspectorInjected>

/**
 * Render the inspector of the session the right sidebar belongs to.
 * @param props - session id and panel data.
 * @returns the inspector.
 */
export function Inspector({ sessionId, panels, desk }: Props) {
  const { data, requests } = useSessionData(panels, sessionId)
  const server = useCell(panels.overview)?.server ?? null
  const stats = data?.stats
  const contextWindow = server?.contextWindow ?? null
  const context = stats?.context ?? { prompt: 0, cached: 0, fresh: 0, output: 0 }
  const used = context.prompt + context.output
  const cachedShare = context.prompt === 0 ? null : context.cached / context.prompt
  const split = `${Math.round((context.cached / Math.max(1, used)) * 100)}%`
  const share = contextWindow === null || contextWindow === 0 ? null : used / contextWindow
  const files = data?.changes.filter(file => file.status !== 'unchanged') ?? []
  const tier = tierShare(server)
  const last = requests.at(-1)

  const revert = async (): Promise<void> => {
    if (files.length === 0) return
    const what = files.length === 1 ? files[0]?.path : `${files.length} files`
    if (!globalThis.confirm(`Revert ${what} to the last commit? Files this session created are deleted.`)) return
    await panels.revert(sessionId, files.map(file => file.path))
  }

  return (
    <div className={css.inspector}>
      <TodoCheckpoints panels={panels} desk={desk} sessionId={sessionId} placement="sidebar" />
      <div className={css.section}>Context</div>
      {stats === undefined || stats.requests === 0
        ? <div className={css.note}>Nothing sent yet. Token counts appear after the first request.</div>
        : (
          <div className={css.panel}>
            <div className={css.big}>
              <span className={css.bigValue}>{tokens(used)}</span>
              {contextWindow !== null && <span className={css.bigOf}>/ {tokens(contextWindow)}</span>}
              <span className={css.bigPct}>{percent(share)}</span>
            </div>
            {share !== null && (
              <div style={{ padding: '6px 12px 10px' }}>
                <div className={css.bar}>
                  <div
                    className={`${css.barFill} ${css.barSplit}`}
                    style={{ width: `${Math.min(100, share * 100)}%`, ['--tl-split' as string]: split }}
                  />
                </div>
              </div>
            )}
            <div className={css.legend}>
              <span className={css.swatch} /><span>Cached prompt</span><span>{tokens(context.cached)} · {percent(cachedShare)}</span>
            </div>
            <div className={css.legend}>
              <span className={`${css.swatch} ${css.swatchFresh}`} /><span>New prompt</span><span>{tokens(context.fresh)}</span>
            </div>
            <div className={css.legend}>
              <span className={`${css.swatch} ${css.swatchNone}`} /><span>Output</span><span>{tokens(context.output)}</span>
            </div>
          </div>
        )}

      <div className={css.section}>This run</div>
      <div className={css.panel}>
        <div className={css.kv}><span>Decode</span><span>{stats?.lastDecodeTokS == null ? '–' : `${Math.round(stats.lastDecodeTokS)} tok/s`}</span></div>
        <div className={css.kv}><span>First token</span><span>{stats?.lastFirstByteMs == null ? '–' : `${stats.lastFirstByteMs} ms`}</span></div>
        <div className={css.kv}><span>Requests · tool calls</span><span>{stats === undefined ? '–' : `${stats.requests} / ${stats.maxTurns} · ${stats.toolCalls}`}</span></div>
        <div className={css.kv}>
          <span>Prefix hash</span>
          <span className={css.mono}>{stats?.prefix ? stats.prefix.slice(0, 8) : '–'} {stats !== undefined && stats.requests > 0 && stats.prefixStableRequests === stats.requests ? <span className={css.green}>✓</span> : null}</span>
        </div>
      </div>
      {stats !== undefined && stats.requests > 0 && (
        <div className={css.note}>
          {stats.prefixStableRequests === stats.requests
            ? `Prefix unchanged across ${stats.requests} request${stats.requests === 1 ? '' : 's'}`
            : `Prefix changed: ${stats.prefixStableRequests} of ${stats.requests} requests kept it`}
          {last?.totalMs != null ? ` · last request ${(last.totalMs / 1000).toFixed(1)} s` : ''}
        </div>
      )}

      {data !== null && data.workHours.days.length > 0 && (
        <>
          <div className={css.section}>Working hours</div>
          <div className={css.panel}>
            <div className={css.kv}>
              <span>Total</span>
              <span className={css.mono} title={decimalHours(data.workHours.totalMs)}>
                {workDuration(data.workHours.totalMs)} ({decimalHours(data.workHours.totalMs)})
              </span>
            </div>
            {data.workHours.days.map(day => (
              <div key={day.date} className={css.kv}>
                <span className={css.mono}>{day.date}</span>
                <span className={css.mono} title={decimalHours(day.activeMs)}>{workDuration(day.activeMs)}</span>
              </div>
            ))}
          </div>
        </>
      )}

      <div className={css.section}>Changed files</div>
      {files.length === 0
        ? <div className={css.note}>{data?.workdir?.isRepo === false ? 'Not a git repository.' : 'No changes yet.'}</div>
        : (
          <>
            <div className={css.panel}>
              {files.map(file => (
                <div key={file.path} className={css.kv}>
                  <span className={css.mono} style={{ color: 'var(--tl-text)', overflow: 'hidden', textOverflow: 'ellipsis' }} title={file.path}>{file.path.split('/').at(-1)}</span>
                  <span className={css.mono}>
                    {file.added !== null && <span className={css.green}>+{file.added} </span>}
                    {file.removed !== null && <span className={css.red}>−{file.removed}</span>}
                    {file.added === null && file.removed === null && <span className={css.dim}>{file.status}</span>}
                  </span>
                </div>
              ))}
            </div>
            <div className={css.buttons}>
              <button type="button" className={css.button} onClick={() => { selectViewTab('Changes') }}>Review diff</button>
              <button type="button" className={css.button} onClick={() => { void revert() }}>Revert</button>
            </div>
          </>
        )}

      <div className={css.section}>Server</div>
      {server === null
        ? <div className={css.note}>No model server status.</div>
        : (
          <>
            <div className={css.panel}>
              <div className={css.kv}><span>{serverName(server)}</span><span className={css.mono}>{server.address}</span></div>
              <div className={css.kv}><span>Status</span><span className={server.online ? css.green : css.red}>{server.online ? (server.busy ? 'working' : 'online') : 'offline'}{server.version !== null ? <span className={css.dim}> · {server.version.split('+')[0]}</span> : null}</span></div>
              {tier !== null && (
                <>
                  <div className={css.kv}>
                    <span>Host tier</span><span>{gib(server.hostUsedBytes)} / {gib(server.hostCapacityBytes)} GiB</span>
                  </div>
                  <div style={{ padding: '0 12px 12px' }}>
                    <div className={css.bar}><div className={`${css.barFill} ${tier > 0.9 ? css.barWarn : ''}`} style={{ width: `${Math.min(100, tier * 100)}%` }} /></div>
                  </div>
                </>
              )}
              {server.cachedShare !== null && (
                <div className={css.kv}><span>Cache hits since start</span><span>{percent(server.cachedShare)}</span></div>
              )}
            </div>
            {tier !== null && tier > 0.9 && (
              <div className={css.warn}><span>⚠</span><span>Nearly full. Restored sessions may push out this session's cache.</span></div>
            )}
          </>
        )}
    </div>
  )
}
