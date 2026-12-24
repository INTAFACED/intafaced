/**
 * The colour and the corners of everything outside the desk, in one place. A tone is a few numbers: which way the liquid leans, how strong its
 * colour is and how dark it lies. Letters, washes, glass, liquid and every drawn line take their colour from it, so all of them change at once.
 * No tone reaches yellow or orange: they all lie between green and violet, and loss is a cool rose.
 */
import { useSyncExternalStore } from 'react';
import { veil } from '../../base/veil.ts';

export type Rgb = readonly [r: number, g: number, b: number];
/** One stream of the liquid: how light, how strong, which way (in degrees: 155 is green, 200 sea, 255 blue, 290 violet), and its share. */
type Stream = readonly [l: number, c: number, h: number, share: number];
export interface Tone {
  id: string;
  name: string;
  /** Which way the letters and the dark lean. */ h: number;
  /** How strongly they do. 1 is the first blue. */ lean: number;
  /** 1 is the first blue; less is darker. */ light: number;
  liquid: readonly Stream[];
}

export const TONES: readonly Tone[] = [
  // Near black. The green lives in the reflections and nowhere else. Night has the colour where they stopped.
  {
    id: 'night',
    name: 'Night',
    h: 172,
    lean: 0.38,
    light: 0.55,
    liquid: [
      [0.67, 0.09, 163, 0.32],
      [0.4, 0.018, 190, 0.34],
      [0.74, 0.04, 178, 0.2],
      [0.5, 0.045, 168, 0.14],
    ],
  },
  {
    id: 'black',
    name: 'Black',
    h: 185,
    lean: 0.2,
    light: 0.45,
    liquid: [
      [0.44, 0.01, 195, 0.42],
      [0.66, 0.075, 165, 0.2],
      [0.74, 0.016, 195, 0.38],
    ],
  },
  {
    id: 'deep',
    name: 'Deep',
    h: 166,
    lean: 0.62,
    light: 0.5,
    liquid: [
      [0.62, 0.125, 160, 0.42],
      [0.42, 0.04, 170, 0.3],
      [0.7, 0.09, 168, 0.28],
    ],
  },
  {
    id: 'steel',
    name: 'Steel',
    h: 205,
    lean: 0.4,
    light: 0.6,
    liquid: [
      [0.8, 0.045, 200, 0.4],
      [0.48, 0.02, 220, 0.3],
      [0.74, 0.11, 164, 0.3],
    ],
  },
  {
    id: 'pine',
    name: 'Pine',
    h: 162,
    lean: 0.6,
    light: 0.5,
    liquid: [
      [0.52, 0.09, 157, 0.48],
      [0.6, 0.07, 166, 0.24],
      [0.4, 0.03, 160, 0.28],
    ],
  },
  {
    id: 'jade',
    name: 'Jade',
    h: 176,
    lean: 0.5,
    light: 0.6,
    liquid: [
      [0.8, 0.09, 172, 0.4],
      [0.48, 0.035, 180, 0.3],
      [0.86, 0.06, 180, 0.3],
    ],
  },
  {
    id: 'teal',
    name: 'Teal',
    h: 192,
    lean: 0.55,
    light: 0.58,
    liquid: [
      [0.74, 0.115, 188, 0.42],
      [0.46, 0.035, 200, 0.3],
      [0.8, 0.09, 180, 0.28],
    ],
  },
  {
    id: 'lagoon',
    name: 'Lagoon',
    h: 215,
    lean: 0.55,
    light: 0.58,
    liquid: [
      [0.76, 0.13, 163, 0.34],
      [0.64, 0.135, 242, 0.34],
      [0.46, 0.035, 220, 0.32],
    ],
  },
  {
    id: 'aurora',
    name: 'Aurora',
    h: 200,
    lean: 0.45,
    light: 0.58,
    liquid: [
      [0.78, 0.14, 161, 0.38],
      [0.62, 0.15, 288, 0.24],
      [0.46, 0.025, 230, 0.38],
    ],
  },
  {
    id: 'emerald',
    name: 'Emerald',
    h: 164,
    lean: 1,
    light: 1,
    liquid: [
      [0.7, 0.145, 160, 0.42],
      [0.78, 0.12, 172, 0.26],
      [0.62, 0.13, 154, 0.2],
      [0.86, 0.08, 168, 0.12],
    ],
  },
  {
    id: 'midnight',
    name: 'Midnight',
    h: 252,
    lean: 0.55,
    light: 0.55,
    liquid: [
      [0.68, 0.145, 253, 0.42],
      [0.46, 0.035, 250, 0.3],
      [0.76, 0.11, 238, 0.28],
    ],
  },
  {
    id: 'blue',
    name: 'First blue',
    h: 256,
    lean: 1,
    light: 1,
    liquid: [
      [0.65, 0.15, 253, 0.42],
      [0.72, 0.13, 275, 0.24],
      [0.73, 0.13, 250, 0.2],
      [0.58, 0.17, 266, 0.14],
    ],
  },
];
const FIRST = 'night',
  KEY = 'glass:look-3',
  LOW = 152,
  HIGH = 268;

