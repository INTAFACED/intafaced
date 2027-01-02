/** The review and the receipt. What stands here is fixed by the engine; one press sends it, once. */
import { useReviewChanged } from '../account-scope.ts';
import { timeWords } from './locale.ts';
import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type ReactNode,
} from 'react';
import { answerTo } from '../../base/answer-to.ts';
import { aheadAt, endsAt, sinceAt, STOP_SAYS, reviewLine, reviewStop, targetOf, wholeAhead } from '../../base/exits.ts';
import { exitsOf } from '../../base/exits-of.ts';
import { draftExitSide, stopCap, stopNoun } from '../../base/stop-words.ts';
import { missingSays, worthName } from '../../base/aside.ts';
import { did, undoAfter, undoOf } from '../../base/command/did.ts';
import { moveTitle } from '../../base/command/words.ts';
import { borrowedNow } from '../../base/borrowed.ts';
import { COMES_ALONG } from '../../base/command/rows.ts';
import { cmp } from '../../base/dec.ts';
import { isNotLoaded, useGoingOn } from '../../base/go-on.ts';
import { whatGoes } from '../../base/reviews.ts';
import { isMoneyMove, oneLineOn } from '../../base/one-line.ts';
import type { Dec, Draft, Market, MarketId, Outcome, Plug, Preview, Refused, Reviewed, Told, Underway } from '../../plug.ts';
import type { SaleOutcome } from '../../plug/money.ts';
import { filteredAnswers } from '../../base/known.ts';
import { NO_SHORT, shownOpenSums, shownShort } from '../../base/dollars.ts';
import { Face, Sign, plain, useKnown, useMarket, useOpen, usePlug, waitsAt, type Step, useSomeRead } from './kit.tsx';
import { Fact, Go, Head, Part, Row, Words, useCol, useDoor, useDraftMarket, useStep } from './pieces.tsx';
import { cash, many, pct, priced, tone } from './figure.ts';
import { useLeftOpen } from './all-ends.tsx';
import { dealAfter, tellPressed, trades } from './landed.ts';
import { gets, makes } from './cents.ts';
import { costs, afterwards } from './cents-of.ts';
import { Others, Soonest, Stops } from './below.tsx';
import { MadeOf } from './home-rows.tsx';
import { marginDone, marginRows } from './margin.ts';
import { baseOf, coinOf, needs, type Page } from './trail.ts';
import { useSafeNote } from './alone.ts';
import { goodUntil } from '../../base/good-until.ts';
import { renew, soonEnough } from '../../base/use-hold.ts';
import { useResized } from '../../base/use-resized.ts';
import { openReview } from '../../base/warm-review.ts';
import { leftFor, useHeard } from './left.ts';
import { keepTyped } from './typed.ts';
import { askReview } from './ask-review.ts';
import { useOn, useSlow, waitsWords } from './kept.ts';
import { AGAIN, useAgainAfter } from './again.ts';
import { WalkDone } from './walk.tsx';
import { leaveTitle } from '../../base/leave-words.ts';
import { EndNote } from './note.tsx';
import { becameOf, becameWords, closed, countsWords, turnedWords, useMade, useTurned } from './made.ts';
import { useStands } from './stands.ts';
import { takesAway, useWaiting } from './waiting.ts';
import { GuardSoon, GuardedNow, OrderRows, figureOf, idleTitle, stopSent } from './record.tsx';

/**
 * An order against a trade he has already, up to its size, only makes that one smaller, and says so. A coin he owns is no long: selling it is called a
 * sale. What it does is read once, so the words don't turn when it has gone through.
 */
export function useCuts(draft: Draft, v: Preview | undefined, spot: boolean): string | null {
  const plug = usePlug(),
    was = useRef<Preview['effect']>(undefined);
  if (draft.do !== 'open') return null;
  was.current ??= v?.effect;
  if (was.current !== 'shrinks' && was.current !== 'closes') return null;
  const b = baseOf(plug, draft.market),
    part = was.current === 'shrinks',
    side = draft.side === 'long' ? 'short' : 'long';
  if (spot) return `Sell ${part ? 'part' : 'all'} of your ${b}`;
  return part ? `Reduce your ${b} ${side}` : `Close your ${b} ${side}`;
}
/** Keep the trigger distinct from any limit and from the price used to estimate risk. */
export function entryReview(d: Draft, m: Market | null, b: string, cuts?: string | null) {
  if (d.do !== 'open' || (!d.when && !d.spread && d.kind !== 'limit')) return null;
  const buy = d.side === 'long',
    action = buy ? 'Buy' : 'Sell',
    product = m?.kind === 'perp' ? ' futures' : m?.kind === 'spot' ? ' spot' : '',
    heading = cuts ?? `${action} ${b}${product}`,
    at = (x: Dec) => (m ? waitsAt(m, x) : x);
  if (d.when)
    return {
      title: `${heading} · Stop entry`,
      lead: `Triggers at or ${buy ? 'above' : 'below'} ${at(d.when)} (mark price). No fill before then.${d.kind === 'limit' && d.price ? ` Limit price ${at(d.price)}.` : ''}`,
    };
  if (d.spread) return { title: `${heading} · Spread order`, lead: `Split into smaller orders over ${d.spread.minutes} min.` };
  return { title: `${heading} · Limit order`, lead: d.price ? `${action} at ${at(d.price)} or ${buy ? 'lower' : 'higher'}.` : '' };
}
export function priceIs(d: Draft, v: Preview): string {
  const limit = 'lasts' in d && d.lasts === 'maker only' ? 'Limit price, post only' : 'Limit price';
  if (d.do === 'open' && d.spread) return 'Current estimate';
  if (d.do === 'open' && v.price) {
    if (d.kind === 'market' && d.when && cmp(v.price, d.when) === 0) return 'Trigger price';
    if (d.kind === 'limit' && d.price) return cmp(v.price, d.price) === 0 ? limit : 'Est. fill';
  }
  return 'kind' in d && d.kind === 'limit' && v.worst === null ? limit : 'Est. fill';
}
/** What reaches him once all of a coin's order has gone through, every fee taken off. */
export const arrives = (x: NonNullable<Preview['arrives']>): string =>
  x.asset === 'USDC' ? gets(x.amount) : `${many(x.amount, 8)} ${x.asset}`;
