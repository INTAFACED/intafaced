/**
 * The order somebody began to write in the phone's form, back when they open that form again: after closing its sheet, and after the page was loaded again
 * (`plug/unsent.ts`). One for each market and side. Only what a hand typed or picked; every price that was only proposed is worked out anew.
 */
import { useRef, useState } from 'react';
import { NOT_YET } from '../../base/known.ts';
import { readTargets, type TargetField } from '../../base/targets.ts';
import { useLive } from '../../base/use-live.ts';
import type { Dec, Plug, SpreadTerms, Time } from '../../plug.ts';
import { known, type Page } from '../columns/trail.ts';

export interface PhoneTyped {
  readonly text: string;
  /** A share of what is free, in the place of an amount. */
  readonly share: Dec | null;
  readonly by: 'worth' | 'risk' | 'loss' | null;
  /** The amount counts coins instead of dollars. */
  readonly coins?: boolean;
  /** Post only. */
  readonly post?: boolean;
  readonly kind: 'now' | 'at' | 'stop entry';
  /** The price it waits for. Null: the one that was proposed stood there. */
  readonly wanted: string | null;
  readonly lever: string;
  readonly stop: string | null;
  readonly target: string | null;
  readonly targets: readonly TargetField[];
  readonly spread: SpreadTerms | null;
}
/** Something stands in it that would be missed. How an amount is counted and the leverage alone are no order. */
export const isBegun = (one: PhoneTyped): boolean =>
  !!one.text || !!one.share || one.kind !== 'now' || one.stop !== null || one.target !== null || one.targets.length > 0 || !!one.spread;

/** If all of it can still be read. An order that came back with a part missing would be another one. */
export function readPhone(is: unknown): PhoneTyped | null {
  if (!is || typeof is !== 'object') return null;
  const one = is as PhoneTyped,
    text = (x: unknown): boolean => x === null || typeof x === 'string';
  return typeof one.text === 'string' &&
    typeof one.lever === 'string' &&
    [one.share, one.wanted, one.stop, one.target].every(text) &&
    // An amount of which nobody knows what it counts is none.
    (one.by !== null || !(one.text || one.share)) &&
    (one.by === null || one.by === 'worth' || one.by === 'risk' || one.by === 'loss') &&
    (one.kind === 'now' || one.kind === 'at' || one.kind === 'stop entry') &&
    [one.coins, one.post].every((x) => x === undefined || typeof x === 'boolean') &&
    readTargets(one.targets) !== null &&
    (one.spread === null || (typeof one.spread?.minutes === 'number' && typeof one.spread.vary === 'boolean'))
    ? one
    : null;
}

type TradePage = Extract<Page, { k: 'trade' }>;
export interface BackAgain {
  /** What the form begins with, and since when it waits. Null: nothing was begun. */
  readonly was: { readonly at: Time; readonly typed: PhoneTyped } | null;
  /** Another number is another form: what stood in the last one is gone from it. */
  readonly nth: number;
  keep(typed: PhoneTyped | null): void;
  again(): void;
}
/**
 * A page that already says what the order is (a sentence in Search, a warning, somebody's trade) is that order, and nothing older slips into it. Nor does
 * one come back while the other side is open: there the same amount would close a part of that.
 */
export function useBackAgain(plug: Plug, { market, side, amount, risk, stop, target, at, when, lever }: TradePage): BackAgain {
  const part = plug.mode === 'watching' ? undefined : plug.unsent,
    place = `phone/${side}/${market}`,
    stored = known(useLive(part?.all ?? NOT_YET)) ?? null,
    of = stored?.of ?? null,
    said = [amount, risk, stop, target, at, when, lever].some((x) => x !== undefined),
    typed = useRef(false),
    [now, turn] = useState<{ of: string | null; was: BackAgain['was']; nth: number }>({ of: null, was: null, nth: 0 });
  let is = now;
  if (of !== null && of !== now.of) {
    const one = said || (now.of === null && typed.current) ? undefined : stored?.orders[place],
      order = one && readPhone(one.typed),
      against = known(plug.positions.read())?.some((p) => p.market === market && p.side !== side),
      was = one && order && !against ? { at: one.at, typed: order } : null;
    // Whose account this is was still being read: the form goes on as it stands. Another account gets a form of its own.
    is = { of, was, nth: was || now.of !== null ? now.nth + 1 : now.nth };
    turn(is);
  }
  return {
    was: is.was,
    nth: is.nth,
    keep(next) {
      typed.current = true;
      part?.keep(place, next && isBegun(next) ? { market, typed: next } : null);
    },
    again() {
      part?.keep(place, null);
      turn({ ...is, was: null, nth: is.nth + 1 });
    },
  };
}
