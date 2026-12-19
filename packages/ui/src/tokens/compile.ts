import { LIT_LOOK, roleNames, roleVar, type Role, type TypeRole } from '../lit/contracts.js';
import { CONSOLE_PALETTE, LIGHT_PALETTE, SHARED_ACCENTS, THEME_EXTRAS, V2_PALETTE } from './palette.js';
import { productNames, products, type Product } from './products/index.js';
import type { AppToken, OlderTextStep, RoleMap, TypeSet } from './products/shape.js';

export const cssValue = (v: string): string => v.replace(/#[0-9A-Fa-f]{3,8}\b/g, (m) => m.toLowerCase());

const decl = (vars: Record<string, string>, indent = '  ') =>
  Object.entries(vars)
    .map(([k, v]) => `${indent}${k}: ${cssValue(v)};`)
    .join('\n');

export const color = CONSOLE_PALETTE;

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

export function syncConsoleTokensCss(existingCss: string): string {
  const canonicalRgba = (v: string) => v.replace(/(\d+\.\d*?)0+(?=[,)])/g, '$1').replace(/\.([,)])/g, '$1');
  const rootDecls = Object.entries(CSS_VARS)
    .map(([k, v]) => `  ${k}: ${canonicalRgba(cssValue(v))};`)
    .join('\n');
  return existingCss.replace(/:root\s*\{[\s\S]*?\n\}/, `:root {\n${rootDecls}\n}`);
}

export const colors = {
  bg: V2_PALETTE.page,
  panel: V2_PALETTE.panel,
  field: THEME_EXTRAS.field,
  hover: THEME_EXTRAS.hover,
  raised: V2_PALETTE.raised,
  'pill-active': THEME_EXTRAS.pillActive,
  line: THEME_EXTRAS.line,
  'line-strong': THEME_EXTRAS.pillActive,
  'line-stronger': THEME_EXTRAS.lineStronger,
  'line-popup': 'rgba(255, 255, 255, 0.13)',
  fg: SHARED_ACCENTS.white,
  'fg-2': V2_PALETTE.text2,
  'fg-3': THEME_EXTRAS.fg3,
  'fg-disabled': THEME_EXTRAS.fgDisabled,
  'overlay-hover': 'rgba(255, 255, 255, 0.16)',
  'overlay-press': 'rgba(255, 255, 255, 0.22)',
  'overlay-disabled': 'rgba(255, 255, 255, 0.08)',
  menu: THEME_EXTRAS.menu,
  tooltip: THEME_EXTRAS.lineStronger,
  popover: THEME_EXTRAS.popover,
  up: V2_PALETTE.key,
  'up-text': V2_PALETTE.key,
  'on-up': V2_PALETTE.onKey,
  down: THEME_EXTRAS.down,
  'down-text': THEME_EXTRAS.downText,
  'on-down': SHARED_ACCENTS.white,
  'up-bg': THEME_EXTRAS.upBg,
  'down-bg': THEME_EXTRAS.downBg,
  'up-hover': THEME_EXTRAS.upHover,
  'down-hover': THEME_EXTRAS.downHover,
  'up-bg-soft': THEME_EXTRAS.upBgSoft,
  error: THEME_EXTRAS.error,
  'error-text': THEME_EXTRAS.errorText,
  lime: V2_PALETTE.key,
  'lime-hover': V2_PALETTE.keyHover,
  'lime-press': V2_PALETTE.keyPress,
  'on-lime': V2_PALETTE.onKey,
  'lime-soft': 'rgba(60, 224, 160, 0.16)',
  warn: THEME_EXTRAS.warn,
  'warn-text': THEME_EXTRAS.warnText,
  scrim: 'rgba(0, 0, 0, 0.68)',
  'ma-1': SHARED_ACCENTS.study1,
  'ma-2': SHARED_ACCENTS.study2,
  'ma-3': SHARED_ACCENTS.study3,
  'vol-up': THEME_EXTRAS.volUp,
  'vol-down': THEME_EXTRAS.volDown,
  grid: THEME_EXTRAS.popover,
  'alloc-1': V2_PALETTE.key,
  'alloc-2': THEME_EXTRAS.alloc2,
  'alloc-3': THEME_EXTRAS.alloc3,
  'alloc-4': THEME_EXTRAS.alloc4,
  'alloc-5': THEME_EXTRAS.lineStronger,
  'alloc-6': THEME_EXTRAS.line,
} as const;

