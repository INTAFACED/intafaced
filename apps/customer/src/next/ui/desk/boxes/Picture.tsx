/** What each panel looks like, drawn small. A drawing shows its kind and no figure, so it never says a price or an amount that isn't there. */
import type { ReactNode } from 'react';
import type { Kind } from './kinds';

const UP = 'var(--up)',
  DOWN = 'var(--down)';
/** A block, a line of words, a stroke. */
const b = (x: number, y: number, w: number, h: number, fill = 'currentColor', o = 0.45): ReactNode => (
  <rect key={`${x} ${y} ${fill}`} x={x} y={y} width={w} height={h} fill={fill} opacity={o} />
);
const line = (d: string, stroke = 'currentColor', o = 0.9): ReactNode => (
  <path key={d} d={d} fill="none" stroke={stroke} strokeWidth="1" opacity={o} vectorEffect="non-scaling-stroke" />
);
const rows = <T,>(all: readonly T[], of: (it: T, y: number, i: number) => ReactNode, from = 4, step = 5): ReactNode =>
  all.map((it, i) => of(it, from + i * step, i));
/** A list: a name, and its columns. `tones`: the last one says up or down. */
const table = (tones: readonly string[], cols: readonly number[]): ReactNode => [
  line('M2 6.5H62', undefined, 0.25),
  b(2, 2, 10, 1.5, undefined, 0.3),
  ...cols.map((x) => b(x, 2, 7, 1.5, undefined, 0.3)),
  rows(
    tones,
    (tone, y, i) => [
      b(2, y, 11 + (i % 2) * 3, 2, undefined, 0.75),
      ...cols.map((x, k) => b(x, y, 7, 2, k === cols.length - 1 ? tone : undefined)),
    ],
    10,
    6,
  ),
];
const CANDLES = [
  [20, 27, 1],
  [16, 23, 1],
  [18, 25, 0],
  [12, 21, 1],
  [9, 16, 1],
  [11, 18, 0],
  [14, 20, 0],
  [8, 17, 1],
  [5, 11, 1],
] as const;
const DRAWN: Record<Kind, () => ReactNode> = {
  chart: () =>
    CANDLES.map(([top, end, up], i) => [
      line(`M${6.5 + i * 6.5} ${top - 3}V${end + 3}`, up ? UP : DOWN, 0.7),
      b(4.5 + i * 6.5, top, 4, end - top, up ? UP : DOWN, 0.85),
    ]),
  strip: () => [
    line('M1 10.5H63V23.5H1Z', undefined, 0.35),
    b(4, 15, 10, 4, undefined, 0.85),
    b(18, 15, 11, 4, UP, 0.8),
    ...[34, 44, 54].map((x) => [b(x, 13.5, 5, 1.5, undefined, 0.3), b(x, 17.5, 7, 2)]),
  ],
  turnover: () =>
    [6, 9, 7, 12, 17, 13, 21, 26, 19, 15, 10, 14, 22].map((h, i) => b(3 + i * 4.6, 31 - h, 3.2, h, undefined, i === 12 ? 0.85 : 0.45)),
  profile: () => [
    line('M4 25L11 20L17 23L25 13L32 16L40 9', undefined, 0.8),
    [7, 13, 24, 30, 20, 12, 6].map((w, i) => [
      b(62 - w, 3 + i * 4.2, w * 0.58, 3, UP, 0.6),
      b(62 - w * 0.42, 3 + i * 4.2, w * 0.42, 3, DOWN, 0.6),
    ]),
  ],
  pulse: () => [
    ...[24, 38, 52].map((x) => b(x, 3, 6, 1.5, undefined, 0.3)),
    line('M2 7.5H62', undefined, 0.25),
    rows(
      [
        [1, 1, 0],
        [1, 0, 0],
        [0, 1, 1],
        [1, 1, 1],
      ],
      (r, y) => [b(2, y, 14, 2, undefined, 0.6), ...r.map((up, k) => b(23 + k * 14, y - 1, 9, 4, up ? UP : DOWN, 0.65))],
      11,
      6,
    ),
  ],
  relative: () => [
    line('M2 20.5H62', undefined, 0.25),
    line('M2 20L12 17L22 18L32 11L42 12L52 6L62 4', UP),
    line('M2 20L12 21L22 16L32 18L42 15L52 16L62 13', undefined, 0.7),
    line('M2 20L12 23L22 22L32 27L42 25L52 30L62 28', DOWN),
  ],
  book: () => [
    rows([34, 24, 15, 8], (w, y) => [b(60 - w, y - 1, w + 2, 3, DOWN, 0.3), b(4, y, 9, 1.6, DOWN, 0.9), b(52, y, 8, 1.6)], 3, 3.7),
    b(4, 17, 13, 2.2, undefined, 0.95),
    rows([10, 18, 27, 40], (w, y) => [b(60 - w, y - 1, w + 2, 3, UP, 0.3), b(4, y, 9, 1.6, UP, 0.9), b(52, y, 8, 1.6)], 21.5, 3.3),
  ],
  trades: () =>
    rows(
      [1, 1, 0, 1, 0, 0, 1],
      (up, y, i) => [b(6, y, 12, 2, up ? UP : DOWN, 0.9), b(28 + (i % 3) * 3, y, 12 - (i % 3) * 3, 2), b(50, y, 9, 2, undefined, 0.28)],
      3,
      4.3,
    ),
  depth: () => [
    <path key="bids" d="M2 5H9V9H16V15H22V20H27V26H31V32H2Z" fill={UP} opacity=".22" />,
    <path key="asks" d="M62 3H56V8H50V12H45V19H39V25H33V32H62Z" fill={DOWN} opacity=".22" />,
    line('M2 5H9V9H16V15H22V20H27V26H31V32', UP),
    line('M62 3H56V8H50V12H45V19H39V25H33V32', DOWN),
  ],
  flow: () => [
    [5, 9, 6, 12, 8, 4, 10, 13, 7, 11, 5].map((h, i) => b(4 + i * 5.3, 17 - h, 3.4, h, UP, 0.75)),
    [7, 4, 9, 5, 11, 12, 6, 4, 8, 5, 9].map((h, i) => b(4 + i * 5.3, 18, 3.4, h, DOWN, 0.75)),
    line('M2 17.5H62', undefined, 0.5),
  ],
  blocks: () =>
    rows(
      [
        [38, 1],
        [30, 0],
        [23, 1],
        [15, 1],
        [10, 0],
      ],
      ([w, up], y) => [
        b(4, y, 8, 3.4, undefined, 0.35),
        b(16, y, w!, 3.4, up ? UP : DOWN, 0.65),
        b(19 + w!, y + 0.7, 5, 2, undefined, 0.6),
      ],
      3,
      6,
    ),
  ticket: () => [
    b(14, 2, 17.5, 5.5, UP, 0.55),
    b(32.5, 2, 17.5, 5.5, DOWN, 0.28),
    ...[11, 18].map((y) => [
      line(`M14.5 ${y}H49.5V${y + 4.5}H14.5Z`, undefined, 0.4),
      b(17, y + 1.5, 7, 1.6),
      b(41, y + 1.5, 6, 1.6, undefined, 0.8),
    ]),
    line('M14.5 26H49.5V31.5H14.5Z', UP),
    b(26, 28, 12, 1.8, UP, 0.95),
  ],
  positions: () => table([UP, DOWN, UP, UP], [22, 36, 54]),
  orders: () => [
    rows(
      [1, 0, 1],
      (up, y) => [
        b(4, y, 2, 6, up ? UP : DOWN, 0.85),
        b(10, y + 0.5, 12, 2, undefined, 0.75),
        b(10, y + 3.8, 8, 1.4, undefined, 0.3),
        b(32, y + 2, 9, 2),
        line(`M52.5 ${y + 0.5}L57.5 ${y + 5.5}M57.5 ${y + 0.5}L52.5 ${y + 5.5}`, undefined, 0.6),
      ],
      4,
      10,
    ),
  ],
  history: () => [
    line('M8.5 4V31', undefined, 0.3),
    rows(
      [UP, UP, DOWN, UP],
      (tone, y) => [b(6.5, y - 0.5, 4, 4, undefined, 0.8), b(16, y, 14, 2, undefined, 0.6), b(50, y, 9, 2, tone, 0.9)],
      5,
      7,
    ),
  ],
  account: () => [
    b(6, 4, 12, 1.8, undefined, 0.35),
    b(6, 8.5, 30, 5, undefined, 0.95),
    line('M6 18.5H58', undefined, 0.25),
    rows([12, 9], (w, y) => [b(6, y, 15, 2, undefined, 0.4), b(58 - w, y, w, 2, undefined, 0.75)], 22, 5),
  ],
  exposure: () =>
    rows(
      [
        [14, 40],
        [22, 34],
        [9, 47],
      ],
      ([stop, now], y) => [
        b(4, y, 56, 1.4, undefined, 0.25),
        b(4, y - 1.5, 2, 4.4, DOWN, 0.95),
        b(4 + stop!, y - 1.5, 1.4, 4.4, 'var(--warn)', 0.95),
        b(now!, y - 2, 5, 5.4, undefined, 0.9),
      ],
      6,
      10.5,
    ),
  funding: () => [
    line('M2 17.5H62', undefined, 0.35),
    line('M2 12H10V8H20V13H28V22H36V26H44V20H52V11H62', undefined, 0.9),
    b(2, 29, 8, 1.6, undefined, 0.3),
    b(28, 29, 8, 1.6, undefined, 0.3),
    b(54, 29, 8, 1.6, undefined, 0.3),
  ],
  watchlist: () =>
    rows(
      [UP, DOWN, UP, UP, DOWN],
      (tone, y, i) => [b(10, y, 8 + (i % 2) * 3, 2.2, undefined, 0.8), b(29, y, 9, 2.2), b(46, y, 8, 2.2, tone, 0.95)],
      4,
      6,
    ),
  scanner: () => [
    line('M4 3.5H60V9.5H4Z', undefined, 0.35),
    b(7, 5.7, 16, 1.6, undefined, 0.6),
    rows([26, 19, 12, 7], (w, y) => [b(4, y, 9, 2, undefined, 0.8), b(18, y, 7, 2), b(32, y - 0.5, w, 3, UP, 0.6)], 14, 5),
  ],
  alerts: () => [
    line('M4 24L14 19L22 22L32 12L40 15L48 8', undefined, 0.6),
    <path key="at" d="M2 9.5H62" stroke="var(--warn)" strokeDasharray="3 2" vectorEffect="non-scaling-stroke" />,
    b(45.5, 7, 5, 5, 'var(--warn)', 0.95),
    b(4, 29, 22, 1.8, undefined, 0.4),
  ],
};
export const Picture = ({ kind }: { kind: string }): ReactNode => {
  const draw = (DRAWN as Partial<Record<string, () => ReactNode>>)[kind];
  return (
    <svg className="picture" viewBox="0 0 64 34" aria-hidden>
      {draw?.()}
    </svg>
  );
};
