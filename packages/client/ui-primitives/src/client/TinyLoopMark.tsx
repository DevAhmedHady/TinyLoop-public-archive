/**
 * TinyLoop's mark: an open loop with an arrowhead and a centre dot, drawn in currentColor.
 * @param props.size - width and height in px (default 24).
 * @param props.className - extra class for layout placement.
 * @returns the mark svg (aria-hidden; pair with the product name for accessibility).
 */
export function TinyLoopMark({ size = 24, className }: { size?: number | undefined; className?: string | undefined }) {
  return (
    <svg width={size} height={size} className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M18.4 7.2A8 8 0 1 0 20 12" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" />
      <path d="M21.6 4.2 L21.2 9.6 L15.9 8.6 Z" fill="currentColor" />
      <circle cx={12} cy={12} r={2.4} fill="currentColor" />
    </svg>
  )
}
