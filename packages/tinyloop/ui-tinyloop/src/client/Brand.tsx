/** Sidebar brand: the TinyLoop tile, the name and the engine release. */

import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { useCell, type Panels } from './data.ts'
import css from './tl.module.css'

/** Registration share of the brand name. */
export interface BrandInjected {
  panels: Panels
}

/**
 * Accent tile with the loop glyph.
 * @param props - requested edge.
 * @returns the mark.
 */
export function TinyLoopMark({ size }: PropsRuntime<'sidebar.brand.mark'>) {
  return (
    <span className={css.brandTile} style={{ width: size, height: size }}>
      <svg width={size * 0.62} height={size * 0.62} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
        <path d="M19 12a7 7 0 1 1-2.05-4.95" />
        <path d="M19 4v4h-4" />
        <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
      </svg>
    </span>
  )
}

/**
 * "TinyLoop" over the engine release.
 * @param props - panel data.
 * @returns the name.
 */
export function TinyLoopName({ panels }: PropsRuntime<'sidebar.brand.name'> & InjectFace<BrandInjected>) {
  const version = useCell(panels.overview)?.version ?? null
  return (
    <span className={css.brandName}>
      <span className={css.brandTitle}>TinyLoop</span>
      <span className={css.brandSub}>{version === null ? 'local' : `v${version} · local`}</span>
    </span>
  )
}
