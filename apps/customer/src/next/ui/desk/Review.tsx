import { noBetter, usd } from '../../base/cents.ts';
import { orderEditProblem } from '../../base/order-edit.ts';
import { moveTitle } from '../../base/command/words.ts';
import { aboutSize } from '../../base/about-size.ts';
import { AGAIN, isNotLoaded, useGoingOn } from '../../base/go-on.ts';
import { answersTo, answerTo } from '../../base/answer-to.ts';
import { coverAll, coversRest, currentPosition, heldByUs } from '../../base/cover.ts';
import { useReviewChanged } from '../account-scope.ts';
import { dayDate, shownZone } from '../../base/shared.ts';
import { ifClosed } from '../../base/at-price';
import {
  aheadAt,
  atStop,
  sinceAt,
  STOP_SAYS,
  STOP_WARNING,
  marketReview,
  reviewLine,
  orderSummary,
  reviewStop,
  targetOf,
} from '../../base/exits.ts';
import { slipSaid } from '../../base/slippage.ts';
import { draftExitSide, noStopStatus, stopAction, stopCap, stopFormLabel, stopNoun } from '../../base/stop-words.ts';
import { waitingSize } from '../../base/waiting-size.ts';
import { RiskList } from './waits/cards';
import { AlsoCancel, GoesLines, WalkedAway } from './Leave';
import { seenLines, type SeenLines } from '../../base/walked.ts';
import { leaveTitle } from '../../base/leave-words.ts';
import type { RowHold } from './parts/RowExit';
import { chime, useTicketOptions } from './parts/Preferences';
import { coverage, type Cover, lessAtStop, lessThanStood, sameReduction, several as severalOf, tooLate } from './protection';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { NOT_YET } from '../../base/known';
import type {
  Dec,
  Draft,
  Guard,
  Live,
  Market,
  Order,
  OrderRecord,
  Outcome,
  Plug,
  Position,
  Preview,
  Quote,
  Reviewed,
  Refused,
  Side,
} from '../../plug';
import {
  base,
  called,
  cash,
  gets,
  costs,
  makes,
  clock,
  day,
  Icon,
  Pair,
  pct,
  price,
  State,
  Tabs,
  time,
  tone,
  units,
  useAccountScope,
  useFeed,
  useMarket,
  useNow,
  useOnline,
  usePlug,
  useShell,
  useStored,
  val,
} from './core';
import { Exposure } from './parts/Exposure';
import { recordOf } from './parts/shared-link';
import { OVERDUE_MS } from './overdue';
import { toldOf, type Told } from './told';
import { useKept } from '../columns/kept.ts';
import { useHeard } from '../columns/left.ts';
import { Field, Leverage } from './look';
import { missingSays, worthName } from '../../base/aside';
import { add, cmp, min, mul, sub, toPixel } from '../../base/dec';
import { whatGoes } from '../../base/reviews';
import { dollars, noLess, shownOpenSums, shownShort, type ShownOpenSums } from '../../base/dollars';
import { asMeant, stopPrice, valid } from './parts/plan';
import { goodUntil } from '../../base/good-until.ts';
import { renew, soonEnough } from '../../base/use-hold.ts';
import { openReview } from '../../base/warm-review.ts';
import { booked } from '../columns/cents-of.ts';
import { marginDone } from '../columns/margin.ts';
import { DangerWords, useDanger } from '../columns/danger.tsx';
import { triesAgain } from '../columns/ask-review.ts';

import { notYet, pending, useShifts } from '../columns/sure.tsx';
import { useMeant } from '../columns/meant.ts';
import { waitingAfter } from '../columns/waiting.ts';
import { becameOf, closed as closes, closedSince, countsWords, madeBy, type Made } from '../columns/made.ts';
import { GuestDoor, useVisits } from './parts/TakeOver';
import { UsualLine, onItsWay, takes, usualFor, useUsual } from './parts/UsualStop';
import { Moved, Moves } from './Moved';
import { Guarded, Guards } from './Guards';
import { Laddered, placedWords, sizeRead } from './Laddered';
import { Rungs } from './parts/Ladder';

import { Card, Window } from './card';
import { begun, NO_TRAILS, validTrail } from '../../base/trail.ts';
import { sameTrail, trailShown } from '../../base/trail-same.ts';
import { useTrail } from '../../base/use-trail.ts';
import { useResized } from '../../base/use-resized.ts';
import { Affords } from '../columns/afford.tsx';
import { TargetResults, TargetRow, TargetsLeft } from './parts/Targets';
import { TrailField, TrailPicks } from './parts/TrailField';
import { ONE_TARGET, standingAims } from '../../base/targets';
import { standingFields, useTargets } from '../../base/use-targets';
import { HoldingCost, memory, PayMyself, TradeReceipt } from './after';
import './after/receipt.css';
import { isTrade, type Kept } from './after/receipt';
import { ENTER } from '../../base/keys.ts';
export { Card, Window };
/** An order that ends says the day, the year and the second. */
const untilWhen = (at: number) => `${dayDate(at, shownZone(), Date.now(), { year: true })}, ${time(at)}`;
const names: Record<Draft['do'], string> = {
  open: 'Open position',
  ladder: 'Place several orders',
  close: 'Close position',
  flip: 'Reverse position',
  'close all': 'Close all positions',
  protect: 'Edit exits',
  'protect all': 'Set stops',
  leave: 'Before you walk away',
  'change order': 'Change order',
  'move orders': 'Move orders',
  cancel: 'Cancel order',
  leverage: 'Change leverage',
  margin: 'Change margin',
  withdraw: 'Withdraw',
};
/** What it does to the stop, the target or both: "Set BTC stop to 45,200", and "Remove BTC stop, set target" where it takes one of them away. */
function exitsOf(d: Extract<Draft, { do: 'protect' }>, shifts: Preview['shifts']) {
  const { market, stop, target, trail, targets } = d,
    yet = pending(d, shifts),
    puts = yet === 'Not moved yet' ? 'Move' : yet === 'Not changed yet' ? 'Change' : 'Set';
  const coin = base(market);
  if (targets && stop === 'keep') return `${puts} ${coin} take profits`;
  if (trail && target === 'keep') return `Set ${coin} trailing stop ${trailShown(trail)}`;
  const at = (to: string) => (to === 'entry' ? 'entry' : price(to)),
    one = (name: string, to: string) => (to === 'none' ? `Remove ${coin} ${name}` : `${puts} ${coin} ${name} to ${at(to)}`);
  if (target === 'keep') return one('stop', stop);
  if (stop === 'keep') return one('take profit', target);
  if ((stop === 'none') === (target === 'none')) return `${stop === 'none' ? 'Remove' : puts} ${coin} stop loss and take profit`;
  return stop === 'none' ? `Remove ${coin} stop loss, set take profit` : `Remove ${coin} take profit, set stop loss`;
}
/** Keep the instrument type in both the heading and the last action, even when the ticker is identical. */
const sortOf = (d: Draft, markets: readonly Market[] | undefined): string => {
  const kind = d.do === 'open' ? markets?.find((m) => m.id === d.market)?.kind : undefined;
  return (kind === 'perp' ? ' futures' : kind === 'spot' ? ' spot' : '') + (d.do === 'open' && d.when ? ' stop entry' : '');
};
function headline(d: Draft, markets?: readonly Market[], shifts?: Preview['shifts']) {
  if (d.do === 'move orders' && markets) {
    const m = markets.find((one) => one.id === d.market);
    return moveTitle(d, m?.kind === 'spot' ? `${m.base} coin` : (m?.base ?? d.market));
  }
  if (d.do === 'protect' && !(d.stop === 'keep' && d.target === 'keep')) return exitsOf(d, shifts);
  if (d.do === 'close' && d.share === '0.5') return 'Close half';
  // A part is never called the whole position: a waiting close keeps its amount when the position grows.
  if (d.do === 'close' && cmp(d.share, '1') < 0) return 'Close ' + pct(d.share, 2, false).replace('.00%', '%');
  if (d.do === 'open') return (d.side === 'long' ? 'Buy ' : 'Sell ') + base(d.market);
  // The button never says "all" when some stay open.
  if (d.do === 'ladder') return `${d.side === 'long' ? 'Buy' : 'Sell'} ${base(d.market)} with ${d.count} orders`;
  if (d.do === 'protect all') return `Set ${d.stops.length} stops`;
  if (d.do === 'cancel' && d.orders === 'all') return d.market ? `Cancel ${base(d.market)} orders` : 'Cancel all orders';
  if (d.do === 'close all' && d.orders) return 'Close all, cancel orders';
  if (d.do === 'close all') {
    const part =
      d.share && cmp(d.share, '1') < 0
        ? cmp(d.share, '0.5') === 0
          ? 'half of '
          : pct(d.share, 2, false).replace('.00%', '%') + ' of '
        : '';
    if (d.only) return `Close ${part}` + (d.only.length > 4 ? d.only.length + ' positions' : d.only.map(base).join(', '));
    if (d.except?.length) return `Close ${part}all except ` + d.except.map(base).join(', ');
    if (part) return `Close ${part}all positions`;
  }
  return names[d.do];
}
/** On the button there is room for a number, not for every name: those stand in the title. */
function pressed(d: Draft, shifts?: Preview['shifts']) {
  if (d.do === 'leave') return leaveTitle(d);
  if (d.do === 'close all') {
    const part =
      d.share && cmp(d.share, '1') < 0
        ? cmp(d.share, '0.5') === 0
          ? 'half of '
          : pct(d.share, 2, false).replace('.00%', '%') + ' of '
        : '';
    if (d.only && d.only.length > 1) return `Close ${part}` + d.only.length + ' positions';
    if (d.except?.length)
      return `Close ${part}all but ` + (d.except.length > 1 || base(d.except[0]!).length > 5 ? d.except.length : base(d.except[0]!));
  }
  return headline(d, undefined, shifts);
}
/**
 * "Confirm buy": of an order that opens, the word that says which way it goes stands in the colour of its side. All of it is one line of words beside
 * the key: as parts of their own, each would be squeezed by itself and break within a word.
 */