export type ColorToken = keyof typeof colors;

export const redUpOverrides: Partial<Record<ColorToken, string>> = {
  up: THEME_EXTRAS.down,
  'up-text': THEME_EXTRAS.downText,
  'on-up': SHARED_ACCENTS.white,
  down: V2_PALETTE.key,
  'down-text': V2_PALETTE.key,
  'on-down': V2_PALETTE.onKey,
  'up-bg': THEME_EXTRAS.downBg,
  'down-bg': THEME_EXTRAS.upBg,
  'up-hover': THEME_EXTRAS.downHover,
  'down-hover': V2_PALETTE.keyPress,
};

export const fonts = {
  ui: "'Inter Variable', Inter, system-ui, -apple-system, 'Segoe UI', sans-serif",
  mono: "'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, monospace",
} as const;

export const textStyles = {
  '2xs': { size: '12px', line: '16px', weight: '500' },
  xs: { size: '12px', line: '16px', weight: '400' },
  sm: { size: '13px', line: '18px', weight: '400' },
  base: { size: '14px', line: '20px', weight: '400' },
  md: { size: '16px', line: '24px', weight: '500' },
  lg: { size: '20px', line: '28px', weight: '600' },
  xl: { size: '24px', line: '28px', weight: '600' },
  '2xl': { size: '28px', line: '34px', weight: '700' },
  'hero-pro': { size: '32px', line: '40px', weight: '700' },
  hero: { size: '48px', line: '58px', weight: '700' },
} as const;

export type TextToken = keyof typeof textStyles;

const trackingTight = '-0.02em';
export const tightTextTokens: readonly TextToken[] = ['hero'];

export const radii = {
  '2xs': '2px',
  xs: '4px',
  sm: '8px',
  md: '12px',
  lg: '16px',
  pill: '999px',
} as const;

const themeSpace = {
  '0-5': '2px',
  '1': '4px',
  '1-5': '6px',
  '2': '8px',
  '2-5': '10px',
  '3': '12px',
  '3-5': '14px',
  '4': '16px',
  '5': '20px',
  '6': '24px',
  '7': '28px',
  '8': '32px',
  '10': '40px',
  '12': '48px',
  '14': '56px',
  '16': '64px',
  '24': '96px',
} as const;

const themeShadows = { menu: '0 8px 24px rgba(0, 0, 0, 0.5)' } as const;

export const themeMotion = {
  ease: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
  fast: '120ms',
  menu: '160ms',
  tab: '150ms',
  flash: '600ms',
} as const;

const overlayMotion = {
  durations: { '50': '50ms', '100': '100ms', '200': '200ms', '250': '250ms', '300': '300ms', '600': '600ms' },
  curves: {
    short: 'cubic-bezier(0.22, 1, 0.36, 1)',
    medium: 'cubic-bezier(0.05, 0.39, 0.42, 0.94)',
    long: 'cubic-bezier(0, 0.55, 0.45, 1)',
    'in-out': 'cubic-bezier(0.42, 0, 0.58, 1)',
    standard: 'cubic-bezier(0.25, 0.1, 0.25, 1)',
  },
  enterDrop: '2.5rem',
} as const;

const motionDurationNames = [
  '--if-t-fast',
  '--if-t-menu',
  '--if-t-tab',
  '--if-t-flash',
  ...Object.keys(overlayMotion.durations).map((k) => `--if-dur-${k}`),
] as const;

export const sizes = {
  'topbar-h': '48px',
  'tab-gap': '24px',
  'nav-gap': '24px',
  'row-h': '60px',
  'book-row-h': '22px',
  'menu-item-h': '36px',
  'nav-menu-item-h': '56px',
  'container-max': '1224px',
  gutter: '24px',
  'ctl-h': '44px',
  'ctl-h-dense': '32px',
  'table-row-h': '40px',
  'table-row-h-dense': '32px',
  'table-head-h': '30px',
  'table-head-h-dense': '28px',
} as const;

export const aliases = {
  base: 'var(--if-bg)',
  focus: 'var(--if-lime)',
  'accent-text': 'var(--if-lime)',
} as const;

export const legacyVars = {
  '--font-weight-regular': '400',
  '--font-weight-medium': '500',
  '--font-weight-semibold': '600',
  '--leading-22': '22px',
  '--leading-32': '32px',
  '--radius-28': '28px',
} as const;

