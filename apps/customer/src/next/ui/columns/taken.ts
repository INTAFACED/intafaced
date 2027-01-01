/**
 * A trade that came as a link, and the order it would be for whoever opens it: one answer for the Mac and for the phone. What a link says is a
 * stranger's text. The engine has read it as strictly as typed text, reads every price and the account again before the review, and sends nothing.
 * And the other way round: an open trade as such a link, with nothing in it that says whose it is or how much.
 */
import { useEffect, useRef, useState } from 'react';
import { cmp, div, round, sub, toStep } from '../../base/dec.ts';
import { FIRST_LEVER, FIRST_RISK, riskOf } from '../../base/risk.ts';
import { stopNoun } from '../../base/stop-words.ts';
import { useLive } from '../../base/use-live.ts';
import type { Dec, Draft, Market, MarketId, Plug, Position, Preview } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import type { SharedTrade, TakeHow } from '../../plug/shared.ts';
import { coverage } from '../desk/protection.ts';
import { NONE } from './arrives.ts';
import { good, stepOf, useAsset, useKnown, useMarket, usePlug, useStep, type Step } from './kit.tsx';
import { idOf, known, type Page } from './trail.ts';

/** The link this page was opened with, until it is over. */
export const useCame = (): string | null => known(useLive<string | null>(usePlug().shared?.came ?? NONE));
/** The market it is about, for whatever stands beside its page. */
export function takenIn(plug: Plug): MarketId | null {
  const link = known(plug.shared?.came.read());
  return link ? (known(plug.shared!.trade(link).read())?.market ?? null) : null;
}
/** The same, drawn again when it is there. */
export function useTakenIn(): MarketId | null {
  const plug = usePlug(),
    link = useCame();
  return known(useLive<SharedTrade | null>(link ? plug.shared!.trade(link) : NONE))?.market ?? null;
}

export interface Taken {
  /** Null: `why` says it, or it is still being read. */ t: SharedTrade | null;
  why: string | null;
  a: Asset | null;
  m: Market | null;
  mark: Dec | null;
  /** How far the price went since they got in, whichever way: "0.02" is 2 % up. */ moved: Dec | null;
  /** As a share of what they trade with, or null once an amount was typed. */ share: string | null;
  pick(share: string | null): void;
  text: string;
  type(text: string): void;
  risk: Dec | null;
  /** They sent none, so the reader sets one. */ needs: boolean;
  stop: string;
  put(stop: string): void;
  /** Theirs, or the reader's own. */ stopAt: Dec | null;
  preview: Preview | null;
  /** Why it can't go to the review now. */ trouble: string | null;
  /** The engine says it stops nothing, but it should be read. */ note: string | null;
  step: Step | undefined;
  busy: boolean;
  /** Nothing to ask any more: it is over, it is their own, or they are in this market already. */ over: boolean;
  /** Too late for theirs: the same trade as a plan of their own, that waits for their price where the price has gone past it. */ own: {
    page: Page;
    waits: Dec | null;
  } | null;
  /** Reads everything again. Null: `trouble` says why there is no order. */ take(): Promise<Draft | null>;
}
export function useTaken(): Taken {
  const plug = usePlug(),
    link = useCame(),
    read = useLive<SharedTrade | null>(link ? plug.shared!.trade(link) : NONE),
    t = known(read),
    market = t?.market ?? null,
    m = useMarket(market),
    a = useAsset(market ? idOf(plug, market) : ''),
    account = useKnown(plug.account),
    mark = known(useLive(plug.quote(market ?? '')))?.mark ?? null,
    held = !!(useKnown(plug.positions) ?? []).some((x) => x.market === market),
    // Planning their own needs a wallet; that trading is allowed in this browser is asked by that form's review.
    missing = useStep('wallet');
  const [share, pick] = useState<string | null>(FIRST_RISK),
    [text, type] = useState(''),
    [stop, put] = useState(''),
    [said, say] = useState<string | null>(null),
    [busy, wait] = useState(false),
    here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const risk = share ? riskOf(account, share) : good(text),
    needs = t?.taking.is === 'open' && t.taking.needsStop,
    mine = needs ? good(stop) : null,
    no = t?.taking.is === 'no' ? t.taking.words : null,
    asks =
      !t || no
        ? no
        : !risk
          ? account
            ? 'Enter your risk amount.'
            : 'Loading account…'
          : needs && !mine
            ? `Set your ${stopNoun(t.side)}.`
            : null;
  const how: TakeHow | null =
      risk && m && !asks ? { risk, leverage: String(Math.min(m.maxLeverage || 1, FIRST_LEVER)), ...(mine ? { stop: mine } : {}) } : null,
    draft = link && how ? plug.shared!.draft(link, how) : null,
    preview = draft && !('refused' in draft) ? plug.preview(draft) : null,
    stops = preview?.problems.find((x) => x.weight === 'stops'),
    trouble = said ?? asks ?? (draft && 'refused' in draft ? draft.words : (stops?.words ?? null)),
    over = !!t && (t.closedAt !== null || held || (t.taking.is === 'no' && !!t.taking.own));
  const again = (f: () => void): void => {
    say(null);
    f();
  };
  return {
    t,
    why: !link ? 'This trade is closed. Open the link again to see it.' : read.is === 'unknown' ? read.why : null,
    a,
    m,
    mark,
    moved: t && mark ? sub(div(mark, t.entry, 'half-up'), '1') : null,
    share,
    pick: (x) => again(() => pick(x)),
    text,
    type: (x) => again(() => type(x)),
    risk,
    needs,
    stop,
    put: (x) => again(() => put(x)),
    stopAt: t?.stop?.price ?? mine,
    preview,
    trouble,
    note: preview?.problems.find((x) => x.weight !== 'stops')?.words ?? null,
    step: stepOf(stops) ?? (no && !over ? missing : undefined),
    busy,
    over,
    own: t && no && !over && !missing && m && a && mark ? planOf(t, m, a, mark) : null,
    async take() {
      if (!link || !how || trouble || busy) return null;
      wait(true);
      const out = await plug.shared!.take(link, how).catch(() => null);
      if (!here.current) return null;
      wait(false);
      if (out && !('refused' in out)) return out;
      say(out?.words ?? 'Couldn’t refresh this trade. Try again.');
      return null;
    },
  };
}
/** Their prices in the reader's own form. What wouldn't hold there is left out: a stop that is at their entry or past it, or that the price has passed. */
function planOf(t: SharedTrade, m: Market, a: Asset, mark: Dec): Taken['own'] {
  const long = t.side === 'long',
    lower = (x: Dec, than: Dec): boolean => (long ? cmp(x, than) < 0 : cmp(x, than) > 0),
    waits = lower(t.entry, mark) ? toStep(t.entry, m.priceStep(t.entry), long ? 'floor' : 'ceil') : null,
    from = waits ?? mark,
    stop = t.stop && lower(t.stop.price, from) ? t.stop.price : null,
    target = t.target && lower(from, t.target) ? t.target : null;
  return {
    waits,
    page: {
      k: 'trade',
      id: a.id,
      market: t.market,
      side: t.side,
      risk: '',
      ...(waits ? { at: waits } : {}),
      ...(stop ? { stop } : {}),
      ...(target ? { target } : {}),
    },
  };
}