const AnewIs = createContext<(() => void) | null>(null);
/**
 * A review belongs to the account it was opened for. Once another account stands there, nothing of it may stay: not its figures, not what was typed or made
 * smaller for them, not the words on its button. So the page inside is opened anew as a whole, and what it reads then is held or pressed like any other.
 */
export function Anew({ children }: { children: ReactNode }): JSX.Element {
  const [turn, next] = useState(0),
    anew = useCallback(() => next((n) => n + 1), []);
  return (
    <AnewIs.Provider value={anew}>
      <Fragment key={turn}>{children}</Fragment>
    </AnewIs.Provider>
  );
}
/**
 * Asks for the review, and asks again shortly before its time is over, as long as nothing was sent. A question without an answer changes nothing on the page
 * while the review that stands there is still good. Once its time is over its figures stay, the button is off, and one sentence says why, until an answer is
 * there. Only somebody who says no takes it away. `none`: what hasn't happened yet, in the words of what was asked.
 */
export function useReview<D, R extends { until: number; goesUntil?: number; id: string }>(
  draft: D,
  ask: (d: D) => Promise<R | Refused>,
  still: boolean,
  /** Dead-button delay after a review arrives. Single-click buttons keep 450 ms; `<Hold>` screens pass 0 because holding already takes 650 ms. */
  asleepMs = 450,
  none?: string,
): {
  r: R | null;
  /** Its time is over: the figures are of a moment ago, and it can't be sent. */ old: boolean;
  no: string | null;
  /** What to say while there is no review that counts, and no refusal. */ waits: string;
  /** The answer takes longer than usual: then a person can ask anew. */ slow: boolean;
  retired: boolean;
  step: Step | undefined;
  awake: boolean;
  again(): void;
  /** After a refusal: the page opened anew, so that what is held next was read next. */ afresh: Step | undefined;
} {
  const plug = usePlug(),
    retired = useReviewChanged(plug, still) && !still,
    // Whoever isn't signed in has no wallet to connect here and nothing to hold: the one step is the sign-in, whatever the refusal names.
    door = useDoor(),
    anew = useContext(AnewIs),
    /** A review stood here that could be sent. */ stood = useRef(false);
  const [kept, keep] = useState<{ key: string; is: R } | null>(null),
    [no, refuse] = useState<string | null>(null),
    [away, lose] = useState(false),
    [past, over] = useState(false),
    /** What has to be allowed first, when the refusal itself names it. */ [step, first] = useState<Step>(),
    [awake, wake] = useState(false),
    needsWake = useRef(false),
    [turn, next] = useState(0),
    /** The review that was on its way already. */ spent = useRef<string | null>(null),
    /** How long the last answer took, in ms. */ took = useRef(0),
    key = JSON.stringify(draft),
    r = !retired && kept?.key === key ? kept.is : null,
    // Once it is on its way its time doesn't matter any more: a sentence that nothing is sent would be wrong then.
    old = past && !still,
    good = !!r && !old,
    said = retired
      ? 'The account changed. Nothing was sent.'
      : away && good
        ? null
        : no && door
          ? borrowedNow(plug)?.borrowed
            ? `This needs your account. ${COMES_ALONG}`
            : 'This needs your account.'
          : no,
    slow = useSlow(!good && !said, turn),
    waits = waitsWords(slow, none);
  // Whoever signed in from here had nothing yet that could be sent: the page goes on by itself. A review that stood is opened anew only by a press.
  useLayoutEffect(() => {
    if (retired && !stood.current) anew?.();
  }, [retired, anew]);
  useOn([key, turn, still, retired], () => {
    if (retired) return;
    if (still) {
      spent.current = r?.id ?? null;
      return;
    }
    if (r && spent.current === r.id) over(true);
    const from = Date.now();
    return askReview(
      () => ask(draft).finally(() => (took.current = Date.now() - from)),
      0,
      {
        got(x) {
          // A fresh review wakes at once for `<Hold>` screens (`asleepMs <= 0`); replacing an existing
          // review still drops `awake` briefly so an in-progress hold ends and can't confirm the new one.
          const fresh = asleepMs <= 0 && !r;
          needsWake.current = !fresh;
          stood.current = true;
          refuse(null);
          wake(fresh);
          lose(false);
          over(false);
          keep({ key, is: x });
        },
        not(words, allow, silent = false) {
          // One silence after another is one state: its words don't turn with every try.
          if (!silent || !away) refuse(words);
          first(allow);
          lose(silent);
          if (silent) return;
          needsWake.current = false;
          wake(false);
          keep(null);
        },
        again: () => next((n) => n + 1),
      },
      r?.until,
      none,
    );
  });
  // Long enough that a doubled press of Enter can't send what nobody has read.
  useEffect(() => {
    if (!r) return;
    const t = asleepMs > 0 || needsWake.current ? setTimeout(() => wake(true), Math.max(0, asleepMs)) : undefined,
      gone = setTimeout(() => over(true), Math.max(0, goodUntil(r) - Date.now())),
      // never under a hand that is already holding: that hold would end and send nothing
      end = renew(r.until, () => next((n) => n + 1), undefined, soonEnough(took.current));
    return () => {
      clearTimeout(t);
      clearTimeout(gone);
      end();
    };
  }, [r, asleepMs]);
  return {
    r,
    old,
    retired,
    no: said,
    waits,
    slow,
    step: retired ? (anew ? { words: 'Open a new review', start: async () => anew() } : undefined) : said ? (door ?? step) : undefined,
    awake: awake && good,
    again: () => next((n) => n + 1),
    afresh: anew ? { words: 'Look at it again', start: async () => anew() } : undefined,
  };
}
/**
 * The figures of a review. While it is read, and while something has to be allowed first, what they asked for stands there as the form before it counted it,
 * and nothing can be sent from it: the page has its place at once, and the answer only makes it certain. A refusal takes them away.
 */
