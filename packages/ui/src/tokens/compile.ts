import { LIT_LOOK, roleNames, roleVar, type Role, type TypeRole } from '../lit/contracts.js';
import { TITANIUM, CONSOLE_PALETTE, LIGHT_PALETTE, SHARED_ACCENTS, surfaceRoles, THEME_EXTRAS, V2_PALETTE } from './palette.js';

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

type RoleMap = Record<Role, string>;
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
  'cents-size': surfaceRoles.desk.cents.size,
  'cents-shift': surfaceRoles.desk.cents.shift,
  'cents-tone': surfaceRoles.desk.cents.tone,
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

const TILES: Partial<RoleMap> = {
  'radius-panel': '6px',
  'radius-tile': '6px',
  'solid-rim': 'rgba(239, 245, 242, 0)',
  'solid-rim-dim': 'rgba(239, 245, 242, 0)',
};

const limeABase = {
  page: V2_PALETTE.page,
  'page-2': V2_PALETTE.page,
  'solid-bg': V2_PALETTE.panel,
  'solid-bg-raised': V2_PALETTE.raised,
  'solid-bg-sunken': V2_PALETTE.page,
  line: V2_PALETTE.line,
  'line-strong': V2_PALETTE.line2,
  'grid-line': V2_PALETTE.grid,
  'text-1': V2_PALETTE.text1,
  'text-2': V2_PALETTE.text2,
  'text-3': V2_PALETTE.text3,
  'text-disabled': V2_PALETTE.text3,
  accent: V2_PALETTE.text1,
  'accent-pair': V2_PALETTE.text1,
  'accent-text': V2_PALETTE.text1,
  'accent-fill': V2_PALETTE.key,
  'accent-fill-2': V2_PALETTE.key,
  'on-accent': V2_PALETTE.onKey,
  'on-market': V2_PALETTE.page,
  'primary-bg': V2_PALETTE.key,
  'primary-fg': V2_PALETTE.onKey,
  'secondary-bg': V2_PALETTE.raised,
  'secondary-fg': V2_PALETTE.text1,
  up: V2_PALETTE.key,
  'up-text': V2_PALETTE.key,
  down: V2_PALETTE.down,
  'down-text': V2_PALETTE.down,
  'error-text': V2_PALETTE.down,
  'warn-text': V2_PALETTE.warn,
  'status-pending': V2_PALETTE.warn,
  'status-stale': V2_PALETTE.warn,
  'status-failed': V2_PALETTE.down,
  'status-done': V2_PALETTE.key,
  'status-unknown': V2_PALETTE.text2,
  'test-tag-fg': V2_PALETTE.text2,
  'object-fg': V2_PALETTE.text1,
  'top-glow': V2_PALETTE.topGlow,
  'header-tint': V2_PALETTE.headerTint,
  'link-1': V2_PALETTE.key,
  'link-2': V2_PALETTE.link2,
  'link-3': V2_PALETTE.warn,
  'link-4': V2_PALETTE.link4,
} satisfies Partial<RoleMap>;

export const limeA: Partial<RoleMap> = limeABase;

const litSharedDefaults = {
  'study-1': SHARED_ACCENTS.study1,
  'study-2': SHARED_ACCENTS.study2,
  'study-3': SHARED_ACCENTS.study3,
  'legal-fg': SHARED_ACCENTS.white,
  'font-mono': surfaceRoles.desk.fontMono,
  'radius-mark': '0.125rem',
  'radius-chip': '4px',
  'ease-spring': 'cubic-bezier(0.34, 1.4, 0.64, 1)',
  't-quick': '120ms',
  't-slow': '600ms',
  'table-head-h': '30px',
  'legal-band-min-h': '44px',
  'topbar-h': '56px',
  'dock-h': '4.8125rem',
} as const;

