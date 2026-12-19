import { useSyncExternalStore } from 'react';
import type { Pin, Word } from './store';

export type Use = { points: number; at: number; texts: string[] };
export type Mine = {
  pins: Pin[];
  words: Word[];
  watched: string[];
  uses: Record<string, Use>;
  usesPerOpening: number;
  done: Record<string, number>;
  offered: string[];
  keysOff: boolean;
  keys: Record<string, string>;
  recent: string[];
};
const RECENT_MAX = 64;
const DAY_MS = 86_400_000;
const HALF_LIFE_MS = 10 * DAY_MS;
const LEARNED_MS = 17 * DAY_MS;
const LEARNED_TEXTS = 3;
const PER_OPENING = 100;
const NEVER_OPENED = 1;
let clock = () => Date.now();
export const setClock = (next: (() => number) | null) => void (clock = next ?? (() => Date.now()));
const KEY = 'intafaced.trial.box.v1';
const EMPTY: Mine = {
  pins: [],
  words: [],
  watched: [],
  uses: {},
  usesPerOpening: PER_OPENING,
  done: {},
  offered: [],
  keysOff: false,
  keys: {},
  recent: [],
};

const folded = (words: readonly Word[]): Word[] => words.map((w) => ({ ...w, word: w.word.toLowerCase() }));

const dated = (uses: Record<string, unknown>, times: number): Record<string, Use> =>
  Object.fromEntries(
    Object.entries(uses).flatMap(([id, use]): [string, Use][] => {
      if (typeof use === 'number') return use > 0 ? [[id, { points: use * times, at: clock(), texts: [] }]] : [];
      const kept = use as Partial<Use> | null;
      return kept && typeof kept.points === 'number' && typeof kept.at === 'number' && Array.isArray(kept.texts)
        ? [[id, { points: kept.points * times, at: kept.at, texts: kept.texts }]]
        : [];
    }),
  );

function load(): Mine {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Mine>;
    const saved = { ...EMPTY, ...kept, usesPerOpening: PER_OPENING };
    const uses = dated(saved.uses, PER_OPENING / (kept.usesPerOpening ?? 1));
    return { ...saved, words: folded(saved.words), uses, recent: saved.recent.slice(0, RECENT_MAX) };
  } catch {
    return EMPTY;
  }
}
let mine = load();
const listeners = new Set<() => void>();
export const getMine = () => mine;
export function setMine(next: Partial<Mine>) {
  mine = { ...mine, ...next, ...(next.words ? { words: folded(next.words) } : {}) };
  try {
    localStorage.setItem(KEY, JSON.stringify(mine));
  } catch {}
  for (const listener of listeners) listener();
}
export const useMine = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getMine,
    getMine,
  );

export function usesOf(id: string): number {
  const use = mine.uses[id];
  return use ? Math.max(NEVER_OPENED, use.points * 0.5 ** (Math.max(0, clock() - use.at) / HALF_LIFE_MS)) : NEVER_OPENED;
}
export const learnedTexts = (id: string): readonly string[] => {
  const use = mine.uses[id];
  return use && clock() - use.at < LEARNED_MS ? use.texts : [];
};
export function used(id: string, text = '') {
  const before = mine.uses[id]?.texts ?? [];
  const texts = text ? [text, ...before.filter((x) => x !== text)].slice(0, LEARNED_TEXTS) : before;
  setMine({ uses: { ...mine.uses, [id]: { points: usesOf(id) + PER_OPENING, at: clock(), texts } } });
}

const countsOf = (row: string) => Object.keys(mine.uses).filter((id) => id === row || id.endsWith(`/${row}`));
export const hasLearned = (row: string) => countsOf(row).some((id) => usesOf(id) > NEVER_OPENED || learnedTexts(id).length > 0);
export function resetRanking(row: string) {
  const own = countsOf(row);
  setMine({ uses: Object.fromEntries(Object.entries(mine.uses).filter(([id]) => !own.includes(id))) });
}

export const pinOf = (thing: string) => mine.pins.find((p) => p.thing === thing);
export const pin = {
  add: (thing: string) => pinOf(thing) || setMine({ pins: [...mine.pins, { thing, size: 1 }] }),
  remove: (thing: string) => setMine({ pins: mine.pins.filter((p) => p.thing !== thing) }),
  resize: (thing: string, size: 1 | 2) => setMine({ pins: mine.pins.map((p) => (p.thing === thing ? { ...p, size } : p)) }),
  move(thing: string, to: number) {
    const own = pinOf(thing);
    if (!own) return;
    const rest = mine.pins.filter((p) => p !== own);
    rest.splice(Math.max(0, Math.min(rest.length, to)), 0, own);
    setMine({ pins: rest });
  },
};

const VERBS = [
  'buy',
  'sell',
  'move',
  'close',
  'half',
  'all',
  'deposit',
  'withdraw',
  'alert',
  'tell',
  'convert',
  'swap',
  'protect',
  'stop',
  'reverse',
  'flip',
  'in',
  'words',
  'usdc',
  'usd',
];
export function wordProblem(typed: string, coins: readonly { coin: string; name: string }[], except?: string): string | null {
  const word = typed.toLowerCase();
  if (!/^[a-z][a-z0-9]{0,11}$/.test(word)) return 'Use 1 to 12 letters or numbers, starting with a letter.';
  if (VERBS.includes(word)) return `“${word}” already means something here.`;
  const coin = coins.find((c) => c.coin.toLowerCase() === word || c.name.toLowerCase() === word);
  if (coin) return `“${word}” already finds ${coin.name}.`;
  if (mine.words.some((w) => w.word === word && w.word !== except?.toLowerCase())) return `“${word}” is already one of your words.`;
  return null;
}
export const wordFor = (action: string, thing: string) => mine.words.find((w) => w.action === action && w.thing === thing)?.word;
export function keepWord(word: string | null, action: string, thing: string) {
  const rest = mine.words.filter((w) => !(w.action === action && w.thing === thing));
  setMine({ words: word ? [...rest, { word, action, thing }] : rest });
}
export function suggestWord(label: string, coins: readonly { coin: string; name: string }[]): string {
  const letters = label
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((part) => part && !['of', 'your', 'to', 'it', 'a', 'the'].includes(part));
  const base =
    letters
      .map((part) => part[0])
      .join('')
      .slice(0, 4) || 'a';
  if (!wordProblem(base, coins)) return base;
  for (let i = 2; i < 100; i += 1) if (!wordProblem(`${base}${i}`, coins)) return `${base}${i}`;
  return `${base}x`;
}

export function keepSearch(query: string) {
  const q = query.trim();
  if (!q) return;
  setMine({ recent: [q, ...mine.recent.filter((x) => x !== q)].slice(0, RECENT_MAX) });
}