export function useFigures(
  draft: Draft,
  { r, no, step, retired }: { r: Reviewed | null; no: string | null; step: Step | undefined; retired: boolean },
): Preview | undefined {
  const plug = usePlug(),
    // Without an account there is no "now" and no "after": the table would be a column of dashes over the sign-in.
    counts = !useDoor() && !r && !retired && draft.do !== 'cancel',
    waits = counts && !no,
    key = JSON.stringify(draft),
    asWritten = useMemo(() => (waits ? plug.preview(JSON.parse(key) as Draft) : undefined), [plug, waits, key]);
  return r?.preview ?? (counts && no && step ? plug.preview(draft) : asWritten);
}
type Shifts = Preview['shifts'];
/**
 * What this change of a stop or a target moves. Until its review is there, and where that can't be read, as the form before it knew it: nobody who has a
 * stop is told for that moment that none is set.
 */
export function useShifts(plug: Plug, draft: Draft): (r: Reviewed | null | undefined) => Shifts {
  const key = JSON.stringify(draft),
    first = useMemo(() => {
      const asked = JSON.parse(key) as Draft;
      return asked.do === 'protect' ? plug.preview(asked).shifts : undefined;
    }, [plug, key]);
  return (r) => (r ? r.preview.shifts : first);
}
const putBy = (d: Draft) =>
  d.do === 'protect' ? (['stop', 'target'] as const).filter((what) => d[what] !== 'keep' && d[what] !== 'none') : [];
/** What a review of a stop or a target has to say first: the exchange hasn't done it yet. Null: it takes one away, or is about something else. */
export function pending(d: Draft, shifts: Shifts): 'Not set yet' | 'Not moved yet' | 'Not changed yet' | null {
  const puts = putBy(d),
    moved = puts.filter((what) => shifts?.includes(what)).length;
  return !puts.length ? null : !moved ? 'Not set yet' : moved === puts.length ? 'Not moved yet' : 'Not changed yet';
}
/** The same with its name, for where no heading stands over it. */
export const notYet = (d: Draft, shifts?: Shifts): string | null => {
  const puts = putBy(d),
    yet = pending(d, shifts);
  const names = puts.map((what) => (what === 'stop' ? 'Stop loss' : puts.length > 1 ? 'take profit' : 'Take profit'));
  return yet && `${names.join(' and ')} ${yet.toLowerCase()}.`;
};
/** What a press does to a stop and a target, on its button and on the receipt. One that is taken away is never "set", and never "stands". */
export function guarded(d: Extract<Draft, { do: 'protect' }>, shifts?: Shifts): { does: string; done: string } {
  const { stop, target, targets } = d,
    yet = pending(d, shifts),
    puts = yet === 'Not moved yet' ? 'Move' : yet === 'Not changed yet' ? 'Change' : 'Set';
  if (targets && stop === 'keep') return { does: `${puts} take profits`, done: 'Take profits placed' };
  const both = stop !== 'keep' && target !== 'keep',
    what = both ? 'stop loss and take profit' : stop !== 'keep' ? 'stop loss' : 'take profit',
    What = `${what[0]!.toUpperCase()}${what.slice(1)}`;
  if (both && (stop === 'none') !== (target === 'none')) return { does: `Change ${what}`, done: `${What} changed` };
  return (stop !== 'keep' ? stop : target) === 'none'
    ? { does: `Remove ${what}`, done: `${What} removed` }
    : { does: `${puts} ${what}`, done: `${What} placed` };
}
/** What a close of several trades is called, on its button too: never "everything" while one of them stays. */
export function closesWhat(
  { only, except, share, orders }: Extract<Draft, { do: 'close all' }>,
  name: (market: MarketId) => string,
): string {
  const part =
    share && cmp(share, '1') < 0 ? (cmp(share, '0.5') === 0 ? 'half of ' : `${pct(share, 2, false).replace('.00%', '%')} of `) : '';
  const names = (all: readonly MarketId[]): string =>
    all.length > 3
      ? `${all.length} trades`
      : all
          .map(name)
          .join(', ')
          .replace(/, ([^,]*)$/, ' and $1');
  return only
    ? `Close ${part}${names(only)}`
    : except?.length
      ? `Close ${part}everything except ${names(except)}`
      : orders
        ? 'Close everything, cancel all orders'
        : `Close ${part}everything`;
}
/** `spot`: it is bought or sold to own, never a long or a short. */
export function draftTitle(d: Draft, b: string, spot: boolean, name: (market: MarketId) => string, shifts?: Shifts): string {
  switch (d.do) {
    case 'open':
      return `${spot ? (d.side === 'long' ? 'Buy' : 'Sell') : d.side === 'long' ? 'Long' : 'Short'} ${b}`;
    case 'ladder':
      return `${d.side === 'long' ? 'Long' : 'Short'} ${b} with ${d.count} orders`;
    case 'close':
      return spot
        ? `Sell ${d.share === '1' ? 'all' : d.share === '0.5' ? 'half' : 'part'} of your ${b}`
        : d.share === '1'
          ? `Close ${b}`
          : d.share === '0.5'
            ? `Close half of ${b}`
            : `Close part of ${b}`;
    case 'protect':
      return guarded(d, shifts).does;
    case 'cancel':
      return d.orders === 'all' || d.orders.length > 1 ? 'Cancel the orders' : 'Cancel the order';
    case 'change order':
      return 'Change the order';
    case 'move orders':
      return moveTitle(d, spot ? `${b} coin` : b);
    case 'flip':
      return `Turn ${b} around`;
    case 'close all':
      return closesWhat(d, name);
    case 'leave':
      return leaveTitle(d);
    case 'protect all':
      return `Set ${d.stops.length} stops`;
    case 'leverage':
      return 'Change the leverage';
    case 'margin':
      return d.change === 'add' ? `Add margin to ${b}` : `Take margin out of ${b}`;
    default:
      return 'Send it';
  }
}
const TITLE = (d: Draft, b: string, spot: boolean, name: (market: MarketId) => string, shifts: Shifts): string =>
  d.do === 'open' || d.do === 'ladder'
    ? `${d.side === 'long' ? 'Buy' : 'Short'} ${b}${d.do === 'ladder' ? ` with ${d.count} orders` : ''}`
    : d.do === 'close'
      ? d.share === '1'
        ? `Close ${b}`
        : d.share === '0.5'
          ? `Close half of ${b}`
          : `Sell ${b}`
      : draftTitle(d, b, spot, name, shifts);

