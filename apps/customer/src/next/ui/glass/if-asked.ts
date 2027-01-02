/**
 * "What if everything falls 10%", "what if ethereum rises 5%": a move that Home itself can show, in its total, its line and its rows. Every
 * other question of that kind ("to 60,000", by half, beyond what the line reaches) keeps its answer in words.
 */
import { useLayoutEffect, useRef } from 'react';
import { heard } from '../../base/command/heard.ts';
import { inOurWords } from '../../base/command/our-words.ts';
import type { Plug } from '../../plug.ts';
import { REACH, type Ask } from '../sheet/moment.ts';
import { readNow, touches } from '../sheet/rows.ts';
import { bringReader } from './line-reader.ts';
import { formsOf, nameAlone } from './stage-ask.ts';
import { FALLS, RISES, moveOf, whatIf } from './sums.tsx';

/** One thing's name, then a way with a number or a signed number. Whatever else is said lands in the name, and then it is no name. */
const ONE = new RegExp(
  `^\\s*(?:what (?:happens )?if|if)\\s+(?:my\\s+|the\\s+)?(?:price\\s+of\\s+)?(.+?)(?:(?:['’]s)?\\s+price)?\\s+(?:(?:(${FALLS})|(${RISES}))\\s+(?:by\\s+)?([+-]?\\d+(?:\\.\\d+)?)|(?:(?:moves?|goes)\\s+(?:by\\s+)?)?([+-]\\d+(?:\\.\\d+)?))\\s*(?:%|percent)\\s*\\??\\s*$`,
  'i',
);

export function askedMove(plug: Plug, typed: string): Ask | null {
  const text = heard(typed),
    every = whatIf(text);
  if (every !== null) return { move: every };
  const m = ONE.exec(inOurWords(text).replace(/−/g, '-'));
  if (!m) return null;
  const move = moveOf(!!m[2], !!m[3], m[4] ?? m[5]!),
    only = nameAlone(plug, m[1]!);
  if (!move || Math.abs(move) > REACH || !only) return null;
  return touches(plug, readNow(plug), only, move) ? { move, only } : null;
}
/** Once Home answers a sentence it goes on answering it, also while one of its figures is read again. Every line that answers calls this, and so its reader is here for Home too. */
export function useAskedMove(plug: Plug, text: string): Ask | null {
  useLayoutEffect(() => bringReader(formsOf), []);
  const was = useRef<{ plug: Plug; text: string; ask: Ask | null } | null>(null);
  if (was.current?.plug !== plug || was.current.text !== text || !was.current.ask)
    was.current = { plug, text, ask: text ? askedMove(plug, text) : null };
  return was.current.ask;
}
