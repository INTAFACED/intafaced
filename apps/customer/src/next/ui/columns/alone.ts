/**
 * Whether somebody can leave the account alone, for a card that stands on Home. The full check behind "Am I safe?" also reads the book of each
 * trade, who may trade the account and the sub-accounts, which nobody polls for one sentence. So the card asks it once, again when a trade, a
 * stop or an order is another one, and every few minutes, because a program can be let in elsewhere. Only what couldn't be read is asked again soon.
 */
import { useEffect, useState } from 'react';
import { alsoNow, bareIdea, kindOf, walkBeside } from '../../base/also.ts';
import { endedNow } from '../../base/also-said.ts';
import { oldSince, readAt } from '../../base/old.ts';
import { safeAgainst } from '../../base/safe-short.ts';
import { useLive, usePart } from '../../base/use-live.ts';
import { useScheduledOrders } from '../../base/use-scheduled-orders.ts';
import { useCovered } from '../../base/veil.ts';
import type { Live, Plug } from '../../plug.ts';
import type { Also, EndedIdea } from '../../plug/also.ts';
import type { PayItem } from '../../plug/pay.ts';
import type { Leaving, Walk } from '../../plug/waits.ts';
import { known } from './trail.ts';

const AGAIN_MS = 5 * 60_000;
/** Where the answer waits for one read that is asked again within seconds. */
const SOON_MS = 10_000;
const NONE: Live<never> = { read: () => ({ is: 'loading' }), watch: () => () => undefined };

/**
 * Why nothing can be said about what is at risk now, though there is a reading of before: "leave it alone", what stays at the exchange and what speaks against
 * leaving all came from that one. Null: all of it is of now, or was never read. `trades`: something is open, so the money behind it counts as well.
 */
export function useUnconfirmed(plug: Plug, trades: boolean): string | null {
  const { positions, orders, dangers, leaving } = plug,
    account = trades ? plug.account : undefined;
  // Heard only when one of them falls silent or is back, and not at every price.
  usePart<unknown, boolean>(positions ?? NONE, () => true);
  usePart<unknown, boolean>(orders ?? NONE, () => true);
  usePart<unknown, boolean>(dangers ?? NONE, () => true);
  usePart<unknown, boolean>(leaving ?? NONE, () => true);
  usePart<unknown, boolean>(account ?? NONE, () => true);
  const at = oldSince(positions, orders, dangers, leaving, account);
  return at === null ? null : `Your current risk can’t be confirmed. Your account was last read ${readAt(at)}. We keep checking.`;
}
/** What goes on beside the account. Heard only when something is said differently for it, and not at every price. */
function useBeside(plug: Plug): Also {
  usePart(plug.also ?? NONE, (all: Also) =>
    JSON.stringify([
      all.unread,
      all.coming,
      all.ideas.map(({ run }) => [run.id, run.leaving, run.holds?.map((one) => [one.coin, !!one.stop])]),
    ]),
  );
  return alsoNow(plug.also?.read());
}
/**
 * The verdict of the full check. Null: `asks` is false, there is no such check here, it hasn't answered yet, or what it was given from can't be read any
 * more. Nobody may say "leave it alone" then, and once it is read again the check has to answer again.
 */
export function useAlone(plug: Plug, asks: boolean): Walk | null {
  const source = plug.walkAway,
    trades = usePart(plug.positions, (all) =>
      all.map((p) => [p.market, p.side, p.size, p.stop?.trigger, p.stop?.covers, p.guardsRead, !!p.fired].join()).join(' '),
    ),
    orders = usePart(plug.orders ?? NONE, (all) => all.map((o) => o.id).join()),
    who = useLive(plug.who ?? NONE),
    also = useBeside(plug),
    schedules = useScheduledOrders(asks && source ? plug : undefined),
    key = [schedules, known(trades), known(orders), known(who)?.name, bareIdea(also)?.run.id, also.unread.join(), also.coming].join('|'),
    now = asks && trades.is !== 'old' && orders.is !== 'old',
    [said, tell] = useState<{ source: unknown; key: string; walk: Walk } | null>(null);
  useEffect(() => {
    if (!now || !source) return tell(null);
    let off: (() => void) | null = null;
    let soon: ReturnType<typeof setTimeout> | undefined;
    const stop = (): void => {
      off?.();
      off = null;
    };
    const look = (): void => {
      const is = source.read(),
        walk = is.is === 'known' ? is.value.walk : undefined;
      if (!off || !walk) return;
      stop();
      tell({ source, key, walk });
      clearTimeout(soon);
      if (walk.soon) soon = setTimeout(ask, SOON_MS);
    };
    const ask = (): void => {
      off ??= source.watch(look);
      look();
    };
    ask();
    const again = setInterval(ask, AGAIN_MS);
    return () => {
      clearInterval(again);
      clearTimeout(soon);
      stop();
    };
  }, [now, source, key]);
  // The check was asked a while ago, and what an idea holds is of now.
  return now && said?.source === source && said?.key === key ? (walkBeside(said.walk, also) ?? null) : null;
}
/** What the safe money says to such a card. `clear`: nothing speaks against an all-clear. `words`: what is missing, to stand before the card's own. */
export interface SafeNote {
  readonly clear: boolean;
  readonly words: string;
  /** It isn't clear only because it is still being read. */
  readonly reading: boolean;
}
const CLEAR: SafeNote = { clear: true, words: '', reading: false };
/**
 * The same shortfall as in "Am I safe?", and what an idea holds without a stop, which stands in no list of their trades. Not read yet, or not readable: no
 * all-clear either, and nothing is said of an amount. What couldn't be read is named by what stays when they leave.
 */