export const controlHeights = [28, 32, 40, 48, 56] as const;

export function cssVars(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(colors)) out[`--if-${k}`] = v;
  for (const [k, v] of Object.entries(aliases)) out[`--if-${k}`] = v;
  out['--if-font-ui'] = fonts.ui;
  out['--if-font-mono'] = fonts.mono;
  for (const [k, t] of Object.entries(textStyles)) {
    out[`--if-text-${k}`] = t.size;
    out[`--if-leading-${k}`] = t.line;
    out[`--if-weight-${k}`] = t.weight;
  }
  out['--if-tracking-tight'] = trackingTight;
  for (const [k, v] of Object.entries(radii)) out[`--if-r-${k}`] = v;
  for (const [k, v] of Object.entries(themeSpace)) out[`--if-space-${k}`] = v;
  for (const [k, v] of Object.entries(sizes)) out[`--if-${k}`] = v;
  out['--if-shadow-menu'] = themeShadows.menu;
  out['--if-ease'] = themeMotion.ease;
  out['--if-t-fast'] = themeMotion.fast;
  out['--if-t-menu'] = themeMotion.menu;
  out['--if-t-tab'] = themeMotion.tab;
  out['--if-t-flash'] = themeMotion.flash;
  for (const [k, v] of Object.entries(overlayMotion.durations)) out[`--if-dur-${k}`] = v;
  for (const [k, v] of Object.entries(overlayMotion.curves)) out[`--if-ease-${k}`] = v;
  out['--if-enter-drop'] = overlayMotion.enterDrop;
  return out;
}

export type TokenName = `--${string}`;
export const looks = { 'black-lime': {} } as const satisfies Record<string, Partial<Record<TokenName, string>>>;
export type LookId = keyof typeof looks;
export const defaultLook: LookId = 'black-lime';

export function renderTokensCss(): string {
  const redUp: Record<string, string> = {};
  for (const [k, v] of Object.entries(redUpOverrides)) redUp[`--if-${k}`] = v;
  const all: Record<string, Partial<Record<TokenName, string>>> = looks;
  if (Object.keys(all[defaultLook] ?? {}).length > 0) {
    throw new Error(`look ${defaultLook} is the default: write its values in the token maps above, not in looks`);
  }
  const lookBlocks = Object.entries(all)
    .filter(([id, vars]) => id !== defaultLook && Object.keys(vars).length > 0)
    .map(([id, vars]) => {
      const defined: Record<string, string> = {};
      for (const [k, val] of Object.entries(vars)) if (val !== undefined) defined[k] = val;
      return `\n/* Look "${id}": same names, its own values. */\n:root:where([data-look='${id}']) {\n${decl(defined)}\n}\n`;
    })
    .join('');
  return `/**
 * INTAFACED customer-app design tokens (UI-SPEC section 2).
 * GENERATED from src/tokens/ by src/tokens/generate.ts.
 * Do not edit by hand: theme/tokens.test.ts fails if the two drift.
 * Values are measured from okx.com (MEASURED-TOKENS.md) unless tokens.ts says otherwise.
 */

:root {
${decl(cssVars())}
}
${lookBlocks}
/* "Red for up" preference: the up/down pair swaps here, components never branch on it. */
[data-up-color='red'] {
${decl(redUp)}
}

@media (prefers-reduced-motion: reduce) {
  :root {
${motionDurationNames.map((name) => `    ${name}: 0ms;`).join('\n')}
  }
}
`;
}

export function renderLegacyCss(): string {
  return `/**
 * The customer app's older token names, loaded by the customer app only (app/redesign.css).
 * GENERATED from src/tokens/ (legacyVars) by src/tokens/generate.ts.
 * Do not edit by hand: theme/tokens.test.ts fails if the two drift. Write no new uses: use --if-* names.
 */

:root {
${decl(legacyVars)}
}
`;
}

const v = (name: string) => `var(--if-${name})`;