function Confirms({ what, side }: { what: string; side: boolean }) {
  const words = what.replace(/^./, (s) => s.toLowerCase()),
    [, way = '', rest = words] = (side && /^(buy|sell|long|short)\b(.*)$/s.exec(words)) || [];
  return (
    <span>
      Confirm {way ? <span className="direction">{way}</span> : null}
      {rest}
    </span>
  );
}
const Liquidation = ({ v }: { v: Preview }) => (
  <Pair name="Liquidation">
    {v.liquidation.before && v.liquidation.before !== v.liquidation.after && price(v.liquidation.before) + ' → '}
    {v.noLiquidationAfter ? 'None at size' : price(v.liquidation.after)}
  </Pair>
);
const SetAside = ({ v, sums }: { v: Preview; sums: ShownOpenSums }) => (
  <Pair name="Reserved">
    {cash(shownShort(v.before).marginUsed)} → {cash(sums.marginUsedAfter)}
  </Pair>
);
const long = (x: { days: number; over: boolean }) => (x.over ? 'over ' : '') + x.days;
function Details({ sealed, sums }: { sealed: Reviewed; sums: ShownOpenSums }) {
  const { draft: d, preview: v } = sealed;
  const openOrders = val(useFeed(usePlug().orders));
  const singleCancelId = d.do === 'cancel' && Array.isArray(d.orders) && d.orders.length === 1 ? d.orders[0]! : null;
  const singleOrder = singleCancelId ? (openOrders?.find((o) => o.id === singleCancelId || o.venueId === singleCancelId) ?? null) : null;
  const cancelRef = singleOrder ? (singleOrder.venueId ?? singleOrder.id) : singleCancelId;
  const parentOrder =
    singleOrder?.waitsFor && singleOrder.waitsFor !== 'its entry'
      ? (openOrders?.find((o) => o.id.toLowerCase() === singleOrder.waitsFor!.toLowerCase()) ?? null)
      : null;
  const childExits =
    singleOrder && !singleOrder.waitsFor
      ? (openOrders?.filter((o) => o.waitsFor && o.waitsFor.toLowerCase() === singleOrder.id.toLowerCase()) ?? [])
      : [];
  return (
    <div className="facts">
      {cancelRef && <Pair name="Order ref">{cancelRef}</Pair>}
      {parentOrder && (
        <Pair name="Attached to">
          {parentOrder.side === 'buy' ? 'Buy' : 'Sell'} {units(parentOrder.size)} at {price(parentOrder.price)} (
          {parentOrder.venueId ?? parentOrder.id})
        </Pair>
      )}
      {childExits.length > 0 && (
        <Pair name={childExits.length > 1 ? 'Waiting exits' : 'Waiting exit'}>
          {childExits
            .map((e) => `${e.role === 'target' ? 'Take profit' : 'Stop'} ${price(e.trigger ?? e.price)} (${e.venueId ?? e.id})`)
            .join(', ')}
        </Pair>
      )}
      {d.do === 'open' && (
        <>
          <Pair name={d.kind === 'limit' ? 'Limit' : 'Market'}>
            {d.price && price(d.price)} {d.leverage && d.leverage + '×'} {d.marginMode}
          </Pair>
          {d.when && <Pair name="Trigger price">{price(d.when)}</Pair>}
          {d.lasts && (
            <Pair name="Fill">
              {typeof d.lasts === 'object'
                ? untilWhen(d.lasts.until)
                : d.lasts === 'rests'
                  ? 'Until cancelled'
                  : d.lasts === 'maker only'
                    ? 'Post only'
                    : 'IOC'}
            </Pair>
          )}
          {v.value && <Pair name="Order value">{cash(v.value)}</Pair>}
        </>
      )}
      {d.do === 'close' && d.lasts === 'maker only' && <Pair name="Fill">Post only</Pair>}
      {d.do === 'ladder' && (
        <>
          <Pair name="Limit orders">
            {d.count} {d.leverage && d.leverage + '×'} {d.marginMode}
          </Pair>
          <Pair name="Fill">{d.lasts === 'maker only' ? 'Post only' : 'Until cancelled'}</Pair>
        </>
      )}
      {d.do === 'change order' && (
        <>
          {d.price && <Pair name="Price">{price(d.price)}</Pair>}
          {d.size && <Pair name="Size">{units(d.size)}</Pair>}
        </>
      )}
      {v.moves && <Moves list={v.moves} />}
      {v.feeParts && (
        <>
          <Pair name="Exchange fee">{costs(v.feeParts.venue)}</Pair>
          {/* What is left of the whole fee, so that the two come to it as it is written. */}
          <Pair name="Our fee">{cash(sub(noLess(add(v.feeParts.venue, v.feeParts.platform)), noLess(v.feeParts.venue)))}</Pair>
        </>
      )}
      {(d.do === 'open' ||
        d.do === 'ladder' ||
        d.do === 'flip' ||
        d.do === 'leverage' ||
        d.do === 'margin' ||
        (d.do === 'close' && (v.liquidation.after || v.noLiquidationAfter))) && <Liquidation v={v} />}
      {d.do !== 'ladder' && <SetAside v={v} sums={sums} />}
      {/* What lies beside a coin isn't worked out where that side has money of its own, so this line says nothing there. */}
      {v.before.equity === null && v.before.apart ? null : (
        <Pair name={worthName(v, 'Equity')}>
          {cash(shownShort(v.before).equity)} → {cash(sums.equityAfter)}
        </Pair>
      )}
    </div>
  );
}
/** One order that opens, or several in one press: both bring a stop and a target, and both can add to what is open. */
type Opens = Extract<Draft, { do: 'open' | 'ladder' }>;
const opening = (d: Draft): d is Opens => d.do === 'open' || d.do === 'ladder';
type Exits = Partial<Pick<Opens, 'stop' | 'cover' | 'size'>>;
function Confirm({
  sealed,
  resized,
  send,
  busy,
  says,
  hold,
  asked,
  seen,
  to,
  instead,
  turning,
  no,
  tab,
}: {
  /** Tab hasn't taken the offer before. */ tab: boolean;
  hold?: RowHold;
  /** Where it is, while it is on its way. */
  says: (now: number) => string;
  sealed: Reviewed;
  /** Its size went with the price since it was read first. Only said: nothing waits for it. */ resized: string | null;
  send: (onStart: () => void) => void;
  busy: boolean;
  /** Everything that was offered, also what was taken out since. */ asked: Draft;
  /** The words of each of those lines. */ seen: SeenLines;
  /** Asks for this one in its place. */ to: (next: Draft) => void;
  /** Asks for the same order with another stop or a smaller size. */ instead: (change: Exits) => void;
  turning: boolean;
  /** Why that can't be. */ no: string | null;
}) {
  // Longer than a doubled press of Enter, shorter than the wait anybody notices. A hold is its own yes and takes its time.
  const [awake, wake] = useState(false);
  const rouse = useEffectEvent(() => {
    let timer = 0,
      was = 0,
      held = 0;
    // Only pictures drawn during a hold count, so a page that stood still never takes a short press for a long one.
    const drawn = (now: number) => {
      held += Math.min(50, was ? now - was : 0);
      was = now;
      if (held < 700) frame = requestAnimationFrame(drawn);
      else wake(true);
    };
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(
        hold
          ? drawn
          : () => {
              timer = window.setTimeout(() => wake(true), 400);
            },
      );
    });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  });
  // Another order starts the wait, never the hold under the hand. The same one, read again in its place, stays pressable: `send` knows which was read.
  useEffect(() => rouse(), []);
  // To the moment, and not to the next full second: what still says that it is good is good.
  const [over, ends] = useState(false),
    /** It can't be sent any more. A way out still goes for a while after `over`. */ [gone, goes] = useState(false);
  useEffect(() => {
    ends(false);
    goes(false);
    const tellAt = (when: number, then: (yes: boolean) => void) => setTimeout(() => then(true), Math.max(0, when - Date.now()));
    const both = [tellAt(sealed.until, ends), tellAt(goodUntil(sealed), goes)];
    return () => both.forEach(clearTimeout);
  }, [sealed]);
  // Enter opened this review, so Enter must never dismiss it: the words hold the focus until the button wakes, and then it does.
  const said = useRef<HTMLParagraphElement>(null),
    go = useRef<HTMLButtonElement>(null);
  useEffect(() => said.current?.focus({ preventScroll: true }), []);
  const now = useNow(1000),
    remaining = over ? 0 : Math.max(1, Math.ceil((sealed.until - now) / 1000));
  const { preview: v } = sealed,
    d = begun(sealed.draft, v),
    sums = shownOpenSums(v),
    p = usePlug(),
    account = useFeed(p.account),
    holds = useFeed(p.holds),
    orders = useFeed(p.orders),
    [letters] = useStored('keys-enabled', true);
  const market = 'market' in d ? d.market : null;
  const positions = useFeed(p.positions);
  const current = positions.is === 'known' ? positions.value.find((r) => r.market === market) : null,
    // As last read, where the account answers late. The engine read it for this review, and reads it again before anything leaves.
    last = val(positions)?.find((r) => r.market === market);
  const wider =
    last && d.do === 'protect' && valid(d.stop)
      ? last.guardsRead === 'old'
        ? lessThanStood(last, v.stood, d.stop, v.ifStop)
        : lessAtStop(last, d.stop, v)
      : null;
  const [acknowledged, acknowledge] = useState(false);
  const quoteSource = useMemo<Live<Quote>>(() => (market ? p.quote(market) : NOT_YET), [p, market]);
  const quoteFeed = useFeed(quoteSource);
  const quote = market ? quoteFeed : null;
  const online = useOnline();
  // Protection on an owned coin reads the stops on that coin. Only futures have positions.
  const listed = useFeed(p.markets);
  const spot = d.do === 'protect' && listed.is === 'known' && listed.value.some((m) => m.id === market && m.kind === 'spot');
  const owned = useFeed(spot && p.owned ? p.owned : NOCOINS);
  const guardsMissing = spot
    ? owned.is !== 'known' || owned.value.find((o) => o.market === market)?.stopsRead !== 'known'
    : // A look of a moment ago is enough where the review itself read which stop it moves: the engine sends it only while that one still stands.
      !last ||
      last.guardsRead === 'unknown' ||
      (last.guardsRead === 'old' && d.do === 'protect' && d.stop !== 'keep' && v.stood === undefined);
  const priceBehind = quote?.is === 'known' && now - quote.at > 15000;
  const stale =
    (d.do === 'protect' && (!online || guardsMissing)) ||
    (d.do === 'protect all' && !online) ||
    ((d.do === 'open' || d.do === 'ladder' || d.do === 'flip') &&
      (!online || val(account) == null || quote?.is !== 'known' || priceBehind));
  // A browser takes the keyboard from a button that goes off. Where that was only the wait for a price, it comes back with the button, unless the
  // person has taken it somewhere else meanwhile.
  const waits = stale || gone;
  useEffect(() => {
    const at = document.activeElement;
    if (awake && !waits && (!at || at === document.body || at === said.current)) go.current?.focus({ preventScroll: true });
  }, [awake, waits]);
  const held = val(holds)?.find((h) => h.market === market);
  const [holding, arm] = useState(!!hold && !hold.signal.aborted);
  /** As wide as it was when it was pressed: "Sending…" is shorter, and what stands around it would move. */
  const wide = useRef(0);
  const keepWidth = () => {
    wide.current = go.current?.offsetWidth ?? 0;
  };
  const eligible =
    hold &&
    holding &&
    !held &&
    holds.is === 'known' &&
    online &&
    remaining > 0 &&
    // As last read: a slow exchange makes it old, and the engine reads it again before anything leaves.
    sameReduction(
      sealed,
      hold.position,
      val(positions)?.find((r) => r.market === market),
      hold.share,
    );
  // `send` is new at every draw and must never send again by itself.
  const confirm = useEffectEvent(() => send(keepWidth));
  useEffect(() => {
    if (!hold || !holding) return;
    const stop = () => arm(false);
    if (hold.signal.aborted || !eligible) {
      hold.cancel();
      stop();
      return;
    }
    hold.signal.addEventListener('abort', stop, { once: true });
    if (awake) {
      // Re-read at the instant of confirmation, including an update from another tab.
      const ps = val(p.positions.read()),
        hs = p.holds.read();
      hold.cancel();
      if (
        document.hidden ||
        !navigator.onLine ||
        p.mode === 'watching' ||
        !ps ||
        hs.is !== 'known' ||
        hs.value.some((h) => h.market === market)
      )
        return;
      if (
        sameReduction(
          sealed,
          hold.position,
          ps.find((r) => r.market === market),
          hold.share,
        )
      )
        confirm();
    }
    return () => hold.signal.removeEventListener('abort', stop);
  }, [hold, holding, awake, eligible, p, market, sealed]);
  // Leaving the desk (including into hidden <Activity>) disarms any active hold so it can never confirm while hidden or on return.
  useEffect(
    () => () => {
      hold?.cancel();
      arm(false);
    },
    [hold],
  );
  // Worked out once, with the review: a line that came later would move the button under a hand. It is there only when it says something.
  const [lasts] = useState(() => ((d.do === 'open' && !d.closesOnly) || d.do === 'flip' ? (p.lasts?.(d) ?? null) : null));
  const danger = ['cancel', 'close', 'close all', 'withdraw', 'flip'].includes(d.do) || (d.do === 'protect' && d.stop === 'none');
  // What stands on the position afterwards. An order that adds to a trade with a stop has that stop, also when it names none.
  const opens = opening(d) ? d : null,
    cover = opens ? v.cover : undefined,
    at = !opening(d) && d.do !== 'protect' ? null : d.stop === 'none' && cover?.taken ? cover.stop : d.stop;
  // An engine that says nothing about the exits afterwards leaves what the position itself shows, never "No stop".
  const left = v.exits,
    mine = opens && current?.side === opens.side ? current : null,
    stands = left === undefined ? (mine?.stop?.trigger ?? null) : (left?.stop ?? null);
  const stays = opens && at === 'none' ? stands : null;
  // An order that adds with a stop of its own: beside that price stands what this order makes there, and the whole position gets its own line.
  const adds = !!opens && v.ownIfStop != null,
    part = v.stops && cmp(v.stops.covers, v.stops.of) < 0 ? v.stops : null;
  const summary = marketReview(sealed);
  const details = orderSummary(sealed);
  const yet = pending(d, v.shifts);
  const { makes: stopResult, other, reach } = reviewStop(d, v, !!summary);
  const aim = targetOf(v);
  const several = severalOf(current) > 1;
  // One key turns the stop of what is added off or on: it is asked again as a whole, so what is confirmed is always what was read.
  const swap = cover && !cover.why && !held && !busy ? () => instead({ stop: 'none', cover: cover.taken ? 'no' : 'yes' }) : null;
  const naked =
    !!opens &&
    !(d.do === 'open' && d.closesOnly) &&
    opens.stop === 'none' &&
    !cover &&
    !stands &&
    !mine?.guards?.some((g) => g.kind === 'stop') &&
    positions.is === 'known' &&
    !(mine && onItsWay(val(orders), opens.market)) &&
    v.effect !== 'shrinks' &&
    v.effect !== 'closes';
  const m = useMarket(market ?? ''),
    hurts = useDanger(p, d, m, busy),
    habit = useUsual(naked && m?.kind === 'perp' && p.mode !== 'watching');
  const usual =
    naked && opens && !held && !busy
      ? usualFor(p, m, habit, opens.side, d.do === 'open' ? (d.when ?? v.price ?? d.price) : v.rungs?.at(-1)?.price, (stop) => {
          const { cover: _c, ...o } = opens;
          return { ...o, stop };
        })
      : null;
  const act = useRef<(e: KeyboardEvent) => void>(() => {});
  act.current = (e) => {
    if (e.defaultPrevented || e.isComposing || turning || (e.target instanceof Element && e.target.closest('input,textarea,select')))
      return;
    if (usual && tab && takes(e)) {
      e.preventDefault();
      instead({ stop: usual.price });
    } else if (swap && letters && e.key.toLowerCase() === 's' && !e.repeat && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      swap();
    }
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => act.current(e);
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
  const priced = !!opens || d.do === 'close' || d.do === 'flip';
  // The replay already knows the opening quote and fee. Use booked() so exact cents match the receipt without hiding sub-cent fees.
  const fee = d.do === 'open' && !v.price ? 'Unknown until fill' : p.replayAt !== undefined ? booked(v.fee) : costs(v.fee);
  /** Beside a price: whose figure it is, where the whole position has one of its own. */
  const those = d.do === 'ladder' ? ' · these orders' : ' · this order';
  /** An open trade counts from now, and what it makes from its entry stands under that. */
  const told = (what: 'stop' | 'target', or: string) => (aheadAt(v, what) === null ? or : ' · from now');
  const since = (what: 'stop' | 'target') => {
    const made = sinceAt(v, what);
    return (
      made !== null && (
        <Pair name="From entry">
          <span className={tone(made)}>{makes(made)}</span>
        </Pair>
      )
    );
  };
  const reviewSide = draftExitSide(d, current?.side, m?.kind === 'spot');
  const reviewGuard = reviewSide ? stopNoun(reviewSide) : 'stop loss';
  const reviewGuardCap = reviewSide ? stopCap(reviewSide) : 'Stop loss';
  const reviewNoStop = reviewSide ? noStopStatus(reviewSide) : 'No stop loss';
  return (
    <>
      {sealed.changed?.map((change, i) => (
        <p className="warn" key={i}>
          {dollars(change)}
        </p>
      ))}
      {resized && <p>{resized}</p>}
      <p className="statement" ref={said} tabIndex={-1}>
        {details?.title ?? summary?.title ?? dollars(reviewLine(sealed))}
      </p>
      {!(d.do === 'open' && d.spread) && swap && (
        <button type="button" className="offer" disabled={turning} onClick={swap}>
          <span>
            {cover!.taken
              ? `Leave the added ${units(cover!.adds)} without a ${reviewGuard}`
              : 'Cover the added ' + units(cover!.adds) + ' too'}
          </span>
          {letters && (
            <>
              {' '}
              <kbd>S</kbd>
            </>
          )}
        </button>
      )}
      {!(d.do === 'open' && d.spread) && usual && <UsualLine of={usual} m={m} tab={tab} take={() => instead({ stop: usual.price })} />}
      {no && (
        <p className="warn" role="alert">
          {dollars(no)}
        </p>
      )}
      {d.do === 'withdraw' && (
        <>
          <Pair name="Amount">
            {d.amount} {d.asset}
          </Pair>
          <div className="address">{d.to}</div>
        </>
      )}
      <div className="facts">
        {d.do === 'ladder' && v.rungs && (
          <>
            <Rungs list={v.rungs} base={base(d.market)} m={m} />
            <Pair name="Average if all fill">{price(v.average, m)}</Pair>
            <Pair name="Order value">{cash(v.value)}</Pair>
            <SetAside v={v} sums={sums} />
          </>
        )}
        {details?.rows.map(([name, value]) => (
          <Pair key={name} name={name}>
            {dollars(value)}
          </Pair>
        ))}
        {details && d.do === 'close' && d.kind === 'market' && <Pair name="Est. fill">{price(v.price)}</Pair>}
        {details && d.do === 'close' && v.earns && (
          <Pair name={v.earns.whole ? 'Est. net PnL' : 'Est. PnL after close fee'}>
            <span className={tone(v.earns.amount)}>{makes(v.earns.amount)}</span>
          </Pair>
        )}
        {summary && <Pair name="Est. fill">{price(v.price)}</Pair>}
        {d.do === 'protect all' && v.guards && <Guards list={v.guards} />}
        {asked.do === 'leave' && <GoesLines asked={asked} sealed={sealed} seen={seen} to={to} still={busy || turning} />}
        <AlsoCancel draft={d} to={to} still={busy || turning} />
        {(opening(d) || d.do === 'protect') && (
          <>
            {stays && (
              <Pair
                name={
                  (several ? `${reviewGuardCap}es` : `${reviewGuardCap} ${price(stays)}`) +
                  (part ? ' · what it covers' : told('stop', ' · est.'))
                }
              >
                <span className={tone(atStop(v))}>{makes(atStop(v))}</span>
              </Pair>
            )}
            {at !== 'keep' && !stays && (
              <Pair
                name={
                  at === 'none'
                    ? reviewGuardCap
                    : at === 'entry'
                      ? 'Break-even'
                      : summary
                        ? `Stop loss ${price(at)} · Est. loss`
                        : `${reviewGuardCap} ${price(at)}` + (adds ? those + ', about' : told('stop', ' · about'))
                }
              >
                {at === 'none' ? (
                  <span className="warn">{d.do === 'protect' ? 'Remove' : reviewNoStop}</span>
                ) : stopResult != null ? (
                  <span className={tone(stopResult)}>{makes(stopResult)}</span>
                ) : d.do === 'open' && !v.price ? (
                  'Unknown until fill'
                ) : (
                  'Unknown'
                )}
              </Pair>
            )}
            {d.stop !== 'none' && d.stop !== 'keep' && since('stop')}
            {other && (
              <Pair name={other.label(price(other.price))}>
                <span className={tone(other.makes)}>{makes(other.makes)}</span>
              </Pair>
            )}
            {reach && (
              <Pair name={summary ? `If SL fills at ${price(reach.price)}` : STOP_SAYS.reach(reach, price(reach.price), reviewSide)}>
                <span className={tone(reach.makes)}>{makes(reach.makes)}</span>
              </Pair>
            )}
            {adds && !part && atStop(v) != null && (
              <Pair name={several || !stands || cmp(stands, at!) !== 0 ? `Whole position at its ${reviewGuard}es` : 'Whole position'}>
                <span className={tone(atStop(v))}>{makes(atStop(v))}</span>
              </Pair>
            )}
            {part && (adds || stays) && (
              <Pair name={`${reviewGuardCap} covers`}>
                <span className="warn">
                  {units(part.covers)} of {units(part.of)} {base(d.market)}
                </span>
              </Pair>
            )}
            {v.targets && <TargetResults list={v.targets} m={m} />}
            {!v.targets && d.target !== 'keep' && (d.target !== 'none' || d.do === 'protect') && (
              <Pair
                name={
                  d.target === 'none'
                    ? 'Take profit'
                    : 'Take profit ' + price(d.target) + (opens && v.ownIfTarget != null ? those : told('target', ' · est.'))
                }
              >
                {d.target === 'none' ? (
                  'Remove'
                ) : aim.makes != null ? (
                  <span className={tone(aim.makes)}>{makes(aim.makes)}</span>
                ) : d.do === 'open' && !v.price ? (
                  'Unknown until fill'
                ) : (
                  'Unknown'
                )}
              </Pair>
            )}
            {opens && !v.targets && d.target !== 'none' && aim.limit && (
              <Pair name={STOP_SAYS.limit(price(aim.limit.price))}>
                <span className={tone(aim.limit.makes)}>{makes(aim.limit.makes)}</span>
              </Pair>
            )}
          </>
        )}
        {((d.do === 'flip' && !details) || (d.do === 'close' && d.kind === 'market')) && left && (
          <>
            <Pair
              name={
                left.stop
                  ? several && d.do === 'close'
                    ? `${reviewGuardCap}es` + told('stop', ' · est.')
                    : `${reviewGuardCap} ${price(left.stop)}` + told('stop', ' · est.')
                  : reviewGuardCap
              }
            >
              {left.stop ? <span className={tone(stopResult)}>{makes(stopResult)}</span> : <span className="warn">{reviewNoStop}</span>}
            </Pair>
            {left.stop && other && (
              <Pair name={other.label(price(other.price))}>
                <span className={tone(other.makes)}>{makes(other.makes)}</span>
              </Pair>
            )}
            {left.stop && since('stop')}
            {v.targets && <TargetResults list={v.targets} m={m} />}
            {left.target && !v.targets && (
              <Pair name={'Take profit ' + price(left.target) + told('target', ' · est.')}>
                <span className={tone(aim.makes)}>{makes(aim.makes)}</span>
              </Pair>
            )}
            {left.target && !v.targets && aim.limit && (
              <Pair name={STOP_SAYS.limit(price(aim.limit.price))}>
                <span className={tone(aim.limit.makes)}>{makes(aim.limit.makes)}</span>
              </Pair>
            )}
          </>
        )}
        {!left && d.do === 'close' && d.stopTo && (
          <Pair name="Stop on remainder">{d.stopTo === 'entry' ? 'Break-even' : price(d.stopTo)}</Pair>
        )}
        {!left && d.do === 'close' && d.targetTo && <Pair name="Take profit on remainder">{price(d.targetTo)}</Pair>}
        {d.do === 'close' && d.kind === 'limit' && <Pair name="Limit">{price(d.price)}</Pair>}
        {summary && <Pair name="Leverage">{summary.leverage}</Pair>}
        {(summary && other) || (details && d.do === 'flip') ? (
          <Pair name="Est. fee">{fee}</Pair>
        ) : (
          (priced || v.fee != null) && (
            <Pair name={v.worst ? 'Worst price · Est. fee' : 'Est. fee'}>
              {v.worst && price(v.worst) + (slipSaid(v) ? ` (${slipSaid(v)})` : '') + ' · '}
              {fee}
            </Pair>
          )
        )}
        {v.before.free === null || v.after.free === null ? (
          <Pair name="Available">{v.before.free === null ? 'Unknown' : 'Known once done'}</Pair>
        ) : (
          cmp(shownShort(v.before).free!, sums.freeAfter!) !== 0 && (
            <Pair name={d.do === 'open' && d.when ? 'Available once it fills' : 'Available'}>
              {gets(v.before.free)} → <b>{cash(sums.freeAfter)}</b>
            </Pair>
          )
        )}
        {d.do === 'ladder' && <Liquidation v={v} />}
        {lasts?.after && (!lasts.after.over || (lasts.now && !lasts.now.over)) && (
          <Pair name="Would have lasted">
            <span
              title={`Your account, run through the real prices from each of the last ${lasts.of} days. By this day half of those runs had lost a tenth of your money to liquidations. The past, no forecast.`}
            >
              {lasts.now && long(lasts.now) + ' → '}
              <b className={lasts.now && !lasts.after.over && lasts.after.days < lasts.now.days ? 'warn' : undefined}>
                {long(lasts.after)} days
              </b>
            </span>
          </Pair>
        )}
        {d.do === 'leverage' && <Pair name="Margin change">{cash(v.margin && add(v.margin, v.waits ?? '0'), true)}</Pair>}
      </div>
      {missingSays(v, cash) && <p className="warn">{missingSays(v, cash)}</p>}
      {details?.notes.map((line) => (
        <p key={line}>{dollars(line)}</p>
      ))}
      {summary && <p>{STOP_WARNING}</p>}
      <Affords plug={p} draft={d} v={v} still={busy} beside={hurts} />
      {market && <Exposure id={market} draft={d} preview={v} busy={busy} />}
      <details>
        <summary>Order details</summary>
        <Details sealed={sealed} sums={sums} />
      </details>
      {current && d.do === 'protect' && valid(d.stop) && tooLate(current, d.stop) && (
        <p className="warn">This stop doesn’t clear liquidation at {price(current.liquidation)}.</p>
      )}
      {wider && <p className="warn">{wider.less ? cash(wider.less) + ' more at risk.' : 'This moves your stop further away.'}</p>}
      {!!v.removes?.length && v.effect !== 'closes' && <p className="warn">Removes your {v.removes.join(' and ')}.</p>}
      {d.do === 'close' && d.orders === 'cancel' && <p>This also cancels open {base(d.market)} orders.</p>}
      {d.do === 'open' && v.effect === 'turns' && <p className="warn">This reverses your position.</p>}
      {v.problems
        .filter((x) => !(part && x.field === 'stop' && sealed.words.includes(x.words)))
        .map((problem, i) => (
          <p key={i} className="warn">
            {dollars(problem.words)}
            {problem.fits && d.do === 'open' && !busy && !held && (
              <button type="button" className="impactCut" onClick={() => instead({ size: { in: 'quote', amount: problem.fits! } })}>
                Use {cash(problem.fits)}
              </button>
            )}
          </p>
        ))}
      {hurts && (
        <DangerWords
          of={hurts}
          names={{ line: 'draftImpact', mark: 'impactMark', cut: 'impactCut' }}
          take={busy || turning || held ? undefined : (smaller) => instead({ size: smaller.size })}
        />
      )}
      {/* What was sent a moment ago is only on its way, and the foot says so. This is for an answer that stays away. */}
      {held && (!busy || now - held.since >= OVERDUE_MS) && (
        <p className="warn" role="alert">
          {dollars(held.words)}
        </p>
      )}
      {eligible && !awake && (
        <p className="holding warn" role="status">
          Hold to confirm · Release to cancel
        </p>
      )}
      {wider && (
        <label className="spread">
          Accept wider stop
          <input type="checkbox" checked={acknowledged} onChange={(e) => acknowledge(e.target.checked)} />
        </label>
      )}
      <div className="confirmFoot counts">
        <small role={busy ? 'status' : undefined}>
          {busy ? (
            says(now)
          ) : turning ? (
            'Checking the order…'
          ) : (
            <>
              {yet ? `${yet} · ` : ''}
              {stale ? (
                priceBehind && online && val(account) != null && (d.do === 'open' || d.do === 'ladder' || d.do === 'flip') ? (
                  'Waiting for a fresh price. Check your connection and device time.'
                ) : (
                  'Waiting for fresh data'
                )
              ) : remaining ? (
                <span>Valid for {remaining}s</span>
              ) : (
                'Checking the price again…'
              )}
            </>
          )}
        </small>
        <button
          ref={go}
          className={'primary ' + (danger ? 'danger' : (opens?.side ?? ''))}
          data-opening={d.do === 'open' || undefined}
          type="button"
          disabled={busy || turning || !awake || !!held || stale || gone || (!!wider && !acknowledged)}
          onKeyDown={(e) => {
            if (e.repeat) e.preventDefault();
          }}
          onClick={() => send(keepWidth)}
          style={busy ? { minWidth: wide.current } : undefined}
        >
          {busy ? (
            'Sending…'
          ) : (
            <>
              {d.do === 'protect' || d.do === 'protect all' || d.do === 'leave' ? (
                pressed(whatGoes(d, v), v.shifts)
              ) : (
                <Confirms what={pressed(d) + sortOf(d, val(listed))} side={!!opens} />
              )}{' '}
              <kbd>{ENTER}</kbd>
            </>
          )}
        </button>
      </div>
    </>
  );
}
/** What the exchange said in the end about a press that had no answer, and what stands there now. `atOnce`: what the rest of that press was told at once. */
function Late({
  told: all,
  atOnce,
  draft: d,
  close,
}: {
  told: readonly Told[];
  atOnce?: string | undefined;
  draft: Draft;
  close: () => void;
}) {
  const p = usePlug(),
    positions = useFeed(p.positions),
    orders = useFeed(p.orders);
  useHeard(p, all);
  const says: readonly Pick<Told, 'review' | 'words' | 'reached'>[] = atOnce ? [...all, { words: atOnce, reached: false }] : all;
  // What stands in one market says nothing about a press that was in several.
  const told = all.length === 1 && !atOnce ? all[0]! : null;
  const pos =
      told && positions.is === 'known' && positions.at >= told.at ? positions.value.find((r) => r.market === told.market) : undefined,
    status = pos && coverage(pos);
  const bare =
    told &&
    !pos &&
    (opening(d) || d.do === 'flip') &&
    positions.is === 'known' &&
    positions.at >= told.at &&
    orders.is === 'known' &&
    orders.at >= told.at &&
    !orders.value.some((o) => o.market === told.market);
  return (
    <div className="receipt" role="status">
      {says.map((one) => (
        <p key={one.review ?? 'at once'} className={says.length > 1 && !one.reached ? 'statement warn' : 'statement'}>
          {dollars(one.words)}
        </p>
      ))}
      {d.do === 'cancel' && (
        <Left ids={d.orders} open={orders.is === 'known' && all.every((one) => orders.at > one.at) ? orders.value : null} />
      )}
      {told && bare && <p className="warn">You have no position and no order in {base(told.market)}.</p>}
      {pos && status && (
        <div className="facts">
          <Pair name="Open position">
            {units(pos.size)} {base(pos.market)} {pos.side}
          </Pair>
          <Pair name={stopCap(pos.side)}>
            {status.full && status.trigger ? (
              <>
                <span className="pos">{price(status.trigger)} · Active</span>
                <Trails stop={pos.stop} />
              </>
            ) : (
              <span className={status.all ? 'pos' : 'warn'}>{status.status}</span>
            )}
          </Pair>
        </div>
      )}
      <div className="confirmFoot">
        <span />
        <button className="primary" autoFocus onClick={close}>
          Done <kbd>{ENTER}</kbd>
        </button>
      </div>
    </div>
  );
}
/**
 * After a cancel whose answer got lost: which of exactly these orders still wait. One that is gone may have filled before the cancel came, so it is never
 * called cancelled. `open`: null until the orders were read after the answer.
 */
