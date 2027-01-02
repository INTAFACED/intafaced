/**
 * "You can go", for whoever pressed "Walk away": the verdict of the check, what the stops would cost and what can be spent, on the desk and on the phone in one
 * line. After a press only what was read since counts, so the line speaks of the exchange and never of what was meant.
 */
import { rateOf } from './aside.ts';
import { allAtStops, atStops } from './at-stops.ts';
import { useEffect, useState } from 'react';
import { NOT_YET } from './known.ts';
import { useSpendNow, type CanSpendNow } from './spend-now.ts';
import { useLive } from './use-live.ts';
import type { Account, Danger, Dec, Draft, Known, Order, Plug, Position, Preview, Time } from '../plug.ts';
import type { Leaving, Walk } from '../plug/waits.ts';

export interface Walked {
  readonly is: 'reading' | Walk['is'];
  readonly title: string;
  /** What is missing, or what the stops cost and what can be spent. */
  readonly line: string;
  /** The one press that repairs what one press for all of it can't. */
  readonly fix: Draft | null;
  readonly ready: NonNullable<Walk['ready']> | null;
}
/** An amount as the screen writes it. */
type Cash = (amount: Dec, plus?: boolean) => string;
export interface WalkReads {
  readonly leaving: Known<Leaving> | undefined;
  readonly positions: Known<readonly Position[]>;
  readonly orders: Known<readonly Order[]>;
  readonly dangers: Known<readonly Danger[]> | undefined;
  readonly account: Known<Account> | undefined;
  readonly spend: CanSpendNow | null;
}
const READING: Walked = {
  is: 'reading',
  title: 'Checking…',
  line: 'Reading your trades, stops and orders from the exchange.',
  fix: null,
  ready: null,
};
const UNREAD = 'Your account can’t be read right now. We keep checking.';
const unsure = (line: string): Walked => ({ is: 'cant tell', title: 'I can’t tell', line, fix: null, ready: null });

/** The other half of the yes. What nobody could read is said, and never left out as if there were nothing. */
const spendSays = (spend: CanSpendNow, cash: Cash): string =>
  spend.is === 'now'
    ? `You can spend ${cash(spend.sum)}.`
    : spend.is === 'reading'
      ? 'Reading what you can spend.'
      : 'What you can spend can’t be read right now.';

/** `since`: what was read before then says nothing. `late`: that took longer than a read does, and silence is no yes. */
export function walkedOf(
  { leaving, positions, orders, dangers, account, spend }: WalkReads,
  since: Time,
  late: boolean,
  cash: Cash,
): Walked {
  const all = [leaving, positions, orders];
  const silent = all.find((one) => one?.is === 'unknown' || one?.is === 'old');
  if (silent && (late || !since)) return unsure(silent.is === 'unknown' ? silent.why : UNREAD);
  const walk = leaving?.is === 'known' && leaving.at > since ? leaving.value.walk : undefined;
  if (!walk || positions.is !== 'known' || orders.is !== 'known' || positions.at <= since || orders.at <= since)
    return late ? unsure(UNREAD) : READING;
  const { is, words: title, fix, ready = null } = walk;
  if (is !== 'go') return { is, title, line: walk.line, fix, ready };
  const open = positions.value;
  const each = open.map((one) => atStops(one, dangers, rateOf(account && 'value' in account ? account.value : null, one)));
  const sum: Dec | null = open.length ? allAtStops(each, true) : null;
  const fees = each.every((one) => one?.fees);
  return {
    is,
    title,
    line: [
      open.length === 0 ? 'No trade is open.' : sum !== null && `Worst case at your stops ${cash(sum, true)}${fees ? '' : ' before fees'}.`,
      spend && spendSays(spend, cash),
    ]
      .filter(Boolean)
      .join(' '),
    fix: null,
    ready: null,
  };
}
/** How long the exchange may take before silence is said to be one. */
const LATE_MS = 20_000;
/** `since`: the press whose answer is awaited. 0: what stands now. */
export function useWalked(plug: Plug, cash: Cash, since: Time = 0): Walked {
  const [late, isLate] = useState(false);
  useEffect(() => {
    isLate(false);
    const t = setTimeout(() => isLate(true), LATE_MS);
    return () => clearTimeout(t);
  }, [plug, since]);
  const reads: WalkReads = {
    leaving: useLive<Leaving>(plug.walkAway ?? NOT_YET),
    positions: useLive(plug.positions),
    orders: useLive(plug.orders),
    dangers: useLive<readonly Danger[]>(plug.dangers ?? NOT_YET),
    account: useLive(plug.account),
    spend: useSpendNow(plug),
  };
  return walkedOf(reads, since, late, cash);
}