export const flat: RoleMap = {
  page: v('bg'),
  'page-2': v('bg'),
  field: 'none',
  'text-1': v('fg'),
  'text-2': v('fg-2'),
  'text-3': v('fg-3'),
  'text-disabled': v('fg-disabled'),
  line: v('line'),
  'line-strong': v('line-strong'),
  'grid-line': v('grid'),
  accent: v('lime'),
  'accent-hot': v('lime-hover'),
  'accent-deep': v('lime-press'),
  'accent-pair': v('lime'),
  'accent-text': v('accent-text'),
  'accent-fill': v('lime'),
  'accent-fill-2': v('lime-press'),
  'on-accent': v('on-lime'),
  up: v('up'),
  'on-market': v('bg'),
  down: v('down'),
  'up-text': v('up-text'),
  'down-text': v('down-text'),
  'solid-bg': v('panel'),
  'solid-bg-raised': v('raised'),
  'solid-bg-sunken': v('field'),
  'solid-lip': '0 0 0 0 transparent',
  'solid-rim': v('line'),
  'solid-rim-dim': v('line'),
  'solid-wall': 'transparent',
  'solid-shadow': 'none',
  sheen: 'linear-gradient(transparent, transparent)',
  'fill-shadow': 'none',
  'corner-glow': 'transparent',
  'top-glow': 'transparent',
  'header-tint': v('panel'),
  'study-1': v('ma-1'),
  'study-2': v('ma-2'),
  'study-3': v('ma-3'),
  'link-1': v('up'),
  'link-2': v('accent-text'),
  'link-3': v('warn-text'),
  'link-4': v('down'),
  'glass-bg': v('popover'),
  'glass-blur': 'none',
  'glass-rim': v('line-popup'),
  'glass-rim-dim': v('line-popup'),
  'glass-shadow': v('shadow-menu'),
  scrim: v('scrim'),
  veil: v('scrim'),
  'primary-bg': v('lime'),
  'primary-fg': v('on-lime'),
  'primary-shadow': 'none',
  'secondary-bg': v('field'),
  'secondary-fg': v('fg'),
  'secondary-shadow': 'none',
  'object-bg': v('panel'),
  'object-fg': v('fg'),
  'object-shadow': 'none',
  'object-spark-bg': v('lime'),
  'object-spark-fg': v('on-lime'),
  'control-bg': v('field'),
  'control-rim': v('line-strong'),
  'control-rim-active': v('fg-2'),
  focus: v('focus'),
  'legal-bg': v('panel'),
  'legal-fg': v('fg'),
  'legal-border': v('line-stronger'),
  'refusal-bg': v('panel'),
  'refusal-fg': v('fg'),
  'refusal-border': v('line-strong'),
  'warn-text': v('warn-text'),
  'error-text': v('error-text'),
  'test-tag-bg': v('field'),
  'test-tag-fg': v('fg-2'),
  'status-pending': v('warn-text'),
  'status-failed': v('error-text'),
  'status-done': v('up-text'),
  'status-unknown': v('fg-2'),
  'status-stale': v('warn-text'),
  'font-ui': v('font-ui'),
  'font-mono': v('font-mono'),
  'font-figure': v('font-ui'),
  'cents-size': '0.6em',
  'cents-shift': '0',
  'cents-tone': 'var(--lit-text-3)',
  'radius-panel': v('r-lg'),
  'radius-tile': v('r-md'),
  'radius-key': v('r-md'),
  'radius-control': v('r-sm'),
  'radius-mark': v('r-2xs'),
  'radius-chip': v('r-xs'),
  ease: v('ease'),
  'ease-spring': v('ease'),
  't-quick': v('t-fast'),
  't-base': v('t-tab'),
  't-slow': v('t-flash'),
  'gap-section': v('space-6'),
  'gap-item': v('space-3'),
  'pad-panel': v('space-4'),
  'row-h': v('row-h'),
  'table-head-h': v('table-head-h'),
  'control-h': v('ctl-h'),
  'legal-band-min-h': '44px',
  'topbar-h': v('topbar-h'),
  'dock-h': '0px',
};

