import { useSyncExternalStore } from 'react';
import type { SavedLines } from './search-plan';
import { looksSecret } from './search-secret';

/** A person's own lines, under names of their own. They stay on this device, and a line is only ever read again, never sent by itself. */
const KEY = 'intafaced.search.words.v1';
const MOST = 40;
const LONGEST = 200;

const listeners = new Set<() => void>();
let now: { readonly raw: string | null; readonly lines: SavedLines } = { raw: null, lines: new Map() };

function linesOf(raw: string | null): SavedLines {
  try {
    const read: unknown = JSON.parse(raw ?? '[]');
    if (!Array.isArray(read)) return new Map();
    const pairs = read.filter(
      (one): one is [string, string] =>
        Array.isArray(one) && typeof one[0] === 'string' && typeof one[1] === 'string' && one[1].length <= LONGEST && !looksSecret(one[1]),
    );
    return new Map(pairs.slice(-MOST));
  } catch {
    return new Map();
  }
}

export function savedLines(): SavedLines {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {}
  if (raw !== now.raw) now = { raw, lines: linesOf(raw) };
  return now.lines;
}

function put(lines: SavedLines): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify([...lines].slice(-MOST)));
  } catch {
    return false;
  }
  for (const listener of listeners) listener();
  return true;
}

/** False when this browser keeps nothing, so that nobody is told it was saved. */
export function saveLine(name: string, line: string): boolean {
  if (line.length > LONGEST || looksSecret(line)) return false;
  const lines = new Map(savedLines());
  lines.delete(name);
  return put(lines.set(name, line));
}

export function forgetLine(name: string): boolean {
  const lines = new Map(savedLines());
  return lines.delete(name) && put(lines);
}

const NONE: SavedLines = new Map();
export const useSavedLines = (): SavedLines =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    savedLines,
    () => NONE,
  );
