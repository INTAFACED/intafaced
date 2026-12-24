/**
 * The moves a person made here and those the exchange lists, as one list. The same move stands in it once, as this browser wrote it down:
 * only that one knows what it still needs from the person. It is found under both names, because lines and events carry the listed one.
 */
import type { Live } from '../../plug';
import type { Money, Move, Way } from '../../plug/money';
import * as account from '../account';
import { answer } from '../money/then';
import { has, live, map, perKey, type Answer, type Store } from '../store';
import { isSame, type Row } from './sending/rows';
import { UNVERIFIED } from './sending/send';
import { dangersThere, notHere, wayId, wayToSomebody } from './sending/ways';

/** Open ones first, then the newest. */
export function together(listed: readonly Move[], own: readonly Row[]): Move[] {
  return [...own.map((one) => one.move), ...listed.filter(({ id }) => !own.some((one) => isSame(one, id)))].sort(
    (a, b) => Number(a.endedAt !== null) - Number(b.endedAt !== null) || b.startedAt - a.startedAt,
  );
}

/** What was made here is told also while the exchange's list isn't read: a move that waits for the person can't wait for that. */
export function movesOf(listed: Answer<readonly Move[]>, own: Answer<readonly Row[]>): Answer<readonly Move[]> {
  if (!has(own)) return own;
  if (has(listed)) return map(listed, (rows) => together(rows, own.value));
  return own.value.some((one) => one.move.endedAt === null) ? map(own, (rows) => together([], rows)) : listed;
}

/** Whatever leaves trading for the person's own wallet can go straight to somebody too, once this person is verified. */
export function alsoToSomebody(ways: readonly Way[], verified: boolean | null): Way[] {
  return ways.flatMap((one) => {
    if (one.from !== 'trading' || one.to !== 'wallet') return [one];
    const off = one.off ?? (verified === false ? { words: UNVERIFIED.words, until: null, closed: true as const } : null);
    const dangers = dangersThere(one.asset, one.network ?? null);
    return [one, { ...one, id: one.id.replace(wayId('trading', one.asset), wayToSomebody(one.asset)), to: 'somebody', off, dangers }];
  });
}

/** Only what the moves here really take: a way that every review refuses is no way. Out of the wallet go the coins that are known by their contract. */
export function onlyTaken(ways: readonly Way[], coins: readonly string[]): Way[] {
  return ways.filter(({ from, to, asset }) => {
    if (from === 'outside') return true;
    if (to === 'somebody' && from === 'wallet' && !coins.includes(asset)) return false;
    return (
      notHere(to === 'somebody' ? { do: 'send', asset, amount: '1', from, to: '' } : { do: 'move', asset, amount: '1', from, to }) === null
    );
  });
}

interface Moving {
  rows: Live<readonly Row[]>;
  verified: Store<Answer<boolean>>;
  /** What can be sent out of the wallet. */
  coins: Store<readonly string[]>;
}
export function withMoves(money: Money, { rows, verified, coins }: Moving): Money {
  const ways = live(account.whose, (get) => {
    const [level, known] = [get(verified), get(coins)];
    return map(answer(get(money.ways)), (all) => alsoToSomebody(onlyTaken(all, known), has(level) ? level.value : null));
  });
  const moves = live(account.whose, (get) => movesOf(answer(get(money.moves)), answer(get(rows))));
  const one = perKey((id) =>
    live<Move | null>(account.whose, (get) => {
      const own = answer(get(rows));
      const mine = has(own) ? own.value.find((row) => isSame(row, id)) : undefined;
      if (mine) return map(own, () => mine.move);
      return has(own) ? answer(get(money.move(id))) : own;
    }),
  );
  return { ...money, ways, moves, move: one };
}