export const litLight: Partial<RoleMap> = {
  page: LIGHT_PALETTE.page,
  'page-2': LIGHT_PALETTE.page2,
  field: 'radial-gradient(120% 60% at 50% -12%, rgba(255, 255, 255, 0.7), transparent 62%)',
  'text-1': LIGHT_PALETTE.text1,
  'text-2': LIGHT_PALETTE.text2,
  'text-3': LIGHT_PALETTE.text3,
  'text-disabled': LIGHT_PALETTE.textDisabled,
  line: 'rgba(13, 13, 12, 0.08)',
  'line-strong': 'rgba(13, 13, 12, 0.15)',
  'grid-line': 'var(--lit-line)',
  'accent-text': LIGHT_PALETTE.accentText,
  'on-accent': LIGHT_PALETTE.onAccent,
  'on-market': LIGHT_PALETTE.text1,
  'up-text': LIGHT_PALETTE.upText,
  'down-text': LIGHT_PALETTE.downText,
  'solid-bg': LIGHT_PALETTE.solidBg,
  'solid-bg-raised': LIGHT_PALETTE.solidBgRaised,
  'solid-bg-sunken': LIGHT_PALETTE.solidBgSunken,
  'solid-lip': 'inset 0 1px 0 rgba(255, 255, 255, 0.9), inset 0 -1px 0 rgba(13, 13, 12, 0.06)',
  'solid-wall': LIGHT_PALETTE.solidWall,
  'solid-rim': 'rgba(255, 255, 255, 0.95)',
  'solid-rim-dim': 'rgba(13, 13, 12, 0.08)',
  'solid-shadow': '0 2px 0 0 var(--lit-solid-wall), 0 24px 40px -26px rgba(30, 28, 20, 0.45)',
  'glass-bg': 'linear-gradient(180deg, rgba(251, 250, 247, 0.94), rgba(237, 236, 231, 0.9))',
  'glass-rim': 'rgba(255, 255, 255, 0.95)',
  'glass-rim-dim': 'rgba(13, 13, 12, 0.1)',
  'glass-shadow': 'inset 0 1px 0 rgba(255, 255, 255, 0.9), 0 16px 32px -14px rgba(30, 28, 20, 0.4)',
  scrim: 'rgba(13, 13, 12, 0.4)',
  veil: 'rgba(231, 229, 223, 0.7)',
  'primary-bg': `linear-gradient(180deg, ${LIGHT_PALETTE.primaryTop}, ${LIGHT_PALETTE.text1})`,
  'primary-fg': V2_PALETTE.key,
  'primary-shadow': 'inset 0 1px 0 rgba(255, 255, 255, 0.16), 0 8px 22px -10px rgba(13, 13, 12, 0.6)',
  'secondary-bg': `linear-gradient(180deg, ${LIGHT_PALETTE.secondaryTop}, ${LIGHT_PALETTE.secondaryBot})`,
  'secondary-fg': LIGHT_PALETTE.text1,
  'secondary-shadow': 'inset 0 1px 0 rgba(255, 255, 255, 0.95), inset 0 0 0 1px rgba(13, 13, 12, 0.08)',
  'object-bg': `radial-gradient(120% 90% at 0% 0%, rgba(255, 255, 255, 0.09), transparent 55%), linear-gradient(160deg, ${LIGHT_PALETTE.objectTop}, ${LIGHT_PALETTE.onAccent} 72%)`,
  'object-fg': LIGHT_PALETTE.objectFg,
  'object-shadow': `inset 0 1px 0 rgba(255, 255, 255, 0.14), inset 0 0 0 1px rgba(255, 255, 255, 0.06), 0 2px 0 0 ${SHARED_ACCENTS.black}, 0 26px 40px -22px rgba(30, 28, 20, 0.6)`,
  'control-bg': LIGHT_PALETTE.secondaryTop,
  'control-rim': 'rgba(13, 13, 12, 0.5)',
  'control-rim-active': 'rgba(13, 13, 12, 0.7)',
  focus: LIGHT_PALETTE.text1,
  'legal-bg': LIGHT_PALETTE.secondaryTop,
  'legal-fg': LIGHT_PALETTE.text1,
  'legal-border': LIGHT_PALETTE.text2,
  'refusal-bg': LIGHT_PALETTE.solidBgRaised,
  'refusal-fg': LIGHT_PALETTE.text1,
  'refusal-border': 'rgba(13, 13, 12, 0.2)',
  'warn-text': LIGHT_PALETTE.warnText,
  'error-text': LIGHT_PALETTE.errorText,
  'test-tag-bg': 'rgba(13, 13, 12, 0.06)',
  'test-tag-fg': LIGHT_PALETTE.text2,
  'status-pending': LIGHT_PALETTE.warnText,
  'status-failed': LIGHT_PALETTE.errorText,
  'status-done': LIGHT_PALETTE.upText,
  'status-unknown': LIGHT_PALETTE.text2,
  'status-stale': LIGHT_PALETTE.warnText,
};

export const solid: Partial<RoleMap> = {
  field: 'none',
  'glass-bg': 'var(--lit-solid-bg)',
  'glass-blur': 'none',
  sheen: 'linear-gradient(transparent, transparent)',
  veil: 'color-mix(in srgb, var(--lit-page) 86%, transparent)',
  'corner-glow': 'transparent',
};

