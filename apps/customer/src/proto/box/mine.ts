/** TRIAL ONLY. What belongs to this person on this device: pins, short words, how often each thing is used. */
import { useSyncExternalStore } from 'react';
import type { Pin, Word } from './store';

export type Mine = {
  pins: Pin[];
  words: Word[];
  /** How often a result was picked, by result id. */
  uses: Record<string, number>;
  /** How often an action was done on a thing, `action|thing`. */
  done: Record<string, number>;
  /** Suggestions already made once. They are never made again. */
  offered: string[];
  keysOff: boolean;
  /** Page keys changed by this person, by action id. */
  keys: Record<string, string>;
};
const KEY = 'intafaced.trial.box.v1';
const EMPTY: Mine = { pins: [], words: [], uses: {}, done: {}, offered: [], keysOff: false, keys: {} };

function load(): Mine {
  try {
    return { ...EMPTY, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Mine>) };
  } catch {
    return EMPTY;
  }
}
let mine = load();
const listeners = new Set<() => void>();
export const getMine = () => mine;
export function setMine(next: Partial<Mine>) {
  mine = { ...mine, ...next };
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
  );

export const used = (id: string) => setMine({ uses: { ...mine.uses, [id]: (mine.uses[id] ?? 0) + 1 } });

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

const VERBS = ['buy', 'sell', 'move', 'close', 'half', 'all', 'deposit', 'withdraw', 'alert', 'tell', 'convert', 'swap', 'in', 'words', 'usdc', 'usd'];
/** Why a word can't be used, in plain words, or null when it can. */
export function wordProblem(word: string, coins: readonly { coin: string; name: string }[], except?: string): string | null {
  if (!/^[a-z][a-z0-9]{0,11}$/.test(word)) return 'Use 1 to 12 letters or numbers, starting with a letter.';
  if (VERBS.includes(word)) return `“${word}” already means something here.`;
  const coin = coins.find((c) => c.coin.toLowerCase() === word || c.name.toLowerCase() === word);
  if (coin) return `“${word}” already finds ${coin.name}.`;
  if (mine.words.some((w) => w.word === word && w.word !== except)) return `“${word}” is already one of your words.`;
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
  const base = letters.map((part) => part[0]).join('').slice(0, 4) || 'a';
  if (!wordProblem(base, coins)) return base;
  for (let i = 2; i < 100; i += 1) if (!wordProblem(`${base}${i}`, coins)) return `${base}${i}`;
  return `${base}x`;
}