/** Between the press and the answer: it is checked once more, then it leaves. Until it leaves nothing is said to be sent. */
export type Going = 'read' | 'checking' | 'sending' | 'sent';
export const GOING = { checking: 'Checking…', sending: 'Sending…', sent: 'Sent' } as const;
/** On the button, when somebody holds it before its review can go out. The reason itself stands at the top of the review. */
export const NOT_READY = 'Not ready yet, see above';
/** Nobody stops it from here, and `left` says when it goes. */
export const leaving = (left: () => void): Underway => ({ stop: new AbortController().signal, left });
/** An order book that nobody watched has no price to promise. */
export function useWatchBook(market: MarketId | null): void {
  const plug = usePlug();
  useEffect(() => {
    if (!market) return;
    const off = [plug.book(market).watch(() => {}), plug.quote(market).watch(() => {})];
    return () => off.forEach((f) => f());
  }, [plug, market]);
}
const UNANSWERED_ORDER: Outcome = {
  result: 'unanswered',
  words: 'No response yet. It may have gone out, so it isn’t sent again. Check your orders.',
};
export function sendReviewed(
  plug: Plug,
  r: Reviewed,
  market: MarketId | null,
  said: string | undefined,
  words: string,
  onSending: () => void,
  onDone: (out: Outcome, rWords: string, d: Draft, times: { since: number; heard: number }) => void,
): void {
  tellPressed(r.draft);
  const { leave } = leftFor(plug),
    undo = undoOf(plug, r.draft),
    since = Date.now(),
    finish = (out: Outcome): void => {
      tellPressed(null);
      onDone(out, r.words, r.draft, { since, heard: Date.now() });
    };
  plug.send(r, leaving(onSending)).then(
    (out) => {
      if (out.result === 'accepted') {
        keepTyped(plug, said, out);
        did(plug, { words, ...undoAfter(plug, r.draft, out, undo) });
        if (market && r.draft.do === 'close') leave({ kind: 'weekend', market });
      }
      finish(out);
    },
    () => finish(UNANSWERED_ORDER),
  );
}
export const soldPage = ({ sale: x, at }: Extract<SaleOutcome, { result: 'accepted' }>): Extract<Page, { k: 'sold' }> => ({
  k: 'sold',
  asset: x.asset,
  amount: x.amount!,
  price: x.price!,
  gets: x.gets!,
  fee: x.fee!,
  left: x.left!,
  dollars: x.dollars!.after,
  at,
});
export const doneTitle = (
  draft: Draft,
  b: string,
  trade: boolean,
  filled: boolean,
  became: ReturnType<typeof becameOf>,
  clear: boolean,
  r: ReturnType<typeof useMade>['record'],
  boughtWord: string,
): string => {
  const buys = draft.do === 'open';
  if (buys && draft.spread) return 'Spread order received';
  return draft.do === 'protect'
    ? guarded(draft).done
    : draft.do === 'protect all'
      ? 'Your stops stand'
      : draft.do === 'cancel'
        ? 'Cancelled'
        : draft.do === 'change order'
          ? 'Changed'
          : filled
            ? trade && (buys || draft.do === 'close')
              ? becameWords(became, b, buys ? draft.side : '')
              : buys
                ? draft.side === 'long'
                  ? boughtWord
                  : 'Sold'
                : draft.do === 'close'
                  ? 'Sold'
                  : draft.do === 'flip'
                    ? turnedWords(became, b, clear, r)
                    : 'Done'
            : (idleTitle(r) ?? (buys || (draft.do === 'close' && draft.kind === 'limit') ? 'It waits for your price' : 'Done'));
};
export const Sure = (p: { draft: Draft }): JSX.Element => (
  <Anew>
    <Order {...p} />
  </Anew>
);
function Order({ draft }: { draft: Draft }): JSX.Element {
  const plug = usePlug(),
    first = useStep('wallet'),
    open = useOpen(),
    [state, turn] = useState<Going>('read'),
    sent = useRef<string | null>(null);
  const market = 'market' in draft && draft.market ? draft.market : null,
    held = (useKnown(plug.positions) ?? []).find((x) => x.market === market)?.stop,
    about = useDraftMarket(draft),
    m = useMarket(about),
    b = about ? baseOf(plug, about) : '',
    shifts = useShifts(plug, draft),
    {
      r,
      old,
      no,
      waits,
      awake,
      retired,
      step = retired ? undefined : first,
    } = useReview<Draft, Reviewed>(
      draft,
      (d) => openReview(plug, d),
      state !== 'read',
      undefined,
      notYet(draft, shifts(null)) ?? undefined,
    ),
    yet = pending(draft, shifts(r));
  const size = useResized(r, b);
  useWatchBook(market);
  const go = (): void => {
    if (!r || !awake || state !== 'read' || sent.current === r.id) return;
    sent.current = r.id;
    turn('checking');
    const since = Date.now();
    plug
      .send(
        r,
        leaving(() => turn('sending')),
      )
      .then(
        (out) => {
          turn('sent');
          open('done', { k: 'done', draft: r.draft, out, words: r.words, since, heard: Date.now() }, true);
        },
        () => {
          turn('sent');
          open('done', { k: 'done', draft: r.draft, out: UNANSWERED_ORDER, words: r.words, since }, true);
        },
      );
  };
  const v = r?.preview,
    sums = shownOpenSums(v),
    was = shownShort(v?.before ?? NO_SHORT),
    own = v ? marginRows(m, v) : null,
    stop = reviewStop(draft, v),
    target = targetOf(v),
    far = aheadAt(v, 'stop'),
    near = aheadAt(v, 'target'),
    past = { stop: sinceAt(v, 'stop'), target: sinceAt(v, 'target') },
    openPos = useKnown(plug.positions)?.find((p) => p.market === market),
    stopSide = draftExitSide(draft, openPos?.side, m?.kind === 'spot'),
    ends = endsAt(v, (x) => priced(m, x)),
    entry = entryReview(draft, m, b),
    title = TITLE(whatGoes(draft, v), b, m?.kind === 'spot', (one) => baseOf(plug, one), shifts(r)),
    red = draft.do === 'cancel' || draft.do === 'close all' || (draft.do === 'protect' && draft.stop === 'none');
  return (
    <>
      <Head
        face={b ? <Face of={b} share={m?.group === 'stock'} /> : <Sign of="check" />}
        name={entry?.title ?? title}
        sub={state === 'read' ? `${yet ? `${yet}. ` : ''}Look once, press once` : GOING[state]}
      />
      <div className="body">
        {entry?.lead ? <Words>{entry.lead}</Words> : null}
        {no ? <Words warn>{plain(no)}</Words> : <p className="lead">{r && !old ? plain(reviewLine(r)) : waits}</p>}
        {r?.changed?.map((x) => (
          <Words key={x} warn>
            {x}
          </Words>
        ))}
        {size ? <Words>{size}</Words> : null}
        {takesAway(v) ? <Words warn>{takesAway(v)}</Words> : null}
        {v?.problems.map((p) => (
          <Words key={p.words} warn>
            {plain(p.words)}
          </Words>
        ))}
        <Go press={go} off={!r || !awake || state !== 'read'} step={no ? step : undefined} kind={red ? 'red' : ''}>
          {state === 'read' ? title : GOING[state]}
        </Go>
        {v ? (
          <>
            <Part name="What it does" />
            {v.size && draft.do !== 'protect' && draft.do !== 'cancel' ? (
              <Fact name="Size">
                {many(v.size, 8)} {b}
              </Fact>
            ) : null}
            {v.value && draft.do !== 'protect' && draft.do !== 'cancel' ? <Fact name="Worth">{cash(v.value)}</Fact> : null}
            {v.price && draft.do !== 'protect' && draft.do !== 'change order' ? (
              <Fact name={priceIs(draft, v)}>{priced(m, v.price)}</Fact>
            ) : null}
            {v.worst && draft.do !== 'protect' ? <Fact name="Worst price">{priced(m, v.worst)}</Fact> : null}
            {v.earns ? (
              <Fact name="It brings">
                <b className={tone(v.earns.amount)}>{makes(v.earns.amount)}</b>
              </Fact>
            ) : null}
            {v.fee ? <Fact name="Fee">{costs(v.fee)}</Fact> : null}
            {v.arrives ? <Fact name="You get">{arrives(v.arrives)}</Fact> : null}
            {stop.at ? (
              <>
                <Fact name={far ? STOP_SAYS.ahead('stop', priced(m, stop.at), stopSide) : STOP_SAYS.at(priced(m, stop.at), stopSide)}>
                  <span className={tone(stop.makes)}>{makes(stop.makes)}</span>
                </Fact>
                {past.stop ? (
                  <Fact name={STOP_SAYS.since}>
                    <span className={tone(past.stop)}>{makes(past.stop)}</span>
                  </Fact>
                ) : null}
                {stop.other ? (
                  <Fact name={stop.other.label(priced(m, stop.other.price))}>
                    <span className={tone(stop.other.makes)}>{makes(stop.other.makes)}</span>
                  </Fact>
                ) : null}
                {stop.reach ? (
                  <Fact name={STOP_SAYS.reach(stop.reach, priced(m, stop.reach.price), stopSide)}>
                    <span className={tone(stop.reach.makes)}>{makes(stop.reach.makes)}</span>
                  </Fact>
                ) : null}
                {stop.whole ? (
                  <Fact name={`The whole trade at its ${stopSide ? `${stopNoun(stopSide)}es` : 'stop losses'}`}>
                    <span className={tone(stop.whole)}>{makes(stop.whole)}</span>
                  </Fact>
                ) : null}
              </>
            ) : exitsOf(v) && draft.do !== 'cancel' && m?.kind !== 'spot' ? (
              <Fact name={stopSide ? stopCap(stopSide) : 'Stop loss'}>
                <span className="warn">none</span>
              </Fact>
            ) : null}
            {v?.targets?.map((one) => (
              <Fact key={one.at} name={`${many(one.size, 8)} ${b ?? ''} at ${priced(m, one.at)}${one.ahead ? ', from now' : ''}`}>
                {one.makes === null ? 'Unknown' : <span className={tone(one.makes)}>{makes(one.makes)}</span>}
              </Fact>
            ))}
            {v?.targets && target.makes !== null ? (
              <Fact name={near ? 'At all take profits, estimated from now' : 'At all take profits'}>
                <span className={tone(target.makes)}>{makes(target.makes)}</span>
              </Fact>
            ) : null}
            {target.at && !v?.targets ? (
              <Fact name={near ? STOP_SAYS.ahead('target', priced(m, target.at)) : `Take profit at ${priced(m, target.at)}`}>
                <span className={tone(target.makes)}>{makes(target.makes)}</span>
              </Fact>
            ) : null}
            {target.limit ? (
              <Fact name={STOP_SAYS.limit(priced(m, target.limit.price))}>
                <span className={tone(target.limit.makes)}>{makes(target.limit.makes)}</span>
              </Fact>
            ) : null}
            {past.target ? (
              <Fact name={STOP_SAYS.since}>
                <span className={tone(past.target)}>{makes(past.target)}</span>
              </Fact>
            ) : null}
            {own ? (
              <BeforeAfter said rows={own} />
            ) : (
              <>
                {ends ? <Fact name="Liquidation">{ends}</Fact> : null}
                <BeforeAfter
                  rows={(
                    [
                      [worthName(v, 'Equity'), was.equity, sums.equityAfter],
                      ['Available', was.free, sums.freeAfter],
                      ['Reserved', was.marginUsed, sums.marginUsedAfter],
                    ] as const
                  ).filter(
                    // What the account is worth with one more coin in it isn't worked out, so that line says nothing here.
                    ([, , z]) => m?.kind !== 'spot' || z !== null,
                  )}
                />
                {missingSays(v, cash) ? <Words warn>{missingSays(v, cash)}</Words> : null}
              </>
            )}
            {m?.kind === 'spot' ? (
              <MadeOf mine={b} still />
            ) : (
              <Stops
                now={
                  market && m?.kind === 'perp' && v.exits !== undefined && draft.do !== 'cancel' && draft.do !== 'change order'
                    ? { market, stop: v.exits?.stop ?? null, brings: wholeAhead(v, held) }
                    : undefined
                }
              />
            )}
            {draft.do === 'protect' ? <Others but={market} /> : null}
          </>
        ) : null}
      </div>
    </>
  );
}
const same = (a: Dec | null, z: Dec | null): boolean => (a === null || z === null ? a === z : cmp(a, z) === 0);
function BeforeAfter({
  rows,
  said,
}: {
  rows: readonly (readonly [string, Dec | null, Dec | null])[];
  /** They are words already. */ said?: boolean;
}): JSX.Element {
  const say = (x: Dec | null): string => (said ? (x ?? '') : cash(x));
  return (
    <>
      <div className="part">
        <span className="name">Your money</span>
        <span className="n b">now</span>
        <span className="n b">after</span>
      </div>
      {rows.map(([w, a, z]) => (
        <div key={w} className="row bare fact">
          <span className="name">{w}</span>
          <span className="n b" style={{ color: 'var(--dim)' }}>
            {say(a)}
          </span>
          <span className="n b" style={(said ? a === z : same(a, z)) ? { color: 'var(--dim)' } : { color: 'var(--fg)' }}>
            {said ? say(z) : afterwards(a, z)}
          </span>
        </div>
      ))}
    </>
  );
}