function Left({ ids, open }: { ids: readonly string[] | 'all'; open: readonly { id: string; venueId?: string }[] | null }) {
  const history = usePlug().past ? 'History → Orders' : 'History → Fills';
  if (ids === 'all' || !ids.length || !open) return <p className="warn">Check Open orders to see what still waits.</p>;
  const still = ids.filter((id) => open.some((o) => o.id === id || o.venueId === id)).length,
    one = ids.length === 1;
  if (still)
    return (
      <p className="warn">
        {one ? 'That order is still open.' : `${still} of these ${ids.length} orders ${still === 1 ? 'is' : 'are'} still open.`}
      </p>
    );
  return (
    <p>
      {one
        ? `That order is no longer open. Check ${history} to see whether it filled.`
        : `These orders are no longer open. Check ${history} to see whether any of them filled.`}
    </p>
  );
}
/** What an exit is called while nobody has read what became of it. */
const UNREAD = /^(Unknown|Check|Unconfirmed|Waiting)/;
/** So long an answer may be there before the account was read again. Whoever is still waiting then is told to look. */
const READ_AGAIN_MS = 5000;
type Part = NonNullable<Extract<Outcome, { result: 'accepted' }>['parts']>[number];
/** What an order did that leaves a position on its own side. */
const ENTERS: ReadonlySet<OrderRecord['did']> = new Set(['opened', 'added', 'turned']);
/** This position is the one the order filled into. One from before everything that was read has no beginning, and an order that added to it proves it. */
const startedBy = (pos: Position, fill: OrderRecord): boolean => (pos.openedAt === null ? fill.did === 'added' : pos.openedAt <= fill.at);
/** A changed stop is there once it is read at the price that was asked for, over the whole position. One at another price says nothing about it. */
function exitStands(d: Draft, asked: Dec | null | undefined, pos: Position, status: Cover, before: Side | undefined): boolean {
  if (d.do === 'protect' && d.stop === 'keep') return status.full || !!status.all;
  if (d.do !== 'protect' && (d.do !== 'flip' || !before || pos.side === before)) return false;
  // One that follows the price has moved on already, perhaps. It is there once it follows by what was asked for.
  if (d.do === 'protect' && d.trail) return status.full && sameTrail(pos.stop?.trail, d.trail);
  return status.full && !!status.trigger && !!asked && cmp(status.trigger, asked) === 0;
}
function Receipt({
  out: answer,
  accountUnread = false,
  sealed,
  close,
  since,
  beforeSide,
  again,
  brought,
}: {
  out: Outcome;
  accountUnread?: boolean;
  sealed: Reviewed;
  close: () => void;
  since: number;
  /** Position side held before this order was sent, used before the post-order position is read (especially for flip and protect). */
  beforeSide?: Side | undefined;
  again?: () => void;
  /** The stops of the orders that are cancelled. */ brought?: readonly { market: string; stop: string }[];
}) {
  const { go, popup, market: shown } = useShell(),
    p = usePlug(),
    positions = useFeed(accountUnread ? NOT_YET : p.positions),
    orders = useFeed(accountUnread ? NOT_YET : p.orders),
    holds = useFeed(p.holds);
  const d = begun(sealed.draft, sealed.preview),
    market = 'market' in d ? d.market : null;
  const told = val(useFeed(toldOf(p)));
  /** What became of a part that had no answer, by the name of its own press. */
  const endOf = (r: Part) => (r.state === 'unanswered' && !accountUnread ? answerTo(r.press, told) : undefined);
  // Closing everything has a receipt of its own, which hears them itself.
  useHeard(p, d.do !== 'close all' && answer.result === 'accepted' ? (answer.parts?.flatMap((r) => endOf(r) ?? []) ?? []) : []);
  const listed = useFeed(p.markets);
  const coinStop = d.do === 'protect' && val(listed)?.some((m) => m.id === market && m.kind === 'spot');
  // An execution is history. Its position and exits still need a current read.
  const [later, advance] = useState<Made['record']>(null);
  const [stood, stands] = useState<'open' | 'gone' | null>(null);
  /** When the account was first read without the part that filled. */ const [none, sees] = useState<number | null>(null);
  const over = stood === 'gone';
  // A resting limit can fill after the acknowledgement. Only its own execution record can advance the receipt.
  // A position alone might be from another order, and an attached exit has its own fills.
  const records = useFeed(accountUnread ? NOT_YET : (p.records ?? NORECORDS));
  const made = madeBy(val(records) ?? null, answer);
  const record = made.record;
  let closedByExit = false;
  if (
    !over &&
    answer.result === 'accepted' &&
    d.do === 'open' &&
    records.is === 'known' &&
    records.at >= since &&
    record &&
    record.market === d.market &&
    record.side === (d.side === 'long' ? 'buy' : 'sell') &&
    !record.asked?.closesOnly &&
    record.did &&
    sealed.preview.size &&
    cmp(record.size, sealed.preview.size) <= 0
  ) {
    // The whole trade can fit between position reads. While the entry can still fill, even a close can be followed by another opening.
    closedByExit =
      (record.did === 'opened' || record.did === 'added') &&
      record.state !== 'waits' &&
      cmp(record.size, sealed.preview.size) === 0 &&
      records.value.some(
        (exit) =>
          exit.did === 'closed' &&
          exit.market === record.market &&
          exit.side !== record.side &&
          exit.asked?.closesOnly &&
          exit.asked.trigger &&
          exit.at >= record.at &&
          answer.orders.some((id) => id.toLowerCase() === exit.id.toLowerCase()),
      );
    // The first look for the stop can fail. The order's own fill then dates the read that has to show it: an older one can lack what was added.
    const unseen = !later && !answer.protected && ENTERS.has(record.did) && cmp(record.size, answer.filled) === 0;
    if (closedByExit || unseen || (d.kind === 'limit' && cmp(record.size, later?.size ?? answer.filled) > 0)) advance(record);
  }
  const fresh = positions.is === 'known' && positions.at >= since && (!later || positions.at >= later.at);
  const pos = fresh && !over ? positions.value.find((r) => r.market === market) : null;
  // A partial fill can be stopped out and the rest open a new position. Only follow a disappearance after the full entry.
  const complete =
    d.do !== 'open' ||
    d.kind !== 'limit' ||
    (answer.result === 'accepted' && sealed.preview.size && cmp(later?.size ?? answer.filled, sealed.preview.size) === 0);
  // After a close one look without the position proves nothing: it may be listed again. What is left of it has its own evidence, in `Rest`.
  if (closedByExit || (fresh && !pos && stood === 'open' && d.do !== 'close')) stands('gone');
  // A reversal closes one position on its way: only the one on the other side is its own.
  else if (complete && pos && stood === null && !(d.do === 'flip' && pos.side === beforeSide)) stands('open');
  const staleSide = val(positions)?.find((r) => r.market === market)?.side;
  const receiptSide = coinStop
    ? ('coin' as const)
    : pos
      ? pos.side
      : draftExitSide(d, beforeSide ?? (fresh ? undefined : staleSide), false);
  const status = pos && (!later || (d.do === 'open' && pos.side === d.side)) ? coverage(pos) : null;
  const asked =
    answer.result !== 'accepted'
      ? null
      : d.do === 'open' || d.do === 'ladder' || d.do === 'protect'
        ? valid(d.stop)
          ? d.stop
          : sealed.preview.cover?.taken
            ? sealed.preview.cover.stop
            : sealed.preview.exits?.stop
        : d.do === 'flip'
          ? sealed.preview.exits?.stop
          : null;
  const out =
    later && answer.result === 'accepted' && d.do === 'open'
      ? {
          ...answer,
          filled: later.size,
          price: later.price,
          protected: !!pos && pos.side === d.side && startedBy(pos, later) && !!(status?.full || status?.all),
        }
      : answer.result === 'accepted' && !answer.protected && pos && status && exitStands(d, asked, pos, status, beforeSide)
        ? { ...answer, protected: true }
        : answer;
  const watch = out.result === 'accepted' && out.protected && (status?.full || status?.all) ? market : null;
  const quote = useFeed(useMemo<Live<Quote>>(() => (watch ? p.quote(watch) : NOT_YET), [p, watch]));
  // The answer is there before the account was read again. For a moment that is no alarm: nothing is said about the stop until it was read.
  const [early, waits] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => waits(false), READ_AGAIN_MS);
    return () => clearTimeout(t);
  }, []);
  const covers = !!(status?.full || status?.all);
  /** The account as it stood when the answer came. An entry and its stop can be two orders, and this may have been read between them. */
  const before = useKept([answer], () => (positions.is === 'known' ? positions.at : 0)),
    between =
      early &&
      since > 0 &&
      out.result === 'accepted' &&
      out.protected &&
      !!status?.none &&
      positions.is === 'known' &&
      positions.at <= before;
  const reads = early && (!status || between || UNREAD.test(status.status) || (covers && out.result === 'accepted' && !out.protected));
  // Refused while a step was missing, such as allowing this tab to trade: that step stands here, and then the same order is reviewed again.
  const step = val(useFeed(p.who))?.next,
    [stepped] = useState(() => out.result === 'refused' && !!again && !!step),
    action = stepped && step ? step.words : '',
    press = useMeant(action, false, () => (stepped && step ? void step.start() : again?.())),
    late = out.result === 'refused' && !!again && LATE.has(out.code);
  if (out.result === 'refused' && isNotLoaded(out.code)) return <LoadsAgain draft={sealed.draft} />;
  if (out.result !== 'accepted')
    return (
      <div className="receipt" role="alert">
        <p className="statement">{dollars(out.words)}</p>
        <p>
          {out.result === 'unanswered'
            ? 'Check Positions and Open orders.'
            : stepped || late
              ? 'Your order is still here.'
              : 'Check the order before trying again.'}
        </p>
        {stepped || late ? (
          <button key={action} className="primary" {...press}>
            {stepped && step ? step.words : 'Review again'}
          </button>
        ) : (
          <button className="primary" onClick={close}>
            {out.result === 'unanswered' ? 'Back to desk' : 'Go back'}
          </button>
        )}
      </div>
    );
  if (d.do === 'open' && d.spread)
    return (
      <div className="receipt">
        <p className="statement">Spread order received · {d.spread.minutes} min</p>
        <p>See Open orders for progress. Stopping the spread leaves fills open{d.stop === 'none' ? '.' : ' with their stop.'}</p>
        <button className="primary" onClick={close}>
          Back to desk
        </button>
      </div>
    );
  const filled = cmp(out.filled, '0') > 0,
    requested = sealed.preview.size;
  const partial = filled && (d.do === 'open' || d.do === 'close') && requested && cmp(out.filled, requested) < 0;
  const rest =
    orders.is === 'known' &&
    orders.at >= since &&
    orders.value.find(
      (o) =>
        out.orders.includes(o.id) &&
        o.market === market &&
        !o.waitsFor &&
        o.role !== 'stop' &&
        o.role !== 'target' &&
        cmp(waitingSize(o), '0') > 0,
    );
  const waitingStop =
    rest && orders.is === 'known' && orders.value.some((o) => o.market === rest.market && o.role === 'stop' && o.waitsFor === rest.id);
  /**
   * What filled is closed again, and the rest still waits with its stop behind it. Or a reversal closed the old position and nothing is open now. Never
   * kept: a new position can still show. The first look at the account may have left before the fill, or between the two orders of a reversal, so one look
   * without a position says nothing yet: a later one has to say the same.
   */
  const empty = fresh && !pos && (d.do === 'flip' || (partial && d.do === 'open' && !!rest && !!waitingStop)) ? positions.at : null;
  if (empty === null ? none !== null : none === null || empty < none) sees(empty);
  const twice = !reads && empty !== null && none !== null && empty > none;
  const ended = twice && d.do === 'open',
    /** Nothing is open after the reversal, so there is no stop to speak of. */ nothing = twice && d.do === 'flip';
  /** What the close did. A position that isn't in the list, or still is, may have been read before it. */
  const became = filled ? becameOf(d, out, made.record, undefined) : null;
  /** Something of the trade went and the rest is still there, or nobody knows that yet: then the receipt is about both. */
  const less = d.do === 'close' && filled && !!market && became !== 'closed';
  const waiting = d.do === 'open' && !filled,
    failed = out.parts?.some((r) => r.state !== 'done');
  const flat =
    fresh &&
    positions.value.length === 0 &&
    orders.is === 'known' &&
    orders.at >= since &&
    !orders.value.length &&
    holds.is === 'known' &&
    !holds.value.length;
  const title = failed
    ? 'Check each result'
    : partial
      ? 'Partially filled'
      : d.do === 'open'
        ? filled
          ? 'Order filled'
          : rest
            ? d.when
              ? 'Stop entry placed · Waiting for trigger'
              : 'Order placed · Waiting to fill'
            : early
              ? 'Checking fill…'
              : 'Can’t confirm the fill yet. Check open orders.'
        : d.do === 'close'
          ? filled
            ? became === 'closed'
              ? 'Position closed'
              : became === 'smaller'
                ? 'Position reduced'
                : 'Close filled'
            : 'Close order accepted'
          : d.do === 'close all'
            ? flat
              ? 'No open positions or orders'
              : 'Check remaining positions'
            : d.do === 'protect'
              ? coinStop
                ? d.stop === 'none'
                  ? 'Stop removal accepted'
                  : 'Stop change accepted'
                : (fresh && pos) || reads
                  ? 'Exit change accepted'
                  : 'Check exits'
              : d.do === 'cancel'
                ? 'Cancellation accepted'
                : d.do === 'withdraw'
                  ? 'Withdrawal accepted'
                  : d.do === 'flip'
                    ? pos
                      ? (pos.side === 'long' ? 'Long ' : 'Short ') + units(pos.size) + ' ' + base(pos.market) + ' open'
                      : reads
                        ? 'Change accepted'
                        : 'Check positions'
                    : 'Change accepted';
  // A mark at a trigger can arrive before the account reflects the fill.
  const live = quote.is === 'known' && quote.at >= since ? quote.value.mark : null;
  const reached = (trigger: string) =>
    !!pos && [pos.mark, live].some((mark) => !!mark && cmp(mark, trigger) * (pos.side === 'long' ? 1 : -1) <= 0);
  const checking = status?.trigger
    ? reached(status.trigger)
    : status?.all && pos?.guards?.some((g) => g.kind === 'stop' && g.state === 'armed' && reached(g.trigger));
  const checked = out.protected && status?.full,
    parted = out.protected && status?.all;
  const missing =
    ((opening(d) && filled) || (d.do === 'protect' && !coinStop) || d.do === 'flip') &&
    !checked &&
    !parted &&
    sealed.preview.effect !== 'closes';
  // A moved line or a cancelled order is on the chart already: the word stands long enough to read and leaves by itself.
  const plain = !failed && !missing && !out.parts && ['protect', 'change order', 'cancel', 'leverage', 'margin'].includes(d.do);
  if (missing && !between && asked && pos && status && (status.none || status.status.startsWith('Lost ')))
    return (
      <Bare
        pos={pos}
        stop={asked}
        close={close}
        filled={
          filled
            ? (d.do === 'ladder' ? placedWords(sealed, out) + '. Filled: ' : '') +
              units(out.filled) +
              ' ' +
              base(pos.market) +
              (out.price ? ' at ' + price(out.price) : '')
            : null
        }
      />
    );
  if (d.do === 'ladder') return <Laddered out={out} sealed={sealed} close={close} />;
  if (d.do === 'move orders') return <Moved out={out} close={close} />;
  if (d.do === 'leave') return <WalkedAway out={out} close={close} />;
  if (d.do === 'protect all')
    return <Guarded out={out} list={sealed.preview.guards ?? []} endOf={endOf} positions={positions} close={close} />;
  // What filled is open, and the stop that came with it isn't there: the next step is that stop, not a list of answers.
  const lost =
    d.do === 'cancel' && fresh
      ? brought?.flatMap((b) => {
          const mine = positions.value.find((r) => r.market === b.market),
            part = out.parts?.find((r) => r.market === b.market && r.state !== 'done'),
            cov = mine ? coverage(mine) : null;
          return part && mine && cov && (cov.none || cov.status.startsWith('Lost ')) ? [{ mine, stop: b.stop, words: part.words }] : [];
        })[0]
      : null;
  if (lost) return <Bare pos={lost.mine} stop={lost.stop} close={close} filled={lost.words} />;
  if (d.do === 'close all' && out.parts?.length)
    return (
      <Cleared
        draft={d}
        out={out}
        shut={sealed.preview.closes?.map((one) => one.market)}
        flat={!!flat}
        partial={!!d.share && cmp(d.share, '1') < 0}
        since={since}
        close={close}
      />
    );
  return (
    <div className="receipt" role="status">
      {plain && !coinStop && <Leaves close={close} />}
      {!failed && (!missing || reads) && <Icon name="check" size={22} />}
      <h2>{title}</h2>
      {d.do === 'flip' && market && p.trades && <Turned id={market} since={since} />}
      {filled && market && d.do !== 'flip' && (
        <p className="statement">
          {less && out.left ? (out.left.side === 'long' ? 'Sold ' : 'Bought back ') : ''}
          {units(out.filled)}
          {partial ? ' of ' + units(requested) : ''} {base(market)}
          {out.price ? ' at ' + price(out.price) : ''}
        </p>
      )}
      {!filled && !out.parts && !(coinStop && d.do === 'protect' && d.stop === 'none') && (
        <p>
          {out.took
            ? marginDone(d, val(listed)?.find((one) => one.id === market) ?? null, pos ?? undefined, out)!.words
            : dollars(d.do === 'cancel' ? sealed.words.replace(/^Cancel /, 'Cancelled: ') : sealed.words)}
        </p>
      )}
      {partial && (
        <p className="warn">
          {ended ? 'What filled is no longer open. The rest still waits.' : rest ? 'The rest is still open.' : 'Remainder unconfirmed.'}
        </p>
      )}
      {less && (
        <Rest
          b={base(market)}
          left={out.left}
          pos={pos}
          read={orders.is === 'known' && orders.at >= since}
          made={made}
          records={!!p.records}
          gone={closedSince(made.record, val(records) ?? null)}
          early={early && since > 0}
        />
      )}
      {!less && !coinStop && ((d.do === 'open' && sealed.preview.effect !== 'closes') || d.do === 'protect' || d.do === 'flip') && (
        <div className="facts">
          <Pair name={(over && !waiting) || nothing ? 'Position' : stopCap(receiptSide)}>
            {over && !waiting ? (
              'Closed since this order'
            ) : nothing ? (
              'None open'
            ) : waiting ? (
              d.stop === 'none' && !sealed.preview.cover?.taken ? (
                'Not requested'
              ) : waitingStop || (d.do === 'open' && d.when && rest) ? (
                'Awaiting fill'
              ) : early && !rest ? (
                'Checking…'
              ) : (
                'Unconfirmed'
              )
            ) : ended ? (
              'Awaiting fill'
            ) : (checked || parted) && checking ? (
              'Checking'
            ) : checked && pos ? (
              <>
                <span className="pos">{price(status.trigger)} · Active</span>
                <Trails stop={pos.stop} />
              </>
            ) : parted && pos ? (
              <span className="pos">{status.status} · Active</span>
            ) : reads ? (
              'Checking'
            ) : (
              <span className="warn">{status && !status.full ? status.status : 'Unconfirmed'}</span>
            )}
          </Pair>
          {!waiting && status?.uncovered && pos && (
            <p className="warn">
              {status.uncovered} {base(pos.market)} uncovered
            </p>
          )}
          {pos && d.do === 'open' && d.targets && severalOf(pos, 'target') === d.targets.length && (
            <Pair name="Take profits">
              <span className="pos">{d.targets.length} · Active</span>
            </Pair>
          )}
          {pos && d.do !== 'flip' && (
            <Pair name="Open position">
              {units(pos.size)} {base(pos.market)} {pos.side}
            </Pair>
          )}
          {pos && d.do === 'flip' && <Pair name="Entry">{price(pos.entry)}</Pair>}
          {pos?.room && <Pair name="To liquidation">{pct(pos.room, 1, false)}</Pair>}
          {missing && status && !covers && pos && !reads && pos.guardsRead === 'known' && (
            <button className="minor" onClick={() => popup({ edit: pos })}>
              {stopAction(false, pos.side)}
            </button>
          )}
        </div>
      )}
      {d.do === 'cancel' && out.parts ? (
        <div className="facts">
          {out.parts.map((r, i) => (
            <p key={i} className={r.state === 'done' ? '' : 'warn'}>
              {dollars(endOf(r)?.words ?? r.words)}
            </p>
          ))}
        </div>
      ) : d.do === 'open' && filled && !failed && out.parts ? (
        // All of it went, and what it came to stands above. Said once more it would only read like a second question.
        <details>
          <summary>Order details</summary>
          <div className="facts">
            {out.parts.map((r, i) => (
              <p key={i}>{dollars(r.words)}</p>
            ))}
          </div>
        </details>
      ) : (
        (d.do !== 'flip' || failed) &&
        out.parts?.map((r, i) => (
          <div key={i} className="facts">
            <Pair name={called(r.market)}>
              <span className={r.state === 'done' ? 'pos' : 'warn'}>{r.state}</span>
            </Pair>
            <p>{dollars(r.words)}</p>
          </div>
        ))
      )}
      {market && d.do === 'close' && filled && !partial && d.share === '1' && p.trades && <TradeResult id={market} since={since} />}
      <div className="confirmFoot">
        {market && market !== shown ? (
          <button
            className="minor"
            onClick={() => {
              close();
              go('desk', market);
            }}
          >
            Show {base(market)}
          </button>
        ) : (
          <span />
        )}
        <button className="primary" autoFocus onClick={close}>
          Done <kbd>{ENTER}</kbd>
        </button>
      </div>
    </div>
  );
}
/** How much of what is still open one of its exits ends. */
function ends(pos: Position, kind: 'stop' | 'target'): ReactNode {
  const { status, full, all, trigger, none, unsure } = coverage(pos, kind);
  if (UNREAD.test(status)) return 'Checking';
  if (kind === 'stop' ? Boolean(none) : status === 'No take profit') return <span className={kind === 'stop' ? 'warn' : ''}>None</span>;
  if (unsure)
    return (
      <span className="warn">
        {trigger ? price(trigger) + ', ' : ''}
        {unsure === 'server' ? 'on our server' : 'may not hold'}
      </span>
    );
  if (full && trigger) return <span className="pos">{price(trigger)}, all of it</span>;
  if (all) return <span className="pos">{status}, all of it</span>;
  const part = /^Partial · (\S+)/.exec(status)?.[1];
  return <span className="warn">{part ? `${trigger ? price(trigger) + ', ' : ''}${units(part)} of ${units(pos.size)}` : status}</span>;
}
/** After a part of a trade was closed: what that part made, what is still open, and what each exit still ends of it. Nothing from before the order. */
function Rest({
  b,
  left,
  pos,
  read,
  made,
  records,
  gone,
  early,
}: {
  b: string;
  left: Extract<Outcome, { result: 'accepted' }>['left'];
  pos: Position | null | undefined;
  /** The orders were read after it. */ read: boolean;
  made: Made;
  records: boolean;
  /** The exchange lists the order that closed what was left. */ gone: boolean;
  /** The answer has only just come, and what it says is left is the newest there is. */ early: boolean;
}) {
  const same = pos && left && pos.side === left.side && cmp(pos.size, left.size) === 0,
    // One that began after this fill is another trade, also with exactly this size.
    another = !!pos?.openedAt && !!made.record && pos.openedAt > made.record.at,
    now = same && !another && !gone ? pos : null,
    /** It was seen as it was left. From then on a list without it makes the amount one of the past, and never proves a close. */ [
      seen,
      sees,
    ] = useState(false);
  if (now && !seen) sees(true);
  const stands = now || (early && !seen && !another && !gone);
  return (
    <div className="facts">
      {records && (made.reads || (made.record && closes(made.record))) ? (
        <Pair name={countsWords(made)}>
          {made.amount ? <span className={tone(made.amount)}>{cash(made.amount, true)}</span> : made.reads ? 'Checking' : 'Not known'}
        </Pair>
      ) : null}
      {(left || !gone) && (
        <Pair name={!left ? 'Still open' : stands ? 'Still ' + left.side : 'Open after fill'}>
          {left ? units(left.size) + ' ' + b : 'Checking'}
        </Pair>
      )}
      {gone ? (
        <Pair name="Position">Closed since this order</Pair>
      ) : (
        <>
          <Pair name={stopCap(left?.side ?? now?.side)}>{now && read ? ends(now, 'stop') : 'Checking'}</Pair>
          <Pair name="Take profit">{now && read ? ends(now, 'target') : 'Checking'}</Pair>
        </>
      )}
      {now?.room && <Pair name="To liquidation">{pct(now.room, 1, false)}</Pair>}
    </div>
  );
}
/** So long an Enter can still be meant for the "Done" that was there a moment ago. */
const MEANT_MS = 1500;
/** Behind a receipt that left by itself stands the ticket, and there Enter opens the review of a new order. Any other key or a press says that somebody goes on. */
function enterRests() {
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'Enter') return ends();
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const ends = () => {
    clearTimeout(t);
    window.removeEventListener('keydown', key, true);
    window.removeEventListener('pointerdown', ends, true);
  };
  const t = setTimeout(ends, MEANT_MS);
  window.addEventListener('keydown', key, true);
  window.addEventListener('pointerdown', ends, true);
}
function Leaves({ close }: { close: () => void }) {
  const go = useRef(close);
  go.current = close;
  useEffect(() => {
    const t = setTimeout(() => {
      go.current();
      enterRests();
    }, 1800);
    return () => clearTimeout(t);
  }, []);
  return null;
}
/** Where the engine keeps no such list. One answer for good: a new one at every look would draw the page without end. */
const NOTHING = { is: 'known', value: [], at: 0 } as const,
  none = { read: () => NOTHING, watch: () => () => {} };
