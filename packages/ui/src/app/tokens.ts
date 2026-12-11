/**
 * The APP system's tokens: the everyday screens (Home, Money, Account, the coin page, Move money, receipts), the
 * desk's calmer twin. Colours are only mixes of the lit roles (--lit-*, src/lit/lit.css): the app sets no colour of
 * its own. GENERATED into app.css by src/app/generate.ts; src/app/app.test.ts fails when the two drift.
 */

export type AppToken = readonly [name: string, value: string, note: string];

const lit = (role: string) => `var(--lit-${role})`;
const mix = (a: string, pct: number, b: string) => `color-mix(in srgb, ${a} ${pct}%, ${b})`;
const mixLab = (a: string, pct: number, b: string) => `color-mix(in oklab, ${a} ${pct}%, ${b})`;
const app = (name: string) => `var(--app-${name})`;

/** The base's colour roles and shared measures, each read from the lit role that holds it. */
export const roles: readonly AppToken[] = [
  ['page', lit('page'), 'the page'],
  ['panel', lit('solid-bg'), 'a panel'],
  ['raised', lit('solid-bg-raised'), 'a key, chip or chosen tab'],
  ['line', lit('line'), 'a hairline'],
  ['line-2', lit('line-strong'), 'a stronger hairline'],
  ['grid-line', lit('grid-line'), "the laptop bar's foot"],
  ['text-1', lit('text-1'), 'text'],
  ['text-2', lit('text-2'), 'secondary text'],
  ['text-3', lit('text-3'), 'quiet text'],
  ['key', lit('primary-bg'), 'lime: the one key, the chosen tab or chip'],
  ['on-key', lit('primary-fg'), 'text on the lime key'],
  ['gain', lit('up'), 'a gain'],
  ['down', lit('down'), 'a loss'],
  ['warn', lit('warn-text'), 'TEST only'],
  ['focus', lit('focus'), 'the focus ring: never the colour of a lit or chosen thing'],
  ['key-hover', mix(app('key'), 88, app('text-1')), 'the lime key, hovered'],
  ['key-press', mixLab(app('key'), 90, app('page')), 'the lime key, pressed'],
  ['key-wash', mixLab(app('key'), 10, 'transparent'), "the chosen chip's pill"],
  ['gain-wash', mixLab(app('gain'), 10, 'transparent'), "a rising figure's flash"],
  ['down-wash', mixLab(app('down'), 10, 'transparent'), "a falling figure's flash"],
  ['raised-hover', mix(app('text-1'), 8, app('raised')), 'a grey key, hovered'],
  ['row-hover', mix(app('raised'), 48, app('panel')), 'a row, hovered'],
  ['control-rim', mix(app('text-1'), 42, 'transparent'), "a line key's edge, hovered"],
  ['veil', mix(app('page'), 60, 'transparent'), 'under a sheet or the search'],
  ['font-ui', lit('font-ui'), 'text, controls and figures; the faces load from lit/fonts.css'],
  ['font-mono', lit('font-mono'), 'addresses and codes'],
  ['hit', '44px', 'the smallest thing a thumb is asked to press'],
  ['focus-ring', `2px solid ${app('focus')}`, 'one focus ring everywhere'],
  ['focus-gap', '2px', "the ring's gap"],
  ['r-action', '0.428571429rem', 'action keys, as the desk builds them'],
];

