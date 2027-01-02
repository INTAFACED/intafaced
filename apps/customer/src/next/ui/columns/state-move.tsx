/** How a move or a sale stands, for its own page. What every page says of what couldn't be read is in `state.tsx`. */
import { useState, type JSX } from 'react';
import { add } from '../../base/dec.ts';
import { missingOf } from '../../base/elsewhere.ts';
import { NOT_YET, still } from '../../base/known.ts';
import { isBehind } from '../../base/still-loading.ts';
import { usePart } from '../../base/use-live.ts';
import type { Dec } from '../../plug.ts';
import type { Board } from '../../plug/markets.ts';
import type { Gap, Move } from '../../plug/money.ts';
import { isUnread, unreadHere } from './can-pay.ts';
import { useWalletHas } from '../from-wallet/form.ts';
import { listed } from './cents-of.ts';
import { useKnown, usePlug } from './kit.tsx';
import { tone } from './figure.ts';
import { known } from './trail.ts';
import { type Source, whyIs, stateOf, useWhyOr, leftOut, useUnread } from './state.tsx';

const NO_BOARD = still<Board>({ is: 'loading' });
/** The words of `Why`, for a sentence that is written without a screen. */
export const whyNow = ({ what, of, none }: { what: string; of: readonly Source[]; none: string }): string =>
  whyIs(stateOf(of), none, what, false)!;
/** Whether `useNoMoves` says that newer moves are missing. That stands beside the moves that are there too. */
export const saysBehind = (none: string | null): none is string => none !== null && isBehind(none.slice(0, -1));
/** What stands where no move is listed. That none happened is only said once every list was read: `coming` names the ones that weren't. What went to an idea or a sub-account is no move with a page of its own, and Activity has it. */
export function useNoMoves(none = 'No transfers yet.'): string | null {
  const of = usePlug().money?.activity({ what: 'money' }),
    now = useKnown(of),
    coming = now?.coming ?? [];
  const behind = coming.find(isBehind);
  return useWhyOr(
    coming.some((x) => x.includes('couldn’t be read'))
      ? 'Transfers can’t be read right now.'
      : behind
        ? `${behind}.`
        : coming.length
          ? 'Loading transfers…'
          : now?.lines.length
            ? 'See Activity for your transfers.'
            : now?.unconnected
              ? 'This wallet isn’t connected for trading. Its trading transfers aren’t shown.'
              : none,
    'What moved',
    [of],
  );
}
/**
 * One move under whichever name a line, a notice or a review has for it: what left from here is written down under another name than the one the
 * exchange lists it by, so a search in `money.moves` misses it. Answer it under `move.id`. `why`: what stands in its place while it isn't there.
 */
export function useMove(id: string | undefined): { move: Move | null; why: string | null } {
  const { money } = usePlug(),
    one = id ? money?.move(id) : undefined;
  return { move: useKnown(one), why: useWhyOr('This transfer isn’t listed here. Check Activity.', 'This move', [one]) };
}
/** What some lines did together. Null as soon as one of them isn't known: a sum without it would be wrong. */
export function summed(of: readonly { effect: Dec | null }[]): Dec | null {
  let n: Dec = '0';
  for (const l of of) {
    if (l.effect === null) return null;
    n = add(n, l.effect);
  }
  return n;
}
/** What a line did to everything somebody has, or that nobody knows it. `what`: money that moved stands to its last digit, as in the list. */
export const Did = ({ of, what = 'trade' }: { of: Dec | null; what?: string }): JSX.Element =>
  of === null ? <span className="dim">not known</span> : <span className={tone(of)}>{listed(what, of, true)}</span>;
/** A figure out of the days before this one: dots while those days are being read, and a dash once nobody can say it. */
export function useOfDays(): (figure: string) => string {
  const board = usePlug().daily?.board,
    days = usePart(board ?? NO_BOARD, (b) => b.without === 'reading');
  const gap = board && (days.is === 'loading' || known(days)) ? '…' : '–';
  return (figure) => (figure === '–' ? gap : figure);
}
/** Where more of this coin could lie and nobody could look, in a sentence. Null: every such place was read, so what is listed is all, and nothing is none. */
export function useCoinUnread(asset: string | undefined): string | null {
  const plug = usePlug();
  usePart<readonly Gap[], string>(missingOf(plug) ?? NOT_YET, (all) => all.map((g) => g.id).join());
  useWalletHas(asset);
  const out = asset === undefined ? [] : unreadHere(plug, asset, missingOf(plug));
  return out.length ? leftOut(out) : null;
}
/** Whether nobody could look where this coin would be sold from, so that "Sell" can still come for it. */
export function useSellUnread(asset: string | undefined): boolean {
  const plug = usePlug(),
    lies = usePart(plug.holdings, () => true),
    own = useWalletHas(asset);
  usePart<readonly Gap[], string>(plug.money?.gaps ?? NOT_YET, (all) => all.map((g) => g.id).join());
  // A place that couldn't be read is a gap beside the list, and the list itself is there without its coins.
  return (
    asset !== undefined &&
    (lies.is === 'unknown' ||
      own.is === 'unread' ||
      isUnread(plug, 'trading', asset) ||
      (!!plug.money?.sale && isUnread(plug, 'wallet', asset)))
  );
}
/** Whether this was so at any time since the page of this thing opened. */
export function useOnce(now: boolean, of: string): boolean {
  const [was, set] = useState<string | null>(null);
  if (now && was !== of) set(of);
  return now || was === of;
}
/** The same where nothing of it is listed. */
export const notKnownOf = (unread: string): string => `Your balance of it is unknown right now. ${unread}`;
/**
 * What stands where a coin in trading isn't found. The list of what they own is there while trading couldn't be read, with the coins of the other
 * places on it, so finding none in it means none only once trading was read too.
 */
export function useNoneInTrading(coin: string): string {
  const out = useUnread().find((g) => g.id === 'trading');
  return out ? notKnownOf(leftOut([out])) : `No ${coin} left in trading.`;
}