type Leave = Extract<Draft, { do: 'leave' }>;
type Guard = NonNullable<Preview['guards']>[number];
type Cancel = NonNullable<Preview['cancels']>[number];
/** One line of the review. `to`: the press with this line taken out, or put back. Null: it is the last one, and then there is nothing to confirm. */
export type GoesLine = { readonly on: boolean; readonly to: Leave | null } & (
  | { readonly key: string; readonly stop: Guard; readonly order?: undefined }
  | { readonly key: string; readonly order: Cancel; readonly stop?: undefined }
);
/** What was read of each line, so that one that is taken out keeps its words. */
export interface SeenLines {
  readonly stops: Map<string, Guard>;
  readonly orders: Map<string, Cancel>;
}
export const seenLines = (): SeenLines => ({ stops: new Map(), orders: new Map() });
/** `asked`: everything that was offered. `now`: what is left of it. An order that is gone by itself has no line any more. */
export function goesLines(
  asked: Leave,
  now: Leave,
  v: Pick<Preview, 'guards' | 'cancels'> | undefined,
  seen: SeenLines,
): readonly GoesLine[] {
  for (const one of v?.guards ?? []) seen.stops.set(one.market, one);
  for (const one of v?.cancels ?? []) seen.orders.set(one.id, one);
  const last = now.orders.length + now.stops.length < 2;
  return [
    ...asked.stops.flatMap(({ market }): GoesLine[] => {
      const [on, stop] = [now.stops.some((one) => one.market === market), seen.stops.get(market)];
      if (!stop || (on && v && !v.guards?.some((one) => one.market === market))) return [];
      const stops = asked.stops.filter((one) => (one.market === market) !== now.stops.includes(one));
      return [{ key: market, stop, on, to: on && last ? null : { ...now, stops } }];
    }),
    ...asked.orders.flatMap((id): GoesLine[] => {
      const [on, order] = [now.orders.includes(id), seen.orders.get(id)];
      if (!order || (on && v && !v.cancels?.some((one) => one.id === id))) return [];
      const orders = asked.orders.filter((one) => (one === id) !== now.orders.includes(one));
      return [{ key: id, order, on, to: on && last ? null : { ...now, orders } }];
    }),
  ];
}
/** What the check would say after it, before anybody confirms. Null: that isn't known. */
export function afterSays(asked: Leave, now: Leave, ready: Walked['ready']): { readonly go: boolean; readonly words: string } | null {
  const out = asked.orders.length + asked.stops.length - now.orders.length - now.stops.length;
  if (out > 0) return { go: false, words: `After this: not yet, ${out === 1 ? 'one line is' : `${out} lines are`} taken out.` };
  const same =
    ready !== null &&
    ready.orders.length === now.orders.length &&
    ready.orders.every((id) => now.orders.includes(id)) &&
    ready.stops.length === now.stops.length &&
    ready.stops.every(({ market }) => now.stops.some((one) => one.market === market));
  if (!same) return null;
  const { is, line } = ready.after;
  return is === 'go'
    ? { go: true, words: 'After this: you can go.' }
    : { go: false, words: `After this: ${is === 'not yet' ? 'not yet' : 'I can’t tell'}. ${line}` };
}

/** How many orders wait where nothing is open. "Close all" leaves them, and each could open a trade. Null: nothing to tick, or not all of it is closed. */
export function alsoWaits(
  draft: Draft,
  positions: readonly Pick<Position, 'market'>[] | null,
  orders: readonly Pick<Order, 'market' | 'role' | 'closesOnly'>[] | null,
): number | null {
  if (draft.do !== 'close all' || draft.only || draft.except?.length || (draft.share !== undefined && draft.share !== '1')) return null;
  if (!positions || !orders) return null;
  const waits = orders.filter(
    (o) => o.role !== 'stop' && o.role !== 'target' && !o.closesOnly && !positions.some((p) => p.market === o.market),
  );
  return waits.length || null;
}
export const alsoCancel = (n: number): string => `Also cancel the ${n === 1 ? 'waiting order' : `${n} waiting orders`}`;
