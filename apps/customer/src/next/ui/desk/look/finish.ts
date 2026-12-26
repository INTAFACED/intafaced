/** One layout, three finishes. Everything that isn't CSS sits here: the seam between boxes, the row heights the code counts with, and the chart's own inks. */
import { useSyncExternalStore } from 'react';
import { ink } from './ink';
import { setGap } from '../boxes/layout';
import { sharpOf } from '../../../base/size';
import { face, plotInk, setFace } from './chart';

/** On whole pixels of the screen, whatever size the page has: rows are as tall as each other and edges are sharp. */
export const whole = (v: number, by: (v: number) => number = Math.floor): number => by(v * sharpOf() + 1e-6) / sharpOf();
/** Rows that fill a box: each a whole number of the screen's pixels, near the wished height, and as little as can be left under the last. */
export function fit(room: number, wish: number): { row: number; rows: number } {
  const sharp = sharpOf(),
    near = Math.max(1, Math.round(wish * sharp)),
    all = Math.floor(room * sharp + 1e-6);
  let best = near,
    left = Infinity;
  for (const n of [near, near + 1, near - 1, near + 2])
    if (n > 0 && all >= n && all % n < left - 2) {
      best = n;
      left = all % n;
    }
  return { row: best / sharp, rows: Math.max(1, Math.floor(all / best)) };
}

export type FinishId = 1 | 2 | 3;
interface Finish {
  gap: number;
  level: number;
  watch: number;
  face: string;
  ink: Partial<Record<keyof typeof plotInk, string>>;
}
const first = { ...plotInk },
  firstInk = { ...ink };
export const FINISH: Record<FinishId, Finish> = {
  1: { gap: 4, level: 16, watch: 28, face: 'Inter', ink: {} },
  2: {
    gap: 0,
    level: 15,
    watch: 22,
    face: 'Instrument Sans',
    ink: {
      last: '#f2f3f3',
      text: '#e4e6e7',
      soft: '#a7abae',
      dim: '#7f8487',
      surface: '#2a2d2f',
      lifted: '#26292b',
      hair: '#ffffff12',
      up: '#4fe06b',
      down: '#ff7a5c',
      risk: '#ff7a7d',
      warn: '#adcef1',
      cross: '#ffffff52',
      crossStrong: '#ffffff70',
      ground: '#0b0c0c',
      onLast: '#0b0c0c',
      draft: '#c3c8cb',
    },
  },
  3: {
    gap: 3,
    level: 16,
    watch: 24,
    face: 'Geist',
    ink: {
      last: '#ffffff',
      text: '#eceeef',
      soft: '#b3b8bb',
      dim: '#868c90',
      surface: '#24282a',
      lifted: '#1f2325',
      hair: '#ffffff0d',
      up: '#58e873',
      down: '#ff8468',
      risk: '#ff8285',
      warn: '#b9dafa',
      cross: '#ffffff5c',
      crossStrong: '#ffffff7a',
      ground: '#0e0f10',
      onLast: '#000000',
      draft: '#ccd3d8',
    },
  },
};
let now: FinishId = 1;
const all = new Set<() => void>();
export const finish = {
  read: () => now,
  watch: (f: () => void) => {
    all.add(f);
    return () => {
      all.delete(f);
    };
  },
  set(next: FinishId) {
    if (next === now) return;
    now = next;
    Object.assign(plotInk, first, FINISH[now].ink);
    Object.assign(ink, firstInk, Object.fromEntries(Object.entries(FINISH[now].ink).filter(([k]) => k in ink)));
    setFace(FINISH[now].face, now === 2 ? 'semi-condensed' : '', now === 2 ? 1 : now === 3 ? 3 : 4);
    plotInk.axis = ink.axis = face(450);
    setGap(FINISH[now].gap);
    for (const f of all) f();
  },
};
export const useFinish = (): Finish => FINISH[useSyncExternalStore(finish.watch, finish.read)];