const voltDark: RoleMap = {
  ...limeABase,
  ...litSharedDefaults,
  'top-glow': 'transparent',
  'header-tint': 'var(--lit-solid-bg)',
  field: 'none',
  'accent-hot': SHARED_ACCENTS.white,
  'accent-deep': V2_PALETTE.raised,
  'solid-lip': 'none',
  'solid-rim': V2_PALETTE.line,
  'solid-rim-dim': V2_PALETTE.line,
  'solid-wall': V2_PALETTE.page,
  'solid-shadow': 'none',
  sheen: 'linear-gradient(transparent, transparent)',
  'fill-shadow': 'none',
  'corner-glow': 'color-mix(in srgb, var(--lit-accent) 10%, transparent)',
  'glass-bg': 'linear-gradient(transparent, transparent), rgba(15, 17, 23, 0.92)',
  'glass-blur': surfaceRoles.desk.blur,
  'glass-rim': V2_PALETTE.line2,
  'glass-rim-dim': V2_PALETTE.line2,
  'glass-shadow': '0 32px 80px rgba(0, 0, 0, 0.68), 0 4px 16px rgba(0, 0, 0, 0.42)',
  scrim: 'rgba(5, 7, 8, 0.72)',
  veil: 'rgba(5, 7, 8, 0.6)',
  'primary-shadow': 'none',
  'secondary-shadow': 'none',
  'object-bg': `radial-gradient(120% 90% at 0% 0%, rgba(239, 245, 242, 0.09), transparent 55%), linear-gradient(160deg, ${V2_PALETTE.raised}, ${V2_PALETTE.page} 72%)`,
  'object-shadow': `inset 0 0 0 1px ${V2_PALETTE.line2}, 0 30px 50px -24px rgba(0, 0, 0, 1)`,
  'object-spark-bg': `linear-gradient(180deg, ${V2_PALETTE.keyHover}, ${V2_PALETTE.key} 45%, ${V2_PALETTE.keyPress})`,
  'object-spark-fg': V2_PALETTE.onKey,
  'control-bg': V2_PALETTE.raised,
  'control-rim': 'rgba(239, 245, 242, 0.42)',
  'control-rim-active': 'rgba(239, 245, 242, 0.6)',
  focus: SHARED_ACCENTS.white,
  'legal-bg': V2_PALETTE.raised,
  'legal-border': V2_PALETTE.text2,
  'refusal-bg': V2_PALETTE.panel,
  'refusal-fg': SHARED_ACCENTS.refusalFg,
  'refusal-border': V2_PALETTE.line2,
  'test-tag-bg': 'rgba(239, 245, 242, 0.08)',
  'font-ui': surfaceRoles.desk.fontUi,
  'font-figure': surfaceRoles.desk.fontUi,
  'cents-size': surfaceRoles.desk.cents.size,
  'cents-shift': surfaceRoles.desk.cents.shift,
  'cents-tone': surfaceRoles.desk.cents.tone,
  'radius-panel': '12px',
  'radius-tile': '8px',
  'radius-key': '999px',
  'radius-control': '6px',
  ease: 'ease-out',
  't-base': '160ms',
  'gap-section': '16px',
  'gap-item': '10px',
  'pad-panel': '14px',
  'row-h': '41px',
  'control-h': '44px',
};

export const lit: RoleMap = voltDark;