export const flatTypeMap: Record<TypeRole, string> = {
  hero: 'hero',
  figure: 'xl',
  title: '2xl',
  heading: 'md',
  body: 'base',
  label: 'sm',
  micro: 'xs',
  pane: 'xl',
  caption: '2xs',
  readout: 'xs',
  notice: 'md',
  menu: 'md',
};

const roleNameMap = new Map<string, Role>(roleNames.map((r) => [r, r]));
const roleVars = (m: Partial<RoleMap>) => {
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(m)) {
    const role = roleNameMap.get(k);
    if (role !== undefined && val !== undefined) out[roleVar(role)] = val;
  }
  return out;
};
const typeRoleKeys: readonly TypeRole[] = [
  'hero',
  'figure',
  'title',
  'heading',
  'body',
  'label',
  'micro',
  'pane',
  'caption',
  'readout',
  'notice',
  'menu',
];
const typeVars = (set: TypeSet | null) => {
  const out: Record<string, string> = {};
  for (const k of typeRoleKeys) {
    const f = flatTypeMap[k];
    const t = set
      ? set[k]
      : { size: `var(--if-text-${f})`, line: `var(--if-leading-${f})`, weight: `var(--if-weight-${f})`, tracking: '0' };
    for (const part of ['size', 'line', 'weight', 'tracking'] as const) out[`--lit-type-${k}-${part}`] = t[part];
  }
  return out;
};

const olderText = (styles: Readonly<Record<string, OlderTextStep>>) =>
  Object.fromEntries(
    Object.entries(styles).flatMap(([k, [size, line, weight]]) => [
      [`--if-text-${k}`, size],
      [`--if-leading-${k}`, line],
      [`--if-weight-${k}`, weight],
    ]),
  );

const todayInLookRoles: Record<string, string> = {
  '--if-bg': 'var(--lit-page)',
  '--if-panel': 'var(--lit-solid-bg)',
  '--if-field': 'var(--lit-solid-bg-raised)',
  '--if-hover': 'var(--lit-solid-bg-raised)',
  '--if-raised': 'var(--lit-solid-bg-raised)',
  '--if-pill-active': 'color-mix(in srgb, var(--lit-text-1) 14%, var(--lit-solid-bg))',
  '--if-popover': 'var(--lit-solid-bg-raised)',
  '--if-menu': 'var(--lit-solid-bg-raised)',
  '--if-tooltip': 'var(--lit-solid-bg-raised)',
  '--if-line': 'var(--lit-line-strong)',
  '--if-line-strong': 'var(--lit-line-strong)',
  '--if-line-stronger': 'color-mix(in srgb, var(--lit-text-1) 24%, transparent)',
  '--if-line-popup': 'var(--lit-line-strong)',
  '--if-grid': 'var(--lit-line)',
  '--if-fg': 'var(--lit-text-1)',
  '--if-fg-2': 'var(--lit-text-2)',
  '--if-fg-3': 'var(--lit-text-3)',
  '--if-fg-disabled': 'var(--lit-text-disabled)',
  '--if-overlay-hover': 'color-mix(in srgb, var(--lit-text-1) 10%, transparent)',
  '--if-overlay-press': 'color-mix(in srgb, var(--lit-text-1) 15%, transparent)',
  '--if-overlay-disabled': 'color-mix(in srgb, var(--lit-text-1) 6%, transparent)',
  '--if-lime': 'var(--lit-text-1)',
  '--if-lime-hover': 'color-mix(in srgb, var(--lit-text-1) 88%, var(--lit-page))',
  '--if-lime-press': 'color-mix(in srgb, var(--lit-text-1) 76%, var(--lit-page))',
  '--if-on-lime': 'var(--lit-page)',
  '--if-lime-soft': 'color-mix(in srgb, var(--lit-text-1) 10%, transparent)',
  '--if-accent-text': 'var(--lit-text-1)',
  '--if-focus': 'var(--lit-focus)',
  '--if-alloc-1': 'var(--lit-text-1)',
  '--if-warn-text': 'var(--lit-warn-text)',
  '--if-error-text': 'var(--lit-error-text)',
  '--if-scrim': 'var(--lit-scrim)',
  '--if-up-bg': 'color-mix(in srgb, var(--if-up) 16%, transparent)',
  '--if-down-bg': 'color-mix(in srgb, var(--if-down) 16%, transparent)',
  '--if-up-bg-soft': 'color-mix(in srgb, var(--if-up) 12%, transparent)',
  '--if-font-ui': 'var(--lit-font-ui)',
  '--if-font-mono': 'var(--lit-font-figure)',
  '--if-r-md': 'var(--lit-radius-tile)',
  '--if-r-lg': 'var(--lit-radius-panel)',
  '--color-background': 'var(--lit-page)',
  '--color-shell': 'var(--lit-page-2)',
  '--color-surface': 'var(--lit-solid-bg)',
  '--color-surface-raised': 'var(--lit-solid-bg-raised)',
  '--color-selected': 'color-mix(in srgb, var(--lit-text-1) 10%, var(--lit-solid-bg))',
  '--color-accent': 'var(--lit-text-1)',
  '--color-text': 'var(--lit-text-1)',
  '--color-muted': 'var(--lit-text-2)',
  '--color-unavailable-text': 'var(--lit-text-2)',
  '--color-mix-secondary': 'var(--lit-text-3)',
  '--color-divider': 'var(--lit-line-strong)',
  '--color-border': 'var(--lit-line-strong)',
  '--color-search-border': 'var(--lit-line-strong)',
  '--color-destination-border': 'var(--lit-line-strong)',
};

