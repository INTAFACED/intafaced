/**
 * At which wallet a friend was paid last, and what reached them since they asked. The first is this browser's own record of what was signed in it, kept once
 * it arrived: an answer of the service changes the name's wallet of today and never that. Where the browser has none, as after a sign-out or on another
 * device, the wallet's own list of transfers says it for the transactions that the service names.
 */
import type { Overview } from '@intafaced/personal-pay-contract';
import { dec } from '../../../data/decimal';
import type { Dec, Time } from '../../plug';
import type { PayItem, PayReviewed } from '../../plug/pay';

/** One payment or repeat that was signed here. `came`: it arrived. `at`: when that was signed, or the last time of a repeat that arrived. */
export interface PaidAt {
  readonly id: string;
  /** Their name then, in small letters. */
  readonly who: string;
  readonly to: string;
  readonly at: Time;
  readonly repeats?: true;
  readonly came?: true;
}
/** Dollars that left a wallet of this person, as the network has it. */
export interface Sent {
  readonly hash: string;
  readonly at: Time;
  readonly to: string;
  readonly amount: Dec;
}
const MOST = 200;
const low = (x: string): string => x.toLowerCase();
const newest = <T extends { readonly at: Time }>(all: readonly T[]): T | null =>
  all.reduce<T | null>((last, one) => (last === null || one.at > last.at ? one : last), null);

export const withSigned = (rows: readonly PaidAt[], one: PaidAt): readonly PaidAt[] => [...rows.filter((x) => x.id !== one.id), one];
/** The same rows once the list was read: what arrived counts from now on, also when a later answer says otherwise. Of each friend the last one is kept. */
export function withArrived(rows: readonly PaidAt[], listed: readonly PayItem[]): readonly PaidAt[] {
  const by = new Map(listed.flatMap((x) => [x, ...(x.parts ?? [])]).map((x) => [x.id, x]));
  const now = rows.flatMap((row): PaidAt[] => {
      const x = by.get(row.id);
      if (!x) return [row];
      const times = x.each?.flatMap((one) => (one.state === 'arrived' ? [one.came ?? one.at] : [])) ?? [],
        { repeats: _, ...over } = row,
        its = x.final ? over : row;
      if (x.state === 'arrived' || times.length) return [{ ...its, at: Math.max(row.at, ...times), came: true }];
      return x.final && !row.came ? [] : [its];
    }),
    last = new Map<string, PaidAt>();
  for (const one of now) if (one.came && one.at >= (last.get(one.who)?.at ?? 0)) last.set(one.who, one);
  const kept = now.filter((one) => !one.came || one.repeats || last.get(one.who) === one).slice(-MOST);
  return JSON.stringify(kept) === JSON.stringify(rows) ? rows : kept;
}

const mineOf = (o: Overview) =>
  [...o.sent, ...o.toAnswer, ...o.repeats.flatMap((r) => r.payments.map((one) => one.payment))].filter(
    (p) => p.from.me && p.toAddress === undefined,
  );
/** The transactions by which they were paid by name, as the service lists them. */
export const paidBefore = (o: Overview, names: readonly string[]): ReadonlySet<string> =>
  new Set(
    mineOf(o).flatMap((p) =>
      (p.state === 'arrived' || p.state === 'paid') && p.transaction && p.to.handle && names.includes(low(p.to.handle))
        ? [low(p.transaction.hash)]
        : [],
    ),
  );

/** The end of both, as long as it takes to tell them apart: whoever makes an address that looks alike can choose its last characters. */
export function endsOf(was: string, is: string): { readonly was: string; readonly is: string } {
  let n = 4;
  while (n < 40 && low(was).slice(-n) === low(is).slice(-n)) n += 2;
  return { was: low(was).slice(-n), is: low(is).slice(-n) };
}
/** Null: it is the wallet they were last paid at, or nobody knows of a payment before this one. */
export function otherThanLast(
  to: string,
  names: readonly string[],
  { rows, sent, before }: { readonly rows: readonly PaidAt[]; readonly sent: readonly Sent[]; readonly before: ReadonlySet<string> },
): PayReviewed['otherWallet'] | null {
  const here = newest(rows.filter((x) => x.came && names.includes(x.who))),
    listed = newest(sent.filter((x) => before.has(x.hash))),
    last = listed && (!here || listed.at > here.at) ? listed : here;
  if (last && low(last.to) !== low(to)) return endsOf(last.to, to);
  // The list says that they were paid there since, from another device. This browser still knows another wallet, and says so as what it is.
  return here && low(here.to) !== low(to) ? { ...endsOf(here.to, to), here: true } : null;
}
/** The newest transfer of at least that much that reached one of these wallets since. What paid another request, a repeat or a purchase isn't one. */
export function sentSince(
  asked: { readonly amount: Dec; readonly at: Time },
  wallets: readonly string[],
  sent: readonly Sent[],
  isForElse: (hash: string) => boolean,
): PayReviewed['sentAlready'] | null {
  const needs = dec(asked.amount)!,
    one = newest(
      sent.filter(
        (x) => x.at >= asked.at && wallets.some((to) => low(to) === x.to) && (dec(x.amount) ?? 0n) >= needs && !isForElse(x.hash),
      ),
    );
  return one && { amount: one.amount, at: one.at };
}
/** What was paid for something else by name: another request, a share or a time of a repeat. And what the review says already. */
export const forElse = (o: Overview, said: readonly { readonly id: string }[]): ReadonlySet<string> =>
  new Set(
    mineOf(o).flatMap((p) => ((p.kind !== 'send' || said.some((x) => x.id === p.id)) && p.transaction ? [low(p.transaction.hash)] : [])),
  );
