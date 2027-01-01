import type { Amount } from '@intafaced/money-math';
import type { Fit, Seen } from './chain.js';
import type { Positions, VenueFill, VenueOrder } from '../venue/client.js';

/**
 * When an order may be called "not placed". Whoever reads that places the order again, so this is the rule that keeps an order from being
 * placed twice. It knows no database, and what it asks comes from outside.
 *
 * It takes two full looks. The second one begins at least as long after the END of the first one as an answer of the venue can be old. A
 * look has two halves, because its long lists together cost more than one minute has room for:
 *
 *   1. the order's status, the positions, the trades, and the overall view with the open orders in it;
 *   2. the order history, the open orders, the order's status again, and the positions again.
 *
 * Both lists of open orders are all of them, or the question fails: one that may have ended early shows nothing (`waiting` in client.ts).
 *
 * This sequence is part of the rule. Between the halves an order can go from waiting to filled. If the first half missed it while it
 * waited, the history of the second half names it, and the last positions hold its trade. With the history first, an order that waited then
 * and filled afterwards could be missed by the history, by the open orders and by the trades.
 *
 * A look counts only when all of this is so:
 *   - every question was asked after the order's deadline, and all three answers that name their own time are from after it;
 *   - no answer shows the order, and no trade carries its id;
 *   - the trades explain every position that the account held, from before the order up to the last answer. An order or a trade of the same
 *     account during the look does not end it, but its trade has to be on the list;
 *   - no part of it failed. Half a look is written down nowhere: after a failure or a restart it begins again.
 *
 * That an order arrived is no conclusion of a look but a fact. Whatever answer names it, that is stored at once and for good, also when the
 * rest of the look fails, and after that it is never called "not placed": see `Asks.arrived`. And what speaks against it makes the counting
 * begin again: it takes two whole looks in a row that nothing speaks against, see `afterLook`.
 */

/** An order that may have arrived, and nobody knows. */
export interface Doubt {
  readonly id: string;
  readonly cloid: string;
  readonly coin: string;
  /** After this moment on the venue's clock it can no longer be accepted. */
  readonly deadline: number;
  /** From when on its trades are searched for. */
  readonly from: number;
  /** More trades happened since than a search could go through. Then it is searched for by itself: see `searchesFor`. */
  readonly hole?: boolean;
  /** The API wallet that signed it, when only its owner is still to be asked: see `belongsElsewhere`. */
  readonly wallet?: string;
  /** It was called "not placed" already, and is searched for again. The day it belongs to only closes after such a look: see `searched`. */
  readonly again?: boolean;
}

export interface FillsRead {
  readonly from: number;
  /** Later ones were not asked for. */
  readonly to: number;
  /** Every trade in the range that was read, ours or not. */
  readonly all: VenueFill[];
  /** Orders the venue's fills told us about. */
  readonly found: string[];
  /** Milliseconds with more fills than the venue hands out. */
  readonly holes: number[];
  readonly whole: boolean;
}

/** What speaks against "not placed" although no list shows the order. The service says it in words: see `contradictionOf`. */
export type Contradiction = 'open' | 'position' | 'hole' | 'unclear' | 'wallet';

/** The overall view: the positions, and the open orders by our id. */
export type View = Positions & { readonly open: ReadonlyMap<string, VenueOrder | null> };

/** What we know ourselves about the trades of an account, and since when: from the answers to its orders, and from earlier lists. */
export interface Known {
  readonly orders: readonly { readonly at: number; readonly traded: Amount; readonly listed: Amount }[];
  readonly trades: readonly { readonly at: number; readonly time: number; readonly key: string }[];
}
export const keyOf = (f: Pick<VenueFill, 'time' | 'coin' | 'tid'>): string => `${f.time}:${f.coin}:${f.tid}`;
/**
 * Whether a list of trades is provably behind: another order of this account had traded by the venue's own answer before the look began, and no
 * list has ever shown all of it. Or a trade that an earlier list has shown is not on this one. Then that nothing of an order is listed
 * says nothing about it either.
 */