/** What a person sets. `h`: their own way between green and blue, in place of a tone's. */
export interface Set {
  tone: string;
  h: number | null;
  strong: number;
  /** How light it lies: 1 is the tone's own, less is darker. */ light: number;
  /** 1 is the measure; less is sharper. */ k: number;
  /** Coins in the tone, or in the colours of their makers. */ coins: 'quiet' | 'own';
}
export interface Look extends Set {
  of: Tone;
  /** For the liquid, 0 to 1: its streams, then ink, ground, glass and rim. */ streams: readonly (readonly [
    number,
    number,
    number,
    number,
  ])[];
  ink: Rgb;
  base: Rgb;
  fill: Rgb;
  rim: Rgb;
  /** The glass of what needs the person. */ needs: readonly [number, number, number, number];
  css: Readonly<Record<string, string>>;
  /** One shade for each thing that shares a sum, the largest first. */ shades: readonly string[];
  /** Dollars, wherever they stand among coins. */ usd: string;
}

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
function linear(l: number, c: number, h: number): [number, number, number] {
  const a = c * Math.cos((h * Math.PI) / 180),
    b = c * Math.sin((h * Math.PI) / 180),
    L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3,
    M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3,
    S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
}
/** A colour by how light, how strong and which way it is, 0 to 1. What the screen can't show gets weaker, never another colour. */
export function mix(l: number, c: number, h: number): Rgb {
  let x = linear(l, c, h);
  for (let i = 0; i < 24 && x.some((v) => v < -0.0005 || v > 1.0005); i++) {
    c *= 0.92;
    x = linear(l, c, h);
  }
  const shown = (v: number): number => {
    const q = clamp(v, 0, 1);
    return q <= 0.0031308 ? 12.92 * q : 1.055 * q ** (1 / 2.4) - 0.055;
  };
  return [shown(x[0]), shown(x[1]), shown(x[2])];
}
const said = (c: Rgb): string => c.map((v) => Math.round(v * 255)).join();
const hex = (c: Rgb): string =>
  `#${c
    .map((v) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;

/** Gain and loss are the same in every tone. Loss is a cool rose, never coral. */
export const UP = hex(mix(0.875, 0.135, 162)),
  DOWN = hex(mix(0.755, 0.14, 6));

function make(s: Set): Look {
  const t = TONES.find((x) => x.id === s.tone) ?? TONES[0]!,
    turn = s.h === null ? 0 : s.h - t.h,
    h = t.h + turn,
    lean = t.lean * s.strong,
    d = t.light * s.light,
    low = clamp(0.8 + 0.2 * d, 0.6, 1.12),
    way = (x: number): number => (s.h === null ? x : clamp(x + turn, LOW, 292));
  const at = (l: number, c: number, x = h): Rgb => mix(l, c * lean, x),
    main = t.liquid[0]!,
    own = way(main[2]);
  const css = {
    '--t1': said(at(0.984, 0.009)),
    '--t2': said(at(0.945, 0.027)),
    '--t3': said(at(0.895, 0.046)),
    '--t4': said(at(0.84, 0.085, own)),
    '--g0': said(at(0.118 * low, 0.016)),
    '--g1': said(at(0.16 * low, 0.017)),
    '--g2': said(at(0.198 * low, 0.021)),
    '--g3': said(at(0.252 * low, 0.032)),
    '--s': said(at(0.955, 0.052, own)),
    '--u': said(mix(0.875, 0.135, 162)),
    '--d': said(mix(0.755, 0.14, 6)),
    '--k': String(s.k),
    '--coin':
      s.coins === 'own'
        ? 'none'
        : `grayscale(1) contrast(.78) brightness(1.18) sepia(.55) hue-rotate(${Math.round(h - 58)}deg) saturate(${(0.35 + 0.75 * Math.min(1.3, lean)).toFixed(2)})`,
  };
  // The liquid is drawn on the graphics chip, which takes its colours a little deeper than a page does.
  const deep = (c: Rgb): Rgb => [c[0] ** 1.6, c[1] ** 1.6, c[2] ** 1.6];
  const needs = at(0.8, ((0.06 + 0.07 * Math.min(1, d)) * Math.max(0.6, main[1] / 0.145)) / Math.max(0.5, t.lean), own);
  return {
    ...s,
    of: t,
    css,
    streams: t.liquid.map(([l, c, x, n]) => {
      const q = deep(mix(l * clamp(0.86 + 0.14 * d, 0.7, 1.05), c * s.strong, way(x)));
      return [q[0], q[1], q[2], n] as const;
    }),
    ink: mix(0.243 * clamp(0.56 + 0.44 * d, 0.4, 1.2), 0.034 * lean, h),
    base: mix(0.112 * low * low, 0.011 * lean, h),
    fill: mix(0.168 * low, 0.012 * lean, h),
    rim: mix(0.735, 0.028 * lean, h),
    needs: [needs[0], needs[1], needs[2], 0.012],
    usd: hex(mix(0.6, 0.035 * lean, h)),
    shades: (
      [
        [0.86, 0.075, 0],
        [0.735, 0.105, 8],
        [0.62, 0.1, -4],
        [0.52, 0.085, 14],
        [0.44, 0.07, 2],
        [0.79, 0.05, 22],
        [0.67, 0.06, -10],
        [0.57, 0.05, 18],
        [0.49, 0.05, -4],
        [0.4, 0.045, 10],
      ] as const
    ).map(([l, c, x]) => hex(mix(l, c * clamp(lean, 0.35, 1.5), own + x))),
  };
}

// ---- where it is kept: for every page of this address on this device
const asked = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
const kept = (): Partial<Set> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Set>;
  } catch {
    return {};
  }
};
const clean = (x: Partial<Set>): Set => ({
  tone: TONES.some((t) => t.id === x.tone) ? x.tone! : FIRST,
  h: typeof x.h === 'number' ? clamp(x.h, LOW, HIGH) : null,
  strong: clamp(Number(x.strong) || 1, 0.2, 1.7),
  light: clamp(Number(x.light) || 1, 0.3, 1.8),
  k: clamp(Number(x.k ?? 1), 0, 2.4),
  coins: x.coins === 'own' ? 'own' : 'quiet',
});
const said_ = {
  ...kept(),
  ...Object.fromEntries(
    [
      ['tone', asked.get('tone')],
      ['k', asked.get('k')],
      ['strong', asked.get('strong')],
      ['light', asked.get('light')],
      ['coins', asked.get('coins')],
    ].filter(([, v]) => v !== null),
  ),
};
let now = make(clean(said_));
const heard = new globalThis.Set<() => void>();
function paint(): void {
  for (const [k, v] of Object.entries(now.css)) document.documentElement.style.setProperty(k, v);
}
function put(next: Set, tell: boolean): void {
  now = make(next);
  paint();
  for (const f of heard) f();
  if (!tell) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* private window */
  }
  told?.(next);
}
let told: ((s: Set) => void) | null = null;
const plain = ({ tone, h, strong, light, k, coins }: Set): Set => ({ tone, h, strong, light, k, coins });
export const look = {
  read: (): Look => now,
  watch: (f: () => void): (() => void) => {
    heard.add(f);
    return () => {
      heard.delete(f);
    };
  },
  set: (x: Partial<Set>): void => put(clean({ ...plain(now), ...x }), true),
  /** Another page changed it: takes it over without saying so again. */ hear: (x: Partial<Set>): void =>
    put(clean({ ...plain(now), ...x }), false),
  tell: (f: (s: Set) => void): void => {
    told = f;
  },
  plain: (): Set => plain(now),
  first: { tone: FIRST, h: null, strong: 1, light: 1, k: 1, coins: 'quiet' } as Set,
  LOW,
  HIGH,
  /** What a tone would look like, for its own small sample. */ of: (id: string): Look => make({ ...plain(now), tone: id, h: null }),
};
if (typeof document !== 'undefined') {
  paint();
  // Whatever is drawn is drawn once more when amounts are covered or shown again.
  veil.watch(() => put(plain(now), false));
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) put(clean(kept()), false);
  });
}
export const useLook = (): Look => useSyncExternalStore(look.watch, look.read);
/** A colour of the tone for something that is drawn, by the same names the styles use. */
export const tint = (name: 't1' | 't2' | 't3' | 't4' | 'g0' | 'g1' | 'g2' | 'g3' | 's' | 'u' | 'd', a = 1): string =>
  `rgba(${now.css[`--${name}`]},${a})`;
/** A corner of something that is drawn, by the measure the styles use. */
export const round = (px: number): number => px * now.k;
/** The plate under a price that leads, in the way of the one thing to do: dark, with one clear line around it. Its letters come after it, in the same colour. */
export function leadPlate(g: CanvasRenderingContext2D, color: string, x: number, y: number, wide: number, high: number): void {
  const left = Math.floor(x),
    top = Math.round(y);
  g.beginPath();
  g.roundRect(left + 0.5, top + 0.5, Math.round(x + wide) - left - 1, high - 1, round(4));
  g.fillStyle = tint('g1');
  g.fill();
  g.strokeStyle = color;
  g.lineWidth = 1;
  g.stroke();
  g.fillStyle = color;
}
/** The shade of one thing among those that share a sum, the largest the lightest. Dollars are the quietest. */
export const shadeOf = (id: string, all: readonly { id: string }[], l = now): string => {
  if (id === 'USDC') return l.usd;
  const i = all.filter((x) => x.id !== 'USDC').findIndex((x) => x.id === id);
  return l.shades[(i < 0 ? 9 : i) % l.shades.length]!;
};
