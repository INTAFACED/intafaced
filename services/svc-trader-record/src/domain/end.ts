import { abs, Balances, mul, ONE, ZERO, type Amount } from '../money.js';
import type { Snapshot } from '../venue/snapshot.js';
import { notional, rawMoves, sizeChange, type Event, type Fill } from './events.js';
import { DAY, isFill, type Proofs, type Want } from './evidence.js';
import { sure } from '@intafaced/feature-kit';

/** The newest rows of the venue can come late. So long ago has to be what a record ends at. */
const SETTLES_MS = 3_600_000;
/** Where a record ends: the last midnight (UTC) that is at least an hour past by the venue's clock. That moment is not in it any more. */
export const endOf = (now: number): number => Math.floor((now - SETTLES_MS) / DAY) * DAY;

export interface HeldAtEnd {
  readonly coin: string;
  /** What its result is paid in. */
  readonly token: string;
  readonly size: Amount;
  /** By the venue's own entry price. */
  readonly cost: Amount;
  /** The last price before the end. Null: there is none. Undefined: not looked up yet. */
  readonly price: Amount | null | undefined;
}

/** The account at the end of the record, and not as it is now. */
export interface End {
  readonly t: number;
  readonly cash: Balances;
  readonly positions: readonly HeldAtEnd[];
  /** What the venue itself counted at the moment nearest to the end. Null: it publishes none. */
  readonly stated: { readonly t: number; readonly value: Amount } | null;
  /**
   * About what one coin was worth in US dollars. Only for an overview that is not signed. Null: nobody knows. Undefined: not looked up.
   */
  readonly estimate: (token: string) => Amount | null | undefined;
  /** Whether a market has had no trade since the end, so that its last price is not settled yet. */
  readonly isWaiting: (coin: string) => boolean;
  /** The markets that lead from a coin to dollars, one after the other. */
  readonly route: (token: string) => readonly string[];
}

interface EndInput {
  /** In the order they happened, up to the snapshot. */
  readonly events: readonly Event[];
  readonly now: Snapshot;
  /** The markets that lead from a coin to dollars, one after the other. Null: there is no way. */
  readonly route: (token: string) => readonly string[] | null;
  readonly proofs: Pick<Proofs, 'close' | 'isWaiting' | 'estimate'>;
  readonly wants: Want[];
}

function closing(
  proofs: EndInput['proofs'],
  { wants, coin, day }: { wants: Want[]; coin: string; day: number },
): Amount | null | undefined {
  const close = proofs.close(coin, day);
  if (close === undefined) wants.push({ kind: 'close', coin, day });
  return close;
}

/** Goes back from what the venue says is there now, over everything that came after the end. */
export function accountAtEnd({ events, now, route, proofs, wants }: EndInput): End {
  const t = endOf(now.at);
  const later = events.filter((e) => e.t >= t);
  const lastDay = Math.floor(t / DAY) - 1;
  const closeOf = (coin: string): Amount | null | undefined => closing(proofs, { wants, coin, day: lastDay });

  const cash = new Balances();
  for (const [token, amount] of now.cash.by) cash.add(token, amount);
  for (const move of later.flatMap(rawMoves)) cash.add(move.token, -move.amount);

  const after = new Map<string, Fill[]>();
  for (const f of later) if (isFill(f) && f.market.kind === 'perp') after.set(f.coin, [...(after.get(f.coin) ?? []), f]);
  const held = new Map(now.positions.map((p) => [p.coin, { token: p.token, size: p.size, cost: p.value - p.open }]));
  for (const [coin, fills] of after)
    held.set(coin, {
      token: sure(fills[0]).market.token,
      size: sure(fills[0]).start,
      cost: costBefore(fills, held.get(coin)?.cost ?? ZERO),
    });
  const positions = [...held].filter(([, p]) => p.size !== ZERO).map(([coin, p]): HeldAtEnd => ({ coin, ...p, price: closeOf(coin) }));

  const far = (point: { t: number }): number => Math.abs(point.t - t);
  const stated = now.history.reduce<End['stated']>((best, point) => (best === null || far(point) < far(best) ? point : best), null);
  const estimate = (token: string): Amount | null | undefined => {
    let usd: Amount = ONE;
    const markets = route(token);
    if (markets === null) return null;
    for (const coin of markets) {
      const last = proofs.estimate(coin, lastDay);
      if (last === null || last === undefined) return last;
      usd = mul(usd, last);
    }
    return usd;
  };
  return {
    t,
    cash,
    positions,
    stated,
    estimate,
    isWaiting: (coin) => proofs.isWaiting(coin, lastDay),
    route: (token) => route(token) ?? [],
  };
}

/** What a position had cost before these trades. A trade that closes something states a result, and that tells the price it was entered at. */
function costBefore(fills: readonly Fill[], after: Amount): Amount {
  let cost = after;
  for (const f of [...fills].reverse()) {
    const change = sizeChange(f);
    if (f.start !== ZERO && f.start > ZERO !== change > ZERO) {
      const closes = abs(change) < abs(f.start) ? abs(change) : abs(f.start);
      const each = (f.closed * ONE) / closes;
      cost = mul(f.start, f.start > ZERO ? f.px - each : f.px + each);
    } else cost -= f.buy ? notional(f) : -notional(f);
  }
  return cost;
}