export const litLight: Partial<RoleMap> = {
  ...voltDark,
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

export const pro: Partial<RoleMap> = {
  ...TILES,
  'gap-section': '12px',
  'gap-item': '8px',
  'pad-panel': '12px',
  'row-h': '36px',
};

export const litType: Record<TypeRole, { size: string; line: string; weight: string; tracking: string }> = {
  hero: { size: '28px', line: '34px', weight: '500', tracking: '-0.01em' },
  figure: { size: '22px', line: '27px', weight: '500', tracking: '-0.01em' },
  title: { size: '22px', line: '27px', weight: '500', tracking: '-0.01em' },
  heading: { size: '17px', line: '22px', weight: '500', tracking: '-0.006em' },
  body: { size: '13px', line: '20px', weight: '400', tracking: '0' },
  label: { size: '12px', line: '16px', weight: '500', tracking: '0' },
  micro: { size: '11px', line: '15px', weight: '500', tracking: '0' },
  pane: { size: '1.3125rem', line: '1.6875rem', weight: '400', tracking: '-0.00625rem' },
  caption: { size: '0.65625rem', line: '0.875rem', weight: '600', tracking: '0.03125rem' },
  readout: { size: '0.71875rem', line: '1.3125rem', weight: '400', tracking: '0' },
  notice: { size: '0.9375rem', line: '1.25rem', weight: '400', tracking: '0' },
  menu: { size: '0.875rem', line: '1.25rem', weight: '400', tracking: '0' },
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
const typeVars = (flatMode: boolean) => {
  const out: Record<string, string> = {};
  for (const k of typeRoleKeys) {
    const t = litType[k];
    const f = flatTypeMap[k];
    out[`--lit-type-${k}-size`] = flatMode ? `var(--if-text-${f})` : t.size;
    out[`--lit-type-${k}-line`] = flatMode ? `var(--if-leading-${f})` : t.line;
    out[`--lit-type-${k}-weight`] = flatMode ? `var(--if-weight-${f})` : t.weight;
    out[`--lit-type-${k}-tracking`] = flatMode ? '0' : t.tracking;
  }
  return out;
};

const todayText = (styles: Record<string, readonly [size: string, line: string, weight: string]>) =>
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
  ...todayText({
    '2xs': ['11px', '15px', '500'],
    xs: ['11px', '15px', '400'],
    sm: ['12px', '16px', '400'],
    base: ['13px', '20px', '400'],
    md: ['14px', '20px', '500'],
    lg: ['17px', '22px', '500'],
    xl: ['22px', '27px', '500'],
    '2xl': ['24px', '29px', '500'],
    'hero-pro': ['28px', '34px', '500'],
    hero: ['28px', '34px', '500'],
  }),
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

const L = `:root:where([data-look='${LIT_LOOK}'])`;

export function renderLitCss(): string {
  const missing = roleNames.filter((r) => !(r in flat) || !(r in lit));
  if (missing.length > 0) throw new Error(`roles without a value: ${missing.join(', ')}`);
  return `/**
 * Volt role tokens (--lit-*). GENERATED from src/tokens/ by src/tokens/generate.ts.
 * Do not edit by hand: lit/lit.test.ts fails if the two drift. Names and meanings: src/lit/contracts.ts.
 * Loaded by the customer app only, after theme/tokens.css. Never imported by apps/admin.
 */

/* Without data-look on the root (the kit gallery's flat view): every role is today's skin, flat. */
:root {
${decl({ ...roleVars(flat), ...typeVars(true) })}
}

/* Volt, dark: the look. */
${L} {
${decl({ ...roleVars(lit), ...typeVars(false) })}
}

/* Volt, light: written and tested, behind the scheme switch; the beta is dark only. */
${L.replace('])', "][data-theme='light'])")} {
${decl(roleVars(litLight))}
}

/* Solid surfaces: the in-app switch, and automatically for more contrast, forced colours or reduced transparency. */
${L.replace('])', "][data-surfaces='solid'])")} {
${decl(roleVars(solid))}
}

@media (prefers-contrast: more), (forced-colors: active), (prefers-reduced-transparency: reduce) {
  ${L} {
${decl(roleVars(solid)).replace(/^/gm, '  ')}
  }
}

/* Pro density. */
${L.replace('])', "][data-mode='pro'])")} {
${decl(roleVars(pro))}
}

/* Keys and fields are the desk's 32px from a tablet's width up, and a thumb's 44px on a phone. */
@media (min-width: 48rem) {
  ${L} {
    --lit-control-h: 32px;
  }
}

/* Flat tiles on a board that asks for them (the markets board): its panels are tiles, in Simple too. */
:where([data-look='${LIT_LOOK}']) [data-panels='tiles'] {
${decl(roleVars(TILES))}
}

/* Today's names in the look's roles (todayInLookRoles). */
:root[data-look='${LIT_LOOK}'] {
${decl(todayInLookRoles)}
}

/* Lime A on the perp desk, which keeps it behind the light scheme switch: its roles, and today's names re-declared in
   the same scope, since a custom property that reads another resolves where it is declared. */
:where([data-look='${LIT_LOOK}']) [data-palette='lime-a'] {
${decl({ ...roleVars(limeA), ...todayInLookRoles })}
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

export type AppToken = readonly [name: string, value: string, note: string];

const litRef = (role: string) => `var(--lit-${role})`;
const mix = (a: string, pct: number, b: string) => `color-mix(in srgb, ${a} ${pct}%, ${b})`;
const mixLab = (a: string, pct: number, b: string) => `color-mix(in oklab, ${a} ${pct}%, ${b})`;
const appRef = (name: string) => `var(--app-${name})`;

export const appRoles: readonly AppToken[] = [
  ['page', litRef('page'), 'the page'],
  ['panel', litRef('solid-bg'), 'a panel'],
  ['raised', litRef('solid-bg-raised'), 'a key, chip or chosen tab'],
  ['line', litRef('line'), 'a hairline'],
  ['line-2', litRef('line-strong'), 'a stronger hairline'],
  ['grid-line', litRef('grid-line'), "the laptop bar's foot"],
  ['text-1', litRef('text-1'), 'text'],
  ['text-2', litRef('text-2'), 'secondary text'],
  ['text-3', litRef('text-3'), 'quiet text'],
  ['key', litRef('primary-bg'), 'primary action and selection'],
  ['on-key', litRef('primary-fg'), 'text on the primary key'],
  ['gain', litRef('up'), 'a gain'],
  ['down', litRef('down'), 'a loss'],
  ['warn', litRef('warn-text'), 'warning or pending risk'],
  ['focus', litRef('focus'), 'the focus ring: never the colour of a lit or chosen thing'],
  ['control-rim-on', litRef('control-rim-active'), "a refused field's brighter rim (parts.css .field.bad, --control-rim-on)"],
  ['key-hover', mix(appRef('key'), 88, appRef('text-1')), 'the primary key, hovered'],
  ['key-press', mixLab(appRef('key'), 90, appRef('page')), 'the primary key, pressed'],
  ['key-wash', mixLab(appRef('key'), 10, 'transparent'), "the chosen chip's pill"],
  ['gain-wash', mixLab(appRef('gain'), 10, 'transparent'), "a rising figure's flash"],
  ['down-wash', mixLab(appRef('down'), 10, 'transparent'), "a falling figure's flash"],
  ['raised-hover', mix(appRef('text-1'), 8, appRef('raised')), 'a grey key, hovered'],
  ['row-hover', mix(appRef('raised'), 48, appRef('panel')), 'a row, hovered'],
  ['control-rim', mix(appRef('text-1'), 42, 'transparent'), "a line key's edge, hovered"],
  [
    'control-edge',
    surfaceRoles.app.ctlEdge,
    "a field's, switch's, tick box's or outline key's resting edge: opaque, 3:1 or more on page, panel and raised (WCAG 1.4.11)",
  ],
  ['ctl-edge', appRef('control-edge'), 'WCAG 1.4.11 resting control border alias (>= 3.0:1 on #0B0F10 and #111819)'],
  ['veil', mix(appRef('page'), 60, 'transparent'), 'under a sheet or the search'],
  ['font-ui', surfaceRoles.app.fontUi, 'text, controls and figures; the faces load from lit/fonts.css'],
  ['font-mono', surfaceRoles.app.fontMono, 'addresses and codes'],
  ['cents-tone', surfaceRoles.app.cents.tone, "cents' tone: solid full-weight cents"],
  ['hit', '44px', 'the smallest thing a thumb is asked to press'],
  ['focus-ring', `2px solid ${appRef('focus')}`, 'one focus ring everywhere'],
  ['focus-gap', '2px', "the ring's gap"],
  [
    'r-action',
    surfaceRoles.app.actionRadius,
    'action keys, as the desk builds them, in px: the app root is 14px, so a rem here draws wrong',
  ],
];

export const appTokens: readonly AppToken[] = [
  ['glow', litRef('top-glow'), 'indirect light'],
  ['canvas-light', 'radial-gradient(ellipse 78% 520px at 32% -18%,var(--app-glow),transparent 92%)', 'matte black titanium'],
  ['canvas-header', 'color-mix(in srgb,var(--lit-header-tint) 96%,transparent)', 'stationary header'],
  ['foil', appRef('text-1'), 'engraved lettering'],
  ['foil-alt', appRef('text-2'), 'fine engraving'],
  ['frost', 'blur(18px) saturate(75%)', 'thin glass'],
  ['glass-edge', mix(appRef('text-1'), 19, 'transparent'), 'reflected edge'],
  ['glass-shadow', '0 3px 5px -2px var(--app-shade-2),0 20px 46px -16px var(--app-shade-2)', 'floating elevation'],
  [
    'polish',
    'linear-gradient(165deg, color-mix(in srgb,var(--app-text-1) 9%,transparent),transparent 44%,color-mix(in srgb,var(--app-text-1) 3%,transparent))',
    'reflected light',
  ],
  [
    'ingot',
    'linear-gradient(165deg, var(--app-text-1), var(--app-key) 60%, color-mix(in srgb,var(--app-key) 86%,var(--app-text-3)))',
    'satin primary action',
  ],
  ['brushed', 'linear-gradient(117deg,var(--app-raised),var(--app-panel) 46%,var(--app-metal) 75%,var(--app-raised))', 'machined surface'],
  ['widget-limit', '42dvh', 'room for results above the phone keyboard'],
  ['command-inset', 'min(18dvh,160px)', 'desktop command window top'],
  ['canvas-width', '1280px', 'reading width'],
  [
    'glass-film',
    'var(--app-polish),linear-gradient(color-mix(in srgb,var(--app-raised) 69%,transparent),color-mix(in srgb,var(--app-panel) 75%,transparent))',
    'clear graphite lens',
  ],
  [
    'glass-rim',
    'inset 0 1px 0 color-mix(in srgb,var(--app-text-1) 34%,transparent), inset 0 0 0 1px var(--app-glass-edge),inset 0 -1px 1px var(--app-edge),inset 0 2px 5px var(--app-rim)',
    'rounded optical edge',
  ],
  ['balance-size', 'clamp(40px, 4.5vw, 64px)', 'currency and minor units'],
  ['balance-track', '-0.052em', 'display numerals'],
  ['press-scale', '0.965', 'tactile response'],
  ['glow-reach', '320px', 'how far down the top wash fades'],
  ['t-hero', '40px', 'the one monumental hero figure on phone, cents included'],
  ['lh-hero', '44px', ''],
  ['w-hero', surfaceRoles.app.weights.hero, 'Geist 400 monumental balance hierarchy'],
  ['t-title', '26px', 'a screen title'],
  ['lh-title', '32px', ''],
  ['w-title', surfaceRoles.app.weights.title, 'Geist 400 screen title'],
  ['t-head', '17px', 'a panel head'],
  ['lh-head', '22px', ''],
  ['lh-read', '24px', 'a help answer, read as prose'],
  ['w-head', surfaceRoles.app.weights.head, 'weight does the hierarchy'],
  ['t-body', '15px', 'names and figures in rows'],
  ['lh-body', '20px', ''],
  ['w-body', surfaceRoles.app.weights.body, 'names'],
  ['t-label', '13px', "labels, captions, the tab bar's words"],
  ['lh-label', '18px', ''],
  ['w-label', surfaceRoles.app.weights.label, ''],
  ['t-entry', '56px', 'the amount typed in Move money, the one size above the hero'],
  ['lh-entry', '60px', ''],
  ['w-figure', surfaceRoles.app.weights.figure, 'figures are regular'],
  ['w-strong', surfaceRoles.app.weights.strong, 'the heaviest weight'],
  ['cents', appRef('t-hero'), "cents, the figure's own size (solid full-weight cents)"],
  ['track-hero', '-0.03em', "the hero figure's tight tracking"],
  ['numerals', 'tabular-nums', 'figures are tabular'],
  ['sp-1', '4px', '4-point grid'],
  ['sp-2', '8px', ''],
  ['sp-3', '12px', ''],
  ['sp-4', '16px', ''],
  ['sp-5', '24px', ''],
  ['sp-6', '32px', ''],
  ['sp-7', '48px', ''],
  ['margin-phone', '16px', 'the page margin on a phone'],
  ['margin-laptop', '32px', 'the page margin on a laptop'],
  ['gap-panel', '8px', 'between panels'],
  ['pad', '16px', 'inside a panel: = the phone margin, so rows line up with the page edge'],
  ['content-max', '1376px', '1440 less two laptop margins'],
  ['article-max', '760px', 'a help answer read on a laptop'],
  ['row-1', '52px', 'a one-line row'],
  ['row-2', '60px', 'a two-line row'],
  ['row-card', '64px', 'a card row'],
  ['row-receipt', '40px', 'a receipt line'],
  ['row-head', '48px', "a panel's head"],
  ['key-h', '44px', 'a key: 44 on a phone, 40 on a laptop'],
  ['chip-h', '28px', 'a chip, drawn; its hit band is --app-hit'],
  ['field-h', '44px', '= the key, so a field and a key sit level'],
  ['icon-key', '44px', 'an icon-only key'],
  ['action-disc', '48px', "a floating quick action's tactile obsidian orb on phone"],
  ['avatar', '32px', 'drawn; its hit is --app-hit'],
  ['topbar-phone', '56px', "the phone's top bar"],
  ['topbar-laptop', '56px', "the laptop's top bar"],
  ['testbar-h', '0px', 'the TEST bar (hidden per project-state decision PR #4930)'],
  ['tabbar-h', '64px', 'the floating tab bar'],
  ['tabbar-inset', '12px', "the tab bar's distance from the screen's sides and foot"],
  ['sheet-w', '480px', 'Move money on a laptop'],
  ['sheet-w-wide', '820px', 'a sheet holding a multi-column table on a laptop'],
  ['sheet-tallest', '960px', 'a sheet with a keypad on a screen taller than a phone'],
  ['r-panel', '12px', 'a crisp obsidian panel'],
  ['r-sheet', '20px', "a sheet's top corners"],
  ['r-tile', '8px', 'a tile'],
  ['r-bento', '14px', 'a sculptural bento metric tile'],
  ['r-chip', '6px', 'a chip'],
  ['r-app-key', appRef('r-action'), 'a key'],
  ['r-field', '8px', 'a field'],
  ['r-round', '999px', 'the tab bar, avatars, discs, tags'],
  ['r-card', '18px', 'the CNC milled titanium metal card'],
  ['hairline', '1px', 'rows are divided, never boxed'],
  ['rim', mix(appRef('text-1'), 6, 'transparent'), "a panel's lit top edge"],
  ['rim-hi', mix(appRef('text-1'), 10, 'transparent'), 'the same on raised keys, tiles and orbs'],
  ['rim-e3', surfaceRoles.app.specularRim, 'neutral specular top hairline on elevated sheets'],
  ['edge', mix(appRef('text-1'), 3.5, 'transparent'), "a panel's side, so it parts from the page without a drawn border"],
  ['shade', mix(appRef('page'), 55, 'transparent'), 'contact shadow'],
  ['shade-2', mix(appRef('page'), 80, 'transparent'), 'cast shadow'],
  ['e0', appRef('page'), 'depth 0: the page'],
  ['e1', appRef('panel'), 'depth 1: panels'],
  ['e2', appRef('raised'), 'depth 2: keys, chips, the chosen tab'],
  ['e3', appRef('raised'), 'depth 3: sheets, menus, the tab bar'],
  [
    'e1-depth',
    `inset 0 1px 0 ${appRef('rim')}, 0 0 0 1px ${appRef('edge')}, 0 1px 2px ${appRef('shade')}, 0 12px 28px -18px ${appRef('shade-2')}`,
    'a panel',
  ],
  ['e2-depth', `inset 0 1px 0 ${appRef('rim-hi')}, 0 1px 2px ${appRef('shade')}`, 'a key or disc: its top edge only'],
  [
    'e3-depth',
    `inset 0 1px 0 ${appRef('rim-e3')}, 0 0 0 1px ${appRef('edge')}, 0 8px 16px -6px ${appRef('shade')}, 0 28px 56px -12px ${appRef('shade-2')}`,
    'floating sheets and bars with luminous emerald specular top hairline',
  ],
  ['e-sunk', `inset 0 1px 2px ${appRef('shade')}, inset 0 0 0 1px ${appRef('edge')}`, 'a pressed thing, a sunk box'],
  ['e-field', `inset 0 0 0 ${appRef('hairline')} ${appRef('ctl-edge')}, ${appRef('e-sunk')}`, 'a field at rest: sunk, with its 3:1 edge'],
  [
    'e-field-hover',
    `inset 0 0 0 ${appRef('hairline')} ${appRef('control-rim-on')}, ${appRef('e-sunk')}`,
    'a field hovered, or holding a refused value',
  ],
  ['e-field-focus', `inset 0 0 0 ${appRef('hairline')} ${appRef('text-1')}, ${appRef('e-sunk')}`, 'a field with focus'],
  ['metal', mix(appRef('page'), 58, appRef('panel')), 'deep milled obsidian titanium; darker than a panel'],
  ['metal-cut', mix(appRef('page'), 72, 'transparent'), "the engraving's floor"],
  ['metal-lip', mix(appRef('text-1'), 12, 'transparent'), "the engraving's lit lower lip"],
  ['metal-rim', mix(appRef('text-1'), 14, 'transparent'), 'milled titanium specular top bevel'],
  [
    'metal-depth',
    `inset 0 1px 0 ${appRef('metal-rim')}, 0 0 0 1px ${appRef('edge')}, 0 16px 36px -18px ${appRef('shade-2')}`,
    'CNC titanium metal card depth',
  ],
  [
    'bento-depth',
    `inset 0 1px 0 ${appRef('rim-hi')}, 0 0 0 1px ${appRef('edge')}, 0 10px 24px -14px ${appRef('shade-2')}`,
    'sculptural obsidian bento tile depth',
  ],
  [
    'orb-depth',
    `inset 0 1px 0 ${appRef('rim-hi')}, 0 0 0 1px ${appRef('edge')}, 0 8px 18px -8px ${appRef('shade-2')}`,
    'floating circular action orb depth',
  ],
  ['dock-bg', mix(appRef('panel'), 94, appRef('page')), 'floating milled obsidian phone dock fill'],
  ['danger-orb', mix(appRef('down'), 16, appRef('panel')), 'bare crimson emergency orb fill on Security'],
  ['danger-orb-hover', mix(appRef('down'), 24, appRef('panel')), 'bare crimson emergency orb hovered'],
  ['danger-rim', `inset 0 0 0 ${appRef('hairline')} ${mix(appRef('down'), 44, 'transparent')}`, 'crimson emergency orb edge'],
  ['dot-matrix', mix(appRef('text-1'), 9, 'transparent'), 'open atmospheric dot-matrix backdrop'],
  ['dot-step', '18px', 'dot-matrix grid pitch'],
  ['studio-art', '128px', 'transparent studio centerpiece height on phone'],
  ['studio-art-l', '156px', 'transparent studio centerpiece height on laptop'],
  ['bento-min', '96px', 'sculptural bento metric tile min height'],
  ['ease', 'cubic-bezier(0.2, 0.8, 0.2, 1)', "the desk's curve"],
  ['m-quick', '120ms', 'hover, press'],
  ['m-tab', '150ms', 'tab and chip selection'],
  ['m-swap', '320ms', 'one view replacing another'],
  ['m-sheet', '240ms', 'a sheet arriving'],
  ['m-flash', '600ms', "a live figure's flash"],
  ['press', '0.98', 'a pressed key'],
  ['press-row', '0.995', 'a pressed row'],
  ['nudge', '2px', "a row's chevron toward where it goes"],
];

export const appParts: readonly AppToken[] = [
  ['ic', '20px', 'an icon'],
  ['ic-s', '16px', 'a small icon'],
  ['mark', '32px', "a coin mark or a row's lead disc"],
  ['mark-l', '40px', "the coin page's mark"],
  ['mark-s', '28px', "a table's coin mark, a small icon key"],
  ['avatar-l', '64px', 'a large avatar'],
  ['dot', '6px', 'a status or TEST dot'],
  ['dot-news', '7px', "the bell's news dot"],
  ['bar-thin', '4px', "a progress track, a meter, a sheet's grab"],
  ['bar-split', '6px', 'the proportion bar'],
  ['tag-h', '20px', 'a tag'],
  ['upt-h', '20px', 'a 90-day uptime strip'],
  ['code-h', '204px', 'a short code sample; the rest scrolls'],
  ['ident-disc', '48px', "the disc beside one thing's name (an agent, a key)"],
  ['contents-row', '36px', "a contents rail's link"],
  ['act-h', '84px', "a quick action's cell"],
  ['chart-h', '136px', 'the chart on a phone'],
  ['chart-h-l', '262px', 'the chart on a laptop'],
  ['chart-gutter', '72px', 'the room beside it for its round values'],
  ['bars-h', '28px', 'P&L bars on a phone'],
  ['bars-h-l', '72px', 'P&L bars on a laptop'],
  ['metal-h', '196px', 'the metal card on a phone'],
  ['metal-h-l', '212px', 'the metal card on a laptop'],
  ['done-mark', '56px', "the receipt's mark"],
  ['caret-h', '44px', "the typed amount's caret"],
  ['seg-h', '38px', "a segmented control's button"],
  ['palette-w', '560px', 'the Ctrl K palette'],
  ['palette-row', '52px', "the palette's search line"],
  ['brand-h', '40px', "the laptop bar's brand box"],
  ['r-mark', '2px', 'a grab, a legend chip, a track segment'],
  ['r-bar', '1px', 'a P&L bar'],
  ['ring-page', `0 0 0 2px ${appRef('page')}`, "the news dot's ring"],
  ['hair-inset', `inset 0 0 0 ${appRef('hairline')} ${appRef('line')}`, "a field's drawn edge"],
  ['hair-inset-2', `inset 0 0 0 ${appRef('hairline')} ${appRef('line-2')}`, "a tag's or quiet key's drawn edge"],
  ['hair-inset-rim', `inset 0 0 0 ${appRef('hairline')} ${appRef('rim-hi')}`, "an avatar's or coin mark's edge"],
  ['hair-inset-control', `inset 0 0 0 ${appRef('hairline')} ${appRef('control-rim')}`, 'a line key, hovered'],
  ['hair-inset-edge', `inset 0 0 0 ${appRef('hairline')} ${appRef('ctl-edge')}`, 'an off switch, a search field or an outline key at rest'],
  ['hair-ring-warn', `0 0 0 ${appRef('hairline')} ${mix(appRef('warn'), 45, 'transparent')}`, "the TEST tag's edge, outside its box"],
  ['chosen-rim', `inset 0 0 0 ${appRef('hairline')} ${mix(appRef('key'), 50, 'transparent')}`, "the chosen chip's pill edge (3:1+)"],
  ['screen', '100vh', 'the shell fills the screen'],
  ['sheet-gap', '96px', 'the room a laptop sheet leaves above and below'],
  ['ring-wait', `inset 0 0 0 1.5px ${appRef('text-2')}`, 'a waiting status: a hollow grey dot'],
  ['m-live', '2000ms', "a live status dot's pulse"],
  ['m-caret', '1100ms', "the typed amount's caret blink"],
  ['m-track', '2400ms', 'an arrival stage filling'],
  [
    'hair-inset-control-on',
    `inset 0 0 0 ${appRef('hairline')} ${appRef('control-rim-on')}`,
    "a refused field's edge (parts.css .field.bad)",
  ],
  ['ring-choice', `inset 0 0 0 1.5px ${appRef('text-3')}`, "a choice's ring, not chosen (parts-wayin.css .wi-pick .ring)"],
  ['ring-chosen', `inset 0 0 0 1.5px ${appRef('text-1')}`, "a choice's ring, chosen"],
  ['ring-dot', '10px', "a chosen choice's dot (parts-wayin.css .wi-pick .ring)"],
  ['code-box', '56px', "one digit's box of a code (parts-wayin.css .code)"],
  ['done-check', '28px', "the check inside the receipt's mark (parts-wayin.css)"],
  ['veil-light', mix(appRef('veil'), 55, 'transparent'), 'the way in: the desk reads through it (parts-wayin.css .veil)'],
  ['ring-tick', `inset 0 0 0 1.5px ${appRef('ctl-edge')}`, 'a tick box, unticked, at 3:1 (parts.css .tick)'],
  ['ring-mark', `inset 0 0 0 1.5px ${appRef('line-2')}`, 'a checklist or step mark, to do (parts.css .mark)'],
  ['switch-w', '40px', 'a switch (parts.css .switch)'],
  ['switch-h', '24px', 'a switch (parts.css .switch)'],
  ['switch-knob', '18px', "a switch's knob (parts.css .switch::before)"],
  ['tick', '20px', 'a tick box (parts.css .tick)'],
  ['ic-xs', '14px', "a tick's or a removable chip's icon (parts.css .tick svg, parts-money.css .chip.x svg)"],
  ['step-mark', '24px', 'a checklist or step mark (parts.css .mark)'],
  ['disc', '44px', "a note's or banner's disc (parts.css .note .disc, .banner .disc)"],
  ['skel-bar', '12px', "a waiting row's bar (parts.css .skel b, .skel u)"],
  ['skel-bar-2', '10px', "a waiting row's second bar (parts.css .skel b + b)"],
  ['field-tall', '76px', 'a tall field (parts.css .field .in.tall)'],
  ['field-area', '96px', 'a text area (parts.css .field textarea.in)'],
  ['daylabel-h', '32px', "a day's label in a list (parts-money.css .daylabel)"],
  ['held-bar', '3px', "a held price's bar (parts-money.css .held .bar)"],
  ['coin-trade', '36px', "the trade sheet's coin (parts-money.css .tradecoin .coin)"],
  ['qr', '112px', 'a code to scan on a phone (parts-money.css .qr)'],
  ['qr-l', '128px', 'a code to scan on a laptop (parts-money.css .qr)'],
  ['pnlchart-h', '136px', 'the P&L chart on a phone (parts-money.css .pnlchart)'],
  ['pnlchart-h-l', '236px', 'the P&L chart on a laptop (parts-money.css .pnlchart)'],
  ['metal-h-wallet', '232px', "the Wallet screen's metal card on a laptop (parts-money.css .walletcard .metal)"],
  ['ease-clock', 'linear', 'elapsed time follows the clock'],
  ['m-held', '1000ms', "a held price's bar running down (parts-money.css .held .bar i)"],
  ['dot-unread', '8px', 'an unread notification (parts-account.css .app-unread)'],
  ['chart-h-home', '316px', "Home's chart on a laptop, level with What's moving beside it (parts-home.css)"],
  ['price-col', '80px', "a market list's price column, so every line starts at one place (parts-home.css)"],
  ['m-stagger', '150ms', "the delay between waiting rows' pulses (parts.css .skel)"],
];

export const appLaptop: readonly AppToken[] = [
  ['t-hero', '44px', 'the one monumental hero figure on laptop'],
  ['lh-hero', '48px', ''],
  ['key-h', '40px', 'a key: 44 on a phone, 40 on a laptop'],
  ['field-h', '40px', '= the key, so a field and a key sit level'],
  ['icon-key', '40px', 'an icon-only key'],
  ['action-disc', '44px', "a floating quick action's tactile obsidian orb on laptop"],
];

export const appStill: readonly AppToken[] = [
  ...['m-quick', 'm-tab', 'm-swap', 'm-sheet', 'm-flash', 'm-live', 'm-caret', 'm-track', 'm-held', 'm-stagger'].map(
    (n) => [n, '0ms', 'reduced motion'] as const,
  ),
  ['press', '1', 'reduced motion'],
  ['press-row', '1', 'reduced motion'],
  ['nudge', '0px', 'reduced motion'],
];

export const APP_SCOPE = "[data-system='app']";
const APP_VALUES = `${APP_SCOPE}, .ds`;
const LAPTOP_MIN = '1024px';

const appBlock = (list: readonly AppToken[], indent: string) =>
  list.map(([name, value, note]) => `${indent}--app-${name}: ${value}; /* ${note.replaceAll('*/', '* /')} */`).join('\n');

export function renderAppCss(): string {
  return [
    '/**',
    " * The APP system's tokens (--app-*). GENERATED from src/tokens/ by src/tokens/generate.ts.",
    ' * Do not edit by hand: src/app/app.test.ts fails if the two drift. Load after lit/lit.css and lit/fonts.css.',
    ' */',
    '',
    `${APP_SCOPE}:not(.app-workspace) {`,
    decl(roleVars(TITANIUM satisfies Partial<RoleMap>)),
    '}',
    '',
    `${APP_VALUES} {`,
    appBlock(appRoles, '  '),
    '',
    appBlock(appTokens, '  '),
    '',
    appBlock(appParts, '  '),
    '}',
    '',
    `@media (min-width: ${LAPTOP_MIN}) {`,
    `  ${APP_VALUES} {`,
    appBlock(appLaptop, '    '),
    '  }',
    '}',
    '',
    '@media (prefers-reduced-motion: reduce) {',
    `  ${APP_VALUES} {`,
    appBlock(appStill, '    '),
    '  }',
    '}',
    '',
  ].join('\n');
}
