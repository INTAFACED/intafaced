/**
 * The moves a person made here and those the exchange lists, as one list. The same move stands in it once, as this browser wrote it down:
 * only that one knows what it still needs from the person. It is found under both names, because lines and events carry the listed one.
 */
import type { Live } from '../../plug';
import type { Money, Move, Way } from '../../plug/money';
import * as account from '../account';
import { answer } from '../money/then';
import { has, live, map, perKey, perObject, type Answer, type Get, type Store } from '../store';
import { isSame, type Row } from './sending/rows';
import { UNVERIFIED } from './sending/send';
import { dangersThere, many, notHere, wayId, wayToSomebody } from './sending/ways';

/** What the network took for each transaction of the wallet, by its hash, as the list says it that is made from the receipts. */
const receipts = perObject((listed: readonly Move[]): ReadonlyMap<string, readonly Move[]> => {
  const by = new Map<string, Move[]>();
  for (const one of listed) {
    if (!one.also || !one.proof || one.from.where !== 'wallet') continue;
    const tx = one.proof.value.toLowerCase();
    by.set(tx, [...(by.get(tx) ?? []), one]);
  }
  return by;
});
/**
 * This browser knows what it sent, and only the network what that cost: it takes less than was kept back for it. Until its receipt is listed, the fee
 * stays a ceiling (`atMost`) or isn't named. It is the fee of this leg of the move alone.
 */
function ownMove({ move, tx }: Row, listed: () => readonly Move[]): Move {
  const isBack = move.state === 'came back';
  if (!tx || move.also || move.weSend || move.state === 'stopped' || (isBack && move.now.where !== 'wallet')) return move;
  const paid = receipts(listed())
    .get(tx.toLowerCase())
    ?.filter((one) => one.asset === move.asset && (one.state === 'came back') === isBack);
  const [{ also, left } = {}] = paid?.length === 1 ? paid : [];
  if (!also) return move;
  if (isBack || !move.atMost) return { ...move, also };
  if (left === undefined || move.arrives === null) return move;
  const { atMost: _ceiling, ...rest } = move;
  return { ...rest, amount: move.arrives, fee: '0', also, left, words: `${move.words} · ${many(also.amount, also.asset)} fee` };
}

/** Open ones first, then the newest. */
export function together(listed: readonly Move[], own: readonly Row[]): Move[] {
  return [...own.map((one) => ownMove(one, () => listed)), ...listed.filter(({ id }) => !own.some((one) => isSame(one, id)))].sort(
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
  otherDeposit?: (get: Get, id: string) => { tx: string | null } | null;
  verified: Store<Answer<boolean>>;
  /** What can be sent out of the wallet. */
  coins: Store<readonly string[]>;
  /** The transactions of what was paid by name or link and that the network can still undo, as the service of those payments says it. */
  undoable?: Store<readonly string[]>;
}
/** The list of the network has a payment as soon as it is in a block. One that can still be undone says so, as it does where it was sent. */
const inBlock = (all: readonly string[], m: Move): Move =>
  m.state === 'arrived' && m.proof && all.includes(m.proof.value.toLowerCase()) ? { ...m, inBlock: true } : m;
export function withMoves(from: Money, { rows, otherDeposit, verified, coins, undoable }: Moving): Money {
  const money: Money = !undoable
    ? from
    : {
        ...from,
        moves: live(account.whose, (get) => {
          const all = get(undoable);
          return map(answer(get(from.moves)), (said) => (all.length === 0 ? said : said.map((m) => inBlock(all, m))));
        }),
        move: perKey((id) =>
          live<Move | null>(account.whose, (get) => map(answer(get(from.move(id))), (m) => m && inBlock(get(undoable), m))),
        ),
      };
  const ways = live(account.whose, (get) => {
    const [level, known] = [get(verified), get(coins)];
    return map(answer(get(money.ways)), (all) => alsoToSomebody(onlyTaken(all, known), has(level) ? level.value : null));
  });
  const moves = live(account.whose, (get) => movesOf(answer(get(money.moves)), answer(get(rows))));
  const { crossed: listed } = money;
  const crossed =
    listed &&
    live(account.whose, (get): Answer<readonly Move[]> => {
      const own = answer(get(rows));
      return has(own) ? map(answer(get(listed)), (said) => together(said, own.value)) : own;
    });
  const one = perKey((id) =>
    live<Move | null>(account.whose, (get) => {
      const own = answer(get(rows));
      const mine = has(own) ? own.value.find((row) => isSame(row, id)) : undefined;
      if (mine)
        return map(own, () =>
          ownMove(mine, () => {
            const listed = answer(get(money.moves));
            return has(listed) ? listed.value : [];
          }),
        );
      if (!has(own)) return own;
      const other = otherDeposit?.(get, id);
      if (!other) return answer(get(money.move(id)));
      // A switch can happen even before the wallet answers. Never infer arrival from the handoff, the amount or a similar payment.
      const tx = other.tx?.toLowerCase();
      if (tx) {
        const listed = answer(get(money.moves));
        if (has(listed)) {
          const receipts = listed.value.filter((m) => m.elsewhere && m.state === 'arrived' && m.proof?.value.toLowerCase() === tx);
          if (receipts.length === 1) return map(listed, () => receipts[0]!);
        }
      }
      return { missing: 'unread', over: true, why: 'You switched trading accounts. Check Activity before sending again.' };
    }),
  );
  return { ...money, ways, moves, ...(crossed ? { crossed } : {}), move: one };
}