/** The app layer: light, type, space, rows, controls, shape, depth, the metal card and motion. */
export const tokens: readonly AppToken[] = [
  // Light
  ['glow', mix(app('key'), 12, app('page')), "the page's one light from above"],
  ['glow-reach', '280px', 'how far down the glow fades'],
  // Type: five sizes, weights 400 to 600, tabular figures
  ['t-hero', '40px', 'the one hero figure'],
  ['lh-hero', '44px', ''],
  ['w-hero', '400', ''],
  ['t-title', '24px', 'a screen title'],
  ['lh-title', '30px', ''],
  ['w-title', '400', ''],
  ['t-head', '17px', 'a panel head'],
  ['lh-head', '22px', ''],
  ['w-head', '600', 'weight does the hierarchy'],
  ['t-body', '15px', 'names and figures in rows'],
  ['lh-body', '20px', ''],
  ['w-body', '500', 'names'],
  ['t-label', '13px', "labels, captions, the tab bar's words"],
  ['lh-label', '18px', ''],
  ['w-label', '400', ''],
  ['t-entry', '56px', 'the amount typed in Move money, the one size above the hero'],
  ['lh-entry', '60px', ''],
  ['w-figure', '400', 'figures are regular'],
  ['w-strong', '600', 'the heaviest weight'],
  ['cents', app('t-title'), 'cents a step down, no sixth size'],
  ['track-hero', '-0.01em', "the hero figure's tracking"],
  ['numerals', 'tabular-nums', 'figures are tabular'],
  // Space: a 4-point grid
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
  // Rows
  ['row-1', '52px', 'a one-line row'],
  ['row-2', '60px', 'a two-line row'],
  ['row-card', '64px', 'a card row'],
  ['row-receipt', '40px', 'a receipt line'],
  ['row-head', '48px', "a panel's head"],
  // Controls
  ['key-h', '44px', 'a key: 44 on a phone, 40 on a laptop'],
  ['chip-h', '28px', 'a chip, drawn; its hit band is --app-hit'],
  ['field-h', '44px', '= the key, so a field and a key sit level'],
  ['icon-key', '44px', 'an icon-only key'],
  ['action-disc', '44px', "a quick action's disc"],
  ['avatar', '32px', 'drawn; its hit is --app-hit'],
  ['topbar-phone', '56px', "the phone's top bar"],
  ['topbar-laptop', '56px', "the laptop's top bar"],
  ['testbar-h', '28px', 'the TEST bar'],
  ['tabbar-h', '64px', 'the floating tab bar'],
  ['tabbar-inset', '12px', "the tab bar's distance from the screen's sides and foot"],
  ['sheet-w', '480px', 'Move money on a laptop'],
  // Shape
  ['r-panel', '12px', 'a panel'],
  ['r-sheet', '16px', "a sheet's top corners"],
  ['r-tile', '8px', 'a tile'],
  ['r-chip', '6px', 'a chip'],
  ['r-app-key', app('r-action'), 'a key'],
  ['r-field', '8px', 'a field'],
  ['r-round', '999px', 'the tab bar, avatars, discs, tags'],
  ['r-card', '14px', 'the metal wallet card'],
  ['hairline', '1px', 'rows are divided, never boxed'],
  // Depth: four steps, light from above; no sheen, no glow on the key
  ['rim', mix(app('text-1'), 6, 'transparent'), "a panel's lit top edge"],
  ['rim-hi', mix(app('text-1'), 10, 'transparent'), 'the same on floating things'],
  ['edge', mix(app('text-1'), 3.5, 'transparent'), "a panel's side, so it parts from the page without a drawn border"],
  ['shade', mix(app('page'), 55, 'transparent'), 'contact shadow'],
  ['shade-2', mix(app('page'), 80, 'transparent'), 'cast shadow'],
  ['e0', app('page'), 'depth 0: the page'],
  ['e1', app('panel'), 'depth 1: panels'],
  ['e2', app('raised'), 'depth 2: keys, chips, the chosen tab'],
  ['e3', app('raised'), 'depth 3: sheets, menus, the tab bar'],
  [
    'e1-depth',
    `inset 0 1px 0 ${app('rim')}, 0 0 0 1px ${app('edge')}, 0 1px 2px ${app('shade')}, 0 12px 28px -18px ${app('shade-2')}`,
    'a panel',
  ],
  ['e2-depth', `inset 0 1px 0 ${app('rim-hi')}, 0 1px 2px ${app('shade')}`, 'a key or disc: its top edge only'],
  [
    'e3-depth',
    `inset 0 1px 0 ${app('rim-hi')}, 0 0 0 1px ${app('edge')}, 0 8px 16px -6px ${app('shade')}, 0 28px 56px -12px ${app('shade-2')}`,
    'floating',
  ],
  ['e-sunk', `inset 0 1px 2px ${app('shade')}, inset 0 0 0 1px ${app('edge')}`, 'a field, and a pressed thing'],
  // The metal wallet card: flat metal, no sheen
  ['metal', mix(app('page'), 42, app('panel')), 'darker than a panel; flat, no sheen'],
  ['metal-cut', mix(app('page'), 60, 'transparent'), "the engraving's floor"],
  ['metal-lip', mix(app('text-1'), 9, 'transparent'), "the engraving's lit lower lip"],
  // Motion: the desk's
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

/** Sizes the parts draw, named so a part takes every size, radius, shadow and duration from a token. */
export const parts: readonly AppToken[] = [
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
  ['act-h', '84px', "a quick action's cell"],
  ['chart-h', '136px', 'the chart on a phone'],
  ['chart-h-l', '262px', 'the chart on a laptop'],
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
  ['ring-page', `0 0 0 2px ${app('page')}`, "the news dot's ring"],
  ['hair-inset', `inset 0 0 0 ${app('hairline')} ${app('line')}`, "a field's drawn edge"],
  ['hair-inset-2', `inset 0 0 0 ${app('hairline')} ${app('line-2')}`, "a tag's or quiet key's drawn edge"],
  ['hair-inset-rim', `inset 0 0 0 ${app('hairline')} ${app('rim-hi')}`, "an avatar's or coin mark's edge"],
  ['hair-inset-control', `inset 0 0 0 ${app('hairline')} ${app('control-rim')}`, 'a line key, hovered'],
  ['hair-inset-warn', `inset 0 0 0 ${app('hairline')} ${mix(app('warn'), 45, 'transparent')}`, "the TEST tag's edge"],
  ['chosen-rim', `inset 0 0 0 ${app('hairline')} ${mix(app('key'), 28, 'transparent')}`, "the chosen chip's pill edge"],
  ['screen', '100vh', 'the shell fills the screen'],
  ['sheet-gap', '96px', 'the room a laptop sheet leaves above and below'],
  ['ring-wait', `inset 0 0 0 1.5px ${app('text-2')}`, 'a waiting status: a hollow grey dot'],
  ['m-live', '2000ms', "a live status dot's pulse"],
  ['m-caret', '1100ms', "the typed amount's caret blink"],
  ['m-track', '2400ms', 'an arrival stage filling'],
];

/** Layout changes at 1024: a pointer, not a thumb. */
export const laptop: readonly AppToken[] = [
  ['key-h', '40px', 'a key: 44 on a phone, 40 on a laptop'],
  ['field-h', '40px', '= the key, so a field and a key sit level'],
  ['icon-key', '40px', 'an icon-only key'],
  ['action-disc', '40px', "a quick action's disc"],
];

/** With reduced motion, everything is 0. */
export const still: readonly AppToken[] = [
  ...['m-quick', 'm-tab', 'm-swap', 'm-sheet', 'm-flash', 'm-live', 'm-caret', 'm-track'].map((n) => [n, '0ms', 'reduced motion'] as const),
  ['press', '1', 'reduced motion'],
  ['press-row', '1', 'reduced motion'],
  ['nudge', '0px', 'reduced motion'],
];

export const APP_SCOPE = "[data-system='app']";
const LAPTOP_MIN = '1024px';

const block = (list: readonly AppToken[], indent: string) =>
  list.map(([name, value, note]) => `${indent}--app-${name}: ${value}; /* ${note.replaceAll('*/', '* /')} */`).join('\n');

export function renderAppCss(): string {
  return [
    '/**',
    " * The APP system's tokens (--app-*). GENERATED from src/app/tokens.ts by src/app/generate.ts.",
    ' * Do not edit by hand: src/app/app.test.ts fails if the two drift. Load after lit/lit.css and lit/fonts.css.',
    ' */',
    '',
    `${APP_SCOPE} {`,
    block(roles, '  '),
    '',
    block(tokens, '  '),
    '',
    block(parts, '  '),
    '}',
    '',
    `@media (min-width: ${LAPTOP_MIN}) {`,
    `  ${APP_SCOPE} {`,
    block(laptop, '    '),
    '  }',
    '}',
    '',
    '@media (prefers-reduced-motion: reduce) {',
    `  ${APP_SCOPE} {`,
    block(still, '    '),
    '  }',
    '}',
    '',
  ].join('\n');
}