/**
 * A lost answer. Only the answers shown here are marked read on Home. The engine keeps its warning before a repeat order.
 * What came back may be about a step before the order, or about one market of several, so only the engine's own sentence says what happened:
 * the heading says whether an answer is there, and never that something went through.
 * `only`: the page of one answer that is there already, which came at `since`. Others in that market are not its business, and what comes in
 * for them meanwhile must not count as heard: so it reads the list that says nothing about who read it.
 * `presses`: the names of what was sent. Then nothing else in that market is an answer to it, and without a single name it stays unknown.
 */
export function useLost(
  market: MarketId | null,
  since: number,
  only = false,
  presses?: readonly string[],
  pending?: string,
  atOnce?: string,
): { all: boolean; words: string | undefined; told: readonly Told[]; name: string; sub: string } {
  const plug = usePlug(),
    holds = useKnown(plug.holds),
    answers = useKnown(only ? plug.became : filteredAnswers(plug)) ?? [],
    told = presses
      ? presses.flatMap((press) => answerTo(press, answers) ?? [])
      : answers.filter((x) => (only ? x.at === since : x.at >= since) && (!market || x.market === market)),
    waits = presses
      ? told.length < presses.length
      : only
        ? false
        : !holds || holds.some((x) => (market ? x.market === market : x.since >= since)),
    all = !waits && told.length > 0;
  useHeard(plug, told);
  return {
    all,
    // Replace only the unanswered part. A refusal received alongside it still stands.
    words: all ? atOnce : pending,
    told,
    name: all ? 'There is an answer now' : told.length && !market ? 'Not every answer is here yet' : 'No answer yet',
    sub: all ? timeWords(Math.max(...told.map((x) => x.at)), { hour: '2-digit', minute: '2-digit' }) : 'Unconfirmed',
  };
}
/**
 * One press that was several orders. A part without an answer gets it here later, from the engine, which says it once: so it is watched only then.
 * `title`: what the heading says about all of them. Null: nothing but what the press itself did.
 */