const OPAQUE = '(prefers-contrast: more), (forced-colors: active), (prefers-reduced-transparency: reduce)';
const L = `:root:where([data-look='${LIT_LOOK}'])`;

const isProduct = (product: Product) =>
  product === 'desktop'
    ? `:not(${productNames
        .filter((name) => name !== 'desktop')
        .map((name) => `[data-product='${name}']`)
        .join(', ')})`
    : `[data-product='${product}']`;
const lookOf = (product: Product) => `:root:where([data-look='${LIT_LOOK}']${isProduct(product)})`;
const perProduct = (draw: (product: Product) => string) => productNames.map(draw).join('\n');

function ownBlocks(product: Product): string {
  const { own, widths = [] } = products[product];
  if (!own) return '';
  const scope = (mark = '') => `:root:where(${isProduct(product)}${mark})`;
  const inMedia = (media: string, list: readonly AppToken[]) => [
    '',
    `@media ${media} {`,
    `  ${scope()} {`,
    appBlock(list, '    ', own.prefix),
    '  }',
    '}',
  ];
  return [
    `${scope()} {`,
    appBlock(own.tokens, '  ', own.prefix),
    '}',
    ...widths.flatMap((w) => (w.own ? inMedia(w.media, w.own) : [])),
    ...(own.solid
      ? ['', `${scope("[data-surfaces='solid']")} {`, appBlock(own.solid, '  ', own.prefix), '}', ...inMedia(OPAQUE, own.solid)]
      : []),
  ].join('\n');
}

