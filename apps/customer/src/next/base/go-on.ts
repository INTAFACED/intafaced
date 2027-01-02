/**
 * An order that stayed here because a file of the app didn't come: the page loads the version our server gives out now, and offers that same order again. It
 * only offers it. What was asked for is read anew from the account, and nothing leaves before somebody presses again.
 *
 * It waits in this tab alone, for the trading account it was asked for, and is gone with the first look at it.
 */
import { useEffect, useEffectEvent, useState } from 'react';
import { isNewer } from '../../app/newer.ts';
import { answers } from '../../app/stopped.ts';
import type { Draft, Outcome, Plug, Position } from '../plug.ts';

const KEY = 'intafaced.next.go-on',
  /** Whoever comes back later than this begins anew: they no longer know what they pressed. */
  GOOD_MS = 10 * 60_000;
/** What it reads of the account. */
type Reads = Pick<Plug, 'who' | 'positions' | 'unsent'>;
/** Since when it is open is read after the trade itself: null until then. */
type Trade = Pick<Position, 'side' | 'openedAt'>;
interface Kept {
  readonly of: string;
  readonly at: number;
  readonly draft: Draft;
  /** Which trade it was about. Null: none. */
  readonly trade: Trade | null;
}
/** The engine's word for an order that stayed here because of a missing file. */
export const isNotLoaded = (code: string): boolean => code === 'next.not_loaded';
export const AGAIN = {
  result: 'refused',
  code: 'next.loaded_again',
  words: 'The app is up to date. Nothing was sent.',
} as const satisfies Outcome;

/** A share of a trade means another amount in another trade. Undefined: it can't be read yet. */
function tradeOf(plug: Reads, draft: Draft): Trade | null | undefined {
  if (draft.do !== 'close' && draft.do !== 'flip' && draft.do !== 'protect') return null;
  const all = plug.positions.read();
  if (!('value' in all)) return undefined;
  const one = all.value.find((x) => x.market === draft.market);
  return one ? { side: one.side, openedAt: one.openedAt } : null;
}
const whose = (plug: Reads): string | null => {
  const now = plug.unsent?.all.read();
  return now && 'value' in now ? (now.value?.of ?? null) : null;
};
const forget = (): void => {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // without storage nothing was kept
  }
};
function kept(): Kept | null {
  try {
    const one = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Kept | null;
    if (one && typeof one.of === 'string' && typeof one.draft?.do === 'string' && Date.now() - one.at < GOOD_MS) return one;
  } catch {
    // what can't be read is no order
  }
  forget();
  return null;
}
/** Kept for the page that comes next. */
export function keepToGoOn(plug: Reads, draft: Draft): void {
  const of = whose(plug),
    trade = tradeOf(plug, draft);
  if (of === null || trade === undefined) return;
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ of, at: Date.now(), draft, trade } satisfies Kept));
  } catch {
    // The page still loads again, and the order is asked for once more by hand.
  }
}
/** What was kept, once, for whoever it belongs to. Undefined: that can't be said yet. */
export function takeToGoOn(plug: Reads): Draft | null | undefined {
  const one = kept();
  if (!one) return null;
  const who = plug.who.read(),
    of = whose(plug);
  if (of === null && !('value' in who && who.value.as === 'visitor')) return undefined;
  if (of !== one.of) {
    forget();
    return null;
  }
  const trade = tradeOf(plug, one.draft);
  if (trade === undefined) return undefined;
  const was = one.trade,
    sameSide = was?.side === trade?.side;
  if (sameSide && was?.openedAt && trade?.openedAt === null) return undefined;
  forget();
  return sameSide && (!was?.openedAt || was.openedAt === trade?.openedAt) ? one.draft : null;
}
/** After such a page: offers what was kept. `off`: the page isn't the one they see yet. */
export function useWentOn(plug: Reads, off: boolean, offer: (draft: Draft) => void): void {
  const offers = useEffectEvent(offer);
  useEffect(() => {
    if (off || !kept()) return;
    const stops: (() => void)[] = [];
    let over = false;
    const end = (): void => {
      over = true;
      for (const stop of stops.splice(0)) stop();
    };
    const look = (): void => {
      if (over) return;
      const draft = takeToGoOn(plug);
      if (draft === undefined) return;
      end();
      if (draft) offers(draft);
    };
    for (const live of [plug.who, plug.positions, plug.unsent?.all]) if (live) stops.push(live.watch(look));
    look();
    return end;
  }, [plug, off]);
}
/** What stands where such an order stayed: one line, and the one press that goes on. */
export function useGoingOn(plug: Reads, draft: Draft): { words: string; label: string; busy: boolean; press(): void } {
  const [newer, hear] = useState<boolean | null>(null),
    [state, go] = useState<'here' | 'going' | 'silent'>('here');
  useEffect(() => {
    let gone = false;
    void isNewer().then((is) => {
      if (!gone) hear(is);
    });
    return () => {
      gone = true;
    };
  }, []);
  return {
    words:
      state === 'silent'
        ? 'Our server isn’t answering. Nothing was sent.'
        : newer
          ? 'The app has a newer version. Nothing was sent.'
          : 'A part of the app didn’t load. Nothing was sent.',
    label: state === 'going' ? 'Loading…' : newer ? 'Load it and go on' : 'Load again and go on',
    busy: state === 'going',
    press: () => {
      if (state === 'going') return;
      go('going');
      void answers().then((up) => {
        // Without an answer the browser would put its own error page here.
        if (!up) return go('silent');
        keepToGoOn(plug, draft);
        location.reload();
      });
    },
  };
}
