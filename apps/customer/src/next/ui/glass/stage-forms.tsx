/** The forms at the right of the chart: buy, sell, long, short, a stop, a target, an alert, one order. What they ask of the engine is what they always asked; the review comes in their own place. */
import { alertSubtext, hasPlace, isOpen, followsName, goesSays } from '../../base/alerts.ts';
import { TRAIL_WAYS, trailBehind, trailLabel, TRAILS } from '../../base/trail.ts';
import { useTrail } from '../../base/use-trail.ts';
import { heldByUs, openPart } from '../../base/cover.ts';
import { shownOpenSums } from '../../base/dollars.ts';
import { impactLine } from '../../base/draft-impact-words.ts';
import { oneLineOn } from '../../base/one-line.ts';
import { still } from '../../base/still.ts';
import { cover, veil } from '../../base/veil.ts';
import { isWithout, stillGoes } from '../../base/fired.ts';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type JSX, type ReactNode } from 'react';
import { abs, add, cmp, div, isDec, mul, sub, toStep } from '../../base/dec.ts';
import { nearest, noLess } from '../../base/cents.ts';
import { goesItself, stopEntry } from '../../base/distance.ts';
import { percent, stopAway, stopsAway } from '../../base/offer.ts';
import { did } from '../../base/command/did.ts';
import { STOP_SAYS, losesAt, reviewStop, winsAt, endLabel, onLine, sinceAt } from '../../base/exits.ts';
import { stopCap, stopNoun } from '../../base/stop-words.ts';
import { aheadSays, asItStands, exitChange, endAhead, endAt, endMakes, splitSays } from '../../base/held.ts';
import { firstAmounts, firstQuestion, useBegins } from '../../base/first-order.ts';
import { LOSS_LEVERAGE } from '../../base/loss.ts';
import { useNeverOrdered, useStranger } from '../../base/never-ordered.ts';
import { startsAt, stopFor } from '../../base/their-stop.ts';
import { ALERT_SAVING, ALERT_SET, PRICE_ALERT, SAVE_ALERT, alertCondition, useWhileOpen } from '../../base/tell-here.ts';
import { STOP_DISTANCE, marginStore, ticketOptions } from '../../base/ticket-terms.ts';
import { readMargin, ticketTerms } from '../../base/ticket-begins.ts';
import { useLive } from '../../base/use-live.ts';
import { beginReview } from '../../base/warm-review.ts';
import type { Bill, Book, Dec, Draft, Live, MarketId, Preview, Problem, Quote } from '../../plug.ts';
import type { SafeMoneySetting } from '../../plug/safe-money.ts';
import type { Alert } from '../../plug/markets.ts';
import type { SaleAsk } from '../../plug/money.ts';
import { mostLost, withoutStop } from '../columns/no-stop.ts';
import { holds, standingAims } from '../../base/targets.ts';
import { standingFields, useTargets } from '../../base/use-targets.ts';
import { MoreTargets, TargetList } from '../columns/target-list.tsx';
import { OrderNote } from '../columns/note.tsx';
import { buysWith } from '../../base/free-in.ts';
import { sells } from '../columns/can.ts';
import { youCanUse } from '../columns/can-pay.ts';
import { LossLine } from '../columns/LossLine.tsx';
import { NotOwned, Opened, StartsWith, WithStop } from '../first/with-stop.tsx';
import { REDUCTIONS, useTradeAmount } from '../columns/trade-amount.ts';
import { useTrouble } from '../columns/trouble.ts';
import { useMarks } from '../columns/coin.tsx';
import { Away, Face, day, hour, marketsBy, plain, useKnown, useMarket, usePlug, when } from '../columns/kit.tsx';
import {
  amountSaid,
  good,
  stepOf,
  useDoor,
  useStepOf,
  typedNumber,
  useAsset,
  useHeld,
  useSaleBalance,
  useFreeIn,
} from '../columns/pieces.tsx';
import { cash, many, pct, priced, tone } from '../columns/figure.ts';
import { gets, makes } from '../columns/cents.ts';
import { costs } from '../columns/cents-of.ts';
import { unsureIn, withoutDoubt } from '../../base/command/field-number.ts';
import { plainly } from '../columns/number.ts';
import { useMarginForm, type End as Ending, type Way } from '../columns/margin.ts';
import { baseOf, known } from '../columns/trail.ts';
import { Condition, KINDS, TellInside } from '../alerts/later.ts';
import { Lens } from './parts.tsx';
import { others, useShown } from './stage-lines.ts';
import { Could, TradeCard, Usual, useGo } from './stage-own.tsx';
import { Big, Group, Lever, Line, Picks, Press, Say, Small, Tell, entered, onItsWay, useBack, useTyped } from './stage-parts.tsx';
import { Ends, OrderSlip, Review, ReviewSale } from './stage-sure.tsx';
import { useRecord } from '../columns/made.ts';
import { Fresh, Now } from '../columns/fresh.tsx';
import { useKept, useOn } from '../columns/kept.ts';
import { Why } from '../columns/state.tsx';
import { useNoneInTrading } from '../columns/state-move.tsx';

const NO_QUOTE: Live<Quote> = { read: () => ({ is: 'loading' }), watch: () => () => {} },
  NO_BOOK: Live<Book> = { read: () => ({ is: 'loading' }), watch: () => () => {} };
const worst = (all: readonly Problem[] | undefined): Problem | undefined => all?.find((p) => p.weight === 'stops') ?? all?.[0];

/**
 * The review stands in the place of the form, and the form waits under it with everything that was typed. What was asked for is frozen: a price that moves
 * by itself changes nothing in it, and going back takes the review away, so that never an older figure stands beside a newer one.
 */
export function useAsk<T>(): [T | null, (x: T) => void, () => void] {
  const [asked, ask] = useState<T | null>(null);
  useBack(!!asked, () => ask(null));
  return [asked, ask, () => ask(null)];
}
export const Form = ({ asked, review, children }: { asked: boolean; review: ReactNode; children: ReactNode }): JSX.Element => (
  <>
    {asked ? review : null}
    <div className="form" hidden={asked}>
      {children}
    </div>
  </>
);
export const Head = ({ children, more }: { children: ReactNode; more?: ReactNode }): JSX.Element => (
  <div className="f-head">
    {children}
    {more}
  </div>
);

// ---------------------------------------------------------------- long and short
/** One of several targets on the chart, with what its own part makes. */
const partWord = (v: Preview | null | undefined, at: Dec, i: number, yet = false): string => {
  const one = v?.targets?.find((x) => cmp(x.at, at) === 0);
  return `Take profit ${i + 1}${yet ? ', not set yet' : ''}${one?.makes ? `${yet ? ':' : ''} ${makes(one.makes)}${one.ahead ? ' from now' : ''}` : ''}`;
};
/** One end of a trade: what it brings when it gets there, where that is, and how to move it. The same line lies on the chart. */
function End({
  what,
  label,
  brings,
  price,
  away,
  set,
  picks,
  none,
  go,
  wrong,
  near,
}: {
  what: 'Stop' | 'Take profit';
  label?: string;
  brings: Dec | null;
  price: string;
  away: string | null;
  set(v: string): void;
  picks: readonly (readonly [string, string])[];
  none: boolean;
  go(): void;
  wrong: boolean;
  /** The price of now. */ near: string | null | undefined;
}): JSX.Element {
  const typed = useTyped(none ? '' : price, set, false, { near });
  const shown = label ?? what;
  return (
    <div className={`end ${what.toLowerCase()}${none ? ' none' : ''}${wrong ? ' wrong' : ''}`}>
      <span>
        {shown}
        {away && brings ? <small>{away}</small> : null}
      </span>
      <strong className={none ? (what === 'Stop' ? 'warn' : '') : brings ? tone(brings) : ''}>
        {none ? 'None' : brings ? makes(brings) : (away ?? '–')}
      </strong>
      <label>
        <i>at</i>
        <input
          {...typed}
          placeholder={price || 'no price'}
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          aria-label={`${shown} price`}
          onKeyDown={(e) => entered(e, go)}
        />
      </label>
      <Picks label={`${shown}, how far away`} near of={picks} on={none ? 'none' : price} set={set} />
    </div>
  );
}
/** To the cent, as every sum of dollars is said here. */
/** Now, or when the price gets there. */
const WHEN = [
  ['now', 'Market'],
  ['at', 'Limit'],
  ['stop entry', 'Stop entry'],
] as const;
type When = (typeof WHEN)[number][0];
const NO_BILLS: Live<readonly Bill[]> = still<readonly Bill[]>({ is: 'known', value: [], at: 0 });
const NO_SAFE_SETTING: Live<SafeMoneySetting> = still<SafeMoneySetting>({
  is: 'known',
  value: { target: null, updatedAt: null, winHandledAt: null },
  at: 0,
});

