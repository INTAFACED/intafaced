import { ADDRESS_WAITS_SECONDS, FIRST_MINUTES, type Every } from '@intafaced/get-paid-contract';

export const HOUR = 3_600n;
export const DAY = 86_400n;
/** So long what was made ready with free days in it can be signed. */
export const READY = 600n;
/** So long a refund that waits for its sale to be final can still be sent: the rest of a shop's day, also where the app was shut at that moment. */
export const WAITS = 12n * HOUR;

/** `count` times after `start`. A month keeps the day of the month, or takes the last day of a shorter one. */
export function after(start: bigint, every: Every, count: number): bigint {
  if (every !== 'month') return start + (every === 'minute' ? 60n : 7n * DAY) * BigInt(count);
  const from = new Date(Number(start) * 1000);
  const last = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + count + 1, 0)).getUTCDate();
  const to = new Date(from);
  to.setUTCDate(1);
  to.setUTCMonth(from.getUTCMonth() + count);
  to.setUTCDate(Math.min(from.getUTCDate(), last));
  return BigInt(Math.floor(to.getTime() / 1000));
}
/**
 * How long things last. Where a month is a minute, the first one lasts three: whoever tries it has to open the chat and join in that time.
 * `hold`: how long a first payment can wait until they are in. `grace`: how long after a month's first day it can still be paid, and they stay in.
 * `trust`: how long somebody may be in with a wallet that was emptied. `soon`: how long before a payment they are told of it.
 */
export const LASTS = {
  month: { hold: HOUR, grace: 3n * DAY, trust: 180n, soon: 3n * DAY },
  week: { hold: HOUR, grace: DAY, trust: 180n, soon: DAY },
  minute: { hold: 60n * BigInt(FIRST_MINUTES), grace: 30n, trust: 20n, soon: 30n },
} as const satisfies Record<Every, { hold: bigint; grace: bigint; trust: bigint; soon: bigint }>;

/**
 * How long a first payment waits for money that comes from an exchange, and how much longer it can be taken: once the money is there, a membership has as
 * long as ever for the door of the group.
 */
export const addressWaits = (every: Every | null): { readonly waits: bigint; readonly more: bigint } => ({
  waits: BigInt(ADDRESS_WAITS_SECONDS[every ?? 'once']),
  more: every === null ? 60n : LASTS[every].hold,
});

/**
 * Whether a first payment was made out for a day to come, after free days or a time that was paid for before. Its own dates say so: two services of ours,
 * or two branches of the network, can be some seconds apart, and somebody who pays now has no free days for that.
 */
export const isForLater = (every: Every, { covers_from, valid_before }: { covers_from: bigint; valid_before: bigint }): boolean =>
  valid_before - covers_from === LASTS[every].grace;

export interface Month {
  readonly from: bigint;
  readonly until: bigint;
  readonly validAfter: bigint;
  readonly validBefore: bigint;
}
/** `count` months from `start`. `first`: the first of them can be paid at once, before anything was paid, and otherwise from its first second on. */
export function monthsFrom(start: bigint, every: Every, { count, first }: { count: number; first: boolean }): Month[] {
  const { hold, grace } = LASTS[every];
  const lead = first && every === 'minute' ? hold - 60n : 0n;
  return Array.from({ length: count }, (_, i) => {
    const from = i === 0 ? start : after(start, every, i) + lead;
    // The token wants a time strictly after `validAfter`, so the first second counts.
    return { from, until: after(start, every, i + 1) + lead, validAfter: from - 1n, validBefore: from + (i === 0 && first ? hold : grace) };
  });
}
