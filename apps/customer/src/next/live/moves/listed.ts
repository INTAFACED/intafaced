/**
 * The moves a person made here and those the exchange lists, as one list. The same move stands in it once, as this browser wrote it down:
 * only that one knows what it still needs from the person. It is found under both names, because lines and events carry the listed one.
 */
import type { Live } from '../../plug';
import type { Money, Move } from '../../plug/money';
import * as account from '../account';
import { answer } from '../money/then';
import { has, live, map, perKey, type Answer } from '../store';
import type { Row } from './sending/rows';

/** Open ones first, then the newest. */
export function together(listed: readonly Move[], own: readonly Row[]): Move[] {
  const names = new Set(own.map((one) => one.listed));
  return [...own.map((one) => one.move), ...listed.filter((one) => !names.has(one.id))].sort(
    (a, b) => Number(a.endedAt !== null) - Number(b.endedAt !== null) || b.startedAt - a.startedAt,
  );
}

/** What was made here is told also while the exchange's list isn't read: a move that waits for the person can't wait for that. */
export function movesOf(listed: Answer<readonly Move[]>, own: Answer<readonly Row[]>): Answer<readonly Move[]> {
  if (!has(own)) return own;
  if (has(listed)) return map(listed, (rows) => together(rows, own.value));
  return own.value.some((one) => one.move.endedAt === null) ? map(own, (rows) => together([], rows)) : listed;
}

export function withMoves(money: Money, rows: Live<readonly Row[]>): Money {
  const moves = live(account.whose, (get) => movesOf(answer(get(money.moves)), answer(get(rows))));
  const one = perKey((id) =>
    live<Move | null>(account.whose, (get) => {
      const own = answer(get(rows));
      const mine = has(own) ? own.value.find((row) => row.move.id === id || row.listed === id) : undefined;
      if (mine) return map(own, () => mine.move);
      return has(own) ? answer(get(money.move(id))) : own;
    }),
  );
  return { ...money, moves, move: one };
}
