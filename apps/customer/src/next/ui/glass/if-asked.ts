/**
 * "What if everything falls 10%", "what if ethereum rises 5%": a move that Home itself can show, in its total, its line and its rows. Every
 * other question of that kind ("to 60,000", by half, beyond what the line reaches) keeps its answer in words.
 */
import { useRef } from 'react';
import type { Plug } from '../../plug.ts';
import { REACH, type Ask } from '../sheet/moment.ts';
import { readNow, touches } from '../sheet/rows.ts';
import { namedIn } from './stage-ask.ts';
import { whatIf } from './sums.tsx';

const FALLS = 'falls?|drops?|sinks?|crash(?:es)?|dumps?|dips?|goes down|go down|down|loses?|lost',
  RISES = 'rises?|climbs?|pumps?|jumps?|goes up|go up|up|gains?|moves?';
const ONE = new RegExp(
  `^\\s*(?:what (?:happens )?if|if)\\s+(?:my\\s+|the\\s+)?(?:price\\s+of\\s+)?(\\S+(?:\\s\\S+){0,2}?)\\s+(?:(${FALLS})\\s+|(?:${RISES})\\s+)?(?:by\\s+)?([+-]?\\d+(?:\\.\\d+)?)\\s*(?:%|percent)\\s*\\??\\s*$`,
  'i',
);
/** More is said about it than its name: a side, a deed, or a second thing. */
const MORE = /\b(?:and|or|not|long|longs|short|shorts|trade|trades|stop|stops|target|buy|sell|close|open|everything|all|every)\b/i;

export function askedMove(plug: Plug, text: string): Ask | null {
  const every = whatIf(text);
  if (every !== null) return { move: every };
  const m = ONE.exec(text.replace(/−/g, '-'));
  if (!m || MORE.test(m[1]!)) return null;
  const move = (Number(m[3]) / 100) * (m[2] ? -1 : 1);
  if (!move || Math.abs(move) > REACH) return null;
  const [only, second] = namedIn(plug, m[1]!);
  return only && !second && touches(plug, readNow(plug), only, move) ? { move, only } : null;
}
/** Once Home answers a sentence it goes on answering it, also while one of its figures is read again. */
export function useAskedMove(plug: Plug, text: string): Ask | null {
  const was = useRef<{ plug: Plug; text: string; ask: Ask | null } | null>(null);
  if (was.current?.plug !== plug || was.current.text !== text || !was.current.ask)
    was.current = { plug, text, ask: text ? askedMove(plug, text) : null };
  return was.current.ask;
}
