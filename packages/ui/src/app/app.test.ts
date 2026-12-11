import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { formattedAppCss } from './format.js';
import { laptop, parts, roles, still, tokens } from './tokens.js';

const target = fileURLToPath(new URL('./app.css', import.meta.url));
const css = readFileSync(target, 'utf8');

// The design system's app layer, every token by name, and every value that is not a colour, as drawn.
const SOURCE_NAMES = [
  '--app-glow',
  '--app-glow-reach',
  '--app-t-hero',
  '--app-lh-hero',
  '--app-w-hero',
  '--app-t-title',
  '--app-lh-title',
  '--app-w-title',
  '--app-t-head',
  '--app-lh-head',
  '--app-w-head',
  '--app-t-body',
  '--app-lh-body',
  '--app-w-body',
  '--app-t-label',
  '--app-lh-label',
  '--app-w-label',
  '--app-t-entry',
  '--app-lh-entry',
  '--app-w-figure',
  '--app-w-strong',
  '--app-cents',
  '--app-track-hero',
  '--app-numerals',
  '--app-sp-1',
  '--app-sp-2',
  '--app-sp-3',
  '--app-sp-4',
  '--app-sp-5',
  '--app-sp-6',
  '--app-sp-7',
  '--app-margin-phone',
  '--app-margin-laptop',
  '--app-gap-panel',
  '--app-pad',
  '--app-content-max',
  '--app-row-1',
  '--app-row-2',
  '--app-row-card',
  '--app-row-receipt',
  '--app-row-head',
  '--app-key-h',
  '--app-chip-h',
  '--app-field-h',
  '--app-icon-key',
  '--app-action-disc',
  '--app-avatar',
  '--app-topbar-phone',
  '--app-topbar-laptop',
  '--app-testbar-h',
  '--app-tabbar-h',
  '--app-tabbar-inset',
  '--app-sheet-w',
  '--app-r-panel',
  '--app-r-sheet',
  '--app-r-tile',
  '--app-r-chip',
  '--app-r-app-key',
  '--app-r-field',
  '--app-r-round',
  '--app-r-card',
  '--app-hairline',
  '--app-rim',
  '--app-rim-hi',
  '--app-edge',
  '--app-shade',
  '--app-shade-2',
  '--app-e0',
  '--app-e1',
  '--app-e2',
  '--app-e3',
  '--app-e1-depth',
  '--app-e2-depth',
  '--app-e3-depth',
  '--app-e-sunk',
  '--app-metal',
  '--app-metal-cut',
  '--app-metal-lip',
  '--app-ease',
  '--app-m-quick',
  '--app-m-tab',
  '--app-m-swap',
  '--app-m-sheet',
  '--app-m-flash',
  '--app-press',
  '--app-press-row',
  '--app-nudge',
];
const SOURCE_VALUES: Record<string, string> = {
  '--app-glow-reach': '280px',
  '--app-t-hero': '40px',
  '--app-lh-hero': '44px',
  '--app-w-hero': '400',
  '--app-t-title': '24px',
  '--app-lh-title': '30px',
  '--app-w-title': '400',
  '--app-t-head': '17px',
  '--app-lh-head': '22px',
  '--app-w-head': '600',
  '--app-t-body': '15px',
  '--app-lh-body': '20px',
  '--app-w-body': '500',
  '--app-t-label': '13px',
  '--app-lh-label': '18px',
  '--app-w-label': '400',
  '--app-t-entry': '56px',
  '--app-lh-entry': '60px',
  '--app-w-figure': '400',
  '--app-w-strong': '600',
  '--app-track-hero': '-0.01em',
  '--app-numerals': 'tabular-nums',
  '--app-sp-1': '4px',
  '--app-sp-2': '8px',
  '--app-sp-3': '12px',
  '--app-sp-4': '16px',
  '--app-sp-5': '24px',
  '--app-sp-6': '32px',
  '--app-sp-7': '48px',
  '--app-margin-phone': '16px',
  '--app-margin-laptop': '32px',
  '--app-gap-panel': '8px',
  '--app-pad': '16px',
  '--app-content-max': '1376px',
  '--app-row-1': '52px',
  '--app-row-2': '60px',
  '--app-row-card': '64px',
  '--app-row-receipt': '40px',
  '--app-row-head': '48px',
  '--app-key-h': '44px',
  '--app-chip-h': '28px',
  '--app-field-h': '44px',
  '--app-icon-key': '44px',
  '--app-action-disc': '44px',
  '--app-avatar': '32px',
  '--app-topbar-phone': '56px',
  '--app-topbar-laptop': '56px',
  '--app-testbar-h': '28px',
  '--app-tabbar-h': '64px',
  '--app-tabbar-inset': '12px',
  '--app-sheet-w': '480px',
  '--app-r-panel': '12px',
  '--app-r-sheet': '16px',
  '--app-r-tile': '8px',
  '--app-r-chip': '6px',
  '--app-r-field': '8px',
  '--app-r-round': '999px',
  '--app-r-card': '14px',
  '--app-hairline': '1px',
  '--app-ease': 'cubic-bezier(0.2, 0.8, 0.2, 1)',
  '--app-m-quick': '120ms',
  '--app-m-tab': '150ms',
  '--app-m-swap': '320ms',
  '--app-m-sheet': '240ms',
  '--app-m-flash': '600ms',
  '--app-press': '0.98',
  '--app-press-row': '0.995',
  '--app-nudge': '2px',
};

const first = (name: string) => [...roles, ...tokens, ...parts].find(([n]) => `--app-${n}` === name)?.[1];

describe('the APP tokens', () => {
  it('app.css is what tokens.ts generates (run pnpm exec tsx src/app/generate.ts)', async () => {
    expect(css).toBe(await formattedAppCss(target));
  });

  it('holds every token of the system, each value as drawn', () => {
    const missing = SOURCE_NAMES.filter((n) => first(n) === undefined);
    expect(missing).toEqual([]);
    const changed = Object.entries(SOURCE_VALUES).filter(([n, v]) => first(n) !== v);
    expect(changed).toEqual([]);
  });

  it('sets no colour of its own: every colour is a lit role or a mix of lit roles', () => {
    const literal = [...roles, ...tokens, ...parts, ...laptop, ...still].filter(([, v]) =>
      /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklch|color)\(|(?<![\w-])(?:black|white)(?![\w-])/i.test(
        v.replace(/color-mix\(in (?:srgb|oklab)/g, ''),
      ),
    );
    expect(literal).toEqual([]);
    const reads = [...css.matchAll(/var\((--[\w-]+)/g)]
      .map((m) => m[1] ?? '')
      .filter((n) => !n.startsWith('--app-') && !n.startsWith('--lit-'));
    expect(reads).toEqual([]);
  });

  it('a laptop key is 40 and a phone key 44; reduced motion stops every duration', () => {
    expect(first('--app-key-h')).toBe('44px');
    expect(laptop.find(([n]) => n === 'key-h')?.[1]).toBe('40px');
    const durations = [...tokens, ...parts].filter(([, v]) => /^\d+ms$/.test(v)).map(([n]) => n);
    expect(durations.filter((n) => !still.some(([s, v]) => s === n && v === '0ms'))).toEqual([]);
  });
});