const NOCOINS: NonNullable<Plug['owned']> = none;
const NORECORDS: NonNullable<Plug['records']> = none;
const NOTRADES: NonNullable<Plug['trades']> = none;
/** Out of everything: what it all earned, then each market by itself. */
function Cleared({
  draft,
  out,
  shut,
  flat,
  partial,
  since,
  close,
}: {
  draft: Draft;
  out: Extract<Outcome, { result: 'accepted' }>;
  /** The markets where a trade was to close. In the others of this press only orders were cancelled. */ shut:
    readonly string[] | undefined;
  flat: boolean;
  partial: boolean;
  since: number;
  close: () => void;
}) {
  const p = usePlug(),
    { popup, review } = useShell(),
    read = useFeed(p.positions),
    positions = val(read),
    orders = val(useFeed(p.orders)) ?? null,
    waiting = waitingAfter(p, draft, out, orders, positions ?? null, val(useFeed(p.markets)) ?? null).left,
    trades = val(useFeed(p.trades ?? NOTRADES)),
    told = val(useFeed(toldOf(p)));
  // A close without an answer hears its end here too, each for itself: the exchange is asked until it knows.
  const endOf = (r: Part) => (r.state === 'unanswered' ? answerTo(r.press, told) : undefined);
  useHeard(
    p,
    out.parts!.flatMap((r) => endOf(r) ?? []),
  );
  const parts = out.parts!.map((r) => {
    const end = endOf(r);
    if (!end) return r;
    const gone = end.reached && read.is === 'known' && read.at > end.at && !read.value.some((x) => x.market === r.market),
      trade = gone ? trades?.find((t) => t.market === r.market && t.closedAt >= since) : null;
    // Its result takes the place of the engine's words only where the orders are read: until then those words alone say what still waits.
    return trade && orders
      ? { ...r, state: 'done' as const, words: base(r.market) + ' ' + trade.side, result: trade.result }
      : { ...r, words: end.words, ended: true, gone };
  });
  const open = parts.filter((r) => r.state !== 'done'),
    closes = parts.filter((r) => !shut || shut.includes(r.market)),
    only = closes.length < parts.length,
    earned = out.earned ?? (closes.length && closes.every((r) => r.result != null) ? add(...closes.map((r) => r.result!)) : null),
    ended = trades?.filter((t) => t.closedAt >= since && closes.some((r) => r.market === t.market)),
    // Only where the trades behind it are read, one for each close, and come to the sum that stands above.
    paid =
      !partial && !open.length && earned != null && ended?.length === closes.length && cmp(add(...ended.map((t) => t.result)), earned) === 0
        ? ended
        : null;
  return (
    <div className="receipt cleared" role={open.length ? 'alert' : 'status'}>
      {earned != null && (
        <>
          <h2 className={'earned ' + tone(earned)}>{cash(earned, true)}</h2>
          <small>Net PnL · After fees and funding</small>
        </>
      )}
      <p className={open.length ? 'warn' : ''}>
        {open.length
          ? open.length + (only ? '' : open.length === 1 ? ' close' : ' closes') + ' to check'
          : flat && !partial
            ? 'No open positions or orders'
            : closes.length +
              (closes.length === 1
                ? partial
                  ? ' position reduced'
                  : ' position closed'
                : partial
                  ? ' positions reduced'
                  : ' positions closed')}
      </p>
      <div className="facts">
        {[...open, ...parts.filter((r) => r.state === 'done')].map((r, i) => {
          const pos = positions?.find((x) => x.market === r.market);
          return r.state === 'done' ? (
            <Pair
              key={r.market + i}
              name={(r.result != null && r.words.endsWith(' closed') ? 'Last close · ' : '') + r.words.replace(/ closed$/, '')}
            >
              {r.result != null ? (
                <b className={tone(r.result)}>{cash(r.result, true)}</b>
              ) : !closes.includes(r) ? (
                'Done'
              ) : partial ? (
                'Reduced'
              ) : (
                'Closed'
              )}
            </Pair>
          ) : (
            <div key={r.market + i}>
              <Pair name={<b>{base(r.market)}</b>}>
                {pos ? (
                  <button className="minor" onClick={() => popup({ edit: pos })}>
                    Show position
                  </button>
                ) : (
                  <span className="warn">
                    {r.state === 'refused' ? 'Check position' : 'gone' in r && r.gone ? 'Closed' : 'Unconfirmed'}
                  </span>
                )}
              </Pair>
              <p className="warn">{dollars(r.words)}</p>
            </div>
          );
        })}
      </div>
      {waiting && <p className="warn">{waiting.words}</p>}
      {paid && <PayMyself of={paid} as="receipt" />}
      <div className="confirmFoot">
        {waiting ? (
          <button
            className="minor"
            onClick={() => {
              close();
              setTimeout(() => review(waiting.cancel));
            }}
          >
            {waiting.name}
          </button>
        ) : (
          <span />
        )}
        <button className="primary" autoFocus onClick={close}>
          Done <kbd>{ENTER}</kbd>
        </button>
      </div>
    </div>
  );
}
/** The most important moment of the desk: the trade is there and its stop isn't. */
function Bare({ pos, stop, filled, close }: { pos: Position; stop: string; filled: string | null; close: () => void }) {
  const p = usePlug(),
    { review } = useShell(),
    bare = memory(p).bare,
    again: Draft = { do: 'protect', market: pos.market, stop, target: 'keep' };
  useEffect(() => {
    bare.set({ market: pos.market, stop });
  }, [bare, pos.market, stop]);
  // A move that goes well past where the stop would have stood: before that, the two say the same.
  const run = pos.mark ? Math.abs(+stop / toPixel(pos.mark) - 1) * 2 : 0,
    by = [10, 20, 30, 50].find((x) => x / 100 >= run) ?? 50;
  const far = pos.mark && mul(pos.mark, pos.side === 'long' ? '0.' + (100 - by) : '1.' + by, 'half-up'),
    there = p.preview(again).ifStop;
  const then = far ? p.whatIf({ [pos.market]: far }) : null,
    without = then?.positions.find((x) => x.market === pos.market);
  return (
    <div className="receipt" role="alert">
      <h2 className="warn">
        Your {base(pos.market)} has no {stopNoun(pos.side)}
      </h2>
      {filled && <p className="statement">{dollars(filled)}</p>}
      <div className="facts">
        <Pair name="Open position">
          {units(pos.size)} {base(pos.market)} {pos.side}
        </Pair>
        {there && (
          <Pair name={'If filled at ' + price(stop)}>
            <span className={tone(there)}>{makes(there)}</span>
          </Pair>
        )}
        {without && (
          <Pair name={'Without · ' + base(pos.market) + (pos.side === 'long' ? ' −' : ' +') + by + '%'}>
            <span className={tone(ifClosed(without))}>
              {without.ends === 'liquidation' ? 'Liquidated · ' : then?.unsure ? 'Liquidation can’t be ruled out · ' : ''}
              {makes(ifClosed(without))}
            </span>
          </Pair>
        )}
        {pos.liquidation && <Pair name="Liquidation">{price(pos.liquidation)}</Pair>}
      </div>
      <div className="confirmFoot">
        <button
          className="minor"
          onClick={() => {
            bare.set(null);
            close();
          }}
        >
          Keep open
        </button>
        <button
          className="primary"
          autoFocus
          onClick={() => {
            close();
            setTimeout(() => review(again));
          }}
        >
          {stopAction(false, pos.side)} {price(stop)} again <kbd>{ENTER}</kbd>
        </button>
      </div>
    </div>
  );
}
/** The half of a reversal that is over. */
function Turned({ id, since }: { id: string; since: number }) {
  const trade = val(useFeed(usePlug().trades!))?.find((r) => r.market === id && r.closedAt >= since);
  return trade ? (
    <p className="statement">
      {trade.side === 'long' ? 'Long' : 'Short'} closed <span className={tone(trade.result)}>{cash(trade.result, true)}</span>
    </p>
  ) : null;
}
function TradeResult({ id, since }: { id: string; since: number }) {
  const trades = useFeed(usePlug().trades!);
  const trade = val(trades)?.find((r) => r.market === id && r.closedAt >= since);
  return trade ? <TradeReceipt trade={trade} /> : null;
}
/** Nothing left, and nobody said no to the order itself. The same one can be reviewed again. */
const LATE: ReadonlySet<string> = new Set([
  'next.too_slow',
  'next.review_old',
  'next.price_moved',
  'next.account_changed',
  'next.account_unread',
  'next.turn_passed',
  'next.busy',
  'next.not_loaded',
  'next.broke_part_way',
]);
/** So long after a review was read again in its place, a press still means the one before it: that is what was read. */
const READ_MS = 400;
/** Slower than this, and the desk says so. */
const SLOW = 3000;
/** Where something just couldn't be read, the same order is reviewed again after this long. */
const SOON = 1200;
/** Nobody is signed in: what this trade comes to, and the way to an account. */
function Looks({ draft }: { draft: Draft }) {
  const p = usePlug(),
    id = 'market' in draft ? (draft.market ?? '') : '',
    m = useMarket(id),
    quote = val(useFeed(useMemo<Live<Quote>>(() => (id ? p.quote(id) : NOT_YET), [p, id]))),
    about = aboutSize(draft, m, quote);
  return (
    <GuestDoor
      says={
        about && m && draft.do === 'open'
          ? `About ${units(about.size)} ${m.base}. If the price ${draft.side === 'long' ? 'falls' : 'rises'} to your stop at ${price(about.stop, m)}, that loses about ${cash(about.risk)}, before fees. Sign in to check it and send it.`
          : 'Sign in to check it and send it. Prices and charts here are live.'
      }
    />
  );
}
/** No review yet. What the person can allow right here is the button, and then the same order is reviewed again: nothing is typed twice. */
function NotYet({ draft, why, close, again }: { draft: Draft; why: Refused; close: () => void; again: () => void }) {
  const shifts = useShifts(usePlug(), draft);
  const [asking, ask] = useState(false),
    { next } = why,
    { ref, ...permit } = useMeant(
      next?.words ?? '',
      asking,
      () => {
        if (!next) return;
        ask(true);
        void next.start().finally(again);
      },
      true,
    );
  // The checking message held focus until it disappeared. Leave Dismiss alone if the person tabbed there.
  const permission = useCallback(
    (button: HTMLButtonElement | null) => {
      if (button && document.activeElement === document.body) button.focus({ preventScroll: true });
      return ref(button);
    },
    [ref],
  );
  return (
    <>
      <p className="statement" role="alert">
        {dollars(why.again ? triesAgain(why.words, notYet(draft, shifts(null)) ?? undefined) : why.words)}
      </p>
      {why.again ? (
        <button className="primary" onClick={again}>
          Try again now
        </button>
      ) : next ? (
        <button key={next.words} type="button" className="primary" disabled={asking} ref={permission} {...permit}>
          {asking ? (next.waits ?? 'Waiting for your wallet') : next.words}
        </button>
      ) : (
        <button className="primary" onClick={close}>
          Go back
        </button>
      )}
    </>
  );
}
/** Until there is a review to see. */
function Checking({ hold }: { hold?: RowHold | undefined }) {
  const online = useOnline(),
    [since] = useState(Date.now),
    slow = useNow(500) - since > SLOW,
    [holding, set] = useState(!!hold && !hold.signal.aborted);
  useEffect(() => {
    if (!hold) return;
    const letGo = () => set(false);
    hold.signal.addEventListener('abort', letGo);
    return () => hold.signal.removeEventListener('abort', letGo);
  }, [hold]);
  return (
    <div className="pending" style={{ textAlign: 'center' }} data-start tabIndex={-1} role="status">
      {!online
        ? 'Offline. Looking for a connection…'
        : holding
          ? slow
            ? 'This takes longer than usual. Keep holding and it closes, or let go to see the review first.'
            : 'Checking the order… Keep holding.'
          : slow
            ? 'This takes longer than usual. Still checking the order…'
            : 'Checking the order…'}
    </div>
  );
}
export function Review({
  draft,
  close,
  sends,
  accepted,
  refused: declined,
  hold,
}: {
  hold?: RowHold;
  draft: Draft;
  close: () => void;
  /** Said before anything of that press leaves. `press`: the name its hold goes by (`Hold.review`). */
  sends?: ((press: string) => void) | undefined;
  accepted: (draft: Draft, press: string) => void;
  /** Nothing of it went out. */
  refused?: ((draft: Draft, press: string) => void) | undefined;
}) {
  const [options] = useTicketOptions();
  const p = usePlug(),
    { tell, popup } = useShell(),
    lock = useRef(false),
    quit = useRef<AbortController>(null),
    sentAt = useRef(0),
    scope = useFeed(p.noticeScope ?? NOT_YET),
    sentFor = useRef<string | null>(null),
    sentBy = useRef<Plug>(null),
    heldSide = useRef<Side | undefined>(undefined);
  const [left, leaves] = useState(false),
    [asked, ask] = useState(false);
  const [sealed, setSealed] = useState<Reviewed | Refused | null>(null),
    [busy, setBusy] = useState(false),
    [out, result] = useState<Outcome | null>(null);
  const visits = useVisits(),
    changed = useReviewChanged(p, busy || !!out),
    anotherAccount =
      changed || (sentFor.current !== null && scope.is === 'known' && scope.value !== null && sentFor.current !== scope.value),
    accountUnread = sentFor.current !== null && (scope.is !== 'known' || scope.value === null),
    dismiss = changed && !busy && !out;
  useEffect(() => {
    if (dismiss) close();
  }, [dismiss, close]);
  // Whoever asks for the search types next. While this window stayed, their first space pressed Confirm. What is on its way stays.
  const search = useEffectEvent((e: KeyboardEvent) => {
    if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'k' || e.repeat || busy || out?.result === 'unanswered') return;
    e.preventDefault();
    popup('search');
  });
  useEffect(() => {
    const on = (e: KeyboardEvent) => search(e);
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
  const [seen] = useState(seenLines),
    [revision, revise] = useState(0),
    /** Counts the orders that were asked for in the place of this one: each is a page of its own. */ [other, others] = useState(0),
    /** Counts what was asked for anew after an answer: nothing of before is compared with it. */ [turn, anew] = useState(0);
  /** How long the last review took, and the one that stood here before it was read again. */
  const lasted = useRef(0),
    was = useRef<{ is: Reviewed; until: number } | null>(null);
  const sizeMoved = useResized(
    sealed && !('refused' in sealed) ? sealed : null,
    'market' in draft && draft.market ? base(draft.market) : '',
    turn,
  );
  const activeDraft = sealed && !('refused' in sealed) ? sealed.draft : draft;
  const quoteMarket = 'market' in activeDraft ? activeDraft.market : null;
  const quoteSource = useMemo<Live<Quote>>(() => (quoteMarket ? p.quote(quoteMarket) : NOT_YET), [p, quoteMarket]);
  useFeed(quoteSource);
  const first = asMeant(draft);
  const meant = useRef({ draft, is: first }),
    [turning, turns] = useState(false),
    [no, refuse] = useState<string | null>(null),
    wish = useRef(0),
    offered = useRef(false);
  if (meant.current.draft !== draft) meant.current = { draft, is: first };
  // The stops that came with what is cancelled, each with its market, as they stood when somebody looked. An exchange lists them on their own.
  const [brought] = useState(() => {
    if (draft.do !== 'cancel') return [];
    const all = val(p.orders.read()) ?? [],
      goes = (id: string) => draft.orders === 'all' || draft.orders.includes(id);
    return all.flatMap((o) => {
      const stop = o.role === 'stop' && o.waitsFor && goes(o.waitsFor) ? o.trigger : o.role === 'entry' && goes(o.id) ? o.stop : null;
      return stop ? [{ market: o.market, stop }] : [];
    });
  });
  /** The same order with another stop. The review that stands stays until the new one is here, can't be sent meanwhile, and stays when the answer is no. */
  function instead(change: Exits) {
    const now = meant.current.is;
    if (!opening(now) || lock.current || out) return;
    // The size that was read, in coins: dollars, a share or a risk would each become another one at the next look.
    const read = sealed && !('refused' in sealed) ? sealed.preview : null;
    const next: Draft = { ...now, ...(now.do === 'open' && read?.size ? { size: { in: 'base', amount: read.size } } : {}), ...change };
    if (change.stop && change.stop !== 'none') delete next.cover;
    if (next.do === 'ladder' && read) {
      const step = val(p.markets.read())?.find((one) => one.id === next.market)?.sizeStep ?? '0';
      const size = sizeRead(next, read, step, (size) => p.preview({ ...next, size }).rungs);
      if (!size) return refuse('The sizes of these orders can’t be kept right now. Try again in a moment.');
      next.size = size;
    }
    if (change.stop && change.stop !== 'none') offered.current = true;
    to(next);
  }
  /** What somebody takes out of a review, or puts back, is read again as a whole before it can be confirmed. */
  function to(next: Draft) {
    if (lock.current || out) return;
    const n = ++wish.current;
    turns(true);
    refuse(null);
    const answer = (v: Reviewed | Refused) => {
      if (n !== wish.current || meant.current.draft !== draft) return;
      turns(false);
      if ('refused' in v) refuse(v.words);
      else {
        meant.current.is = next;
        was.current = null;
        others((i) => i + 1);
        setSealed(v);
      }
    };
    void p.review(next, 'lasts').then(answer, () => answer({ refused: 'offline', words: 'Check your connection and review again.' }));
  }
  useEffect(() => {
    // A room that comes back runs this again. What went out isn't asked about twice: its receipt stands as it was.
    if (dismiss || lock.current) return;
    let alive = true;
    const from = Date.now();
    was.current = null;
    const pending = revision === 0 ? openReview(p, meant.current.is, 'lasts') : p.review(meant.current.is, 'lasts');
    void pending.then(
      (v) => {
        lasted.current = Date.now() - from;
        if (alive) setSealed(v);
      },
      () => {
        if (alive) setSealed({ refused: 'offline', words: 'Check your connection and review again.', again: true });
      },
    );
    return () => {
      alive = false;
    };
  }, [draft, p, revision, dismiss]);
  // Before its time is over it is read again in its place: the figures change, the page and its button stay. Where that has no answer it is asked once
  // more, and only somebody who says no takes the review away.
  const stands = sealed && !('refused' in sealed) && !busy && !out && !turning && !dismiss ? sealed : null;
  useEffect(() => {
    if (!stands) return;
    let on = true,
      t: ReturnType<typeof setTimeout> | undefined;
    // A timer may renew a price, but must never turn cancelling a waiting exit into removing live protection.
    const waiting = stands.preview.waitingExits;
    const retire = () => {
      if (!on || lock.current) return;
      on = false;
      was.current = null;
      setSealed({
        refused: 'next.account_changed',
        words: 'The order changed. Its exit may now cover an open position. Nothing was sent. Review it again.',
      });
    };
    const check = () => {
      const now = p.orders.read();
      if (now.is === 'known' && now.value.some((order) => !order.waitsFor && waiting?.includes(order.id))) retire();
    };
    const unwatch = waiting?.length ? p.orders.watch(check) : undefined;
    if (unwatch) check();
    const soon = () => {
      if (on) t = setTimeout(reread, SOON);
    };
    const reread = () => {
      const from = Date.now();
      void p.review(meant.current.is, 'lasts').then((v) => {
        if (!on || lock.current) return;
        if ('refused' in v && v.again) return soon();
        if (!('refused' in v) && waiting?.some((id) => !v.preview.waitingExits?.includes(id))) return retire();
        lasted.current = Date.now() - from;
        if (!('refused' in v)) was.current = { is: stands, until: Math.min(stands.until, Date.now() + READ_MS) };
        setSealed(v);
      }, soon);
    };
    const stop = renew(stands.until, reread, undefined, soonEnough(lasted.current));
    return () => {
      on = false;
      unwatch?.();
      stop();
      clearTimeout(t);
    };
  }, [stands, p]);
  // Something couldn't be read and nobody said no, or a close has no answer yet: it is asked again by itself, and what it said stays until then.
  useEffect(() => {
    if (dismiss || !sealed || !('refused' in sealed) || !(sealed.again || sealed.refused === 'next.held')) return;
    const t = setTimeout(() => revise((i) => i + 1), SOON);
    return () => clearTimeout(t);
  }, [sealed, dismiss]);
  const keep = useStored<Kept | null>('receipt', null)[1];
  // Only a new answer is kept, with the review it answers.
  const file = useEffectEvent(() => {
    if (!anotherAccount && !accountUnread && out && sealed && !('refused' in sealed) && isTrade(sealed.draft, out))
      keep({ at: sentAt.current, out, sealed });
  });
  useEffect(() => file(), [out]);
  function refresh() {
    wish.current++;
    turns(false);
    refuse(null);
    setSealed(null);
    revise((i) => i + 1);
  }
  function again() {
    lock.current = false;
    result(null);
    anew((i) => i + 1);
    refresh();
  }
  async function send(onStart: () => void) {
    if (!sealed || 'refused' in sealed || lock.current || out || turning) return;
    const read = was.current && Date.now() < was.current.until ? was.current.is : sealed;
    // The page stood still and this button still looked good. Whoever pressed it hears that nothing went out.
    if (Date.now() >= goodUntil(read)) {
      refresh();
      refuse('Not sent: this review was too old. Check it again.');
      return;
    }
    const d = read.draft;
    if (opening(d) || d.do === 'flip') {
      const q = (quoteMarket === d.market ? quoteSource : p.quote(d.market)).read();
      const why = !navigator.onLine
        ? 'you were offline'
        : q.is !== 'known' || Date.now() - q.at > 15000
          ? 'the price had stopped updating'
          : val(p.account.read()) == null
            ? 'your account couldn’t be read'
            : null;
      if (why) {
        refresh();
        // The new review looks like the old one. Without this line the press seems to have sent the order.
        refuse(`Not sent: ${why}. Check it again.`);
        return;
      }
    }
    // Two clicks can arrive before React disables the button. Only the first starts the press.
    lock.current = true;
    onStart();
    setSealed(read);
    refuse(null);
    sentAt.current = Date.now();
    sentFor.current = val(scope) ?? null;
    sentBy.current = p;
    heldSide.current = 'market' in d ? val(p.positions.read())?.find((r) => r.market === d.market)?.side : undefined;
    setBusy(true);
    leaves(false);
    ask(false);
    quit.current = new AbortController();
    sends?.(read.id);
    try {
      const answer = await p.send(read, { stop: quit.current.signal, left: () => leaves(true) });
      if (answer.result === 'refused' && answer.code === 'next.stopped') {
        declined?.(d, read.id);
        close();
        tell(answer.words, true);
        return;
      }
      result(answer);
      if (options.sounds && answer.result === 'refused') chime('refused');
      if (answer.result === 'accepted') accepted(d, read.id);
      else if (answer.result === 'refused') declined?.(d, read.id);
    } catch {
      result({ result: 'unanswered', words: 'Order unconfirmed. Don’t send it again. Check Positions and Open orders.' });
    } finally {
      setBusy(false);
    }
  }
  // Escape while it is on its way. Whether it could still be stopped only the engine knows: its answer says so.
  function stop() {
    ask(true);
    quit.current?.abort();
  }
  function says(now: number) {
    const s = Math.floor((now - sentAt.current) / 1000),
      after = s * 1000 >= SLOW ? ' · ' + s + 's' : '';
    if (left)
      return (asked ? 'Already on its way, so it can’t be stopped. The answer comes here' : 'Sent. Waiting for the exchange') + after;
    if (asked) return 'Stopping…';
    return (after ? 'This takes longer than usual. Nothing is sent yet, Esc stops it' : 'Checking once more…') + after;
  }
  // No answer isn't the end: the market is held until the exchange knows. Then the same order is asked for once more, which never sends
  // it twice, and this window turns into its receipt.
  const holds = useFeed(p.holds),
    held = holds.is === 'known' ? holds.value.some((h) => h.since >= sentAt.current - 2000) : null,
    waited = useRef(false);
  // `accepted` is new at every draw and must never ask again by itself.
  const took = useEffectEvent((draft: Draft, press: string) => accepted(draft, press)),
    tookNo = useEffectEvent((draft: Draft, press: string) => declined?.(draft, press));
  useEffect(() => {
    // Only whoever sent it knows this press: anybody else would say that nothing was sent.
    if (out?.result !== 'unanswered' || !sealed || 'refused' in sealed || p !== sentBy.current) return;
    if (held) {
      waited.current = true;
      return;
    }
    if (held === null || !waited.current) return;
    waited.current = false;
    let alive = true;
    // oxlint-disable-next-line garden/no-unheard-send -- the window says "Unconfirmed" already, and without an answer that stays true
    void p.send(sealed).then(
      (answer) => {
        if (!alive) return;
        result(answer);
        if (answer.result === 'accepted') took(sealed.draft, sealed.id);
        else if (answer.result === 'refused') tookNo(sealed.draft, sealed.id);
      },
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [out, held, sealed, p]);
  const listed = val(useFeed(p.markets));
  const told = val(useFeed(toldOf(p))),
    // Only by the names of this press, and only on the account that sent it. An answer for the same market, even of the same moment, is another press's.
    late = out?.result === 'unanswered' && !anotherAccount && !accountUnread ? answersTo(out.presses, told) : undefined;
  // What did reach the exchange can be a step before the order, so this never says that the order went through: the words below do.
  const shifts = useShifts(p, draft);
  const ready = sealed && !('refused' in sealed) ? sealed : null,
    goes = ready ? whatGoes(ready.draft, ready.preview) : draft,
    title = late
      ? late.some((one) => one.reached)
        ? 'Exchange answered'
        : // It may simply never have arrived, and then nobody declined it.
          'Didn’t go through'
      : out
        ? out.result === 'accepted'
          ? 'Receipt'
          : out.result === 'refused'
            ? LATE.has(out.code)
              ? 'Not sent'
              : 'Declined'
            : 'Unconfirmed'
        : 'Review · ' + headline(goes, listed, shifts(ready)) + sortOf(goes, listed);
  if (dismiss) return null;
  /** There is nothing left to decide or to find out. */
  const final = late
    ? late.every((one) => one.reached) && !(out?.result === 'unanswered' && out.atOnce)
    : out?.result === 'accepted' && (out.parts ?? []).every((x) => x.state === 'done');
  return (
    <Window title={title} kind="review" busy={busy} beside={final} stop={stop} close={close}>
      {p.mode === 'watching' && <small>View only</small>}
      {!sealed ? (
        <Checking hold={revision === 0 ? hold : undefined} />
      ) : 'refused' in sealed ? (
        visits && sealed.refused === 'next.no_wallet' ? (
          <Looks draft={draft} />
        ) : isNotLoaded(sealed.refused) ? (
          <LoadsAgain draft={draft} />
        ) : (
          <NotYet draft={draft} why={sealed} close={close} again={refresh} />
        )
      ) : late ? (
        <Late told={late} atOnce={out?.result === 'unanswered' ? out.atOnce : undefined} draft={sealed.draft} close={close} />
      ) : anotherAccount && out?.result === 'unanswered' ? (
        <OtherAccount unanswered close={close} />
      ) : anotherAccount && out?.result === 'accepted' && (sealed.draft.do === 'open' || sealed.draft.do === 'close all') ? (
        <OtherAccount close={close} />
      ) : out ? (
        <Receipt
          accountUnread={
            (sealed.draft.do === 'open' && accountUnread) || (sealed.draft.do === 'close' && (anotherAccount || accountUnread))
          }
          brought={brought}
          since={sentAt.current}
          beforeSide={heldSide.current}
          out={out}
          sealed={sealed}
          close={close}
          again={again}
        />
      ) : (
        <Confirm
          hold={revision === 0 ? hold : undefined}
          key={`${revision}.${other}`}
          tab={!offered.current}
          asked={draft}
          seen={seen}
          to={to}
          instead={instead}
          turning={turning}
          no={no}
          sealed={sealed}
          resized={sizeMoved}
          send={send}
          busy={busy}
          says={says}
        />
      )}
    </Window>
  );
}
function OtherAccount({ unanswered = false, close }: { unanswered?: boolean; close: () => void }) {
  return (
    <div className="receipt" role="status">
      <p>
        {unanswered
          ? 'This was sent from your other account and has no response yet. Don’t send it again. Switch back to that account to see what became of it.'
          : 'Switch back to the account that placed this order to see its receipt.'}
      </p>
      <button className="primary" onClick={close}>
        Done
      </button>
    </div>
  );
}
/** A file of the app didn't come, so the order stayed here. */
function LoadsAgain({ draft }: { draft: Draft }) {
  const { words, label, busy, press } = useGoingOn(usePlug(), draft);
  return (
    <div className="receipt" role="alert">
      <p className="statement">{words}</p>
      <button className="primary" disabled={busy} onClick={press}>
        {label}
      </button>
    </div>
  );
}
/** The same without its review: after one press without a review, and once the page has loaded again. */
export function GoOn({ goOn: draft, back, close }: { goOn: Draft; back: boolean; close: () => void }) {
  const { review } = useShell();
  return (
    <Window title="Not sent" kind="review" close={close}>
      {back ? (
        <div className="receipt" role="status">
          <p className="statement">{AGAIN.words}</p>
          <button
            className="primary"
            onClick={() => {
              close();
              review(draft);
            }}
          >
            Review again
          </button>
        </div>
      ) : (
        <LoadsAgain draft={draft} />
      )}
    </Window>
  );
}
/** The receipt of before the reload, as it stood. */
export function PastReceipt({ kept, close }: { kept: Kept; close: () => void }) {
  const scope = useAccountScope();
  const [openedFor] = useState(scope);
  const { draft, id } = kept.sealed;
  const key = JSON.stringify([id, 'market' in draft && draft.market, kept.out.orders]);
  if (scope !== openedFor)
    return (
      <Window title="Receipt" kind="review" close={close}>
        <OtherAccount close={close} />
      </Window>
    );
  return (
    <Window title="Receipt" kind="review" close={close}>
      <small>
        {day(kept.at) === day(Date.now()) ? '' : day(kept.at) + ' '}
        {clock(kept.at)}
      </small>
      <Receipt key={key} since={0} out={kept.out} sealed={kept.sealed} close={close} />
    </Window>
  );
}
/** An Enter that came before the figures: it opens the review of exactly that amount as soon as they stand, and a refusal ends it. */
function Early({ answer, open, forget }: { answer: 'stands' | 'refused' | null; open: () => void; forget: () => void }) {
  const end = useEffectEvent(() => (answer === 'stands' ? open() : forget()));
  useEffect(() => {
    if (answer) end();
  }, [answer]);
  return null;
}
export function EditMargin({ r }: { r: Position }) {
  const p = usePlug(),
    { review } = useShell(),
    m = useMarket(r.market),
    positions = useFeed(p.positions),
    current = currentPosition(positions, r.market);
  const [change, setChange] = useState<'add' | 'take'>('add'),
    [amount, write] = useState(''),
    [max, follow] = useState(false),
    /** The change and amount that an Enter asked for while its figures were still on their way. */
    [early, press] = useState<string | null>(null);
  const setAmount = (value: string, useMax = false) => {
    follow(useMax);
    write(value);
  };
  useFeed(p.previewChanges ?? NOT_YET);
  const title = base(r.market) + ' · Margin';
  let unavailable: ReactNode;
  if (p.mode === 'watching') unavailable = 'View only';
  else if (positions.is !== 'known')
    unavailable = (
      <>
        Position · <State of={positions} />
      </>
    );
  else if (!current) unavailable = 'This position is closed.';
  else if (current.marginMode !== 'isolated') unavailable = 'This position now uses cross margin.';
  else if (current.side !== r.side || current.openedAt !== r.openedAt) unavailable = 'This position changed. Reopen it to edit margin.';
  if (unavailable)
    return (
      <Card typed title={title}>
        <p role="alert">{unavailable}</p>
      </Card>
    );

  const draft: Draft = { do: 'margin', market: r.market, change, amount, ...(max && change === 'take' ? { most: true } : {}) };
  // Ask for the limits immediately. The sample dollar is never a projection or a draft to review.
  const previewDraft = amount ? draft : { ...draft, amount: '1' },
    v = p.preview(previewDraft),
    own = v.ownMargin,
    after = valid(amount) && !v.problems.some((problem) => problem.weight === 'stops') ? own?.after : null,
    adding = change === 'add',
    shares = adding ? ['0.25'] : ['0.25', '0.5'],
    maxText = own && usd(noBetter(own.most));
  if (max && own && valid(own.most) && own.most !== amount) write(own.most);
  const asked = change + ' ' + amount,
    refused = v.problems.some((problem) => problem.weight === 'stops' && !problem.reading);
  const chip = (label: string, pick: string, title = cash(pick)) => (
    <button type="button" key={label} disabled={!valid(pick)} title={title} onClick={() => setAmount(pick, label === 'Max')}>
      {label}
    </button>
  );
  const quick = (label: string, value: string) => own && chip(label, noBetter(min(own.most, value)));
  return (
    <Card typed title={title}>
      <form
        className="marginEdit"
        // Even a decimal point that leaves the amount unchanged ends Max.
        onInput={() => follow(false)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.repeat && !after && !refused && amount && e.target instanceof HTMLInputElement) press(asked);
        }}
        onSubmit={(e) => {
          e.preventDefault();
          if (after) review(draft);
        }}
      >
        {early === asked && (
          <Early
            answer={after ? 'stands' : refused ? 'refused' : null}
            open={() => {
              press(null);
              review(draft);
            }}
            forget={() => press(null)}
          />
        )}
        <Tabs
          label="Margin change"
          kind="segment"
          items={['Add', 'Remove']}
          value={adding ? 'Add' : 'Remove'}
          onChange={(tab) => {
            const next = tab === 'Add' ? 'add' : 'take';
            if (next !== change) {
              setChange(next);
              setAmount('');
            }
          }}
        />
        <Field
          startHere
          label={adding ? 'Add margin' : 'Remove margin'}
          value={amount}
          // Field repeats the current value on focus.
          change={(value) => {
            if (value !== amount) setAmount(value);
          }}
          unit={own?.asset ?? 'USDC'}
          step="1"
        />
        {own && (
          <>
            <div className="chips">
              {adding && ['2', '10', '50'].map((value) => quick('$' + value, value))}
              {shares.map((share) => quick(pct(share, 0, false), mul(own.most, share, 'floor')))}
              {chip('Max', own.most, maxText)}
            </div>
            <Pair name={adding ? 'Max to add' : 'Max to remove'}>{maxText}</Pair>
          </>
        )}
        <div aria-live="polite">
          <Pair name="Margin">
            {cash(own?.before.margin)}
            {after && ' → ' + cash(after.margin)}
          </Pair>
          <Pair name="Available">
            {gets(own?.before.free)}
            {after && ' → ' + gets(after.free)}
          </Pair>
          <Pair name="Liquidation">
            {own?.safe ? 'None at size' : price(v.liquidation.before, m)}
            {after && ' → ' + (v.noLiquidationAfter ? 'None at size' : price(v.liquidation.after, m))}
          </Pair>
          {v.problems.map((problem, i) => (
            <p key={i} role={problem.weight === 'stops' ? 'alert' : 'status'}>
              {!amount &&
                own &&
                !problem.reading &&
                (problem.field === 'size' || problem.weight === 'warns') &&
                `For ${cash(previewDraft.amount)} · `}
              {problem.words}
            </p>
          ))}
        </div>
        <button type="submit" className="primary" disabled={!after}>
          Review margin
        </button>
      </form>
    </Card>
  );
}
/** Beside the price where it stands now: how far behind the price it goes on following. */
const Trails = ({ stop }: { stop: Pick<Guard, 'trail'> | null | undefined }) =>
  stop?.trail ? <small> follows by {trailShown(stop.trail, price)}</small> : null;
function EditPosition({ r, initialStop }: { r: Position; initialStop?: Dec }) {
  const m = useMarket(r.market),
    { review, popup } = useShell(),
    p = usePlug();
  const positions = useFeed(p.positions);
  const current = currentPosition(positions, r.market);
  const changedPosition =
    !!current &&
    (current.side !== r.side ||
      (r.openedAt !== null && current.openedAt !== null && current.openedAt !== r.openedAt) ||
      cmp(current.size, r.size) !== 0);
  const [lev, setLev] = useState(r.leverage),
    [mode, setMode] = useState(r.marginMode);
  const active = coverage(r),
    rest = coverAll(r),
    goal = coverage(r, 'target'),
    // As they stood when this window opened: only what the person changes here is sent.
    [standing] = useState(() => standingFields(standingAims(r.size, r.guards)));
  const [stop, setStop] = useState(initialStop ?? active.trigger ?? (active.none && m ? stopPrice(m, r.mark, r.side) : '')),
    [target, setTarget] = useState(goal.trigger ?? '');
  const targets = useTargets({
    offered: val(useFeed(p.manyTargets ?? ONE_TARGET)) === true,
    side: r.side,
    from: r.entry,
    step: (x) => m?.priceStep(x) ?? '1',
    first: standing,
    one: setTarget,
  });
  const trails = val(useFeed(p.trails ?? NO_TRAILS)) === true,
    // It moves with the price while this window is open.
    standsNow = coverage(current ?? r),
    follows = useTrail({
      offered: trails,
      side: r.side,
      stop: active.full ? r.stop : null,
      stands: (sameTrail(current?.stop?.trail, r.stop?.trail) && standsNow.full && standsNow.trigger) || active.trigger,
      mark: (current ?? r).mark,
      step: (x) => m?.priceStep(x) ?? '1',
      pulled: initialStop,
    }),
    { trail } = follows;
  /** None stands, and the field above already holds a price for one: "No stop loss" under it would deny what the field shows. */
  const shownStop = trail ? (follows.at ?? '') : stop,
    proposed = !!active.none && valid(shownStop);
  const stopChanged = follows.changed || (!trail && stop !== (active.trigger ?? '')),
    targetsChanged = targets.draft
      ? JSON.stringify(targets.fields) !== JSON.stringify(standing)
      : standing && targets.offered
        ? true
        : target !== (goal.trigger ?? ''),
    changed = stopChanged || targetsChanged;
  const exits: Draft = {
    do: 'protect',
    market: r.market,
    stop: stopChanged ? shownStop || 'none' : 'keep',
    ...(stopChanged && trail ? { trail } : {}),
    ...(targetsChanged ? (targets.draft ?? { target: target || 'none' }) : { target: 'keep' }),
  };
  const canEdit =
    changed &&
    (trail ? valid(shownStop) : !stop || valid(stop)) &&
    (targets.draft ? targets.fields.every((one) => valid(one.at) && valid(one.percent)) : !target || valid(target));
  /** Enter in a price asks for the same review as the button. */
  const enters = (e: ReactKeyboardEvent) => {
    if (e.key !== 'Enter' || e.repeat || e.nativeEvent.isComposing || !(e.target instanceof HTMLInputElement) || !canEdit) return;
    e.preventDefault();
    review(exits);
  };
  const trial = canEdit && current && !changedPosition ? p.preview(exits) : null;
  const wider = trial && current && stopChanged && valid(shownStop) ? lessAtStop(current, shownStop, trial) : null;
  if (changedPosition || (positions.is === 'known' && !current))
    return (
      <Card title={base(r.market) + ' · Position changed'}>
        <p role="alert">{current ? 'Size or side changed. Reopen this position to edit its exits.' : 'This position is closed.'}</p>
      </Card>
    );
  return (
    <Card typed title={base(r.market) + ' · ' + r.side}>
      <Pair name="Size">
        {units(r.size)} {base(r.market)}
      </Pair>
      <Pair name="Entry">{price(r.entry)}</Pair>
      <HoldingCost r={r} />
      <div className="stopField" onKeyDown={enters}>
        {trail ? (
          <TrailField
            m={m}
            side={r.side}
            trail={trail}
            at={follows.at}
            away={follows.away}
            countIn={follows.countIn}
            startHere={!(initialStop && canEdit)}
          />
        ) : (
          <Field
            // Whoever asked for this window wants to change the price. One who brought a new price goes on from the button.
            startHere={!(initialStop && canEdit)}
            step={m?.priceStep(valid(stop) ? stop : r.mark)}
            label={stopFormLabel(r.side)}
            value={stop}
            change={setStop}
          >
            <button onClick={() => setStop(r.breakEven ?? r.entry)}>{r.breakEven ? 'Break-even' : 'Entry'}</button>
          </Field>
        )}
        {follows.offered && (
          <div className="toggles">
            <label title={`Your ${stopNoun(r.side)} follows the price`}>
              <input type="checkbox" checked={!!trail} onChange={(e) => follows.follow(e.target.checked)} />
              Trailing
            </label>
            {trail && follows.at && (
              <small>
                {follows.changed ? 'From' : 'Now'} {price(follows.at, m)}
              </small>
            )}
          </div>
        )}
        {trail && <TrailPicks name={stopCap(r.side)} take={(n) => follows.away(n, 'percent')} />}
        {proposed && <small className="warn">Not set yet</small>}
      </div>
      <div onKeyDown={enters}>
        {targets.fields.length > 0 ? (
          targets.fields.map((_, i) => (
            <TargetRow key={i} i={i} targets={targets} step={(at) => m?.priceStep(valid(at) ? at : r.mark) ?? '1'} />
          ))
        ) : (
          <Field step={m?.priceStep(valid(target) ? target : r.mark)} label="Take profit" value={target} change={setTarget} />
        )}
        {targets.offered && !targets.full && (targets.fields.length > 0 || valid(target)) && (
          <div className="toggles">
            <button
              type="button"
              title="Close a part of the trade at each price"
              onPointerEnter={TargetRow.near}
              onClick={() => targets.more(target)}
            >
              + Add take profit
            </button>
            {targets.fields.length > 0 && <TargetsLeft targets={targets} />}
          </div>
        )}
      </div>
      {(current ?? r).guards?.map((g) => (
        <Pair
          key={g.orderId}
          name={
            (g.kind === 'stop' ? 'Stop' : 'Take profit') +
            ' · ' +
            { armed: 'Active', waiting: 'Waiting', asked: 'Sent', lost: 'Missing' }[g.state]
          }
        >
          {g.covers} at {price(g.trigger)}
          {g.rests === 'ours' && g.state === 'armed' && ', on our server'}
          <Trails stop={g} />
        </Pair>
      ))}
      {heldByUs(r) && <small className="warn">A stop set here goes to the exchange. The one on our server stays as it is.</small>}
      {!active.full && !active.all && !proposed && active.status !== 'After liquidation' && <span className="warn">{active.status}</span>}
      {current && active.unsure === 'server' && active.trigger && coverage(current).trigger === active.trigger && (
        <button className="minor" onClick={() => review({ do: 'protect', market: r.market, stop: active.trigger!, target: 'keep' })}>
          Set it at the exchange
        </button>
      )}
      {rest && coversRest(current, rest) && (
        <button className="minor" onClick={() => review(rest)}>
          Cover all of it
        </button>
      )}
      {valid(shownStop) && tooLate(current ?? r, shownStop) && (
        <p role="status" className="warn">
          This {stopNoun(r.side)} doesn’t clear liquidation at {price((current ?? r).liquidation)}.
        </p>
      )}
      {!trail && !stop && active.trigger && !heldByUs(r) && <small className="warn">This position will have no {stopNoun(r.side)}.</small>}
      {atStop(trial) != null && (
        <Pair
          name={
            aheadAt(trial, 'stop') === null
              ? `At ${stopNoun(r.side)} · est. after fees`
              : `At ${stopNoun(r.side)} from now · est. after fees`
          }
        >
          <b className={tone(atStop(trial))}>{makes(atStop(trial))}</b>
        </Pair>
      )}
      {wider && (
        <p role="status" className="warn">
          {wider.less ? cash(wider.less) + ' more at risk.' : `This moves your ${stopNoun(r.side)} further away.`}
        </p>
      )}
      <button className="primary" data-start={initialStop && canEdit ? '' : undefined} disabled={!canEdit} onClick={() => review(exits)}>
        Review exits{initialStop ? <kbd>{ENTER}</kbd> : null}
      </button>
      {(recordOf(p) || p.mode === 'practice') && positions.is === 'known' && (
        <button className="minor" onClick={() => popup({ share: current! })}>
          Share this trade
        </button>
      )}
      <details className="modify">
        <summary>
          Margin and leverage · {r.marginMode} {r.leverage}×
        </summary>
        {r.marginMode === 'isolated' && p.mode !== 'watching' && (
          <button className="minor" onClick={() => popup({ margin: current ?? r })}>
            Edit margin
          </button>
        )}
        <div className="spread">
          <select aria-label="Margin mode" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
            {!m?.isolatedOnly && <option value="cross">Cross</option>}
            <option value="isolated">Isolated</option>
          </select>
          <Leverage
            name="Position leverage"
            label="Lev."
            limit={m?.unread?.includes('maxLeverage') ? null : m?.maxLeverage}
            value={lev}
            change={setLev}
          />
          <button
            className="minor"
            disabled={lev === r.leverage && mode === r.marginMode}
            onClick={() => review({ do: 'leverage', market: r.market, leverage: lev, marginMode: mode })}
          >
            Review leverage
          </button>
        </div>
      </details>
      <div className="chips wraps">
        <button onClick={() => review({ do: 'close', market: r.market, share: '0.5', kind: 'market', stopTo: 'entry' })}>
          Close half · Stop to break-even
        </button>
        <button onClick={() => review({ do: 'flip', market: r.market })}>Reverse</button>
      </div>
      <div className="chips">
        <button onClick={() => review({ do: 'close', market: r.market, share: '0.5', kind: 'market' })}>Close half</button>
        <button onClick={() => review({ do: 'close', market: r.market, share: '1', kind: 'market' })}>Close position</button>
      </div>
    </Card>
  );
}
function EditOrder({ r }: { r: Order }) {
  const { review, tell } = useShell(),
    { orders, positions, quote: quoteOf } = usePlug(),
    quote = useFeed(useMemo(() => quoteOf(r.market), [quoteOf, r.market])),
    m = useMarket(r.market);
  const [value, edit] = useState(r.trigger ?? r.price ?? ''),
    [size, set] = useState(r.size),
    side = r.side === 'sell' ? 'long' : 'short',
    follows = useTrail({
      offered: !!r.trail,
      side,
      stop: r.trail ? { trail: r.trail } : null,
      stands: r.trigger,
      mark: val(quote)?.mark,
      step: (x) => m?.priceStep(x) ?? '1',
    }),
    { trail } = follows;
  function change() {
    const problem = orderEditProblem(orders.read(), r);
    if (problem) return tell(problem);
    // Of several targets only this one moves, and one for a part goes on closing that part.
    const held = val(positions.read())?.find((x) => x.market === r.market),
      alone =
        (val(orders.read()) ?? []).filter((o) => o.market === r.market && o.role === r.role && !o.waitsFor).length < 2 &&
        !(r.role === 'target' && held && cmp(r.size, held.size) < 0);
    if (trail && r.trail && r.role !== 'entry') {
      if (!follows.changed) return tell('Nothing changed yet.');
      return review({ do: 'protect', market: r.market, stop: value, target: 'keep', trail });
    }
    if (r.role !== 'entry' && (r.kind === 'stop' || r.kind === 'target'))
      review({ do: 'protect', market: r.market, stop: 'keep', target: 'keep', [r.kind]: value, ...(alone ? {} : { of: r.id }) });
    else {
      const newPrice = cmp(value, r.trigger ?? r.price ?? '0') !== 0,
        newSize = cmp(size, r.size) !== 0;
      if (!newPrice && !newSize) return tell('Nothing changed yet.');
      review({ do: 'change order', orderId: r.id, ...(newPrice ? { price: value } : {}), ...(newSize ? { size } : {}) });
    }
  }
  return (
    <Card typed title={'Change ' + base(r.market) + ' ' + r.kind}>
      {r.waitsFor && <p className="warn">This exit waits for an entry fill.</p>}
      {r.stop && <Pair name="Attached stop">{price(r.stop)}</Pair>}
      {r.target && <Pair name="Attached take profit">{price(r.target)}</Pair>}
      {r.kind === 'limit' && valid(size) && cmp(size, r.size) > 0 && <p className="warn">Use a new order to increase size.</p>}
      {trail && r.role !== 'entry' ? (
        <TrailField m={m} side={side} trail={trail} at={follows.at} away={follows.away} countIn={follows.countIn} />
      ) : (
        <Field label="Price" step={m?.priceStep(valid(value) ? value : (r.trigger ?? r.price ?? '1'))} value={value} change={edit} />
      )}
      {r.kind === 'limit' && <Field step={m?.sizeStep} label="Size" value={size} change={set} />}
      <button
        className="primary"
        onClick={change}
        disabled={!!r.waitsFor || (trail ? !validTrail(trail) : !valid(value)) || !valid(size) || cmp(size, r.size) > 0}
      >
        Review change
      </button>
      <button className="dangerAction" onClick={() => review({ do: 'cancel', orders: [r.id] })}>
        Cancel order
      </button>
    </Card>
  );
}
export function Edit({ item, stop }: { item: Position | Order; stop?: Dec }) {
  return 'entry' in item ? <EditPosition r={item} {...(stop ? { initialStop: stop } : {})} /> : <EditOrder r={item} />;
}
export function Risk() {
  return (
    <Card title="What can hurt me?">
      {useVisits() ? (
        <GuestDoor says="Nothing yet: you have no account open. Once you do, this lists what your open trades could cost you." />
      ) : (
        <RiskList />
      )}
    </Card>
  );
}
