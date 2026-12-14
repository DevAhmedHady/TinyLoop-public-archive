/**
 * TinyLoop palette (Chat Redesign): the app's alias tokens, overridden for
 * both modes. The `--tl-*` tokens are this package's own, used by its panels
 * and by `tinyloop.css`.
 */

import type { ThemeTokenOverrides } from '@deepseek-ai/dsh-client-ui-theme/client'

type Pair = readonly [light: string, dark: string]

const PALETTE: Record<string, Pair> = {
  // Window, panels and cards.
  '--tl-window': ['#ECECF0', '#0F0F11'],
  '--tl-panel': ['#FFFFFF', '#1C1C1E'],
  '--tl-sidebar': ['rgba(246, 246, 249, 0.82)', 'rgba(40, 40, 44, 0.78)'],
  '--tl-card': ['#F5F5F7', '#2C2C2E'],
  '--tl-card-strong': ['#EDEDF0', '#3A3A3C'],
  '--tl-tool': ['#F7F7F9', '#232326'],
  '--tl-code': ['#F5F5F7', '#161618'],
  '--tl-code-deep': ['#EFEFF2', '#0E0E10'],
  '--tl-text': ['#1D1D1F', '#F5F5F7'],
  '--tl-text-2': ['#6E6E73', '#A1A1A6'],
  '--tl-text-3': ['#86868B', '#8E8E93'],
  '--tl-border': ['rgba(0, 0, 0, 0.07)', 'rgba(255, 255, 255, 0.08)'],
  '--tl-border-soft': ['rgba(0, 0, 0, 0.05)', 'rgba(255, 255, 255, 0.06)'],
  '--tl-accent': ['#0071E3', '#0A84FF'],
  '--tl-accent-soft': ['rgba(0, 113, 227, 0.10)', 'rgba(10, 132, 255, 0.16)'],
  '--tl-link': ['#0066CC', '#409CFF'],
  '--tl-green': ['#248A3D', '#30D158'],
  '--tl-orange': ['#C93400', '#FF9F0A'],
  '--tl-orange-text': ['#C93400', '#FFB340'],
  '--tl-red': ['#D70015', '#FF6961'],
  '--tl-add-bg': ['rgba(36, 138, 61, 0.10)', 'rgba(48, 209, 88, 0.13)'],
  '--tl-add-text': ['#1D6B32', '#7EE2A0'],
  '--tl-del-bg': ['rgba(215, 0, 21, 0.08)', 'rgba(255, 69, 58, 0.13)'],
  '--tl-del-text': ['#B4001A', '#FF9A93'],
  '--tl-pill': ['#FFFFFF', '#F5F5F7'],
  '--tl-pill-text': ['#1D1D1F', '#1C1C1E'],
  '--tl-shadow': ['0 1px 2px rgba(0,0,0,0.04), 0 8px 24px rgba(0,0,0,0.06)', '0 1px 2px rgba(0,0,0,0.3), 0 8px 24px rgba(0,0,0,0.25)'],

  // The app's own tokens, mapped onto the palette.
  '--dsw-alias-bg-base': ['#FFFFFF', '#1C1C1E'],
  '--dsw-alias-bg-layer-1': ['#F5F5F7', '#232326'],
  '--dsw-alias-bg-layer-2': ['#FFFFFF', '#2C2C2E'],
  '--dsw-alias-bg-layer-3': ['#F2F2F5', '#3A3A3C'],
  '--dsw-alias-bg-overlay': ['#FFFFFF', '#2C2C2E'],
  '--dsw-alias-bg-module-platform': ['#F5F5F7', '#232326'],
  '--dsw-alias-settings-card-fill': ['#F5F5F7', '#2C2C2E'],
  '--dsw-alias-card-fill': ['#F5F5F7', '#2C2C2E'],
  '--dsw-alias-card-fill-hover': ['#EDEDF0', '#333336'],
  '--dsw-alias-card-tile-fill': ['#F7F7F9', '#232326'],
  '--dsw-alias-label-primary': ['#1D1D1F', '#F5F5F7'],
  '--dsw-alias-label-secondary': ['#6E6E73', '#A1A1A6'],
  '--dsw-alias-label-tertiary': ['#86868B', '#8E8E93'],
  '--dsw-alias-label-caption': ['#86868B', '#8E8E93'],
  '--dsw-alias-label-dimmed': ['#AEAEB2', '#636366'],
  '--dsw-alias-border-l1': ['rgba(0, 0, 0, 0.04)', 'rgba(255, 255, 255, 0.04)'],
  '--dsw-alias-border-l2': ['rgba(0, 0, 0, 0.06)', 'rgba(255, 255, 255, 0.06)'],
  '--dsw-alias-border-l3': ['rgba(0, 0, 0, 0.07)', 'rgba(255, 255, 255, 0.08)'],
  '--dsw-alias-border-l4': ['rgba(0, 0, 0, 0.12)', 'rgba(255, 255, 255, 0.14)'],
  '--dsw-alias-state-business-primary': ['#0071E3', '#0A84FF'],
  '--dsw-alias-state-business-tertiary': ['rgba(0, 113, 227, 0.10)', 'rgba(10, 132, 255, 0.16)'],
  '--dsw-alias-button-info-fill': ['#0071E3', '#0A84FF'],
  '--dsw-alias-button-info-hover': ['#0077ED', '#409CFF'],
  '--dsw-alias-state-success-primary': ['#248A3D', '#30D158'],
  '--dsw-alias-state-warn-primary': ['#C93400', '#FF9F0A'],
  '--dsw-alias-state-error-primary': ['#D70015', '#FF6961'],
  '--dsw-alias-interactive-bg-hover': ['rgba(0, 0, 0, 0.04)', 'rgba(255, 255, 255, 0.06)'],
  '--dsw-alias-interactive-bg-active': ['rgba(0, 0, 0, 0.07)', 'rgba(255, 255, 255, 0.10)'],
  '--dsw-specific-bubble': ['#F0F0F3', '#2C2C2E'],
  '--dsw-specific-input-major': ['#FFFFFF', '#2C2C2E'],
  '--dsw-specific-selector': ['#F2F2F5', '#3A3A3C'],
  '--dsw-specific-sidebar-fill': ['#F6F6F9', '#1E1E21'],
  '--dsw-specific-sidebar-nav-item-active': ['rgba(0, 0, 0, 0.06)', 'rgba(255, 255, 255, 0.08)'],
  '--dsw-specific-menu': ['#FFFFFF', '#2C2C2E'],

  // Shape and type.
  '--dsw-radius-md': ['12px', '12px'],
  '--dsw-radius-lg': ['16px', '16px'],
  '--dsw-radius-xl': ['20px', '20px'],
  '--dsw-radius-panel': ['22px', '22px'],
  '--dsh-font-family-text-default': [
    "-apple-system, BlinkMacSystemFont, 'SF Pro Text', Inter, 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif",
    "-apple-system, BlinkMacSystemFont, 'SF Pro Text', Inter, 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif",
  ],
  '--dsh-font-family-code-default': [
    "'SF Mono', 'JetBrains Mono', 'Cascadia Mono', Consolas, monospace",
    "'SF Mono', 'JetBrains Mono', 'Cascadia Mono', Consolas, monospace",
  ],
}

/** The overrides as `ctx.theme.overrideTokens` takes them. */
export const TINYLOOP_TOKENS: ThemeTokenOverrides = Object.fromEntries(
  Object.entries(PALETTE).map(([name, [light, dark]]) => [name, { light, dark }]),
)