export function listsAreBehind({ orders, trades }: Known, read: FillsRead, began: number): boolean {
  return orders.some((o) => o.at <= began && o.traded > o.listed) || notListed(trades, read).some((t) => t.at <= began);
}
const notListed = (trades: Known['trades'], read: FillsRead): Known['trades'] => {
  const listed = new Set(read.all.map(keyOf));
  return trades.filter((t) => t.time >= read.from && t.time <= read.to && !listed.has(t.key));
};

const GONE_AFTER_MS = 86_400_000;
/**
 * Whether a trade is missing that an earlier list had shown a day before this look. No server is that far behind. External: Hyperliquid, info
 * endpoint, `userFillsByTime`: only the 10,000 newest trades of an account can be had. Whatever else is from then can be gone as well, the
 * trades of an order in doubt too, and no later look will say more.
 */
export const tradesAreGone = ({ trades }: Known, read: FillsRead, began: number): boolean =>
  notListed(trades, read).some((t) => t.at + GONE_AFTER_MS <= began);

/** A position that does not fit speaks against it whatever the lists show. Lists that are behind say nothing, neither for it nor against it. */
export const saysOf = (fit: Fit, behind: boolean): Contradiction | 'behind' | null =>
  fit === 'missing' ? 'position' : behind ? 'behind' : fit === 'fits' ? null : 'unclear';

/** The questions of a look, about one account. */
export interface Asks {
  status(order: Doubt): Promise<VenueOrder | null>;
  positions(): Promise<Positions>;
  /** All trades from before the orders on. */
  trades(): Promise<FillsRead>;
  /** Those since a little before the look began. They are few. */
  tradesSince(began: number): Promise<FillsRead>;
  view(): Promise<View>;
  history(): Promise<VenueOrder[]>;
  openOrders(): Promise<VenueOrder[]>;
  /** The venue has this order. Stored at once and for good. Null: it was named among the open orders, and the rest could not be read. */
  arrived(order: Doubt, at: VenueOrder | null): Promise<void>;
  /** Whether the trades explain what the account held in the order's market, in the order in which it was asked. */
  explained(
    order: Doubt,
    read: FillsRead,
    seen: { readonly held: readonly Seen[]; readonly began: number },
  ): Promise<Contradiction | 'behind' | null>;
}

export interface FirstHalf {
  /** On the venue's clock, and no later than the first question. */
  readonly began: number;
  readonly orders: readonly Doubt[];
  readonly found: ReadonlyMap<string, VenueOrder>;
  readonly held: Positions;
  readonly read: FillsRead;
  readonly view: View;
}

export type Finding =
  | { readonly kind: 'found'; readonly order: VenueOrder }
  | { readonly kind: 'against'; readonly why: Contradiction }
  /** An answer is from before the deadline, so the order can have come after it. Or the lists are provably behind. This says nothing. */
  | { readonly kind: 'too_old' }
  | { readonly kind: 'absent' };

/** One of the venue's servers can be behind, and the positions say so. Then they are asked again, and the last answer counts as it is. */
async function positionsAfter(asks: Asks, orders: readonly Doubt[]): Promise<Positions> {
  const deadline = Math.max(...orders.map((o) => o.deadline));
  let held = await asks.positions();
  for (let again = 0; again < 2 && held.at <= deadline; again += 1) held = await asks.positions();
  return held;
}

export async function firstHalf(asks: Asks, began: number, orders: readonly Doubt[]): Promise<FirstHalf> {
  const found = new Map<string, VenueOrder>();
  const arrived = async (order: Doubt, at: VenueOrder | null) => {
    await asks.arrived(order, at);
    if (at) found.set(order.id, at);
  };
  for (const order of orders) {
    const known = await asks.status(order);
    if (known) await arrived(order, known);
  }
  const held = await positionsAfter(asks, orders);
  const read = await asks.trades();
  const view = await asks.view();
  // Its time does not matter for this: an order that was there has arrived.
  // A row that could not be read is null: that it stands there is enough.
  for (const order of orders) if (view.open.has(order.cloid)) await arrived(order, view.open.get(order.cloid) ?? null);
  return { began, orders, found, held, read, view };
}

