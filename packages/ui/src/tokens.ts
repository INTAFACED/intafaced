export const color = {
  base: '#000000',
  surface: '#0C0C0E',
  surfaceRaised: '#16161A',
  surfaceOverlay: '#232329',

  accent: '#FF6B00',
  accentBright: '#FF8A2B',
  accentDim: '#C24F00',
  accentGlow: 'rgba(255, 107, 0, 0.24)',

  azure: '#3BB3E4',
  azureDim: '#049DDC',

  border: 'rgba(255, 255, 255, 0.09)',
  borderStrong: 'rgba(255, 255, 255, 0.18)',
  borderAccent: 'rgba(255, 107, 0, 0.50)',

  text: '#F7F7F8',
  textMuted: '#A2A2AC',
  textFaint: 'rgba(247, 247, 248, 0.40)',
  textOnAccent: '#1A0A00',

  long: '#00C46A',
  longDim: '#00994F',
  short: '#FF3B5C',
  shortDim: '#D42B47',

  warn: '#FFB020',
  danger: '#FF3B5C',
  info: '#3BB3E4',
} as const;

export const font = {
  display: "'Orbitron', 'Rajdhani', system-ui, sans-serif",
  body: "'Inter', system-ui, -apple-system, sans-serif",
  mono: "'JetBrains Mono', 'SF Mono', ui-monospace, monospace",
} as const;

export const space = {
  px: '1px',
  0.5: '2px',
  1: '4px',
  2: '8px',
  3: '12px',
  4: '16px',
  5: '20px',
  6: '24px',
  8: '32px',
  10: '40px',
  12: '48px',
  16: '64px',
} as const;

export const radius = {
  none: '0',
  sm: '2px',
  md: '4px',
  lg: '8px',
  pill: '999px',
} as const;

export const border = {
  hairline: `1px solid ${color.border}`,
  strong: `1px solid ${color.borderStrong}`,
  accent: `1px solid ${color.borderAccent}`,
} as const;

export const blur = {
  panel: 'blur(12px)',
  heavy: 'blur(24px)',
} as const;

export const shadow = {
  glow: `0 0 12px ${color.accentGlow}`,
  glowStrong: `0 0 24px ${color.accentGlow}`,
  panel: '0 4px 16px rgba(0, 0, 0, 0.4)',
  modal: '0 16px 48px rgba(0, 0, 0, 0.6)',
} as const;

export const motion = {
  fast: '120ms cubic-bezier(0.4, 0, 0.2, 1)',
  base: '200ms cubic-bezier(0.4, 0, 0.2, 1)',
  slow: '320ms cubic-bezier(0.4, 0, 0.2, 1)',
} as const;

export const zIndex = {
  base: 0,
  panel: 10,
  overlay: 100,
  modal: 1000,
  toast: 2000,
} as const;

export const tokens = { color, font, space, radius, border, blur, shadow, motion, zIndex } as const;

export const CSS_VARS = {
  '--if-base': color.base,
  '--if-bg': 'var(--if-base)',
  '--if-surface': color.surface,
  '--if-surface-raised': color.surfaceRaised,
  '--if-surface-overlay': color.surfaceOverlay,
  '--if-accent': color.accent,
  '--if-accent-bright': color.accentBright,
  '--if-accent-dim': color.accentDim,
  '--if-accent-glow': color.accentGlow,
  '--if-azure': color.azure,
  '--if-azure-dim': color.azureDim,
  '--if-border': color.border,
  '--if-border-strong': color.borderStrong,
  '--if-border-accent': color.borderAccent,
  '--if-text': color.text,
  '--if-text-muted': color.textMuted,
  '--if-text-faint': color.textFaint,
  '--if-text-on-accent': color.textOnAccent,
  '--if-long': color.long,
  '--if-long-dim': color.longDim,
  '--if-short': color.short,
  '--if-short-dim': color.shortDim,
  '--if-warn': color.warn,
  '--if-danger': color.danger,
  '--if-info': color.info,
  '--if-font-display': font.display,
  '--if-font-body': font.body,
  '--if-font-mono': font.mono,
  '--if-radius-md': radius.md,
  '--if-radius-lg': radius.lg,
  '--if-blur-panel': blur.panel,
  '--if-shadow-glow': shadow.glow,
  '--if-shadow-panel': shadow.panel,
  '--if-shadow-modal': shadow.modal,
  '--if-motion-base': motion.base,
} as const;