export function TradeForm({
  id,
  market,
  side: first,
  amount: said,
  lever: times,
  at: waits,
  stop: end,
  target: goal,
}: {
  id: string;
  market: MarketId;
  side: 'long' | 'short';
  amount?: string;
  lever?: number;
  at?: Dec;
  stop?: Dec;
  target?: Dec;
}): JSX.Element {
  const plug = usePlug(),
    a = useAsset(id),
    m = useMarket(market),
    account = useKnown(plug.account),
    positions = useKnown(plug.positions),
    billsFeed = useLive(plug.bills ?? NO_BILLS),
    bills = billsFeed.is === 'known' ? billsFeed.value : undefined,
    safeOn = oneLineOn() && Boolean(plug.safeMoney),
    safeSettingFeed = useLive(safeOn && plug.safeMoney ? plug.safeMoney.setting : NO_SAFE_SETTING),
    safeSetting = safeSettingFeed.is === 'known' ? safeSettingFeed.value : undefined,
    hasBills = bills?.some((b) => !b.locked) ?? false,
    hasSafeTarget = Boolean(safeOn && safeSetting?.target && cmp(safeSetting.target, '0') > 0),
    safeOrBillsUnread =
      (Boolean(plug.bills) && billsFeed.is !== 'known') || (safeOn && Boolean(plug.safeMoney) && safeSettingFeed.is !== 'known'),
    quote = known(useLive(plug.quote(market))),
    mark = quote?.mark,
    picks = useKnown(marginStore(plug)),
    options = useKnown(ticketOptions(plug)),
    all = useMarks(a);
  useKnown(plug.previewChanges);
  useKnown(hasBills || hasSafeTarget ? plug.money?.places : undefined);
  useKnown(hasBills || hasSafeTarget ? plug.money?.gaps : undefined);
  const most = m?.maxLeverage || 1,
    [side, turn] = useState(first),
    [pulled, pull] = useState<number | null>(times ?? null),
    [stop, put] = useState<string>(end ?? ''),
    [target, aim] = useState<string>(goal ?? ''),
    up = side === 'long',
    manyTargets = useKnown(plug.manyTargets) === true,
    canBreak = useKnown(plug.stopEntries) === true,
    [asked, ask, back] = useAsk<Draft>();
  // The market's rules and its book are read while the form opens, so that the first digit is answered at once. Looking ahead never acts.
  useEffect(() => {
    plug.preview({
      do: 'open',
      market,
      side: 'long',
      size: { in: 'quote', amount: '100' },
      kind: 'market',
      leverage: '1',
      stop: 'none',
      target: 'none',
    });
    return plug.book(market).watch(() => {});
  }, [plug, market]);
  const [chosen, wait] = useState<When>(waits ? 'at' : 'now'),
    [rest, lay] = useState<string>(waits ?? ''),
    limit = chosen === 'at' ? good(rest) : null,
    {
      same,
      against,
      text,
      set: write,
      share,
      pick,
      amount,
      worth,
      part,
      blocked,
      previous,
    } = useTradeAmount(market, side, said ?? '', limit, m?.sizeStep),
    less = !!against,
    /** A stop entry opens or adds. While the other side is open this form only makes that one smaller. */
    when = less && chosen === 'stop entry' ? 'now' : chosen,
    breaks = when === 'stop entry' ? good(rest) : null,
    /** What it waits for, either way. */ waitsFor = limit ?? breaks,
    /** What its stop and its target are counted from. */ from = limit ? startsAt(side, limit, quote) : (breaks ?? mark),
    set = (v: string): void => {
      pick(null);
      write(v);
    },
    /** What stands on the desk's ticket for this market stands here too. */
    onTicket = m
      ? ticketTerms(m, same ?? undefined, readMargin(picks?.[market]), options?.leverage ?? LOSS_LEVERAGE, null).leverage
      : LOSS_LEVERAGE,
    lever = pulled ?? Number(onTicket),
    /** The very first order: one question, and one sentence with its stop. What came along with it, or stands on the ticket, is never hidden. */
    never = useNeverOrdered(plug, m?.kind === 'perp'),
    stranger = useStranger(plug, m?.kind === 'perp'),
    begins = useBegins(never || stranger, !!text) && !less && !same,
    [opened, expand] = useState<boolean | null>(null),
    firstSaid = useRef<HTMLParagraphElement>(null),
    changeStop = (): void => {
      expand(true);
      requestAnimationFrame(() => firstSaid.current?.closest('.form')?.querySelector<HTMLInputElement>('.end.stop input')?.focus());
    },
    free = useFreeIn(account, m, same, String(lever), side);
  const targets = useTargets({ offered: manyTargets && !against && !breaks, side, from, step: (x) => m?.priceStep(x) ?? '1', one: aim });
  /** The one sentence says an order at the market with a stop. Whatever else stands in the order keeps the whole form open. */
  const more = when !== 'now' || lever !== 1 || !!target || targets.fields.length > 0,
    details = more || (opened ?? !!end),
    simple = begins && !details;
  const at = (part: number): Dec =>
      from && m ? toStep(mul(from, String(1 + (up ? -part : part)), 'half-up'), m.priceStep(from), 'half-up') : '',
    weighs = { value: amount && same ? add(same.value, amount) : amount, equity: account?.equity },
    offer = useKept([text, side, waitsFor, m?.id, !!mark, !!account, begins], () =>
      from && m ? at(Number(stopAway(begins ? STOP_DISTANCE : '0.03', weighs))) : null,
    ),
    typedStop = typedNumber(stop),
    typedTarget = typedNumber(target),
    /** Something stands there that is no price: nothing else is put in its place. */ unread = less
      ? null
      : stop !== 'none' && typedStop === null
        ? 'stop'
        : targets.fields.length > 0
          ? targets.fields.some((one) => !good(one.at) || !good(one.percent))
            ? 'target'
            : null
          : typedTarget === null
            ? 'target'
            : null,
    stopAt =
      less || stop === 'none' ? 'none' : typedStop === undefined ? (stopFor(same?.stop?.trigger, side, waitsFor) ?? offer) : typedStop,
    targetAt = less
      ? null
      : targets.draft
        ? targets.draft.target === 'none'
          ? null
          : targets.draft.target
        : typedTarget === undefined
          ? (same?.target?.trigger ?? null)
          : typedTarget;
  // While it only makes that one smaller it can do nothing else: a price that dips a moment later never turns it into a trade of its own, without a stop.
  const how = limit ? { kind: 'limit' as const, price: limit } : { kind: 'market' as const },
    draft: Draft | null =
      blocked || (when !== 'now' && !waitsFor)
        ? null
        : less
          ? part
            ? { do: 'close', market, share: part, ...how }
            : null
          : amount && stopAt && !unread
            ? {
                do: 'open',
                market,
                side,
                size: { in: 'quote', amount },
                ...how,
                ...(breaks ? { when: breaks } : {}),
                leverage: String(lever),
                stop: stopAt,
                target: targetAt ?? 'none',
                ...targets.draft,
              }
            : null;
  const v: Preview | null = draft ? plug.preview(draft) : null,
    sums = shownOpenSums(v),
    hidden = useSyncExternalStore(veil.watch, veil.on),
    trouble = useTrouble(v?.problems, !less),
    anew = useDoor(true),
    /** All that holds a stranger back in their first order is that they have no account: it says what the order does, and its button makes one. */
    signsUp = stranger && begins && trouble?.field === 'account',
    missing = useStepOf(trouble),
    asks = signsUp ? (anew ?? missing) : missing,
    ready = !!draft && trouble?.weight !== 'stops',
    // What is open in this market already can go with it: a new order adds to that.
    besides = positions?.filter((p) => p.market !== market),
    hasContext = !!besides?.length || hasBills || hasSafeTarget || safeOrBillsUnread,
    sizingPx = waitsFor ?? (side === 'long' ? (v?.worst ?? v?.price ?? from ?? null) : (v?.price ?? from ?? null)),
    impactNotice =
      !less && !blocked && !unread && trouble?.weight !== 'stops'
        ? impactLine(v?.impact, {
            base: a?.symbol ?? '',
            price: sizingPx,
            sizeStep: m?.sizeStep ?? null,
            hasContext,
            sized: Boolean(draft?.do === 'open' && v?.size),
            availableAfter: sums.freeAfter,
            exactAfterFree: v?.after?.free ?? null,
          })
        : null,
    go = (): void => {
      if (draft && ready) ask(draft);
      else if (draft) plug.tried?.(draft);
    };
  const far = (p: string | null): string | null => {
      if (!p || p === 'none' || !from || !isDec(p)) return null;
      const way = abs(sub(div(p, from, 'half-up'), '1'));
      // Further than ten times the price nobody reads the figure any more, and it would run out of its box.
      return cmp(way, '10') > 0 ? 'over 1,000% away' : `${pct(way, 1, false)} away`;
    },
    near = (s: 'long' | 'short', w: When = when): Dec => {
      const by = w === 'stop entry' ? (s === 'long' ? '1.01' : '0.99') : s === 'long' ? '0.98' : '1.02';
      return mark && m ? toStep(mul(mark, by, 'half-up'), m.priceStep(mark), 'half-up') : '';
    },
    brings = losesAt(draft, v),
    wins = targetAt ? winsAt(v) : null,
    spot = !asked,
    aside = v?.after.marginUsed && v.before.marginUsed ? sub(v.after.marginUsed, v.before.marginUsed) : null;
  // Added to a trade, its own stop and target are the ones that are set here: where they stood is said once, and only when they move.
  const stand = others(all).flatMap((l) =>
    !same || (l.kind !== 'stop' && l.kind !== 'target')
      ? [l]
      : (l.kind === 'stop' ? stopAt : targetAt) === l.price
        ? []
        : [{ ...l, id: `was:${l.kind}`, word: `${l.word} until now`, kind: 'was' as const }],
  );
  useShown({
    market,
    press: spot
      ? (p) => {
          if (when === 'now') wait('at');
          lay(p);
        }
      : undefined,
    lines: [
      ...stand,
      ...(waitsFor
        ? [
            {
              id: 'new:at',
              price: waitsFor,
              word: less ? 'Close here' : breaks ? (up ? 'Buy above' : 'Sell below') : `${up ? 'Long' : 'Short'} here`,
              kind: 'new' as const,
              bright: true,
              drag: spot ? lay : undefined,
            },
          ]
        : []),
      ...(stopAt && stopAt !== 'none'
        ? [
            {
              id: 'new:stop',
              price: stopAt,
              word: brings ? `${stopCap(side)} ${makes(brings)}` : stopCap(side),
              kind: 'stop' as const,
              bright: true,
              drag: spot ? put : undefined,
            },
          ]
        : []),
      ...(targetAt
        ? [
            {
              id: 'new:target',
              price: targetAt,
              word: v?.targets ? partWord(v, targetAt, 0) : wins ? `Take profit ${makes(wins)}` : 'Take profit',
              kind: 'target' as const,
              bright: true,
              drag: spot ? (targets.fields.length > 0 ? targets.pull : aim) : undefined,
            },
          ]
        : []),
      ...targets.fields.flatMap((one, i) =>
        one.at !== targetAt && good(one.at)
          ? [{ id: `new:target:${i}`, price: one.at, word: partWord(v, one.at, i), kind: 'target' as const, bright: true }]
          : [],
      ),
    ],
    bands: [
      ...(stopAt && stopAt !== 'none' ? [{ to: stopAt, good: false, from: waitsFor ?? undefined }] : []),
      ...(targetAt ? [{ to: targetAt, good: true, from: waitsFor ?? undefined }] : []),
    ],
  });
  const turnTo = (s: 'long' | 'short'): void => {
      if (s === side) return;
      turn(s);
      pick(null);
      put('');
      aim('');
      targets.clear();
      lay(when === 'now' ? '' : near(s));
    },
    start = (w: When): void => {
      wait(w);
      if (w === 'stop entry') targets.clear();
      if (w !== 'now' && (w !== when || !rest)) lay(near(side, w));
    },
    there = !!limit && !!mark && (up ? cmp(limit, mark) >= 0 : cmp(limit, mark) <= 0),
    liq = v?.liquidation.after ?? null,
    firsts = begins ? firstAmounts(free, stranger) : [],
    loss = begins ? (reviewStop(draft ?? undefined, v).makes ?? v?.bare?.stop ?? null) : null,
    firstLine =
      !begins || !m || !stopAt || stopAt === 'none' || (trouble && !signsUp) ? null : v?.size && loss ? (
        <LossLine
          side={side}
          size={many(v.size, 8)}
          coin={m.base}
          at={priced(m, stopAt)}
          cost={cash(noLess(abs(loss)))}
          before={!!v.bare?.stop}
          edit={changeStop}
        />
      ) : amount && !signsUp ? null : (
        `${stopCap(side)} ${priced(m, stopAt)}. It closes the trade by itself there.`
      );
  return (
    <Form asked={!!asked} review={asked ? <Review draft={asked} back={back} /> : null}>
      {simple ? (
        <Head more={<small>{up ? 'You earn when it rises' : 'You earn when it falls'}</small>}>
          <b>{`${up ? 'Buy' : 'Short'} ${a?.name ?? id}`}</b>
        </Head>
      ) : (
        <Head
          more={
            <small>
              {less
                ? part === '1'
                  ? `This closes your ${against.side}`
                  : `Your ${against.side} gets smaller`
                : up
                  ? 'You earn when it rises'
                  : 'You earn when it falls'}
            </small>
          }
        >
          <Lens<'long' | 'short'>
            label="Which way"
            of={[
              ['long', 'Long'],
              ['short', 'Short'],
            ]}
            on={side}
            set={turnTo}
          />
        </Head>
      )}
      <Big
        label={begins ? firstQuestion(side) : 'Worth'}
        dollars
        counts="dollars"
        value={share && v?.value ? nearest(v.value).replace(/\.\d$/, (x) => `${x}0`) : text}
        set={set}
        go={go}
        wrong={trouble?.field === 'size' && trouble.weight === 'stops'}
        under={
          <>
            <span>{v?.size ? `${many(v.size)} ${a?.symbol ?? ''}` : ' '}</span>
            <span>{signsUp ? null : youCanUse(account, free)}</span>
          </>
        }
      />
      <Picks
        label="How much"
        on={less ? (share ?? '') : text}
        of={
          less
            ? REDUCTIONS
            : firsts.length
              ? firsts
              : [
                  ['$100', '100'],
                  ['$500', '500'],
                  ['$1,000', '1000'],
                  ['$5,000', '5000'],
                ]
        }
        set={
          less
            ? (v) => {
                write('');
                pick(v);
              }
            : set
        }
      />
      {begins ? <NotOwned side={side} of={a} name={m?.base ?? ''} /> : null}
      {begins ? (
        <>
          <p ref={firstSaid} className="say-so first-line" role="status">
            {firstLine}
          </p>
          {more ? null : (
            <button type="button" className="first-more" aria-expanded={details} onClick={() => expand(!details)}>
              Details
            </button>
          )}
        </>
      ) : null}
      {simple ? null : (
        <div className="f-when">
          <Lens<When> label="When" of={canBreak && !less ? WHEN : WHEN.slice(0, 2)} on={when} set={start} />
          {when !== 'now' ? (
            <Small
              label={when === 'stop entry' ? 'Trigger price' : 'Limit price'}
              dollars
              value={rest}
              near={mark}
              set={lay}
              go={go}
              placeholder={m ? priced(m, mark) : ''}
            />
          ) : (
            <small>
              {mark ? (
                <>
                  {priced(m, mark)} <Now market={market} />, or press on the chart
                </>
              ) : null}
            </small>
          )}
        </div>
      )}
      {there ? <Say>The price is there already, so this goes out at once.</Say> : null}
      {breaks ? <Say>{goesItself(up)}</Say> : null}
      {less ? (
        <div className="lever-box">
          <p>
            {previous} a {against.side} worth <b>{cash(worth)}</b>
            {limit ? ' at that price' : ''}. {part === '1' ? 'This closes all of it.' : part ? 'This closes part of it.' : null}
          </p>
        </div>
      ) : simple ? null : (
        <div className="lever-box">
          <Lever value={lever} most={most} set={pull} />
          <p>
            {aside && sub(aside, '0') !== '0' && !aside.startsWith('-') ? (
              <>
                You set <b>{cash(aside)}</b> aside.{' '}
                {/* A buy at market is counted from the worst price it may get (`sizingPrice`), so it takes a little less than was typed. */}
                {side === 'long' && !limit && amount && v?.worst ? (
                  <>
                    Sized at the worst fill, to stay within <b>{cash(amount)}</b>.{' '}
                  </>
                ) : null}
              </>
            ) : (
              <>{lever === 1 ? 'Only your own money' : `${lever} times your own money`}. </>
            )}
            {v?.noLiquidationAfter ? (
              'No price liquidates it.'
            ) : liq ? (
              <>
                It is liquidated at <b>{priced(m, liq)}</b>.
              </>
            ) : null}
            {same ? <> You add to your {side}, so all of this counts for the whole trade.</> : null}
          </p>
        </div>
      )}
      {less ? (
        v ? (
          <Ends old v={v} m={m} side={side} />
        ) : null
      ) : simple ? null : (
        <div className="ends">
          <End
            what="Stop"
            near={mark}
            label={stopCap(side)}
            brings={brings}
            price={stop === 'none' ? '' : stop || (stopAt ?? '')}
            away={stopAt === 'none' ? null : far(stopAt)}
            none={stopAt === 'none'}
            set={put}
            go={go}
            wrong={unread === 'stop' || (trouble?.field === 'stop' && trouble.weight === 'stops')}
            picks={[
              ...stopsAway(weighs, 4).map((x) => [percent(x), at(Number(x))] as const),
              ...(same?.stop ? [] : [['None', 'none'] as const]),
            ]}
          />
          {targets.fields.length === 0 ? (
            <End
              what="Take profit"
              near={mark}
              brings={wins}
              price={target || (targetAt ?? '')}
              away={far(targetAt)}
              none={!targetAt}
              set={(x) => aim(x === 'none' ? '' : x)}
              go={go}
              wrong={unread === 'target' || (trouble?.field === 'target' && trouble.weight === 'stops')}
              picks={[
                ['3%', at(-0.03)],
                ['5%', at(-0.05)],
                ['10%', at(-0.1)],
                ['20%', at(-0.2)],
                ...(same?.target ? [] : [['None', 'none'] as const]),
              ]}
            />
          ) : null}
        </div>
      )}
      {less || targets.fields.length === 0 ? null : <TargetList targets={targets} near={mark} parts={v?.targets} />}
      {less || simple ? null : <MoreTargets targets={targets} at={targetAt} />}
      {blocked ? <Say warn>{blocked}</Say> : null}
      {unread ? (
        <Say warn>
          {targets.fields.length > 0 && unread === 'target'
            ? 'Enter a price and a size for each take profit.'
            : `This ${unread} can’t be read as a price.`}
        </Say>
      ) : null}
      {begins ? <Opened signsUp={signsUp} free={trouble ? null : free} /> : null}
      {signsUp ? <StartsWith /> : trouble && !(less && trouble.weight !== 'stops') ? <Say warn>{plain(trouble.words)}</Say> : null}
      {hasContext && !less && !blocked && !unread && trouble?.weight !== 'stops' ? (
        <div className="impact-slot">
          {impactNotice ? (
            <p className={`say-so impact${impactNotice.warn ? '' : ' unknown'}`} role="status">
              {impactNotice.parts.map((part, idx) => {
                const line = hidden ? cover(part.text) : part.text;
                return part.red ? (
                  <span key={idx} className="impact-mark">
                    {line}
                  </span>
                ) : (
                  line
                );
              })}
              {impactNotice.cutLabel && impactNotice.safeQuote && cmp(impactNotice.safeQuote, '0') > 0 ? (
                <button type="button" className="impact-cut" onClick={() => set(impactNotice.safeQuote!)}>
                  {hidden ? cover(impactNotice.cutLabel) : impactNotice.cutLabel}
                </button>
              ) : null}
            </p>
          ) : null}
        </div>
      ) : null}
      {stopAt === 'none' && !less ? <Say warn>Without a stop all of it can go.</Say> : null}
      <Press press={go} begins={() => beginReview(plug, draft)} tries={go} off={!ready} step={asks}>
        {draft || unread || blocked ? <Fresh market={market}>Review</Fresh> : 'Type how much'}
      </Press>
      {simple ? null : (
        <>
          <OrderNote market={market} held={same ?? against} />
          {a && good(text) && !against ? <Could a={a} worth={good(text)!} short={!up} least={mostLost(account, market, besides)} /> : null}
          <TradeCard market={market} a={a} quiet />
          {a ? <Usual a={a} /> : null}
        </>
      )}
    </Form>
  );
}