export function renderLitCss(): string {
  const missing = roleNames.filter((r) => !(r in flat) || productNames.some((p) => !(r in products[p].root)));
  if (missing.length > 0) throw new Error(`roles without a value: ${missing.join(', ')}`);
  return `/**
 * Volt role tokens (--lit-*). GENERATED from src/tokens/ by src/tokens/generate.ts.
 * Do not edit by hand: lit/lit.test.ts fails if the two drift. Names and meanings: src/lit/contracts.ts.
 * Loaded by the customer app only, after theme/tokens.css. Never imported by apps/admin.
 */

/* Without data-look on the root (the kit gallery's flat view): every role is today's skin, flat. */
:root {
${decl({ ...roleVars(flat), ...typeVars(null) })}
}

/* Each product's own set: the phone app, the desk, and the desktop app, which a page that marks no product takes too. */
${perProduct(
  (p) => `${lookOf(p)} {
${decl({ ...roleVars(products[p].root), ...typeVars(products[p].type) })}
}`,
)}

/* Volt, light: written and tested, behind the scheme switch; the beta is dark only. */
${L.replace('])', "][data-theme='light'])")} {
${decl(roleVars(litLight))}
}

/* Solid surfaces: the in-app switch, and automatically for more contrast, forced colours or reduced transparency. */
${L.replace('])', "][data-surfaces='solid'])")} {
${decl(roleVars(solid))}
}

@media ${OPAQUE} {
  ${L} {
${decl(roleVars(solid)).replace(/^/gm, '  ')}
  }
}

/* A product's own names: what it is drawn with that the others have no role for. */
${productNames.map(ownBlocks).filter(Boolean).join('\n\n')}

/* Pro density. */
${perProduct(
  (p) => `${lookOf(p).replace(/\)$/, "[data-mode='pro'])")} {
${decl(roleVars(products[p].dense))}
}`,
)}

/* What a product re-values at a narrower or a wider window. */
${productNames
  .flatMap((p) =>
    (products[p].widths ?? [])
      .filter((w) => w.root || w.type)
      .map(
        (w) => `@media ${w.media} {
  ${lookOf(p)} {
${decl({ ...roleVars(w.root ?? {}), ...(w.type ? typeVars(w.type) : {}) }, '    ')}
  }
}`,
      ),
  )
  .join('\n')}

/* Flat tiles on a board that asks for them (the markets board): its panels are tiles, in Simple too. */
${perProduct(
  (p) => `:where([data-look='${LIT_LOOK}']${isProduct(p)}) [data-panels='tiles'] {
${decl(roleVars(products[p].tiles))}
}`,
)}

/* Today's names in the look's roles (todayInLookRoles), and each product's steps for their text. */
:root[data-look='${LIT_LOOK}'] {
${decl(todayInLookRoles)}
}
${perProduct(
  (p) => `:root[data-look='${LIT_LOOK}']:where(${isProduct(p)}) {
${decl(olderText(products[p].olderText))}
}${(products[p].widths ?? [])
    .map((w) =>
      w.olderText
        ? `
@media ${w.media} {
  :root[data-look='${LIT_LOOK}']:where(${isProduct(p)}) {
${decl(olderText(w.olderText), '    ')}
  }
}`
        : '',
    )
    .join('')}`,
)}

/* Inside the desk's own frame (DeskShell): today's names again, since a custom property that reads another resolves where
   it is declared, and a person's own up and down colours are set in there. */
:where([data-look='${LIT_LOOK}']) [data-palette='lime-a'] {
${decl(todayInLookRoles)}
}

@media (prefers-reduced-motion: reduce) {
  ${L} {
    --lit-t-quick: 0ms;
    --lit-t-base: 0ms;
    --lit-t-slow: 0ms;
  }
}
`;
}

export const appStill: readonly AppToken[] = [
  ...['m-quick', 'm-tab', 'm-swap', 'm-sheet', 'm-flash', 'm-live', 'm-caret', 'm-track', 'm-held', 'm-stagger'].map(
    (n) => [n, '0ms', 'reduced motion'] as const,
  ),
  ['press', '1', 'reduced motion'],
  ['press-row', '1', 'reduced motion'],
  ['nudge', '0px', 'reduced motion'],
];

export const APP_SCOPE = "[data-system='app']";

const appBlock = (list: readonly AppToken[], indent: string, prefix = 'app') =>
  list.map(([name, value, note]) => `${indent}--${prefix}-${name}: ${value}; /* ${note.replaceAll('*/', '* /')} */`).join('\n');

const inProduct = (product: Product, scope: string) => `:where(:root${isProduct(product)}) ${scope}`;
const partsScope = (product: Product) => inProduct(product, product === 'desk' ? `:is(${APP_SCOPE}, .ds)` : APP_SCOPE);

export function renderAppCss(): string {
  return [
    '/**',
    " * The app's parts' tokens (--app-*), a set for each product. GENERATED from",
    ' * src/tokens/products/ by src/tokens/generate.ts. Do not edit by hand: src/app/app.test.ts fails if the two drift.',
    ' * Load after lit/lit.css and lit/fonts.css.',
    ' */',
    ...productNames.flatMap((product) => {
      const { frame, parts, widths = [] } = products[product];
      return [
        '',
        `${inProduct(product, `${APP_SCOPE}:not(.app-workspace)`)} {`,
        decl(roleVars(frame)),
        '}',
        '',
        `${partsScope(product)} {`,
        appBlock(parts, '  '),
        '}',
        ...widths.flatMap((w) =>
          w.parts ? ['', `@media ${w.media} {`, `  ${partsScope(product)} {`, appBlock(w.parts, '    '), '  }', '}'] : [],
        ),
      ];
    }),
    '',
    '@media (prefers-reduced-motion: reduce) {',
    `  ${APP_SCOPE}, .ds {`,
    appBlock(appStill, '    '),
    '  }',
    '}',
    '',
  ].join('\n');
}