/** It is asked also when the first half already speaks against the order: the history can be the only list that names it. */
export async function secondHalf(asks: Asks, first: FirstHalf): Promise<Map<string, Finding>> {
  const { began, orders, held, view } = first;
  if (orders.every((o) => first.found.has(o.id))) return new Map([...first.found].map(([id, order]) => [id, { kind: 'found', order }]));
  const listed = new Map<string, VenueOrder>();
  for (const o of await asks.history()) if (o.cloid) listed.set(o.cloid, o);
  for (const o of await asks.openOrders()) if (o.cloid) listed.set(o.cloid, o);
  const known = new Map(first.found);
  for (const order of orders) {
    const at = listed.get(order.cloid) ?? (await asks.status(order));
    if (at) {
      await asks.arrived(order, at);
      known.set(order.id, at);
    }
  }
  let read = first.read;
  let last = await positionsAfter(asks, orders);
  const against = async (order: Doubt): Promise<Contradiction | 'behind' | null> =>
    view.open.has(order.cloid)
      ? 'open'
      : asks.explained(order, read, { held: [held, view, last].map((p) => ({ at: p.at, position: p.of(order.coin) })), began });
  const waiting = orders.filter((o) => !known.has(o.id));
  // Something was traded after the list of trades was read. So the newer ones are read, and then the positions once more.
  if ((await Promise.all(waiting.map(against))).some((why) => why === 'position' || why === 'unclear')) {
    const newer = await asks.tradesSince(began);
    const seen = new Set(read.all.map(keyOf));
    read = {
      from: read.from,
      to: read.to,
      all: [...read.all, ...newer.all.filter((f) => !seen.has(keyOf(f)))],
      found: [...read.found, ...newer.found],
      holes: [...read.holes, ...newer.holes],
      whole: read.whole && newer.whole,
    };
    last = await positionsAfter(asks, orders);
  }
  const findings = new Map<string, Finding>();
  for (const order of orders) {
    const at = known.get(order.id);
    if (at) findings.set(order.id, { kind: 'found', order: at });
    // Its trade was stored when it was read, and the order was taken in with it.
    else if (read.found.includes(order.id)) continue;
    else if ([held.at, view.at, last.at].some((moment) => moment <= order.deadline)) findings.set(order.id, { kind: 'too_old' });
    else {
      const why = await against(order);
      findings.set(order.id, why === null ? { kind: 'absent' } : why === 'behind' ? { kind: 'too_old' } : { kind: 'against', why });
    }
  }
  return findings;
}

/**
 * What a look for an order that was called "not placed" already means for its day. The look counts for it when it is whole, saw no trace and
 * no millisecond that could hide the order's trades. A position that does not fit is no reason to keep the day open: what the member
 * holds can have changed in many ways since. Null: the day stays open, and it is searched for again.
 */
export const searched = (finding: Finding, began: number): number | null =>
  finding.kind === 'absent' || (finding.kind === 'against' && (finding.why === 'position' || finding.why === 'unclear')) ? began : null;

/** What is known about an order after the looks so far. */
export interface Standing {
  /** The latest at which the first look can have ended that saw no trace of it, with nothing against it since. */
  readonly absentSince: number | null;
  readonly contradiction: Contradiction | null;
}
/** What one look changes. `notPlaced`: it was the second one in a row without a trace, and nothing ever showed that the order arrived. */
export function afterLook(
  before: Standing,
  { finding, look: { began, ended }, lagMs }: { finding: Finding; look: { began: number; ended: number }; lagMs: number },
): Standing & { readonly notPlaced: boolean } {
  // It stood among the open orders once. That stays true, whatever the lists say later.
  if (before.contradiction === 'open' || finding.kind === 'found') return { absentSince: null, contradiction: 'open', notPlaced: false };
  if (finding.kind === 'too_old') return { ...before, notPlaced: false };
  if (finding.kind === 'against') return { absentSince: null, contradiction: finding.why, notPlaced: false };
  const second = isSecondLook(before.absentSince, began, lagMs);
  // That its wallet is somebody else's stays until it is asked again, and it is asked just before this would be final.
  const stays = before.contradiction === 'wallet' && !second ? 'wallet' : null;
  return { absentSince: before.absentSince ?? ended, contradiction: stays, notPlaced: second };
}

/** Whether a look that began at this moment is far enough from the end of the first one to be the second one. */
export const isSecondLook = (firstEnded: number | null, began: number, lagMs: number): boolean =>
  firstEnded !== null && began >= firstEnded + lagMs;