// ---------------------------------------------------------------- buying and selling a coin
/** A coin that lies in the wallet is sold there. Only one that was bought in trading is sold in trading. */
export function SwapForm({
  id,
  way: first,
  amount,
  at,
  pick,
  turned,
}: {
  id: string;
  way: 'buy' | 'sell';
  amount?: string;
  /** The price it waits for, when a sentence said one. */ at?: Dec;
  /** Where the money comes from, when their own wallet can trade this coin too: then this form is about trading alone. */ pick?: ReactNode;
  turned?: (way: 'buy' | 'sell') => void;
}): JSX.Element {
  const plug = usePlug(),
    a = useAsset(id),
    sym = a?.symbol,
    mine = (useKnown(plug.holdings) ?? []).filter((h) => h.asset === sym && cmp(h.amount, '0') > 0),
    wallet = mine.some((h) => h.where === 'wallet'),
    here = mine.some((h) => h.where === 'trading'),
    could = !!a && sells(plug, a, mine),
    [way, turn] = useState(first),
    // What lies in the wallet goes at the price of now. Only what lies in trading can wait for one.
    [from, take] = useState<'wallet' | 'trading'>(at && here ? 'trading' : 'wallet'),
    was = useRef(wallet);
  if (wallet) was.current = true;
  const [asked, ask, back] = useAsk<Draft | SaleAsk>(),
    sale = !pick && way === 'sell' && !!plug.money?.sale && was.current && from === 'wallet',
    typed = first === way && amount ? { amount } : {};
  const head = (
    <Head
      more={
        sale && here ? (
          <button type="button" className="r-back" onClick={() => take('trading')}>
            Sell what lies in trading
          </button>
        ) : (
          <small>
            {way === 'buy'
              ? 'It is yours, and it stays in trading'
              : sale
                ? 'The dollars land in your wallet'
                : 'You get dollars in trading'}
          </small>
        )
      }
    >
      {could || first === 'sell' ? (
        <Lens<'buy' | 'sell'>
          label="Which way"
          of={[
            ['buy', 'Buy'],
            ['sell', 'Sell'],
          ]}
          on={way}
          set={(to) => {
            turn(to);
            turned?.(to);
          }}
        />
      ) : (
        <b>Buy {sym}</b>
      )}
    </Head>
  );
  return (
    <Form
      asked={!!asked}
      review={!asked ? null : 'do' in asked ? <Review draft={asked} back={back} /> : <ReviewSale ask={asked} back={back} />}
    >
      {head}
      {pick}
      {sale ? (
        <Sell key="wallet" id={id} ask={ask} {...typed} />
      ) : (
        <Exchange key={way} id={id} way={way} ask={ask} still={!!asked} {...typed} {...(first === way && at ? { at } : {})} />
      )}
    </Form>
  );
}
function Exchange({
  id,
  way,
  amount,
  at: first,
  ask: review,
  still,
}: {
  id: string;
  way: 'buy' | 'sell';
  amount?: string;
  at?: Dec;
  ask(d: Draft): void;
  still: boolean;
}): JSX.Element {
  const plug = usePlug(),
    a = useAsset(id),
    m = useMarket(a?.own),
    account = useKnown(plug.account),
    positions = useKnown(plug.positions),
    billsFeed = useLive(plug.bills ?? NO_BILLS),
    bills = billsFeed.is === 'known' ? billsFeed.value : undefined,
    safeOn = oneLineOn() && Boolean(plug.safeMoney),
    safeSettingFeed = useLive(safeOn && plug.safeMoney ? plug.safeMoney.setting : NO_SAFE_SETTING),
    safeSetting = safeSettingFeed.is === 'known' ? safeSettingFeed.value : undefined,
    hasBills = bills?.some((b) => !b.locked) ?? false,
    hasSafeTarget = Boolean(safeOn && safeSetting?.target && cmp(safeSetting.target, '0') > 0),
    safeOrBillsUnread =
      (Boolean(plug.bills) && billsFeed.is !== 'known') || (safeOn && Boolean(plug.safeMoney) && safeSettingFeed.is !== 'known'),
    { free: here, words: balance } = useSaleBalance(plug, a?.symbol),
    goTo = useGo(),
    all = useMarks(a),
    quote = known(useLive(a?.own ? plug.quote(a.own) : NO_QUOTE));
  useKnown(plug.previewChanges);
  useKnown(hasBills || hasSafeTarget ? plug.money?.places : undefined);
  useKnown(hasBills || hasSafeTarget ? plug.money?.gaps : undefined);
  useLive(a?.own ? plug.book(a.own) : NO_BOOK);
  const [text, set] = useState(amount ?? ''),
    [coins, count] = useState(way === 'sell'),
    [at, wait] = useState(first ?? ''),
    [kind, turn] = useState<When>(first ? 'at' : 'now'),
    buys = way === 'buy',
    // At a price of its own nothing is about: that is what goes through, or nothing does.
    about = kind === 'at' ? '' : 'about ';
  // "0.01 btc" and "$500" say themselves what they count.
  const said = amountSaid(text, a?.symbol),
    word = said.in,
    inCoins = word ? word === 'coins' : coins,
    n = said.n;
  const ask =
    a && n
      ? {
          from: buys ? 'USDC' : a.symbol,
          to: buys ? a.symbol : 'USDC',
          ...(kind === 'at' && good(at) ? { at: at.trim() } : {}),
          ...(inCoins === buys ? { get: n } : { give: n }),
        }
      : null;
  const s = ask && plug.daily ? plug.daily.swap(ask as never) : null,
    hidden = useSyncExternalStore(veil.watch, veil.on),
    swapPreview = s?.draft ? plug.preview(s.draft) : null,
    trouble = useTrouble(s?.problems, buys),
    asks = useStepOf(trouble),
    ready = !!s?.draft && trouble?.weight !== 'stops' && !(kind === 'at' && !good(at)),
    hasContext = (positions?.some((p) => p.market !== a?.own) ?? false) || hasBills || hasSafeTarget || safeOrBillsUnread,
    inCoinMode = inCoins || Boolean(word),
    swapSizingPx =
      (kind === 'at' ? good(at) : null) ??
      (buys ? (swapPreview?.worst ?? swapPreview?.price ?? quote?.mark ?? null) : (swapPreview?.price ?? quote?.mark ?? null)),
    swapSums = shownOpenSums(swapPreview),
    impactNotice =
      trouble?.weight !== 'stops'
        ? impactLine(swapPreview?.impact, {
            base: a?.symbol ?? '',
            price: swapSizingPx,
            sizeStep: m?.sizeStep ?? null,
            unit: inCoinMode ? 'coin' : 'usd',
            hasContext,
            sized: Boolean(s?.draft?.do === 'open' && swapPreview?.size),
            availableAfter: swapSums.freeAfter,
            exactAfterFree: swapPreview?.after?.free ?? null,
          })
        : null,
    go = (): void => {
      if (s?.draft && ready) review(s.draft);
    };
  const gives = !!ask && 'give' in ask,
    other = gives ? s?.gets : s?.gives,
    sum = (x: { asset: string; amount: Dec }): string =>
      x.asset === 'USDC' ? (gives ? gets : costs)(x.amount) : `${many(x.amount, 8)} ${x.asset}`,
    stepped = (p: Dec): Dec => (m ? toStep(p, m.priceStep(p), 'half-up') : p);
  const start = (k: When): void => {
    turn(k);
    if (k === 'at' && !at && quote?.mark && m) wait(stepped(mul(quote.mark, buys ? '0.98' : '1.02', 'half-up')));
  };
  useShown({
    market: a?.own ?? undefined,
    press: still
      ? undefined
      : (p) => {
          turn('at');
          wait(stepped(p));
        },
    lines: [
      ...others(all),
      ...(kind === 'at' && good(at)
        ? [
            {
              id: 'new:at',
              price: at.trim(),
              word: buys ? 'Buy here' : 'Sell here',
              kind: 'new' as const,
              bright: true,
              drag: still ? undefined : (p: Dec) => wait(stepped(p)),
            },
          ]
        : []),
    ],
  });
  return (
    <>
      <Big
        said
        counts={inCoins ? { most: buys ? (quote?.mark ? div(buysWith(account) ?? '0', quote.mark, 'floor') : null) : here } : 'dollars'}
        label={buys ? (inCoins ? 'You get' : 'You pay') : inCoins ? 'You sell' : 'You get'}
        dollars={!inCoins && !text.trim().startsWith('$')}
        value={text}
        set={set}
        go={go}
        wrong={trouble?.weight === 'stops'}
        units={
          word
            ? undefined
            : {
                of: [
                  ['usd', '$'],
                  ['coin', a?.symbol ?? ''],
                ],
                on: inCoins ? 'coin' : 'usd',
                set: (x) => count(x === 'coin'),
              }
        }
        under={
          <>
            <span>
              {other ? (
                <>
                  {`${gives ? 'You get' : buys ? 'You pay' : 'You sell'} ${about}`}
                  <b>{sum(other)}</b>
                </>
              ) : (
                ' '
              )}
            </span>
            <span>{buys ? youCanUse(account, buysWith(account)) : balance}</span>
          </>
        }
      />
      {buys ? (
        <Picks
          label="How much"
          on={text}
          of={
            inCoins
              ? [
                  ['0.001', '0.001'],
                  ['0.01', '0.01'],
                  ['0.1', '0.1'],
                  ['1', '1'],
                ]
              : [
                  ['$25', '25'],
                  ['$100', '100'],
                  ['$500', '500'],
                  ['$1,000', '1000'],
                  ['$5,000', '5000'],
                ]
          }
          set={set}
        />
      ) : (
        <Picks
          label="How much"
          on={text}
          of={(
            [
              ['A quarter', '0.25'],
              ['Half', '0.5'],
              ['All of it', '1'],
            ] as const
          ).map(([w, k]) => [w, here === null ? '' : mul(here, k, 'floor')])}
          set={(x) => {
            count(true);
            set(x);
          }}
        />
      )}
      <div className="f-when">
        <Lens<When> label="When" of={WHEN} on={kind} set={start} />
        {kind === 'at' ? (
          <Small
            label="Limit price"
            dollars
            value={at}
            near={quote?.mark}
            set={wait}
            go={go}
            placeholder={m ? priced(m, quote?.mark) : ''}
          />
        ) : (
          <small>
            {quote ? (
              <>
                {priced(m, quote.mark)} for one{a?.own ? <Now market={a.own} live="" /> : null}, or press on the chart
              </>
            ) : (
              ''
            )}
          </small>
        )}
      </div>
      {trouble ? <Say warn>{plain(trouble.words)}</Say> : null}
      {hasContext && trouble?.weight !== 'stops' ? (
        <div className="impact-slot">
          {impactNotice ? (
            <p className={`say-so impact${impactNotice.warn ? '' : ' unknown'}`} role="status">
              {impactNotice.parts.map((part, idx) => {
                const line = hidden ? cover(part.text) : part.text;
                return part.red ? (
                  <span key={idx} className="impact-mark">
                    {line}
                  </span>
                ) : (
                  line
                );
              })}
              {impactNotice.cutLabel && (inCoinMode ? impactNotice.safeBase : impactNotice.safeQuote) ? (
                <button
                  type="button"
                  className="impact-cut"
                  onClick={() => {
                    if (inCoinMode && impactNotice.safeBase) {
                      count(true);
                      set(impactNotice.safeBase);
                    } else if (impactNotice.safeQuote && cmp(impactNotice.safeQuote, '0') > 0) {
                      count(false);
                      set(impactNotice.safeQuote);
                    } else if (impactNotice.safeBase) {
                      count(true);
                      set(impactNotice.safeBase);
                    }
                  }}
                >
                  {hidden ? cover(impactNotice.cutLabel) : impactNotice.cutLabel}
                </button>
              ) : null}
            </p>
          ) : null}
        </div>
      ) : null}
      <Press press={go} off={!ready} step={asks}>
        {n ? <Fresh market={a?.own}>Review</Fresh> : 'Type how much'}
      </Press>
      {!n ? (
        <Say>
          {buys
            ? `In dollars or in ${a?.symbol ?? 'coins'}: “200” or “0.01 ${(a?.symbol ?? 'btc').toLowerCase()}”.`
            : `Type how much ${a?.symbol ?? ''} you want to sell.`}
        </Say>
      ) : null}
      {buys ? <WithStop a={a} go={goTo} /> : null}
      {a && buys && s?.gives?.asset === 'USDC' ? <Could a={a} worth={n && !inCoins ? n : s.gives.amount} /> : null}
      {a ? <Usual a={a} /> : null}
    </>
  );
}
/** "$500" and "0.5 btc" say themselves what they count; a bare number counts what stands beside it. */
function Sell({ id, amount, ask: review }: { id: string; amount?: string; ask(s: SaleAsk): void }): JSX.Element {
  const plug = usePlug(),
    a = useAsset(id),
    all = useMarks(a),
    [text, set] = useState(amount ?? ''),
    [usd, count] = useState(false),
    sym = a?.symbol ?? id;
  useLive(plug.holdings);
  useLive(a ? plug.quote(a.main) : NO_QUOTE);
  const said = /^\s*(\$)?\s*([\d.,]*)\s*(\$|usdc|usd|dollars?|[a-z]+)?\s*$/i.exec(withoutDoubt(text)),
    word = said?.[3]?.toLowerCase(),
    dollars = said?.[1] || (word && /^(\$|usdc?|dollars?)$/.test(word)) ? true : word === sym.toLowerCase() ? false : usd,
    n = unsureIn(text) ? null : good(plainly(said?.[2] ?? ''));
  const price = plug.money!.sale!.look({ asset: sym, amount: 'all' }).price,
    ask: SaleAsk | null = !n
      ? null
      : dollars
        ? price
          ? { asset: sym, amount: div(n, price, 'floor').replace(/(\.\d{8})\d+$/, '$1') }
          : null
        : { asset: sym, amount: n };
  const s = plug.money!.sale!.look(ask ?? { asset: sym, amount: 'all' }),
    wrong = ask ? s.problem : null,
    ready = !!ask && !wrong,
    go = (): void => {
      if (ask && ready) review(ask);
    };
  useShown({ lines: others(all) });
  return (
    <>
      <Big
        said
        counts={dollars ? 'dollars' : { most: plug.money!.sale!.look({ asset: sym, amount: 'all' }).amount }}
        label="You sell"
        dollars={dollars && !said?.[1]}
        value={text}
        set={set}
        go={go}
        wrong={!!wrong}
        units={
          word || said?.[1]
            ? undefined
            : {
                of: [
                  ['coin', sym],
                  ['usd', '$'],
                ],
                on: dollars ? 'usd' : 'coin',
                set: (x) => count(x === 'usd'),
              }
        }
        under={
          <>
            <span>
              {ask && s.gets ? (
                <>
                  You get about <b>{gets(s.gets)}</b>
                </>
              ) : (
                ' '
              )}
            </span>
            <span>
              You have {many(s.have)} {sym}
            </span>
          </>
        }
      />
      <Picks
        label="How much"
        on={text}
        of={(
          [
            ['A quarter', '0.25'],
            ['Half', '0.5'],
            ['All of it', '1'],
          ] as const
        ).map(([w, k]) => [w, mul(s.have, k, 'floor').replace(/(\.\d{8})\d+$/, '$1')])}
        set={(x) => {
          count(false);
          set(x);
        }}
      />
      {wrong ? <Say warn>{wrong}</Say> : null}
      <Press press={go} off={!ready}>
        {n ? <Fresh market={a?.main}>Review</Fresh> : 'Type how much'}
      </Press>
      {ask && s.gets ? (
        <div className="tells">
          <Tell name="Worth now">{cash(s.value)}</Tell>
          <Tell name="Fee">{costs(s.fee)}</Tell>
          {s.left ? <Tell name="You keep">{Number(s.left) ? `${many(s.left)} ${sym}` : 'nothing of it'}</Tell> : null}
        </div>
      ) : null}
      {a ? <Usual a={a} /> : null}
    </>
  );
}