export function useParts(draft: Draft, out: Outcome) {
  const plug = usePlug(),
    open = useKnown(plug.positions),
    parts = (out.result === 'accepted' && out.parts) || [],
    lost = parts.filter((x) => x.state === 'unanswered'),
    answers = useKnown(lost.length ? filteredAnswers(plug) : undefined),
    told = lost.flatMap((part) => answerTo(part.press, answers) ?? []),
    waits = lost.filter((part) => !answerTo(part.press, answers)),
    clear = parts.every((x) => x.state === 'done'),
    // A market that its review left out is in no part, only in the words of the press. So "every" is said of the trades that are open, not of the parts.
    every = clear && draft.do === 'close all' && !(draft.share && cmp(draft.share, '1') < 0) && open?.length === 0,
    several = !('market' in draft && draft.market);
  useHeard(plug, told);
  return {
    told,
    clear,
    every,
    /** Those that still have something to say: what became of a lost one says the engine's own sentence. */
    left: parts.filter((x) => x.state !== 'unanswered' || waits.includes(x)),
    title:
      several && !clear
        ? waits.length
          ? 'Not every answer is here yet'
          : lost.length
            ? 'Every answer is here now'
            : 'Not all of it is done'
        : every
          ? 'Every trade is closed'
          : null,
  };
}
/** After "close everything": the way to what is still open, by a new review of only that. */
function CloseRest({ rest }: { rest: ReturnType<typeof useLeftOpen> }): JSX.Element | null {
  const plug = usePlug();
  return rest ? (
    <Row id="rest" to={{ k: 'sure', draft: rest }} face={<Sign of="check" />} name={closesWhat(rest, (x) => baseOf(plug, x))} />
  ) : null;
}
export function Lost({
  market,
  words: pending,
  since,
  only,
  review,
  presses,
  atOnce,
  children,
}: {
  market: MarketId | null;
  words: string;
  since: number;
  only?: boolean;
  review?: string;
  presses?: readonly string[];
  atOnce?: string | undefined;
  children?: ReactNode;
}): JSX.Element {
  const plug = usePlug(),
    b = market ? baseOf(plug, market) : '',
    { all, told, name, sub, words } = useLost(market, since, only, review ? [review] : presses, pending, atOnce);
  return (
    <>
      <Head face={all && b ? <Face of={b} /> : <Sign of={all ? 'clock' : 'warn'} />} name={name} sub={sub} />
      <div className="body">
        <div role="status">
          {words ? <Words warn>{plain(words)}</Words> : null}
          {told.map((x) => (
            <Words key={`${x.market}:${x.at}:${x.review ?? ''}`} warn={!x.reached}>
              {plain(x.words)}
            </Words>
          ))}
        </div>
        {children}
        {plug.deal && trades(market) ? (
          <Row id="deal" to={{ k: 'deal', market, id: null }} face={<Sign of="line" />} name="View trade history" />
        ) : null}
        {market ? <Row id="coin" to={coinOf(plug, market)} face={<Face of={b} />} name={`Open market · ${b}`} /> : null}
      </div>
    </>
  );
}
/** A file of the app didn't come, so the order stayed here. */
function LoadsAgain({ draft }: { draft: Draft }): JSX.Element {
  const { words, label, press } = useGoingOn(usePlug(), draft);
  return (
    <>
      <Words warn>{words}</Words>
      <Row id="again" press={press} face={<Sign of="check" />} name={label} />
    </>
  );
}
type DoneAsk = Omit<Extract<Page, { k: 'done' }>, 'k'>;
export function Done(p: DoneAsk): JSX.Element {
  // What became of a trade is read from the account that stands here. In another one it would be the trade of that one.
  const other = useReviewChanged(usePlug(), true) && 'market' in p.draft && p.out.result !== 'refused';
  if (other)
    return (
      <>
        <Head face={<Sign of="warn" />} name="Receipt" />
        <div className="body">
          <Words warn>
            {p.out.result === 'unanswered'
              ? 'This was sent from your other account and has no response yet. Don’t send it again. Switch back to that account to see what became of it.'
              : 'Switch back to the account that placed this order to see its receipt.'}
          </Words>
        </div>
      </>
    );
  return p.draft.do === 'leave' && p.out.result === 'accepted' ? <WalkDone out={p.out} /> : <DoneIs {...p} />;
}
function DoneIs({ draft, out, words, since, heard }: DoneAsk): JSX.Element {
  const plug = usePlug(),
    { rows } = useCol(),
    /** When it was sent, also where this page is opened again. */ [at] = useState(since ?? Date.now()),
    market = 'market' in draft && draft.market ? draft.market : null,
    about = useDraftMarket(draft),
    m = useMarket(about),
    b = about ? baseOf(plug, about) : '',
    p = useSomeRead(plug.positions).find((x) => x.market === market),
    safeEnabled = oneLineOn() && Boolean(plug.safeMoney),
    safeLine = useKnown(safeEnabled ? plug.safeMoney?.line : undefined);
  useKnown(plug.dangers);
  useKnown(plug.money?.moves);
  const { told, left, clear, every, title: ofAll } = useParts(draft, out),
    made = useMade(draft, out),
    rest = useLeftOpen(draft, out),
    r = made.record;
  const deal = dealAfter(draft, out),
    turned = useTurned(draft, since),
    now = useStands(draft, out, since ?? at, made, heard),
    waiting = useWaiting(draft, out),
    safe = useSafeNote(plug),
    again = useAgainAfter(market, r?.did === 'closed' ? r.at : null);
  if (out.result === 'unanswered')
    return (
      <Lost market={market} words={out.words} since={since ?? Infinity} presses={out.presses ?? []} atOnce={out.atOnce}>
        <CloseRest rest={rest} />
      </Lost>
    );
  if (out.result === 'refused')
    return (
      <>
        <Head face={<Sign of="warn" />} name="It didn’t go out" sub="Nothing changed" />
        <div className="body">
          {isNotLoaded(out.code) ? (
            <LoadsAgain draft={draft} />
          ) : (
            <>
              <Words warn>{plain(out.words)}</Words>
              <Row id="again" to={{ k: 'sure', draft }} face={<Sign of="check" />} name="Review it again" />
            </>
          )}
          {market ? <Row id="coin" to={coinOf(plug, market)} face={<Face of={b} />} name={`Open market · ${b}`} /> : null}
        </div>
      </>
    );
  /** One that waited may have filled since, so the exchange's record goes before the answer. */
  const got = r ?? { size: out.filled, price: out.price },
    filled = cmp(got.size, '0') > 0,
    buys = draft.do === 'open',
    trade = m?.kind === 'perp',
    need = needs(plug)[0],
    /** What it did to the trade in that market. Null: not known yet. */ became = trade && filled ? becameOf(draft, out, r, p) : null,
    /** It closed something, so what that made is said. */ closes =
      trade && filled && !ofAll && (r?.did ? closed(r) : draft.do === 'close' || became === 'smaller' || became === 'closed');
  /** What went through stands in the lines of the order itself, in what the engine said of it, and in what is protected now. */
  const parts = market && (filled || r) ? left.filter((x) => x.state !== 'done' || x.result) : left;
  const moved = marginDone(draft, m, p, out),
    title = now.title ?? ofAll ?? moved?.title ?? doneTitle(draft, b, trade, filled, became, clear, r, `Bought ${many(got.size, 8)} ${b}`),
    winOffer = safeEnabled && closes && safeLine?.moment === 'win' && isMoneyMove(safeLine.press) ? safeLine : null;
  const next = (id: string, face: string, name: string, page: Page): JSX.Element => (
    <Row id={id} to={page} face={<Sign of={face} />} name={name} />
  );
  return (
    <>
      <Head
        face={<Sign of={clear && !now.warn ? 'check' : 'warn'} />}
        name={title}
        sub={timeWords(made.at ?? at, { hour: '2-digit', minute: '2-digit' })}
      />
      <div className="body">
        {/* What the engine said at the press is only true as long as the order still waits, and what has happened since goes before it. */}
        <div role="status">
          {now.words ? (
            <p className={`lead${now.warn ? ' warn' : ''}`}>{now.words}</p>
          ) : filled || (r?.state && r.state !== 'waits') ? null : (
            <p className="lead">{moved?.words ?? plain(words)}</p>
          )}
        </div>
        {moved?.now.map(([name, figure]) => (
          <Fact key={name} name={name}>
            {figure}
          </Fact>
        ))}
        {out.earned ? (
          <Fact name="It brought">
            <b className={tone(out.earned)}>{cash(out.earned, true)}</b>
          </Fact>
        ) : null}
        {closes && made.amount ? <Fact name={countsWords(made)}>{figureOf(made)}</Fact> : null}
        {r?.arrives?.asset === 'USDC' ? <Fact name="You got">{figureOf(made)}</Fact> : null}
        {market && (filled || r) ? <OrderRows market={market} made={made} got={got} closes={closes} as={Fact} /> : null}
        {turned && (clear || became === 'open') ? (
          <Fact name={`Your ${turned.side} made, after fees`}>
            <b className={tone(turned.result)}>{cash(turned.result, true)}</b>
          </Fact>
        ) : null}
        <div role="status">
          {told.map((x) => (
            <Words key={`${x.market}:${x.at}:${x.review ?? ''}`} warn={!x.reached}>
              {plain(x.words)}
            </Words>
          ))}
        </div>
        {parts.map((x) =>
          // A sentence says itself what didn't happen and why: all of it, never cut off at the end of a line.
          x.state === 'refused' && /[.!]$/.test(x.words) ? (
            <Words key={`${x.market}:${x.words}`} warn>
              {plain(x.words)}
            </Words>
          ) : (
            <Fact key={`${x.market}:${x.words}`} name={plain(x.words)}>
              {x.result ? (
                <span className={tone(x.result)}>{cash(x.result, true)}</span>
              ) : x.state === 'done' ? (
                'done'
              ) : (
                <span className="warn">{x.state === 'refused' ? 'not done' : 'no answer yet'}</span>
              )}
            </Fact>
          ),
        )}
        {p && trade && !now.reads && became !== 'closed' && (filled || !buys) ? (
          <GuardedNow market={p.market} as={Fact} />
        ) : trade && filled && became === 'open' && stopSent(draft) ? (
          <GuardSoon as={Fact} />
        ) : null}
        <CloseRest rest={rest} />
        {waiting.left ? (
          <>
            <Words warn>{waiting.left.words}</Words>
            <Row id="waiting" to={{ k: 'sure', draft: waiting.left.cancel }} face={<Sign of="clock" />} name={waiting.left.name} />
          </>
        ) : null}
        <Others but={draft.do === 'protect' ? market : null} ended={became === 'closed' ? market : null} />
        {winOffer ? (
          <>
            <Words>{winOffer.words}</Words>
            <Row
              id="safe-win"
              to={{ k: 'suremoney', draft: winOffer.press as Extract<typeof winOffer.press, { do: 'move' }> }}
              face={<Sign of="between" />}
              name={winOffer.button ?? 'Move to wallet'}
            />
          </>
        ) : null}
        <EndNote market={market} closedAt={r?.did === 'closed' ? r.at : null} />
        <Part name="Actions" />
        {again ? <Row id="again" press={again} face={<Sign of="clock" />} name={AGAIN} /> : null}
        {plug.deal && deal ? next('deal', 'line', 'View trade history', deal) : null}
        {market ? next('coin', 'chart', `Open market · ${m?.name ?? b}`, coinOf(plug, market)) : null}
        {market && buys
          ? next('alert', 'bell', 'Set price alert', { k: 'alert', id: (coinOf(plug, market) as { id: string }).id, market })
          : null}
        {next('next', 'clock', 'Upcoming', { k: 'next' })}
        {!need && now.stands && waiting.none && safe.clear && (market ? clear : every) ? <Words>No action needed.</Words> : null}
        <Soonest most={rows - 14} ended={became === 'closed' ? market : null} />
      </div>
    </>
  );
}
