/**
 * Whether somebody can leave the account alone, for a card that stands on Home. The full check behind "Am I safe?" also reads the book of each
 * trade, who may trade the account and the sub-accounts, which nobody polls for one sentence. So the card asks it once, again when a trade, a
 * stop or an order is another one, and every few minutes, because a program can be let in elsewhere.
 */
import { useEffect, useState } from 'react';
import { safeAgainst } from '../../base/safe-short.ts';
import { useLive, usePart } from '../../base/use-live.ts';
import { useCovered } from '../../base/veil.ts';
import type { Live, Plug } from '../../plug.ts';
import type { PayItem } from '../../plug/pay.ts';
import type { Leaving, Walk } from '../../plug/waits.ts';
import { known } from './trail.ts';

const AGAIN_MS = 5 * 60_000;
const NONE: Live<never> = { read: () => ({ is: 'loading' }), watch: () => () => undefined };

/** The verdict of the full check. Null: `asks` is false, there is no such check here, or it hasn't answered yet. Nobody may say "leave it alone" then. */
export function useAlone(plug: Plug, asks: boolean): Walk | null {
  const source = plug.walkAway,
    trades = usePart(plug.positions, (all) =>
      all.map((p) => [p.market, p.side, p.size, p.stop?.trigger, p.stop?.covers, p.guardsRead, !!p.fired].join()).join(' '),
    ),
    orders = usePart(plug.orders ?? NONE, (all) => all.map((o) => o.id).join()),
    who = useLive(plug.who ?? NONE),
    key = [known(trades), known(orders), known(who)?.name].join('|'),
    [said, tell] = useState<{ source: unknown; key: string; walk: Walk } | null>(null);
  useEffect(() => {
    if (!asks || !source) return;
    let off: (() => void) | null = null;
    const stop = (): void => {
      off?.();
      off = null;
    };
    const look = (): void => {
      const walk = known(source.read())?.walk;
      if (!off || !walk) return;
      stop();
      tell({ source, key, walk });
    };
    const ask = (): void => {
      off ??= source.watch(look);
      look();
    };
    ask();
    const again = setInterval(ask, AGAIN_MS);
    return () => {
      clearInterval(again);
      stop();
    };
  }, [asks, source, key]);
  return asks && said?.source === source && said?.key === key ? said.walk : null;
}
/** What the safe money says to such a card. `clear`: nothing speaks against an all-clear. `words`: what is missing, to stand before the card's own. */
export interface SafeNote {
  readonly clear: boolean;
  readonly words: string;
  /** It isn't clear only because it is still being read. */
  readonly reading: boolean;
}
const CLEAR: SafeNote = { clear: true, words: '', reading: false };
/** The same shortfall as in "Am I safe?". Not read yet, or not readable: no all-clear either, and nothing is said of an amount. */
export function useSafeNote(plug: Plug): SafeNote {
  const source = plug.safeMoney?.status,
    said = usePart(source ?? NONE, safeAgainst),
    coming = usePart(source ?? NONE, (s) => !!s.coming),
    reading = coming.is === 'loading' || ('value' in coming && coming.value),
    short = said.is === 'known' ? said.value : null,
    words = useCovered(short ? `${short}. ` : '');
  return !source || short === '' ? CLEAR : { clear: false, words, reading };
}
/** Somebody asks them for money, and that stands in a card of its own beside this one. */
export const useAsked = (plug: Plug): boolean =>
  known(usePart(plug.pay?.items ?? NONE, (all: readonly PayItem[]) => all.some((x) => x.may.includes('yes')))) === true;
/** What the card is called. `trades`: something is open. */
export const aloneTitle = (trades: boolean, walk: Walk | null, safe: SafeNote = CLEAR, asked = false): string =>
  !safe.clear
    ? 'What needs you'
    : !trades || !walk
      ? asked
        ? 'Nothing else needs you now'
        : 'Nothing needs you now'
      : walk.is === 'go'
        ? 'You can leave it alone'
        : 'Before you leave';
/** What stays at the exchange. The trades without a stop are left out of it where the verdict beside it names them all, with what they could cost. */
export const staysWords = (leaving: Leaving, walk: Walk | null | undefined): string =>
  walk?.bare && leaving.bare.every((id) => walk.bare!.includes(id))
    ? leaving.words.replace(/ ?[^.]* (?:has|have) no (?:auto-sell or auto-close|auto-sell|auto-close) you can count on\./, '')
    : leaving.words;
/** The one thing that speaks against leaving, beside what stays at the exchange. */
export const aloneBut = (walk: Walk | null): string => (walk && walk.is !== 'go' ? ` ${walk.line}` : '');