// ---------------------------------------------------------------- where a trade ends
export function ExitForm({
  id,
  market,
  what: first,
  at,
}: {
  id: string;
  market: MarketId;
  what: 'stop' | 'target';
  at?: Dec;
}): JSX.Element {
  const [what, turn] = useState(first),
    [asked, ask, back] = useAsk<Draft>();
  return (
    <Form asked={!!asked} review={asked ? <Review draft={asked} back={back} /> : null}>
      <One key={what} id={id} market={market} what={what} still={!!asked} ask={ask} turn={turn} {...(at && what === first ? { at } : {})} />
    </Form>
  );
}
function One({
  id,
  market,
  what,
  at,
  still,
  ask,
  turn,
}: {
  id: string;
  market: MarketId;
  what: 'stop' | 'target';
  at?: Dec;
  still: boolean;
  ask(d: Draft): void;
  turn(w: 'stop' | 'target'): void;
}): JSX.Element {
  const plug = usePlug(),
    a = useAsset(id),
    m = useMarket(market),
    p = useHeld(market),
    account = useKnown(plug.account),
    mark = known(useLive(plug.quote(market)))?.mark,
    all = useMarks(a);
  const stops = what === 'stop',
    up = p?.side !== 'short',
    down = stops === up;
  const by = (share: number): Dec =>
      mark && m ? toStep(mul(mark, String(1 + (down ? -share : share)), 'half-up'), m.priceStep(mark), 'half-up') : '',
    weighs = { value: p?.coin ? null : p?.value, equity: account?.equity, room: p?.room },
    offer = useKept([stops, m?.id, !!mark, !!p, !!account], () => (mark && m ? by(stops ? Number(stopAway('0.05', weighs)) : 0.1) : ''));
  const trails = useKnown(plug.trails) === true,
    follows = useTrail({
      offered: trails && stops && !!p && !p.coin,
      side: p?.side,
      stop: p?.stop,
      stands: exitChange(p, 'stop', null).part ? null : p?.stop?.trigger,
      mark,
      step: (x) => m?.priceStep(x) ?? '1',
      pulled: stops ? at : undefined,
    }),
    { trail } = follows;
  const manyTargets = useKnown(plug.manyTargets) === true;
  const from = at ?? p?.[what]?.trigger ?? offer,
    [text, set] = useState<string | null>(null),
    value = trail ? trail.away : (text ?? from),
    standing = useMemo(
      () => (stops || p?.coin ? undefined : standingFields(standingAims(p?.size ?? '0', p?.guards))),
      [stops, p?.coin, p?.size, p?.guards],
    ),
    targets = useTargets({
      offered: manyTargets && !stops && !!p && !p.coin,
      side: p?.side ?? 'long',
      from: p?.entry,
      step: (x) => m?.priceStep(x) ?? '1',
      first: standing,
      one: set,
    }),
    several = targets.draft,
    price = trail ? follows.at : several ? (several.target === 'none' ? null : several.target) : good(value);
  const was = exitChange(p, what, price, text !== null || !!at || follows.changed),
    { now, part, split } = was,
    changed = trail
      ? follows.changed || !!part
      : several || standing
        ? JSON.stringify(targets.fields) !== JSON.stringify(standing ?? [])
        : was.changed || (follows.changed && !!price),
    action = changed ? 'Review' : trail ? `Your ${stopNoun(p?.side)} follows like this` : standing ? 'Take-profit orders' : was.action,
    /** Its stops stand at several prices, and nobody named another one yet. */ stays = !!split && !changed && !!price,
    /** They follow by distances of their own, so neither one price nor one distance says how they stand. */ mixed =
      stays && !trail && split.some((g) => g.trail);
  /** "Stop loss 1 of 2: 284 XRP at 2.0000". */
  const standsAt = split?.map((g, i) => {
    const says = splitSays(
      g,
      a?.symbol ?? id,
      (x) => many(x, 8),
      (x) => priced(m, x),
    );
    return `${stopCap(p?.side)} ${i + 1} of ${split.length}${changed ? ' until now' : ''}: ${says}`;
  });
  const draft: Draft | null = trail
      ? follows.draft(market)
      : several
        ? p && targets.fields.every((one) => good(one.at) && good(one.percent))
          ? { do: 'protect', market, stop: 'keep', ...several }
          : null
        : stays
          ? asItStands(market)
          : price && p
            ? endAt(p, what, price)
            : null,
    v = draft ? plug.preview(draft) : null,
    /** The engine counts targets that stand already and says so: here the button says it. */
    trouble =
      stays || (standing && v?.targets && JSON.stringify(targets.fields) === JSON.stringify(standing)) ? undefined : worst(v?.problems),
    ready = !!draft && changed && trouble?.weight !== 'stops',
    go = (): void => {
      if (draft && ready) ask(draft);
    };
  const share = price && mark && isDec(mark) ? abs(sub(div(price, mark, 'half-up'), '1')) : null,
    brings = p ? endMakes(p, what, v) : null,
    ahead = p ? endAhead(p, what, v) : null,
    past = p && !p.coin ? sinceAt(v, what) : null,
    spot = m?.kind === 'spot',
    none = useNoneInTrading(a?.symbol ?? id),
    it = p?.coin ? `your ${a?.symbol ?? id}` : 'this trade',
    dangers = useKnown(plug.dangers),
    positions = useKnown(plug.positions),
    usual = useKnown(plug.daily?.board)?.rows[id]?.usual,
    days = share && usual && Number(usual) ? Number(share) / Number(usual) : null;
  // Of several each speaks for itself: one that stands never reads as new because another is edited.
  const met = targets.fields.findIndex((one) => one.at === price);
  useShown({
    lines: [
      ...others(all, what),
      ...(split ?? []).flatMap((g) =>
        changed || g.trigger !== price
          ? [
              {
                id: `stands:${g.orderId}`,
                price: g.trigger,
                word: changed ? 'until now' : stopCap(p?.side),
                kind: changed ? ('was' as const) : ('stop' as const),
              },
            ]
          : [],
      ),
      ...(now && changed && !split
        ? [{ id: 'was', price: now, word: what === 'stop' && heldByUs(p) ? 'on our server, stays' : 'until now', kind: 'was' as const }]
        : []),
      ...(price && p
        ? [
            {
              id: 'new:one',
              price,
              word:
                met >= 0
                  ? partWord(v, price, met, !holds(standing, targets.fields[met]!))
                  : stays
                    ? `First ${stopNoun(p.side)}`
                    : onLine(what, changed ? { moves: !!now } : null, brings && makes(brings), !!ahead, p.coin ? 'coin' : p.side),
              kind: what,
              bright: true,
              drag: still ? undefined : trail ? follows.pull : several ? targets.pull : set,
            },
          ]
        : []),
      ...targets.fields.flatMap((one, i) =>
        one.at !== price && good(one.at)
          ? [
              {
                id: `new:target:${i}`,
                price: one.at,
                word: partWord(v, one.at, i, !holds(standing, one)),
                kind: 'target' as const,
                bright: true,
              },
            ]
          : [],
      ),
    ],
    ...(price && p ? { bands: [{ to: price, good: !stops }] } : {}),
  });
  if (!p)
    return (
      <>
        <Head>
          <b>{spot || !known(plug.positions.read()) ? (a?.name ?? id) : 'This trade is closed'}</b>
        </Head>
        {spot ? (
          <Why what="What you own" of={[plug.owned ?? plug.holdings]} none={none} />
        ) : (
          <Why what="Your trades" of={[plug.positions]} none="There is no open trade here any more." />
        )}
      </>
    );
  return (
    <>
      <Head
        more={
          <small>
            {p.coin ? (
              `${many(p.size)} ${a?.symbol ?? id} you own`
            ) : (
              <>
                {a?.name ?? id} <span className={p.side}>{p.side}</span> {p.leverage}×
              </>
            )}
          </small>
        }
      >
        <Lens<'stop' | 'target'>
          label="Edit exit"
          of={[
            ['stop', 'Edit stop loss'],
            ['target', 'Take profit'],
          ]}
          on={what}
          set={turn}
        />
      </Head>
      {follows.offered ? (
        <Lens
          label={`How the ${stopNoun(p.side)} stands`}
          of={TRAIL_WAYS}
          on={trail ? 'follows' : mixed ? null : 'price'}
          set={(way) => {
            follows.follow(way === 'follows');
            if (mixed && way === 'price') set(from);
          }}
        />
      ) : null}
      {several ? (
        <TargetList targets={targets} near={mark} parts={v?.targets} on={{ standing }} />
      ) : (
        <Big
          key={trail ? 'follows' : 'price'}
          label={trail ? trailLabel(p.side) : stays ? `First of ${split.length} stop losses` : endLabel(what, up, !p.coin)}
          {...(trail?.by === 'percent' ? { unit: '%' } : { dollars: true })}
          counts={trail ? undefined : { near: mark }}
          value={value}
          set={trail ? (x) => follows.away(x) : set}
          go={go}
          wrong={trouble?.weight === 'stops'}
          under={
            <>
              {/* The side that was typed, not the one it should be on: a stop on the wrong side of the price says so here too. */}
              <span>
                {trail && price
                  ? `${changed ? `Begins at ${priced(m, price)}, then` : `${split ? 'First at' : 'Now'} ${priced(m, now ?? price)},`} ${trailBehind(trail, p.side, (x) => priced(m, x))}`
                  : share && price && mark
                    ? `${pct(share, 1, false)} ${cmp(price, mark) < 0 ? 'below' : 'above'} the ${p.coin ? '' : 'mark '}price now`
                    : ' '}
              </span>
              <span>{now && changed && !split ? `Until now ${priced(m, now)}` : ''}</span>
            </>
          }
        />
      )}
      <MoreTargets targets={targets} at={good(value)} />
      {several ? null : (
        <Picks
          label="How far away"
          near
          on={trail?.by === 'price' || (stays && !trail) ? '' : value}
          of={
            trail
              ? TRAILS.map((x) => [`${x}%`, x] as const)
              : (stops ? stopsAway(weighs) : [0.05, 0.1, 0.15, 0.25, 0.5]).map((x) => [percent(x), by(Number(x))] as const)
          }
          set={trail ? (x) => follows.away(x, 'percent') : set}
        />
      )}
      <div className="f-if">
        {/* One that can't be set makes nothing: why stands right below. */}
        {brings || trouble?.weight !== 'stops' ? (
          <>
            <span>
              {ahead
                ? aheadSays(brings)
                : stops
                  ? `If it fires, ${it} makes`
                  : several
                    ? `At all take profits, ${it} makes`
                    : `If it gets there, ${it} makes`}
            </span>
            <strong className={tone(brings)}>{brings ? makes(brings) : '–'}</strong>
          </>
        ) : null}
        {standsAt?.map((line) => (
          <small key={line}>{line}</small>
        ))}
        {past ? (
          <small>
            {STOP_SAYS.since}, {priced(m, p.entry)}: {makes(past)}.
          </small>
        ) : null}
        {p.coin && v?.arrives ? <small>You get about {cash(v.arrives.amount)}, after fees.</small> : null}
        {brings && !ahead && price && mark ? (
          <>
            <small>From now: {cash(nearest(mul(sub(up ? price : mark, up ? mark : price), p.size, 'half-up')), true)}.</small>
            <small>{p.coin ? `It cost you ${priced(m, p.entry)} each.` : `The first is from your entry, ${priced(m, p.entry)}.`}</small>
          </>
        ) : null}
        {days ? (
          <small>
            {days < 0.95 ? 'Less than a usual day’s move' : `${days < 9.5 ? days.toFixed(1) : Math.round(days)} times a usual day’s move`}
          </small>
        ) : null}
      </div>
      {trouble ? <Say warn>{plain(trouble.words)}</Say> : null}
      {part ? (
        <Say
          warn
        >{`Now ${openPart(part, p.size, a?.symbol ?? id, many)} has no ${stopNoun(p.coin ? 'coin' : p.side)}. This one is for all of it.`}</Say>
      ) : null}
      {stops && !p.stop ? (
        <Say>
          {p.fired
            ? `Its ${stopNoun(p.coin ? 'coin' : p.side)} fired, and ${stillGoes({ side: p.side, fired: p.fired }, a?.symbol ?? id, (x) => many(x, 8))}. A new ${stopNoun(p.coin ? 'coin' : p.side)} is for what is left by then.`
            : isWithout({ stop: p.stop, fired: p.fired, guardsRead: p.read })
              ? `${withoutStop(dangers, { market, value: p.value, coin: p.coin, side: p.side })} ${p.coin ? 'We watch the price for you' : `A ${stopNoun(p.side)} stays at the exchange`}, even with this page closed.`
              : `Its ${stopNoun(p.coin ? 'coin' : p.side)} can’t be read right now, so it may have one already.`}
        </Say>
      ) : null}
      <Press press={go} begins={() => beginReview(plug, draft)} off={!ready} step={stepOf(trouble)}>
        <Fresh market={market}>{action}</Fresh>
      </Press>
      {a && p.value ? <Could a={a} worth={p.value} short={!up} least={p.coin ? null : mostLost(account, market, positions)} /> : null}
      {p.coin ? null : <TradeCard market={market} a={a} quiet />}
      {a ? <Usual a={a} /> : null}
    </>
  );
}