export interface Given {
  p: Position | null;
  a: Asset | null;
  m: Market | null;
  stop: Dec | null;
  target: Dec | null;
  /** What stands where there is no stop or target to show. */ none: 'Not shared' | 'Unknown';
  /** Null: `why` says it. */ url: string | null;
  why: string | null;
  /** What whoever sends it should know before. */ note: string | null;
}
export const SHARE_DETAILS =
  'The link excludes your name, position size and PnL. Recipients set their own risk and review their own order.';
export const LINK_DETAILS = 'The link doesn’t verify the trader’s identity or whether the position is still open.';

/** An open trade as a link that names nobody. Only an exit for all of the trade goes in: one for a part would say more than is true. */
export function useGiven(market: MarketId): Given {
  const plug = usePlug(),
    read = useLive(plug.positions),
    p = known(read)?.find((x) => x.market === market) ?? null,
    m = useMarket(market),
    a = useAsset(idOf(plug, market));
  if (!p) {
    const why = known(read) ? 'Position closed.' : read.is === 'unknown' ? read.why : 'Loading position…';
    return { p, a, m, stop: null, target: null, none: 'Unknown', url: null, why, note: null };
  }
  const { side, entry } = p,
    long = side === 'long',
    blind = p.guardsRead !== 'known',
    [first, last] = [coverage(p), coverage(p, 'target')],
    stop = first.full && first.trigger ? first.trigger : null,
    goal = last.full && last.trigger ? last.trigger : null,
    target = goal && cmp(goal, entry) * (long ? 1 : -1) > 0 ? goal : null,
    url = blind ? null : (plug.shared?.plain({ market, side, entry, stop, target }) ?? null);
  const guard = stopNoun(side);
  return {
    p,
    a,
    m,
    stop,
    target,
    none: blind ? 'Unknown' : 'Not shared',
    url,
    why: url
      ? null
      : blind
        ? `Exit orders unavailable. Sharing is paused until we can verify your ${guard} and take profit.`
        : 'Link unavailable for this position.',
    note: !url
      ? null
      : stop && cmp(stop, entry) * (long ? 1 : -1) >= 0
        ? `Your ${guard} is at or beyond entry. Recipients need a new entry or ${guard}.`
        : !stop && p.stop
          ? `Your ${guard} covers only part of the position. The link omits it. Recipients set their own.`
          : !stop
            ? `No ${guard} on this position. Recipients set their own.`
            : null,
  };
}
/** How far a price is from where they got in, to a tenth of a per cent: "−0.035". */
export const offOf = (price: Dec, entry: Dec): Dec => round(sub(div(price, entry, 'half-up'), '1'), 3, 'half-up');
