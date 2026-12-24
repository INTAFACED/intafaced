/**
 * Where somebody usually puts their stop, as a share of their entry: 0.009 is 0.9%. Only a steady habit is one, and there is no half answer.
 *
 * The rule. Of the last sixteen trades that closed, take the last eight that had a stop, each with the first stop it got. If all eight lie
 * within a quarter of their middle one, that middle is theirs. Fewer than eight, or one outside: nobody hears anything.
 *
 * The reason. Read from the public trades of 26 accounts, 6,803 trades, each time knowing only what had closed before the next one opened.
 * With this rule the next first stop lay within that quarter 93 times out of 101. When only six of the eight had to, it did 63 times out
 * of 100, so a habit with exceptions is no habit. Only five of the 26 ever had one, and most of the 101 were of one of them: the offer is
 * rare, which is what it should be. Eight of sixteen, because a stop that somebody sets on fewer than half of their trades isn't usual.
 */
import type { Dec, Side } from '../plug.ts';
import { abs, add, cmp, div, mul, sub, toStep } from './dec.ts';

const TRADES = 16;
const STOPS = 8;
const NEAR = '0.25';

/** A trade that closed. `entry`: the price it opened at. `stop`: the first one it got. Null: it had none. */
export interface Closed {
  readonly side: Side;
  readonly entry: Dec;
  readonly stop: Dec | null;
}

/** How far from its entry, on the side where the trade loses. Null: there was no such stop. */
function away({ side, entry, stop }: Closed): Dec | null {
  if (stop === null || cmp(entry, '0') <= 0) return null;
  const loses = side === 'long' ? sub(entry, stop) : sub(stop, entry);
  return cmp(loses, '0') > 0 ? div(loses, entry, 'half-up') : null;
}

/** `closed`: the newest first. Null: it isn't steady, or too little is known. */
export function usualAway(closed: readonly Closed[]): Dec | null {
  const last = closed
    .slice(0, TRADES)
    .map(away)
    .filter((one) => one !== null)
    .slice(0, STOPS);
  if (last.length < STOPS) return null;
  const sorted = [...last].sort(cmp);
  const middle = div(add(sorted[STOPS / 2 - 1]!, sorted[STOPS / 2]!), '2', 'half-up');
  const most = mul(middle, NEAR, 'floor');
  return last.every((one) => cmp(abs(sub(one, middle)), most) <= 0) ? middle : null;
}

/** That far from this entry, on a price the market has: rounded towards the entry, so it never loses more than usual. */
export const usualStop = (entry: Dec, side: Side, usual: Dec, tick: Dec): Dec =>
  side === 'long'
    ? toStep(sub(entry, mul(entry, usual, 'floor')), tick, 'ceil')
    : toStep(add(entry, mul(entry, usual, 'floor')), tick, 'floor');