// ---------------------------------------------------------------- the money behind a trade
const farOf = (e: Ending | null): string => (e?.safe ? 'no price reaches it' : e?.far ? `${pct(e.far, 1, false)} away` : 'not known');
const WAYS = [
  ['add', 'Add margin'],
  ['take', 'Take out'],
] as const;
export function MarginForm({ id, market, way, amount }: { id: string; market: MarketId; way?: Way; amount?: Dec }): JSX.Element {
  const [asked, ask, back] = useAsk<Draft>();
  return (
    <Form asked={!!asked} review={asked ? <Review draft={asked} back={back} /> : null}>
      <Behind id={id} market={market} way={way} amount={amount} still={!!asked} ask={ask} />
    </Form>
  );
}
function Behind({
  id,
  market,
  way,
  amount,
  still,
  ask,
}: {
  id: string;
  market: MarketId;
  way: Way | undefined;
  amount: Dec | undefined;
  still: boolean;
  ask(d: Draft): void;
}): JSX.Element {
  const plug = usePlug(),
    a = useAsset(id),
    all = useMarks(a),
    f = useMarginForm(market, { way, amount }),
    { m, p, own, trouble, ends } = f,
    adds = f.way === 'add',
    then = ends.after?.at ?? null,
    go = (): void => {
      if (f.draft && f.ready) ask(f.draft);
    };
  useShown({
    lines: [
      ...others(all),
      ...(ends.now.at && then ? [{ id: 'was', price: ends.now.at, word: 'Liquidation until now', kind: 'was' as const }] : []),
      ...(then || ends.now.at
        ? [
            {
              id: 'new:end',
              price: (then ?? ends.now.at)!,
              word: 'Liquidation',
              kind: 'end' as const,
              bright: true,
              drag: still ? undefined : f.drag,
            },
          ]
        : []),
    ],
  });
  if (!p)
    return (
      <>
        <Head>
          <b>{known(plug.positions.read()) ? 'This trade is closed' : (a?.name ?? id)}</b>
        </Head>
        <Why what="Your trades" of={[plug.positions]} none="There is no open trade here any more." />
      </>
    );
  const head = (
    <small>
      {a?.name ?? id} <span className={p.side}>{p.side}</span> {p.leverage}×
    </small>
  );
  if (p.marginMode !== 'isolated')
    return (
      <>
        <Head more={head}>
          <b>Its margin</b>
        </Head>
        <Say lead>
          This position uses cross margin. Your whole available balance already backs it. A deposit moves the liquidation price further
          away.
        </Say>
        <Line to={{ k: 'add' }} name="Add money" more="to your trading account" />
        <TradeCard market={market} a={a} quiet />
      </>
    );
  return (
    <>
      <Head more={head}>
        <Lens<Way> label="Which way" of={WAYS} on={f.way} set={f.turn} />
      </Head>
      <Big
        label={adds ? 'Put into this trade' : 'Take out of this trade'}
        dollars
        counts="dollars"
        value={f.text}
        set={f.set}
        go={go}
        wrong={trouble?.weight === 'stops'}
        under={
          <>
            <span>{own ? `${gets(own.most)} ${adds ? 'free' : 'can come out'}` : ' '}</span>
            <span>{ends.after ? `Liquidation then ${farOf(ends.after)}` : ''}</span>
          </>
        }
      />
      {f.picks.length ? (
        <>
          <Picks
            label="How far away its liquidation then is"
            on={f.picked ?? ''}
            of={f.picks.map(([word]) => [word, word] as const)}
            set={f.pick}
          />
          <p className="big-under">
            <span>How far away its liquidation then is</span>
          </p>
        </>
      ) : null}
      <div className="f-if">
        <span>{ends.after ? 'New liquidation price' : 'Liquidation price'}</span>
        <strong>{(ends.after ?? ends.now).safe ? 'No price' : priced(m, (ends.after ?? ends.now).at)}</strong>
        <small>
          {ends.after ? `Now ${ends.now.safe ? 'no price' : priced(m, ends.now.at)}, ${farOf(ends.now)}.` : `${farOf(ends.now)}.`}
        </small>
      </div>
      {own ? (
        <div className="tells">
          <div className="tell head">
            <span>Your money</span>
            <small>now</small>
            <b>after</b>
          </div>
          <Tell name="In this trade" was={cash(own.before.margin)}>
            {cash((own.after ?? own.before).margin)}
          </Tell>
          <Tell name="Free to use" was={gets(own.before.free)}>
            {gets((own.after ?? own.before).free)}
          </Tell>
          {adds ? null : <Tell name="Minimum margin">{costs(own.keeps)}</Tell>}
        </div>
      ) : null}
      {trouble ? <Say warn>{plain(trouble.words)}</Say> : null}
      <Press press={go} begins={() => beginReview(plug, f.draft)} off={!f.ready} step={stepOf(trouble)}>
        Review
      </Press>
      <TradeCard market={market} a={a} quiet />
    </>
  );
}