export function useSafeNote(plug: Plug): SafeNote {
  const [safe, also] = [useShortNote(plug), useBeside(plug)],
    bare = bareIdea(also);
  if (bare)
    return { clear: false, words: `${safe.words}Your ${kindOf(bare.run)} holds ${bare.coin}, and nothing protects it. `, reading: false };
  const leaves = also.ideas.find(({ run }) => run.leaving);
  if (leaves)
    return { clear: false, words: `${safe.words}The last order of your ${kindOf(leaves.run)} has no answer yet. `, reading: false };
  if (also.unread.length) return { ...safe, clear: false, reading: false };
  return also.coming ? { ...safe, clear: false, reading: safe.clear || safe.reading } : safe;
}
function useShortNote(plug: Plug): SafeNote {
  const source = plug.safeMoney?.status,
    said = usePart(source ?? NONE, safeAgainst),
    coming = usePart(source ?? NONE, (s) => !!s.coming),
    reading = coming.is === 'loading' || ('value' in coming && coming.value),
    short = said.is === 'known' ? said.value : null,
    words = useCovered(short ? `${short}. ` : '');
  return !source || short === '' ? CLEAR : { clear: false, words, reading };
}
/** Somebody asks them for money, or an idea ended and its money waits: each stands in a card of its own beside this one. */
export function useAsked(plug: Plug): boolean {
  const pays = known(usePart(plug.pay?.items ?? NONE, (all: readonly PayItem[]) => all.some((x) => x.may.includes('yes')))) === true,
    ended = useEnded(plug).all.length > 0;
  return pays || ended;
}
/** What Home says of the ideas that ended by themselves. `unread`: nobody can say whether one did. */
export function useEnded(plug: Plug): { readonly all: readonly EndedIdea[]; readonly unread: boolean } {
  const source: Live<Also> = plug.also ?? NONE,
    settled = known(useLive<readonly string[]>(plug.alone?.settled ?? NONE)) ?? [];
  // The ideas that trade change with every price, and those say nothing here.
  usePart(source, (all) => JSON.stringify([all.ended, all.ideasUnread]));
  const now = known(source.read());
  return { all: now ? endedNow(now, settled) : [], unread: now?.ideasUnread === true };
}
/** What the card is called. `trades`: something is open. */
export const aloneTitle = (trades: boolean, walk: Walk | null, safe: SafeNote = CLEAR, asked = false): string =>
  !safe.clear
    ? 'Account status'
    : !trades || !walk
      ? asked
        ? 'No other tasks'
        : 'No pending tasks'
      : walk.is === 'go'
        ? 'No action pending'
        : 'Before you leave';
/** What stays at the exchange. The trades without a stop are left out of it where the verdict beside it names them all, with what they could cost. */
export const staysWords = (leaving: Leaving, walk: Walk | null | undefined): string =>
  walk?.bare && leaving.bare.every((id) => walk.bare!.includes(id))
    ? leaving.words.replace(/ ?[^.]* (?:(?:has|have) no stop loss you can count on|waits? on our server and not at the exchange)\./g, '')
    : leaving.words;
/** The one thing that speaks against leaving, beside what stays at the exchange. */
export const aloneBut = (walk: Walk | null): string => (walk && walk.is !== 'go' ? ` ${walk.line}` : '');
/** What is published while they are away. It speaks against nothing, so it stands last and opens no card. */
export const aheadOf = (walk: Walk | null): string => (walk?.ahead ? ` ${walk.ahead}` : '');
