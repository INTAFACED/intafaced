export const colors = {
  bg: '#050708',
  panel: '#0B0F10',
  field: '#212121',
  hover: '#1D1D1D',
  raised: '#111819',
  'pill-active': '#383838',
  line: '#2E2E2E',
  'line-strong': '#383838',
  'line-stronger': '#4D4D4D',
  'line-popup': 'rgba(255, 255, 255, 0.13)',
  fg: '#FFFFFF',
  'fg-2': '#909090',
  'fg-3': '#888888',
  'fg-disabled': '#5B5B5B',
  'overlay-hover': 'rgba(255, 255, 255, 0.16)',
  'overlay-press': 'rgba(255, 255, 255, 0.22)',
  'overlay-disabled': 'rgba(255, 255, 255, 0.08)',
  menu: '#343434',
  tooltip: '#4D4D4D',
  popover: '#171717',
  up: '#3CE0A0',
  'up-text': '#3CE0A0',
  'on-up': '#04110B',
  down: '#CA3F64',
  'down-text': '#E0567A',
  'on-down': '#FFFFFF',
  'up-bg': '#0B361A',
  'down-bg': '#280D14',
  'up-hover': '#1A8D40',
  'down-hover': '#B43255',
  'up-bg-soft': '#072110',
  error: '#FF5D73',
  'error-text': '#F57A8A',
  lime: '#3CE0A0',
  'lime-hover': '#5AEBB3',
  'lime-press': '#2AC88C',
  'on-lime': '#04110B',
  'lime-soft': 'rgba(60, 224, 160, 0.16)',
  warn: '#F5A915',
  'warn-text': '#FFC452',
  scrim: 'rgba(0, 0, 0, 0.68)',
  'ma-1': '#FFA726',
  'ma-2': '#EC407A',
  'ma-3': '#27C6DA',
  'vol-up': '#135428',
  'vol-down': '#652032',
  grid: '#171717',
  'alloc-1': '#3CE0A0',
  'alloc-2': '#E6E6E6',
  'alloc-3': '#A6A6A6',
  'alloc-4': '#737373',
  'alloc-5': '#4D4D4D',
  'alloc-6': '#2E2E2E',
} as const;

export type ColorToken = keyof typeof colors;

export const redUpOverrides: Partial<Record<ColorToken, string>> = {
  up: '#CA3F64',
  'up-text': '#E0567A',
  'on-up': '#FFFFFF',
  down: '#3CE0A0',
  'down-text': '#3CE0A0',
  'on-down': '#04110B',
  'up-bg': '#280D14',
  'down-bg': '#0B361A',
  'up-hover': '#B43255',
  'down-hover': '#2AC88C',
};

export const fonts = {
  ui: "'Geist Variable', Geist, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif",
  mono: "'Geist Mono Variable', 'Geist Mono', ui-monospace, 'SF Mono', Menlo, monospace",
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

const space = {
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

const shadows = {
  menu: '0 8px 24px rgba(0, 0, 0, 0.5)',
} as const;

export const motion = {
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
  for (const [k, v] of Object.entries(space).sort((x, y) => parseFloat(x[1]) - parseFloat(y[1]))) out[`--if-space-${k}`] = v;
  for (const [k, v] of Object.entries(sizes)) out[`--if-${k}`] = v;
  out['--if-shadow-menu'] = shadows.menu;
  out['--if-ease'] = motion.ease;
  out['--if-t-fast'] = motion.fast;
  out['--if-t-menu'] = motion.menu;
  out['--if-t-tab'] = motion.tab;
  out['--if-t-flash'] = motion.flash;
  for (const [k, v] of Object.entries(overlayMotion.durations)) out[`--if-dur-${k}`] = v;
  for (const [k, v] of Object.entries(overlayMotion.curves)) out[`--if-ease-${k}`] = v;
  out['--if-enter-drop'] = overlayMotion.enterDrop;
  return out;
}

export type TokenName = `--${string}`;

export const looks = {
  'black-lime': {},
} as const satisfies Record<string, Partial<Record<TokenName, string>>>;

export type LookId = keyof typeof looks;
export const defaultLook: LookId = 'black-lime';

export const cssValue = (v: string): string => v.replace(/#[0-9A-Fa-f]{3,8}\b/g, (m) => m.toLowerCase());

const decl = (vars: Record<string, string>, indent = '  ') =>
  Object.entries(vars)
    .map(([k, v]) => `${indent}${k}: ${cssValue(v)};`)
    .join('\n');

export function renderTokensCss(): string {
  const redUp: Record<string, string> = {};
  for (const [k, v] of Object.entries(redUpOverrides)) redUp[`--if-${k}`] = v;
  const all = looks as Record<string, Record<string, string>>;
  if (Object.keys(all[defaultLook] ?? {}).length > 0) {
    throw new Error(`look ${defaultLook} is the default: write its values in the token maps above, not in looks`);
  }
  const lookBlocks = Object.entries(all)
    .filter(([id, vars]) => id !== defaultLook && Object.keys(vars).length > 0)
    .map(([id, vars]) => `\n/* Look "${id}": same names, its own values. */\n:root:where([data-look='${id}']) {\n${decl(vars)}\n}\n`)
    .join('');
  return `/**
 * INTAFACED customer-app design tokens (UI-SPEC section 2).
 * GENERATED from src/theme/tokens.ts by src/theme/generate.ts.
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
 * GENERATED from src/theme/tokens.ts (legacyVars) by src/theme/generate.ts.
 * Do not edit by hand: theme/tokens.test.ts fails if the two drift. Write no new uses: use --if-* names.
 */

:root {
${decl(legacyVars)}
}
`;
}