// ---------------------------------------------------------------- an alert
export function AlertForm({ id, market, at }: { id: string; market: MarketId; at?: Dec }): JSX.Element {
  const plug = usePlug(),
    a = useAsset(id),
    m = useMarket(market),
    all = useMarks(a),
    mark = known(useLive(plug.quote(market)))?.mark,
    [text, set] = useState<string | null>(at ?? null),
    [note, write] = useState(''),
    [said, tell] = useState<{
      words: string;
      good: boolean;
      /** An alert stands: how it reaches them is said behind it. */ alert?: true;
    } | null>(null),
    opened = useWhileOpen(plug),
    [took, gone] = useState(false),
    [saves, save] = useState(false),
    [kind, choose] = useState('price'),
    /** Counts what is typed, so that a late answer about another price doesn't stand under this one. */ typed = useRef(0);
  const by = (x: number): Dec => (mark && m ? toStep(mul(mark, String(1 + x), 'half-up'), m.priceStep(mark), 'half-up') : ''),
    offer = useRef(''),
    value = text ?? (offer.current ||= by(0.05)),
    price = good(value),
    look = price ? plug.daily?.alerts.look({ market, price, note: note || null }) : null,
    past = price ? plug.daily?.alerts.would?.({ market, price }) : null,
    stands = !!said?.good && !took,
    door = useDoor(),
    put = (v: string): void => {
      typed.current += 1;
      set(v);
      tell(null);
      gone(false);
    };
  useShown({
    lines: [
      ...others(all),
      ...(kind === 'price' && price && !stands && !saves
        ? [{ id: 'new:alert', price, word: 'Price alert', kind: 'new' as const, bright: true, drag: put }]
        : []),
    ],
  });
  const go = async (): Promise<void> => {
    if (door) return door.start();
    if (!price || look?.problem || !plug.daily || saves) return;
    gone(false);
    tell(null);
    save(true);
    const asked = typed.current,
      r = await plug.daily.alerts.make({ market, price, note: note.trim() || null }).finally(() => save(false));
    if (!('refused' in r)) {
      const { alerts } = plug.daily;
      did(plug, {
        why: 'The alert isn’t there any more.',
        words: `Alert on ${a?.symbol ?? id}`,
        undo: {
          words: `the alert on ${a?.symbol ?? id}`,
          still: () => !!known(alerts.read())?.list.some((y) => y.id === r.id),
          do: {
            to: 'work',
            run: async () => {
              const x = await alerts.remove(r.id);
              return 'refused' in x ? { to: 'told', words: x.words, good: false } : { to: 'told', words: 'The alert is gone.', good: true };
            },
          },
        },
      });
    }
    if (!('refused' in r) && typed.current !== asked) return;
    tell(
      'refused' in r
        ? { words: r.words, good: false }
        : {
            words: `${ALERT_SET} · ${alertCondition(a?.name ?? id, r.way, priced(m, r.price))}`,
            good: true,
            alert: true,
          },
    );
  };
  const drop = async (x: Alert): Promise<void> => {
    // Clear the confirmation when the alert is removed.
    tell(null);
    const { alerts } = plug.daily!,
      r = await alerts.remove(x.id),
      name = `the alert on ${baseOf(plug, x.market)}`;
    if ('refused' in r) {
      tell({ words: r.words, good: false });
      return;
    }
    did(plug, {
      words: `Take away ${name}`,
      undo: {
        words: `taking ${name} away`,
        still: () => !known(alerts.read())?.list.some((y) => y.market === x.market && y.price === x.price && y.state === 'watching'),
        do: {
          to: 'work',
          run: async () => {
            const y = await alerts.make({
              market: x.market,
              price: x.price,
              note: x.note,
              again: x.again,
              until: x.until,
              ...(x.on ? { on: x.on } : {}),
            });
            return 'refused' in y ? { to: 'told', words: y.words, good: false } : { to: 'told', words: 'The alert is back.', good: true };
          },
        },
      },
    });
    tell({ words: `Gone: ${name}. To have it back, type “undo” at the top.`, good: true });
    gone(true);
  };
  const alerts = useKnown(plug.daily?.alerts),
    mine = [...(alerts?.list ?? [])].sort(
      (x, y) => Number(a?.markets.includes(y.market) ?? 0) - Number(a?.markets.includes(x.market) ?? 0),
    );
  return (
    <div className="form">
      <Head more={<small>{kind === 'more' ? 'Orders require confirmation' : 'Alerts don’t place orders'}</small>}>
        <b>{kind === 'more' ? 'Alert condition' : PRICE_ALERT}</b>
      </Head>
      {m && plug.daily && !door ? (
        <Picks
          label="Alert type"
          on={kind}
          of={KINDS}
          set={(x) => {
            choose(x);
            tell(null);
          }}
        />
      ) : null}
      {kind === 'more' && said ? (
        <>
          <div role="status" className="alert-said">
            <Say warn={!said.good} lead={said.good}>
              {said.words}
              {said.alert ? `${opened}.` : null}
            </Say>
            {said.alert ? <TellInside plug={plug} market={market} /> : null}
          </div>
          <Press press={() => tell(null)}>Set another</Press>
        </>
      ) : null}
      {kind === 'more' && m && !said ? (
        <Condition
          plug={plug}
          market={m}
          waits={(words) => {
            gone(false);
            tell({ words, good: true });
          }}
          done={(x) => {
            gone(false);
            tell({
              words: `${ALERT_SET} · ${a?.name ?? id}, ${x.on ? goesSays(x.on, true) : `at ${priced(m, x.price)}`}`,
              good: true,
              alert: true,
            });
          }}
        />
      ) : null}
      {kind === 'price' ? (
        <>
          <Big
            label={`When ${a?.name ?? id} reaches`}
            dollars
            counts={{ near: mark }}
            value={value}
            set={put}
            go={() => void go()}
            wrong={!stands && !!look?.problem}
            under={
              <>
                <span>{look?.away && !said ? `${pct(look.away, 1, false)} from here` : ' '}</span>
                <span>
                  {past && !said ? `Would have rung ${past.at.length === 1 ? 'once' : `${past.at.length} times`} in ${past.days} days` : ''}
                </span>
              </>
            }
          />
          <Picks
            label="How far away"
            near
            on={value}
            of={[-0.1, -0.05, -0.02, 0.02, 0.05, 0.1].map((x) => [`${x < 0 ? '−' : '+'}${Math.abs(x * 100)}%`, by(x)] as const)}
            set={put}
          />
          <Small label="Alert note" wide value={note} set={write} placeholder="Optional" go={() => void go()} />
          {look?.problem && !said ? <Say warn>{look.problem}</Say> : null}
          {door ? (
            <Say>Sign in to save alerts to your account.</Say>
          ) : (
            <div role="status" className="alert-said">
              {saves ? (
                <Say>{ALERT_SAVING}</Say>
              ) : said ? (
                <>
                  <Say warn={!said.good} lead={said.good}>
                    {said.words}
                    {said.alert ? `${opened}.` : null}
                  </Say>
                  {said.alert ? <TellInside plug={plug} market={market} /> : null}
                </>
              ) : null}
            </div>
          )}
          <Press press={() => void go()} off={!price || !!look?.problem || stands || saves} step={door}>
            {saves ? 'Saving…' : stands ? ALERT_SET : SAVE_ALERT}
          </Press>
        </>
      ) : null}
      {alerts?.watched === 'while open' ? <Say>We watch only while this page is open.</Say> : null}
      {mine.length ? (
        <Group name="Your alerts" more="press one to take it away">
          {mine.slice(0, 16).map((x) => {
            const b = baseOf(plug, x.market),
              k = marketsBy(plug).get(x.market) ?? null,
              on = hasPlace(x),
              more = alertSubtext(x);
            return (
              <Line
                key={x.id}
                {...(isOpen(x) ? {} : { press: () => void drop(x), title: 'Take it away' })}
                warn={x.state === 'blind'}
                face={<Face of={b} share={k?.group === 'stock'} />}
                name={x.on ? followsName(x.on) : priced(k, x.price)}
                {...(more ? { more } : {})}
                b={x.on ? '' : on ? <Away id={x.market} to={x.price} /> : x.state === 'rang' && x.rang ? when(x.rang.at) : ''}
              />
            );
          })}
        </Group>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- one order that waits
export function OrderForm({ id }: { id: string }): JSX.Element {
  const plug = usePlug(),
    there = (useKnown(plug.orders) ?? []).find((x) => x.id === id),
    last = useRef(there),
    // A change takes the old order away before the new one stands: until its answer is here, the review stays where it is.
    o = there ?? (onItsWay() ? last.current : undefined),
    m = useMarket(o?.market),
    asset = useKnown(plug.daily?.asset(o?.market ?? '')),
    all = useMarks(asset),
    mark = known(useLive(o ? plug.quote(o.market) : NO_QUOTE))?.mark,
    [text, set] = useState<string | null>(null),
    [asked, ask, back] = useAsk<Draft>(),
    b = o ? baseOf(plug, o.market) : '';
  if (there) last.current = there;
  /** It goes once the price breaks through its trigger, which is what moves. Every other order waits for its own price or a better one. */
  const breaks = !!o && stopEntry(o),
    at = o?.trigger ?? o?.price ?? '',
    value = text ?? at,
    price = good(value),
    changed = !!price && price !== at,
    go = (): void => {
      if (o && changed) ask({ do: 'change order', orderId: o.id, ...(price ? { price } : {}) });
    },
    by = (x: number): string => (mark && m ? toStep(mul(mark, String(1 + x), 'half-up'), m.priceStep(mark), 'half-up') : ''),
    name = o ? `${o.side === 'buy' ? 'Buy' : 'Sell'} ${many(o.size)} ${b}` : '',
    mineAt = o ? all.findIndex((x) => x.price === (o.trigger ?? o.price) && x.kind === o.side) : -1;
  useShown({
    lines: [
      ...others(all).filter((l) => l.id !== `${o?.side}:${mineAt}`),
      ...(price && o
        ? [
            {
              id: 'new:order',
              price,
              word: breaks ? (o.side === 'buy' ? 'Buy above' : 'Sell below') : o.side === 'buy' ? 'Buy here' : 'Sell here',
              kind: o.side,
              bright: true,
              drag: asked ? undefined : set,
            },
          ]
        : []),
    ],
  });
  useOn([!!o], () => {
    if (asked && !o) back();
  });
  const gone = useRecord(o ? null : id);
  if (gone)
    return (
      <div className="form receipt">
        <OrderSlip made={gone} />
      </div>
    );
  if (!o)
    return (
      <div className="form">
        <Head>
          <b>This order</b>
        </Head>
        <Why what="Your orders" of={[plug.orders]} none="It isn’t there any more: filled or cancelled." />
      </div>
    );
  return (
    <Form asked={!!asked} review={asked ? <Review draft={asked} back={back} /> : null}>
      <Head more={<small>{o.closesOnly ? 'Reduce only' : breaks ? 'Stop entry' : 'It waits for its price'}</small>}>
        <b>{name}</b>
      </Head>
      <Big
        label={breaks ? 'Trigger price' : 'Limit price'}
        dollars
        counts={{ near: mark }}
        value={value}
        set={set}
        go={go}
        under={
          <>
            <span>
              {at ? (
                <>
                  <Away id={o.market} to={at} /> from here
                </>
              ) : (
                ' '
              )}
            </span>
            <span>
              {typeof o.filled === 'string'
                ? `${many(o.filled)} of ${many(o.size)} filled`
                : `${many(o.filled.remaining)} left · Fill unknown`}
            </span>
          </>
        }
      />
      <Picks
        label="How far away"
        near
        on={value}
        of={[-0.05, -0.02, -0.01, 0.01, 0.02, 0.05].map((x) => [`${x < 0 ? '−' : '+'}${Math.abs(x * 100)}%`, by(x)] as const)}
        set={set}
      />
      {breaks ? <Say>{goesItself(o.side === 'buy')}</Say> : null}
      {breaks && o.price ? <Say>Its limit, {priced(m, o.price)}, moves with it.</Say> : null}
      <Press press={go} off={!changed}>
        {changed ? 'Review the new price' : 'It stands here'}
      </Press>
      <Press quiet press={() => ask({ do: 'cancel', orders: [o.id], market: o.market })}>
        Cancel this order
      </Press>
      <div className="tells">
        <Tell name="Placed">{o.undated ? 'Not known' : `${day(o.at)}, ${hour(o.at)}`}</Tell>
      </div>
    </Form>
  );
}
