/**
 * Somebody paid a link, an invoice or a sale with another coin than it asks for. It lies in the seller's wallet and pays nothing, and nobody has to lose it:
 * the seller sees it beside what it was most likely for, and sends it back. Whether it was for this only the two of them know, so nothing here says more
 * than that it came.
 */
import type { Dec, Holding, Time } from '../plug.ts';
import type { Move } from '../plug/money.ts';
import { abs, cmp, mul, sub } from './dec.ts';

const PAID_IN = 'USDC',
  /** Nobody meets a price to the cent in a coin that moves, and some add a little for a fee. */
  ABOUT = '0.25',
  /** Later nobody sends it back from here any more. It is an amount of theirs like any other. */
  LOOKED_AT = 14 * 86_400_000;

export interface CameElse {
  readonly id: string;
  readonly at: Time;
  readonly asset: string;
  readonly amount: Dec;
  /** What it is worth now, in dollars. */
  readonly worth: Dec;
  readonly from: string;
}
type Moves = readonly Pick<Move, 'id' | 'kind' | 'asset' | 'amount' | 'from' | 'to' | 'startedAt' | 'state' | 'forFees'>[];
/** Each of them that went back, or may be on its way there. One that was sent back settles one that came: the same amount, or else the newest before it. */
function settled(came: readonly CameElse[], moves: Moves): ReadonlySet<string> {
  const done = new Set<string>();
  for (const m of [...moves].sort((a, b) => a.startedAt - b.startedAt)) {
    if (m.kind !== 'send' || m.state === 'stopped' || m.state === 'came back' || !('address' in m.to)) continue;
    const to = m.to.address?.toLowerCase(),
      open = came.filter((c) => !done.has(c.id) && c.asset === m.asset && c.from === to && c.at <= m.startedAt),
      one = open.find((c) => cmp(c.amount, m.amount) === 0) ?? open[0];
    if (one) done.add(one.id);
  }
  return done;
}
/** The newest first. What isn't worth about the price, lies there no more or went back already is left out. */
export function cameElse(
  { amount, since, now }: { readonly amount: Dec; readonly since: Time; readonly now: Time },
  moves: Moves,
  holdings: readonly Pick<Holding, 'asset' | 'amount' | 'price' | 'where'>[],
): readonly CameElse[] {
  const came = moves
      .flatMap((m): CameElse[] => {
        if (m.kind !== 'receive' || m.state !== 'arrived' || m.forFees || m.asset === PAID_IN) return [];
        if (m.startedAt < since || now - m.startedAt > LOOKED_AT || m.from.where !== 'outside' || !m.from.address) return [];
        const lies = holdings.find((h) => h.where === 'wallet' && h.asset === m.asset);
        if (!lies?.price || cmp(lies.amount, m.amount) < 0) return [];
        const from = m.from.address.toLowerCase();
        return [{ id: m.id, at: m.startedAt, asset: m.asset, amount: m.amount, worth: mul(m.amount, lies.price, 'floor'), from }];
      })
      .sort((a, b) => b.at - a.at),
    back = settled(came, moves);
  return came.filter((c) => !back.has(c.id) && cmp(abs(sub(c.worth, amount)), mul(amount, ABOUT, 'floor')) <= 0);
}
