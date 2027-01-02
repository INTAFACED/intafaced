import { nearest, noBetter, noLess } from '../../../base/cents.ts';
import { SpreadField, spreadBudget, useSlips } from '../../columns/spread';
import { visibleTickets } from '../ticket-target';
import { madeInCents } from '../../../base/total.ts';
import { unsureIn } from '../../../base/command/field-number';
import { whileItRests } from '../../../base/press';
import { firstAmounts, firstQuestion } from '../../../base/first-order.ts';
import { LossLine } from '../../columns/LossLine.tsx';
import { SmallerLine } from '../../columns/SmallerLine.tsx';
import { riskOf } from '../../../base/risk.ts';
import { LOSS_QUESTION, LOSS_SHARES } from '../../../base/loss.ts';
import { aheadAt, atStop, atTarget, reviewStop, STOP_SAYS, stopOf, targetOf } from '../../../base/exits.ts';
import { slipSaid } from '../../../base/slippage.ts';
import { noStopStatus, stopCap, stopFormLabel, stopNoun } from '../../../base/stop-words.ts';
import { FIRST_TRAIL, TRAILS, trailBehind } from '../../../base/trail.ts';
import { impactLine } from '../../../base/draft-impact-words.ts';
import { oneLineOn } from '../../../base/one-line.ts';
import { cover, veil } from '../../../base/veil.ts';
import { still } from '../../../base/still.ts';
import { accountWord } from '../../../base/borrowed.ts';
import { inAndOut } from './cost';
import { AccountGlance } from './public-accounts';
import { StopHistory } from './PriceStudy';
import { asRead, coverage, useNearLiquidation } from '../protection';
import { useMeant } from '../../columns/meant.ts';
import { useLink } from '../Link';
import { useDraftEpoch } from '../drafts';
import { Exposure } from './Exposure';
import { AtLevels } from './Levels';
import { useGuest } from './TakeOver';
import { closeWords } from '../close-words';
import { DepthCost } from './DepthCost';
import { useRef, useEffect, useEffectEvent, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { IfItMoves } from './Borrowed';
import { DESK_URGENCY_RANK, TicketOneLine, useDeskOneLine, useDeskTicketGate } from '../one-line';
import { urgencyOf } from '../../../base/one-line';
import type { Bill, Live, Market, Preview } from '../../../plug';
import type { SafeMoneySetting } from '../../../plug/safe-money.ts';
import { abs, cmp, div, mul, toPixel } from '../../../base/dec';
import { orderType } from '../../../base/distance';
import { waitingSize } from '../../../base/waiting-size';
import { dollars, shownOpenSums } from '../../../base/dollars';
import {
  called,
  Cash,
  cash,
  gets,
  makes,
  Icon,
  Pair,
  price,
  State,
  Tabs,
  tone,
  units,
  useDeskEvents,
  useFeed,
  usePlug,
  useShell,
  val,
  doneAt,
  pct,
  Buffered,
} from '../core';

import { usePlan, valid, shifted, type Plan } from './plan';
import { Band, Count, rungColumns, Rungs } from './Ladder';
import { Field, Head } from '../look';
import { Margin } from './Margin';
import { TargetResults, TargetRow, TargetsLeft } from './Targets';
import { TrailField } from './TrailField';
import { useOnePress } from '../one-click';
import { OrderNote } from '../after/OrderNote';
import { UnitPick, type UnitChoice } from './UnitPick';
import { UsualLine, onItsWay, takes, usualFor, useUsual } from './UsualStop';
import { ENTER } from '../../../base/keys.ts';
import { extra } from '../../columns/later.tsx';
import { ManualMark } from '../../../base/manual-mark.tsx';
export { Field };
/** The week of a market, drawn from hours that are still on their way themselves. */
/** Without a position and without an order there is no line to draw, and nobody waits for it. */
const Profile = extra<{ m: Market; t: Plan }>(
  () => import('./PriceCurve').then((it) => it.Profile),
  ({ t }) => !!(t.pos || t.draft),
);
const LastWeek = extra<{ m: Market }>(() => import('./Snapshot').then((it) => it.LastWeek));
const Snapshot = extra<{ m: Market }>(() => import('./Snapshot').then((it) => it.Snapshot));
/** For a test that compares one page with another: nothing says while these are on their way, so they are here before. */
export const extrasHere = (): Promise<unknown> => Promise.all([Profile, LastWeek, Snapshot].map((one) => one.prefetch()));
/** The exchange fires a stop or a target of a perpetual by its mark price, not by the last trade. */
const NO_BILLS: Live<readonly Bill[]> = still<readonly Bill[]>({ is: 'known', value: [], at: 0 });
const NO_PLACES: Live<readonly unknown[]> = still<readonly unknown[]>({ is: 'known', value: [], at: 0 });
const STILL_ZERO: Live<number> = still<number>({ is: 'known', value: 0, at: 0 });
const NO_SAFE_SETTING: Live<SafeMoneySetting> = still<SafeMoneySetting>({
  is: 'known',
  value: { target: null, updatedAt: null, winHandledAt: null },
  at: 0,
});
const watches = ({ kind, quote }: Market): { unit: string; hint?: string } =>
  kind === 'perp' ? { unit: 'mark', hint: 'Fires at the mark price, not at the last trade' } : { unit: quote };
function PublicPosition({ m, t }: { m: Market; t: Plan }) {
  const p = usePlug(),
    positions = useFeed(p.positions),
    orders = useFeed(p.orders),
    fills = useFeed(p.fills);
  const { pos, quote: q } = t;
  const read = pos?.guardsRead === 'old' ? asRead : coverage,
    stop = pos && read(pos),
    target = pos && read(pos, 'target');
  const resting = val(orders)?.filter((o) => o.market === m.id);
  const recent = val(fills)?.filter((f) => f.market === m.id);
  return (
    <section className="panel ticket">
      <Head name={p.borrowed ? accountWord(p.borrowed.address) : m.base + ' · Public view'}>
        <i className="grow" />
        <small>{p.borrowed ? 'Look only' : 'View only'}</small>
      </Head>
      <div className="scroll orderForm publicPosition">
        {p.glance && <AccountGlance feed={p.glance} />}
        <Buffered of={positions}>
          {pos ? (
            <div className="sizing">
              <Pair
                name={
                  <b>
                    {pos.side === 'long' ? 'Long' : 'Short'} {pos.leverage}×
                  </b>
                }
              >
                {units(pos.size)} {m.base}
              </Pair>
              <Pair name="Unrealized PnL">
                <b className={tone(madeInCents(pos))}>{cash(madeInCents(pos), true)}</b>
              </Pair>
              <Pair name="Entry">{price(pos.entry, m)}</Pair>
              <Pair name="Mark">{price(pos.mark, m)}</Pair>
              <Pair name="Margin">{cash(pos.margin)}</Pair>
              <Pair name="Liquidation">
                {pos.noLiquidation && !pos.unread?.includes('liquidation') ? 'None at size' : price(pos.liquidation, m)}
              </Pair>
              {pos.room != null && <Pair name="Distance">{pct(pos.room, 1, false)}</Pair>}
              <Pair name={stopCap(pos.side)}>{stop?.full ? price(stop.trigger, m) : stop?.status}</Pair>
              <Pair name="Take profit">{target?.full ? price(target.trigger, m) : target?.status}</Pair>
            </div>
          ) : (
            <small>No open {m.base} position</small>
          )}
        </Buffered>
        {pos && p.borrowed && <IfItMoves m={m} trade={pos} />}
        <div className="levels">
          <b>Open orders</b>
          <Buffered of={orders}>
            {resting?.length ? (
              resting.map((o) => (
                <Pair key={o.id} name={`${orderType(o)} · ${o.side === 'buy' ? 'Buy' : 'Sell'}`}>
                  {units(waitingSize(o))} at {price(o.trigger ?? o.price, m)}
                </Pair>
              ))
            ) : (
              <Pair name={m.base}>None</Pair>
            )}
          </Buffered>
        </div>
        {pos && t.q.is === 'known' && <Profile m={m} t={t} />}
        {q && t.q.is === 'known' && <AtLevels m={m} t={t} />}
        {/* The account we lend tells no exact trade, and nobody needs a box that says so. */}
        <div className="levels" hidden={!!p.borrowed && fills.is === 'unknown'}>
          <b>Recent fills</b>
          <Buffered of={fills}>
            {recent?.length ? (
              recent.slice(0, 10).map((f) => (
                <Pair key={f.id} name={doneAt(f.at, true)}>
                  <span className={f.side === 'buy' ? 'pos' : 'neg'}>
                    {f.side === 'buy' ? 'Buy' : 'Sell'} {units(f.size)} at {price(f.price, m)}
                  </span>
                </Pair>
              ))
            ) : (
              <Pair name={m.base}>None</Pair>
            )}
          </Buffered>
        </div>
      </div>
    </section>
  );
}
/** How far a stop or a target stands from the price, in percent, with what the price is multiplied by to get there. */
const AWAY = [
  ['1', '1.01', '0.99'],
  ['2', '1.02', '0.98'],
  ['3', '1.03', '0.97'],
  ['5', '1.05', '0.95'],
] as const;
/** A stop or a target: its field, and what puts its price at a distance. */
interface Exit {
  kind: string;
  name: string;
  /** Whether it stands above the price. */ up: boolean;
  set(price: string): void;
  field: ReactNode;
  /** It follows the price: how far behind, instead of where. */ follows?: (percent: string) => void;
}
/**
 * The stop and the target under each other. Only while somebody is in one of them, its distances lie under the last one, over figures that
 * are only read: nothing moves, and no press on one field lands on a distance of the other.
 */
function ExitFields({
  m,
  from,
  exits,
}: {
  m: Market;
  /** The price they are counted from. */ from: string | null | undefined;
  exits: Exit[];
}) {
  const [here, be] = useState<Exit['kind'] | null>(null);
  const exit = exits.find((one) => one.kind === here);
  // A field that goes while somebody is in it says nothing.
  if (here && !exit) be(null);
  if (!exits.length) return null;
  return (
    <div
      className="exitFields"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) be(null);
      }}
    >
      {exits.map((one) => (
        <div key={one.kind} onFocus={() => be(one.kind)}>
          {one.field}
        </div>
      ))}
      {exit && from && valid(from) && (
        <div className="chips exitChips" role="group" aria-label={exit.name + ' by distance'}>
          <small>{exit.name}</small>
          {exit.follows &&
            TRAILS.map((n) => (
              <button type="button" key={n} onMouseDown={(e) => e.preventDefault()} onClick={() => exit.follows!(n)}>
                {n}%
              </button>
            ))}
          {(exit.follows ? [] : AWAY).map(([n, above, below]) => (
            <button
              type="button"
              key={n}
              // The field keeps the focus, or these would be gone before the click.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => exit.set(shifted(m, from, exit.up ? above : below))}
            >
              {(exit.up ? '+' : '−') + n + '%'}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
/** Shares of the account that a trade may lose, in percent. */
const RISKS = [
  ['0.25%', '0.0025'],
  ['0.5%', '0.005'],
  ['1%', '0.01'],
] as const;
type TicketProps = { m: Market; seat?: string | undefined; orderLine?: ReactNode };
export function Ticket({ m, seat, orderLine }: TicketProps) {
  const epoch = useDraftEpoch();
  return usePlug().mode === 'watching' ? <WatchTicket m={m} /> : <OrderTicket key={epoch} m={m} seat={seat} orderLine={orderLine} />;
}
/** The worst price of an order at the market, and how far from the best one that is: a press on the percentage changes it. */
function WorstPrice({ v, m }: { v: Preview; m: Market }) {
  const { slippage } = usePlug(),
    { popup } = useShell(),
    far = slipSaid(v);
  return (
    <Pair name="Worst price">
      <span className="worstPrice">
        {price(v.worst, m)}
        {far &&
          (slippage ? (
            <button type="button" title="Max slippage" onClick={() => popup('slippage')}>
              {far}
            </button>
          ) : (
            ' · ' + far
          ))}
      </span>
    </Pair>
  );
}
function WatchTicket({ m }: { m: Market }) {
  const t = usePlan(m);
  return <PublicPosition m={m} t={{ ...t, draft: null }} />;
}
const NO_PRICE = 'Enter a valid price';
const SIZE = ['Size', 'Risk $', LOSS_QUESTION];
/** What the order still lacks, and the field it is typed into. */
const MISSING: Record<string, readonly string[]> = {
  'Enter a size above zero': [...SIZE, 'Close'],
  [NO_PRICE]: ['Limit price'],
  'Enter a trigger price': ['Trigger price'],
};
function focusOn(form: HTMLFormElement | null, labels: readonly string[]) {
  const input = form?.querySelector<HTMLInputElement>(labels.map((one) => `[data-label="${one}"] input`).join());
  if (!input) return;
  input.focus();
  input.select();
}
const focusSize = (form: HTMLFormElement | null) => focusOn(form, SIZE);
function OrderTicket({ m, seat, orderLine }: TicketProps) {
  const form = useRef<HTMLFormElement>(null);
  const t = usePlan(m, seat),
    { preview: v, quote: q, side, pos, selected } = t;
  const link = useLink();
  const marketEstimate = m.kind === 'perp' && t.draft?.do === 'open' && t.draft.kind === 'market' && !t.draft.when;
  const estimate = t.protect && !pos && !t.next ? 'stop' : 'quote';
  const cost = m.kind === 'perp' ? inAndOut(t.p, t.draft, v) : null,
    slips = useSlips(t.canSpread && !t.spread ? v : null);
  const [editing, edit] = useState(false);
  const urgent = useNearLiquidation(pos);
  // Reducing a position doesn't add exits. A scenario price in a preview
  // cannot establish that the remaining position has a working stop.
  // A stop or a target that can't stand makes nothing: over the button it says why.
  const stands = (field: 'stop' | 'target') => !v?.problems.some((x) => x.weight === 'stops' && x.field === field);
  // Stops that close only a part leave no figure for the whole: then this order speaks for itself, or the part they do close.
  const opens = t.draft?.do === 'open' || t.draft?.do === 'ladder' ? t.draft : null;
  const part = opens && v?.stops && cmp(v.stops.covers, v.stops.of) < 0 ? v.stops : null,
    own = part && v?.ownIfStop != null;
  const ifStop = (selected && !coverage(selected).full) || !stands('stop') ? null : own ? v.ownIfStop : atStop(v);
  const { near, reach } = ifStop != null && !!own === (v?.ownIfStop != null) ? stopOf(v) : { near: null, reach: null };
  // The first amount uses the expected fill, like the market review. A worse entry is a separate scenario. A typed risk comes first, as there.
  const estimated =
    opens?.do === 'open' && opens.kind === 'market' && v?.effect === 'opens' && opens.size.in !== 'risk' && v.worst && near ? near : null;
  const aim = part && !own ? null : v?.effect === 'opens' || own ? targetOf(v) : null;
  const ifTarget =
    (selected && !coverage(selected, 'target').full) || !stands('target')
      ? null
      : part
        ? own
          ? v?.ownIfTarget != null
            ? aim!.makes
            : null
          : null
        : (aim?.makes ?? atTarget(v));
  /** Whose stop loss the words mean: the open position's while the order only makes it smaller, else the order's own. */
  const guarded = selected ? selected.side : side;
  const exitLabel = (what: 'stop' | 'target') => {
    const fromNow = !own && aheadAt(v, what) !== null;
    const basis = fromNow ? ' from now' : !part && v?.effect === 'adds' ? ' from entry' : '';
    const word = what === 'stop' ? stopNoun(guarded) : 'take profit';
    return <span aria-label={`Estimated profit or loss${basis} if filled at the ${word}`}>{`At ${word}${basis}`}</span>;
  };
  const smaller = opens?.size.in === 'quote' && v?.value != null && cmp(nearest(opens.size.amount), nearest(v.value)) > 0;
  const depth = v?.problems.find((issue) => issue.field === 'size' && issue.weight === 'warns');
  // A coin at the price of now is sized at the worst price the order may get, so that it never costs more than was typed.
  const roomy = m.kind === 'spot' && t.draft?.do === 'open' && t.draft.kind === 'market';
  const reason = depth ? 'Book depth' : !smaller ? null : roomy ? 'Price room' : 'Size step';
  // The ticket is a new object at every draw; only push into `link` when the chart-visible draft/preview fields actually change.
  // A ladder that can't be placed at these prices keeps its lines, so that a hand can pull them back.
  const { pullStop: moveStop, pullTarget, kindTo, limitTo, fromTo, toTo, waitFor } = t,
    breaksOut = t.when != null,
    wrong = t.ladder && t.turnedDown ? null : t.issue;
  // An incomplete amount or a pending permission hides the chart proposal, not the side button.
  // Hidden Activity tabs unregister until they are shown again.
  const studyLeverage = t.p.fits && opens && v && !wrong ? (opens.leverage ?? '1') : '1';
  useLayoutEffect(
    () => (selected ? undefined : link.showTicket({ market: m.id, side, leverage: studyLeverage })),
    [link, m.id, selected, side, studyLeverage],
  );
  const linkKey =
    opens && v && !wrong
      ? JSON.stringify([
          opens,
          v.size,
          v.price,
          v.worst,
          v.ifStop,
          v.ifTarget,
          v.ownIfStop,
          v.ownIfTarget,
          v.aheadIfStop,
          v.aheadIfTarget,
          v.exits,
          v.liquidation,
          v.effect,
          v.rungs,
          v.average,
          t.issue,
        ])
      : '';
  const lastLink = useRef<string | null>(null);
  useEffect(() => {
    if (linkKey === lastLink.current) return;
    lastLink.current = linkKey;
    link.update(
      linkKey && opens && v && !wrong
        ? {
            draft: opens,
            preview: v,
            move: moveStop,
            moveTarget: pullTarget,
            movePrice: (to) => {
              if (breaksOut) return waitFor(to);
              kindTo('limit');
              limitTo(to);
            },
            moveEnd: (end, to) => (end === 'from' ? fromTo : toTo)(to),
          }
        : null,
    );
  }, [link, linkKey, v, opens, wrong, moveStop, pullTarget, kindTo, limitTo, fromTo, toTo, waitFor, breaksOut]);
  useEffect(
    () => () => {
      lastLink.current = null;
      link.update(null);
    },
    [link],
  );
  const byLoss = !selected && t.unit === 'loss',
    begins = !selected && t.firstOrder,
    /** One question and one sentence. The rest waits under Details. */ easy = byLoss || begins;
  // What was brought back is never out of sight: the short form shows no stop, no target and no Post only.
  const [opened, expand] = useState(t.keptMore || begins),
    /** The one sentence says an order with a stop. Whatever else stands in a first order keeps the whole form open. */
    more = begins && (t.targetEnabled || t.targets.fields.length > 0 || t.lev !== '1'),
    details = opened || more;
  const loss = reviewStop(t.draft, v).makes;
  function changeStop() {
    expand(true);
    requestAnimationFrame(() => {
      const input = form.current?.querySelector<HTMLInputElement>(
        '[data-label="Stop loss price"] input, [data-label="Stop price"] input, [data-label$=" distance"] input',
      );
      input?.focus();
      input?.select();
    });
  }
  const byRisk = byLoss || (!selected && t.unit === 'risk');
  const futuresSize = !selected && !t.ladder && m.kind === 'perp';
  const sizeUnits = [
    { unit: 'quote', words: begins ? 'Dollars' : m.quote },
    { unit: 'base', words: m.base },
    { unit: 'percent', words: futuresSize ? '% max' : '% free' },
    ...(t.offerLoss || byLoss
      ? [{ unit: 'loss', words: 'Loss' } as const]
      : m.kind === 'perp'
        ? [{ unit: 'risk', words: 'Risk' } as const]
        : []),
  ] satisfies UnitChoice<typeof t.unit>[];
  const rests = t.kind === 'limit' && (!!selected || t.when == null),
    // Post only has its tick. The list is there only for what the tick can't say.
    fills = rests && !selected && !t.ladder && (t.ways?.once || t.ways?.time || t.lasts === 'now or never' || t.lasts === 'time');
  const step = (raw: string | null | undefined) => m.priceStep(raw && valid(raw) ? raw : (q?.mark ?? '1'));
  const guardCap = stopCap(guarded);
  const exits: Exit[] = [];
  if (!selected && t.protect)
    exits.push({
      kind: 'stop',
      name: guardCap,
      up: side === 'short',
      set: t.stopTo,
      ...(t.trail ? { follows: (away: string) => t.trailBy({ by: 'percent', away }) } : {}),
      field: t.trail ? (
        <TrailField
          m={m}
          side={side}
          trail={t.trail}
          at={t.trailAt}
          away={(away) => t.trailBy({ by: t.trail!.by, away })}
          countIn={t.trailUnit}
        />
      ) : (
        <Field
          label={`${guardCap} price`}
          step={step(t.stopValue)}
          value={t.stopValue}
          change={t.stopTo}
          counts={{ near: q?.mark }}
          {...watches(m)}
        />
      ),
    });
  t.targets.fields.forEach((_, i) => {
    const name = `Take profit ${i + 1}`;
    if (!selected)
      exits.push({
        kind: name,
        name,
        up: side === 'long',
        set: (at) => t.targets.set(i, { at }),
        field: <TargetRow i={i} targets={t.targets} step={step} near={q?.mark} />,
      });
  });
  if (!t.spread && !selected && t.targetEnabled && t.targets.fields.length === 0)
    exits.push({
      kind: 'target',
      name: 'Take profit',
      up: side === 'long',
      set: t.targetTo,
      field: (
        <Field
          label="Take profit price"
          step={step(t.targetValue)}
          value={t.targetValue}
          change={t.targetTo}
          counts={{ near: q?.mark }}
          {...watches(m)}
        />
      ),
    });
  // Without a stop their own usual one is offered, where there is none on the position either: that one goes along in the review.
  const { limit, instruction } = useDeskEvents(seat ?? ''),
    waiting = useFeed(t.p.orders),
    allPositions = useFeed(t.p.positions),
    allBills = useFeed(t.p.bills ?? NO_BILLS),
    safeOn = oneLineOn() && Boolean(t.p.safeMoney),
    safeSetting = useFeed(safeOn && t.p.safeMoney ? t.p.safeMoney.setting : NO_SAFE_SETTING),
    hasBills = val(allBills)?.some((b) => !b.locked) ?? false,
    safeTargetVal = val(safeSetting)?.target ?? null,
    hasSafeTarget = Boolean(safeOn && safeTargetVal && cmp(safeTargetVal, '0') > 0),
    safeOrBillsUnread = (Boolean(t.p.bills) && allBills.is !== 'known') || (safeOn && Boolean(t.p.safeMoney) && safeSetting.is !== 'known'),
    impactContext = (val(allPositions)?.some((p) => p.market !== m.id) ?? false) || hasBills || hasSafeTarget || safeOrBillsUnread;
  useFeed(!selected && impactContext && t.p.previewChanges ? t.p.previewChanges : STILL_ZERO);
  useFeed((hasBills || hasSafeTarget) && t.p.money?.places ? t.p.money.places : NO_PLACES);
  useFeed((hasBills || hasSafeTarget) && t.p.money?.gaps ? t.p.money.gaps : NO_PLACES);
  const hidden = useSyncExternalStore(veil.watch, veil.on);
  const deskLine = useDeskOneLine('ticket', selected ? null : t.draft, selected ? null : v);
  const sums = shownOpenSums(v);
  const sizingPx =
    t.draft?.do === 'open' && t.draft.kind === 'limit'
      ? t.draft.price
      : side === 'long'
        ? (v?.worst ?? v?.price ?? q?.mark ?? null)
        : (v?.price ?? q?.mark ?? null);
  const impactNotice =
    !selected && !t.issue && !t.next
      ? impactLine(v?.impact, {
          base: m.base,
          price: sizingPx,
          sizeStep: m.sizeStep,
          hasContext: impactContext,
          sized: Boolean(t.draft?.do === 'open' && v?.size),
          never: !t.p.previewChanges,
          availableAfter: sums.freeAfter,
          exactAfterFree: v?.after?.free ?? null,
        })
      : null;
  const none =
      !selected &&
      !t.protect &&
      m.kind === 'perp' &&
      t.p.mode !== 'watching' &&
      !(pos?.side === side && (pos.stop || onItsWay(val(waiting), m.id))),
    habit = useUsual(none),
    [tabbed, tab] = useState<{ market: string; after: unknown } | null>(null);
  const usual =
    none && opens && !t.issue
      ? usualFor(t.p, m, habit, side, t.when ?? (v?.rungs ? v.rungs.at(-1)!.price : v?.price) ?? t.ref, (stop) => {
          const { cover: _c, ...o } = opens;
          return { ...o, stop };
        })
      : null;
  const fresh = tabbed?.market !== m.id || tabbed.after !== t.emptied;
  function takeUsual() {
    if (!usual) return;
    tab({ market: m.id, after: t.emptied });
    t.protectTo(true);
    t.trailBy(null);
    t.stopTo(usual.price);
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLInputElement>('.ticket [data-label="Stop loss price"] input, .ticket [data-label="Stop price"] input')
        ?.focus(),
    );
  }
  const [picking, pick] = useState(false),
    { pullStop } = t;
  useEffect(() => {
    if (!byRisk || !picking) return;
    link.stops.set(m.id, (price) => {
      pullStop(price);
      pick(false);
    });
    const cancel = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open],:popover-open,[data-unit-menu]')) return;
      // One Escape is one step back: it doesn't lead away from this market too.
      e.preventDefault();
      pick(false);
    };
    window.addEventListener('keydown', cancel, true);
    return () => {
      link.stops.delete(m.id);
      window.removeEventListener('keydown', cancel, true);
    };
  }, [link, m.id, byRisk, picking, pullStop]);
  const label =
    t.when != null && !selected ? (
      <>
        stop entry <span className="direction">{side === 'long' ? 'buy' : 'sell'}</span>
      </>
    ) : selected ? (
      closeWords(t.sizeValue, t.closeIn, m.base)
    ) : t.ladder ? (
      <>
        {t.count}-step <span className="direction">{m.kind !== 'spot' ? side : side === 'long' ? 'buy' : 'sell'}</span>
      </>
    ) : (
      <>
        {pos?.side === side ? 'add to ' : ''}
        <span className="direction">{m.kind !== 'spot' ? side : side === 'long' ? 'buy' : 'sell'}</span>
      </>
    );
  const { popup, review, go: walk, tell, prepare } = useShell(),
    guest = useGuest(),
    carried = useRef(t.heard?.instruction ?? null);
  const carryOut = useEffectEvent(() => {
    if (!instruction || instruction.market !== m.id || instruction === carried.current || t.p.mode === 'watching') return;
    carried.current = instruction;
    const { action, example } = instruction;
    if (instruction.ticket) {
      if (instruction.ticket !== seat) return;
      // Chosen among two: its exposure shows, as in a lone ticket after the same key.
      if (instruction.stay !== undefined) edit(true);
    } else {
      // A market change can bring a second ticket into view between the key and this layout effect.
      const { matching } = visibleTickets(m.id);
      if (matching.length && matching[0] !== form.current) return;
      if (matching.length > 1) {
        prepare(instruction);
        return;
      }
    }
    if (example) {
      t.reduceTo(false);
      t.sideChange(example.side);
      t.kindTo('market');
      t.pick({ leverage: example.leverage, marginMode: null });
      t.unitTo(example.unit);
      t.sizeTo(example.amount);
      t.protectTo(true);
      t.trailBy(null);
      t.stopTo(example.stop);
      t.waitFor(null);
      t.enableTarget(false);
      t.targetTo(null);
      return;
    }
    if (action.startsWith('Size ')) {
      if (byRisk) tell('Choose a risk percentage under Size.', false, 'ticket');
      else t.setPct(div(action.slice(5, -1), '100', 'half-up'));
    } else if (action === 'Focus size') {
      if (!instruction.stay) focusSize(form.current);
    } else if (action === 'Leverage and margin') {
      const face = form.current?.closest('.ticket')?.querySelector<HTMLButtonElement>('.marginFace');
      if (face) face.click();
      else tell(`${m.base} is bought outright, without leverage.`, false, 'ticket');
    } else if (action === 'Ladder') {
      if (m.kind !== 'perp') return tell('Ladders are for futures.', false, 'ticket');
      // Asked for again it only takes the cursor back to Size, and the prices somebody set stay.
      if (!t.ladder) {
        t.reduceTo(false);
        t.waitFor(null);
        t.kindTo('limit');
        t.ladderTo(true);
      }
      if (instruction.stay) return;
      // At once, so that the next digit is no shortcut. Out of sizing by loss the field is another one, and there is only then.
      focusSize(form.current);
      requestAnimationFrame(() => {
        if (!form.current?.contains(document.activeElement)) focusSize(form.current);
      });
    } else {
      t.reduceTo(false);
      t.ladderTo(false);
      t.sideChange(action.startsWith('Buy') ? 'long' : 'short');
      t.kindTo(action.endsWith('limit') ? 'limit' : 'market');
      if (instruction.size && !instruction.stay) focusSize(form.current);
    }
  });
  // An instruction is carried out once, on the ticket as it stands then, synchronously before paint so buffered keys land on Frame 1.
  useLayoutEffect(() => carryOut(), [instruction, m.id]);
  const booked = useRef<typeof limit>(t.heard?.limit ?? null);
  useLayoutEffect(() => {
    if (!limit || limit === booked.current || limit.market !== m.id) return;
    // A refused price can equal an end of the ladder. It must never select Size, even after leaving the ladder.
    if (t.ladder) {
      booked.current = limit;
      return;
    }
    if (t.kind === 'limit' && t.ref === limit.price) {
      // Each click, even at the same price, sends the next digit to Size before it can be a percentage shortcut.
      booked.current = limit;
      if (!limit.stay) focusSize(form.current);
    }
  }, [limit, m.id, t]);
  const emptySize = (t.sizeText === '' || unsureIn(t.sizeText) !== null) && t.issue === 'Enter a size above zero';
  /** The one figure that is still missing. The key stays pressable and puts the cursor there, and never fills in an amount by itself. */
  const missing = m.open && t.issue && (t.issue !== NO_PRICE || (t.kind === 'limit' && !t.ladder)) ? MISSING[t.issue] : undefined;
  const resolvedOrderLine = orderLine ?? (deskLine ? <TicketOneLine line={deskLine} /> : null);
  const candidateLine = !t.next && !t.warning && (!t.issue || emptySize) ? resolvedOrderLine : null;
  const candidateImpact = candidateLine == null && !t.next && !t.issue && !t.warning ? impactNotice : null;
  const ticketLineRank =
    candidateLine != null
      ? orderLine != null
        ? DESK_URGENCY_RANK['safe-money']
        : deskLine
          ? DESK_URGENCY_RANK[urgencyOf(deskLine)]
          : DESK_URGENCY_RANK['safe-money']
      : candidateImpact != null
        ? (v?.impact?.tradesInDanger.length ?? 0) > 0
          ? DESK_URGENCY_RANK.forced
          : DESK_URGENCY_RANK['safe-money']
        : null;
  /** What the order does, in one sentence. While something is still to be allowed it stands above that: nobody says yes to an order they haven't read. */
  /** What stands in this order's way whatever is allowed. Said before that: nobody allows trading for an order that can't go. */
  const refused = t.next && v?.problems.find((x) => x.weight === 'stops' && !x.next && !x.reading);
  const does = refused ? (
    dollars(refused.words)
  ) : easy && v?.size && loss && valid(t.stopValue) ? (
    <LossLine side={side} coin={m.base} size={units(v.size)} at={price(t.stopValue, m)} cost={cash(noLess(abs(loss)))} edit={changeStop} />
  ) : null;
  const showTicketLine = useDeskTicketGate(ticketLineRank);
  const line = showTicketLine ? candidateLine : null;
  const shownImpact = showTicketLine ? candidateImpact : null;
  const go = useMeant(t.next?.words ?? '', false, () => void t.next?.start());
  const once = useOnePress(m, t);
  // Without an amount and without a trade here there is nothing to work out yet: the column stays as it was before they signed in.
  const bare = !pos && t.sizeText === '' && t.p.replayUntil === undefined;
  return (
    <section className="panel ticket" data-market={m.id}>
      <Head
        name={
          !m.open
            ? 'Market closed'
            : t.p.longAgo === undefined && t.p.replayAt !== undefined && t.p.replayUntil === undefined
              ? 'Replay order'
              : 'Order'
        }
      >
        <i className="grow" />
        <State of={t.q} />
        {m.kind === 'perp' ? (
          <>
            <ManualMark page="leverage" what="leverage" />
            <Margin m={m} t={t} />
          </>
        ) : (
          <small>Spot</small>
        )}
      </Head>
      <form
        ref={form}
        onFocus={(e) => {
          // Pointer focus comes before click. Inserting Exposure here moves the action out from under the press.
          if (!e.target.matches('.orderAction .cta') || e.target.matches(':focus-visible')) edit(true);
        }}
        onClick={(e) => {
          if (e.target instanceof Element && e.target.closest('.orderAction .cta')) edit(true);
        }}
        onChange={() => edit(true)}
        className="scroll orderForm"
        data-seat={seat}
        data-loss={easy ? (details ? 'details' : 'simple') : undefined}
        data-market-estimate={marketEstimate ? estimate : undefined}
        data-limit-estimate={rests && !t.ladder && m.kind === 'perp' ? estimate : undefined}
        data-ladder-estimate={t.ladder ? estimate : undefined}
        style={t.ladder ? ({ '--rung-rows': Math.ceil(t.count / rungColumns(t.count)) } as React.CSSProperties) : undefined}
        data-open={t.typed || undefined}
        data-guest={guest || undefined}
        aria-label={'Order for ' + called(m.id)}
        onSubmit={(e) => {
          e.preventDefault();
          if (guest) walk('door');
          else if (missing) focusOn(form.current, missing);
          else t.submit();
        }}
        onKeyDown={(e) => {
          if (usual && fresh && !e.defaultPrevented && takes(e)) {
            e.preventDefault();
            takeUsual();
          }
        }}
      >
        {urgent && pos && (
          <div className="nearExit">
            <Pair
              name={
                <b className="warn" role="status">
                  Liquidation · {pct(pos.room, 1, false)}
                </b>
              }
            >
              {price(pos.liquidation, m)}
            </Pair>
            <div className="chips">
              <button type="button" onClick={() => review({ do: 'close', market: m.id, share: '0.5', kind: 'market' })}>
                Close half
              </button>
              <button type="button" onClick={() => review({ do: 'close', market: m.id, share: '1', kind: 'market', orders: 'cancel' })}>
                Close {m.base}
              </button>
            </div>
          </div>
        )}
        {t.keptFrom !== null && (
          <div className="spread keptDraft">
            <small>Unsent order from {doneAt(t.keptFrom)}</small>
            <button type="button" className="minor" onClick={t.startAgain}>
              Start again
            </button>
          </div>
        )}
        <div className="side">
          {(['long', 'short'] as const).map((s) => (
            <button
              type="button"
              key={s}
              aria-pressed={!selected && side === s}
              className={!selected && side === s ? s : ''}
              onClick={() => {
                t.reduceTo(false);
                t.sideChange(s);
              }}
            >
              <Icon name="coin" />
              {m.kind === 'spot' ? (s === 'long' ? 'Buy' : 'Sell') : s === 'long' ? 'Buy / Long' : 'Sell / Short'}
            </button>
          ))}
        </div>
        <div className="method">
          {!selected && (t.breaks || t.when != null) ? (
            <Tabs
              items={['limit', 'market', 'stop entry'] as const}
              value={t.when != null ? 'stop entry' : t.kind}
              onChange={t.wayTo}
              kind="under capitalize"
            />
          ) : (
            <Tabs items={['limit', 'market'] as const} value={t.kind} onChange={t.kindTo} kind="under capitalize" />
          )}
          {!selected && t.when != null && (
            <button type="button" aria-pressed={t.kind === 'limit'} onClick={() => t.kindTo(t.kind === 'limit' ? 'market' : 'limit')}>
              {t.kind === 'limit' ? '− Limit' : '+ Limit'}
            </button>
          )}
          <ManualMark page="order-types" what="each order type" />
        </div>
        {!selected && t.when != null && (
          <>
            <Field label="Trigger price" step={step(t.when)} value={t.when} change={t.waitFor} unit={m.quote} counts={{ near: q?.mark }} />
            <small className="whenNote">
              {side === 'long' ? 'Buys' : 'Sells'} once the mark price {side === 'long' ? 'rises' : 'falls'} to the trigger. Held at the
              exchange.
            </small>
          </>
        )}
        {t.ladder && <Band m={m} t={t} />}
        {t.kind === 'limit' && !t.ladder && (
          <Field label="Limit price" step={step(t.ref)} value={t.ref ?? ''} change={t.limitTo} unit={m.quote} counts={{ near: q?.mark }}>
            <button
              type="button"
              onClick={() => {
                const at = q?.last ?? q?.mark;
                t.limitTo(at ? shifted(m, at, '1') : null);
              }}
            >
              {q?.last ? 'Last' : 'Mark'}
            </button>
          </Field>
        )}
        {t.ladder && (
          <div className="spread expires">
            <Count t={t} />
          </div>
        )}
        {fills && (
          <label className="spread expires">
            <small>Fill</small>
            <select value={t.lasts} onChange={(e) => t.lastsFor(e.target.value as typeof t.lasts)}>
              <option value="rests">Until cancelled</option>
              <option value="maker only">Post only</option>
              {(t.ways?.once || t.lasts === 'now or never') && (
                <option value="now or never" aria-label="Immediate or cancel">
                  IOC
                </option>
              )}
              {(t.ways?.time || t.lasts === 'time') && <option value="time">Until time</option>}
            </select>
          </label>
        )}
        {!selected && t.kind === 'limit' && t.when == null && t.lasts === 'time' && (
          <label className="spread expires">
            Your time
            <input type="datetime-local" value={t.expiry} onChange={(e) => t.expires(e.target.value)} />
          </label>
        )}
        {begins && <b className="firstQuestion">{firstQuestion(side)}</b>}
        <Field
          label={selected ? 'Close' : byLoss ? LOSS_QUESTION : byRisk ? 'Risk $' : 'Size'}
          value={t.sizeText}
          change={t.typeSize}
          step={t.sizeStep}
          counts={t.sizeCounts}
          hint={byLoss ? 'Loss in dollars, including fees' : 'Try 2k, 0.5% or =1000/3 · Drag to adjust'}
          finish={() => {
            if (t.sizeValue && t.sizeValue !== t.sizeText) t.sizeTo(t.sizeValue);
          }}
          unit={byLoss ? '$' : undefined}
        >
          {selected ? (
            <UnitPick
              label="Close in"
              value={t.closeIn}
              choices={[
                { unit: 'quote', words: m.quote },
                { unit: 'base', words: m.base },
                { unit: 'percent', words: '%' },
              ]}
              change={(unit) => {
                t.closeTo(unit);
                t.sizeTo('');
              }}
            />
          ) : (
            <UnitPick
              label="Size in"
              anew={begins}
              value={t.unit}
              choices={sizeUnits}
              change={(unit) => {
                const risk = unit === 'risk';
                expand(false);
                t.chooseUnit(unit);
                t.sizeTo('');
                pick(risk);
                if (risk || unit === 'loss') t.protectTo(true);
              }}
            />
          )}
        </Field>
        {t.smaller && <SmallerLine {...t.smaller} chips="chips" chosen="active" press={t.typeSize} />}
        {easy && !more && (
          <button type="button" className="lossDetails" aria-expanded={details} onClick={() => expand(!details)}>
            Details
          </button>
        )}
        {t.canSpread && (!easy || details || slips !== null) && (
          <SpreadField
            market={m}
            mark={t.quote?.mark ?? null}
            size={v?.size ?? null}
            value={t.spread}
            slips={slips}
            change={(terms) => {
              if (terms && byRisk) {
                t.protectTo(true);
                t.stopTo(t.stopValue || null);
                t.unitTo('quote');
                t.sizeTo(spreadBudget(side, v));
              }
              t.scheduleTo(terms);
            }}
            protectedFills={t.protect}
          />
        )}
        {futuresSize && (
          <small>
            {byLoss && LOSS_SHARES.every(([, share]) => riskOf(t.a ?? null, share))
              ? 'Risk amount'
              : byRisk
                ? 'Risk · % of equity'
                : '% of available ' + m.quote + ' as order value · Max with leverage'}
          </small>
        )}
        {byRisk ? (
          <div className="chips" data-size-chips>
            {(byLoss ? LOSS_SHARES : RISKS).map(([word, share]) => {
              const equity = t.a?.equity,
                of = byLoss ? riskOf(t.a ?? null, share) : equity && noBetter(mul(equity, share, 'floor'));
              return (
                <button
                  title={word + ' of equity'}
                  key={share}
                  type="button"
                  disabled={!t.a}
                  onClick={() => {
                    t.unitTo(t.unit);
                    t.sizeTo(of ?? '');
                  }}
                >
                  {/* A first loss is chosen by what it costs, not worked out from a percentage. */}
                  {byLoss && of ? cash(of) : word}
                </button>
              );
            })}
            {(!byLoss || details) && (
              <button
                type="button"
                style={{ flex: 2 }}
                className={picking ? 'active' : ''}
                aria-pressed={picking}
                onClick={() => pick(!picking)}
              >
                {picking ? '✓ ' : ''}
                {guardCap} on chart
              </button>
            )}
          </div>
        ) : (
          <div className="chips" data-size-chips>
            {begins
              ? firstAmounts(t.free).map(([word, amount]) => (
                  <button
                    type="button"
                    key={word}
                    className={t.sizeText === amount ? 'active' : ''}
                    aria-pressed={t.sizeText === amount}
                    onClick={() => t.typeSize(amount)}
                  >
                    {word}
                  </button>
                ))
              : t.options.sizes.map((s) => (
                  <button
                    type="button"
                    key={s}
                    title={
                      futuresSize
                        ? s === 100
                          ? 'Maximum order with leverage, after fees'
                          : s + '% of available ' + m.quote + ' as order value'
                        : undefined
                    }
                    disabled={futuresSize && s !== 100 && t.free == null}
                    onClick={() => t.setPct(div(String(s), '100', 'half-up'))}
                  >
                    {s === 100 ? 'Max' : s + '%'}
                  </button>
                ))}
          </div>
        )}
        {t.spread ? (
          <div className="toggles">
            <label title={stopFormLabel(side)}>
              <input type="checkbox" checked={t.protect} onChange={(e) => t.protectTo(e.target.checked)} />
              {guardCap}
            </label>
          </div>
        ) : (
          <div className="toggles">
            {pos && (
              <label>
                <input type="checkbox" checked={!!selected} onChange={(e) => t.reduceTo(e.target.checked)} />
                Reduce only
              </label>
            )}
            {!selected && m.kind === 'perp' && (
              <label title={stopFormLabel(side)}>
                <input type="checkbox" disabled={byRisk} checked={t.protect} onChange={(e) => t.protectTo(e.target.checked)} />
                {guardCap}
              </label>
            )}
            {!selected && t.protect && t.offersTrail && (
              <label title={`Your ${stopNoun(side)} follows the price`}>
                <input type="checkbox" checked={!!t.trail} onChange={(e) => t.trailBy(e.target.checked ? FIRST_TRAIL : null)} />
                Trailing
              </label>
            )}
            {!selected && m.kind === 'perp' && (
              <button
                type="button"
                onClick={(e) => {
                  t.enableTarget(!t.targetEnabled);
                  t.targetTo(
                    t.targetEnabled ? '' : t.starts && valid(t.starts) ? shifted(m, t.starts, side === 'long' ? '1.04' : '0.96') : '',
                  );
                  if (t.targetEnabled) return;
                  // Its distances stand there at once, without a press on the field. Another ticket may be open: only this one's field is meant.
                  const ticket = e.currentTarget.closest('.ticket');
                  requestAnimationFrame(() => {
                    const input = ticket?.querySelector<HTMLInputElement>('[data-label="Take profit price"] input');
                    input?.focus();
                    input?.select();
                  });
                }}
              >
                {t.targetEnabled ? '− Take profit' : '+ Take profit'}
              </button>
            )}
            {!selected && t.targets.offered && !t.targets.full && (
              <button
                type="button"
                title="Close a part of the trade at each price"
                onPointerEnter={TargetRow.near}
                onClick={() => t.targets.more(t.targetValue)}
              >
                + Add take profit
              </button>
            )}
            {!selected && t.targets.fields.length > 0 && <TargetsLeft targets={t.targets} />}
            <OrderNote m={m} />
            {rests && (
              <label>
                <input
                  type="checkbox"
                  checked={t.lasts === 'maker only'}
                  onChange={(e) => t.lastsFor(e.target.checked ? 'maker only' : 'rests')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.repeat) {
                      e.preventDefault();
                      e.currentTarget.form?.requestSubmit();
                    }
                  }}
                />
                Post only
              </label>
            )}
            {t.canLadder && (
              <button
                type="button"
                title="Several limit orders across a price range"
                onClick={(e) => {
                  t.ladderTo(!t.ladder);
                  if (t.ladder) return;
                  const ticket = e.currentTarget.closest('.ticket');
                  requestAnimationFrame(() => {
                    const input = ticket?.querySelector<HTMLInputElement>('[data-label="Size"] input');
                    input?.focus();
                    input?.select();
                  });
                }}
              >
                {t.ladder ? '− Ladder' : '+ Ladder'}
              </button>
            )}
          </div>
        )}
        {!t.spread && usual && <UsualLine of={usual} m={m} tab={fresh} take={takeUsual} />}
        <ExitFields m={m} from={t.when ?? t.starts} exits={exits} />
        {v?.value != null && (
          <div className="estimate sizing">
            <Pair name={units(v.size) + ' ' + m.base}>
              {reason && (
                <small
                  title={
                    depth?.words ??
                    (roomy
                      ? 'Sized at the worst price this order may get, so it never costs more than you typed.'
                      : 'Trades in steps of ' + m.sizeStep + ' ' + m.base + '. Size rounds down.')
                  }
                >
                  {reason + ' '}
                </small>
              )}
              {cash(v.value)}
            </Pair>
            {v.rungs && (
              <>
                <Pair name={v.rungs.length + ' orders · average'}>{price(v.average, m)}</Pair>
                <Rungs list={v.rungs} base={rungColumns(v.rungs.length) === 2 ? undefined : m.base} m={m} />
              </>
            )}
            {byRisk && v.ownIfStop != null && (
              <Pair name="Added risk · after fees">
                <span className={tone(v.ownIfStop)}>{makes(v.ownIfStop)}</span>
              </Pair>
            )}
            {v.fee != null ? (
              <Pair name={sums.margin != null ? (sums.feeOnFill ? 'Margin · fee on fill' : 'Margin + fee') : 'Est. fee'}>
                {sums.margin != null && cash(sums.margin) + (sums.feeOnFill ? ' · ' : ' + ')}
                <Cash of={v.fee} says={sums.fee!} />
              </Pair>
            ) : (
              sums.margin != null && <Pair name="Margin">{cash(sums.margin)}</Pair>
            )}
            {sums.shares != null && (
              <Pair name={'Kept for waiting ' + (opens?.side === 'long' ? 'sales' : 'purchases') + ' already'}>
                {cash('-' + sums.shares)}
              </Pair>
            )}
            {sums.waits != null && <Pair name={'Waiting orders at ' + opens?.leverage + '×'}>{cash(sums.waits, true)}</Pair>}
            {cost != null && (
              <Pair
                name={
                  <span
                    title={
                      v.inAndOut
                        ? 'Spread ' +
                          cash(v.inAndOut.spread) +
                          ' · Slippage ' +
                          cash(v.inAndOut.slippage) +
                          ' · Both fees ' +
                          cash(v.inAndOut.fees)
                        : 'This size at market, including spread, depth and both fees'
                    }
                  >
                    Est. round trip
                  </span>
                }
              >
                {cash(cost)}
              </Pair>
            )}
            {!t.spread && v.worst && <WorstPrice v={v} m={m} />}
            <div className="power">
              <Pair name={<b>Available after</b>}>{cash(sums.freeAfter)}</Pair>
              {sums.freeAfter !== null && v.before.equity !== null && (
                <div className="railBar" role="img" aria-label={'Available now ' + gets(v.before.free)}>
                  <i
                    style={{
                      width:
                        Math.max(0, Math.min(100, (toPixel(sums.freeAfter) / Math.max(0.00001, toPixel(v.before.equity))) * 100)) + '%',
                    }}
                  />
                </div>
              )}
              <div className="spread">
                <small>Now {gets(v.before.free)}</small>
                <small>
                  {v.liquidation.after && !t.issue
                    ? 'Liq. ' + price(v.liquidation.after, m)
                    : v.noLiquidationAfter
                      ? 'No liq. at this size'
                      : 'Equity ' + cash(sums.equityAfter)}
                </small>
              </div>
            </div>
            {(ifStop != null || ifTarget != null || v?.targets) && (
              <div className="wholeRisk">
                <Pair
                  name={
                    <b>
                      {own
                        ? v.rungs
                          ? 'These orders'
                          : 'This order'
                        : part
                          ? 'Covered part'
                          : pos
                            ? 'Whole position'
                            : v.rungs
                              ? 'If all ' + v.rungs.length + ' fill'
                              : 'This trade'}
                    </b>
                  }
                >
                  <small>Est. after fees</small>
                </Pair>
                {part && (
                  <Pair name={`${guardCap} covers`}>
                    <span className="warn">
                      {units(part.covers)} of {units(part.of)}
                    </span>
                  </Pair>
                )}
                <div className="resultScale">
                  {ifStop != null && (
                    <span>
                      {exitLabel('stop')}
                      <b className={tone(estimated ?? ifStop)}>{makes(estimated ?? ifStop)}</b>
                      {estimated ? (
                        <small>{makes(ifStop) + ' at worst entry ' + price(v?.worst, m)}</small>
                      ) : (
                        near && <small>{makes(near) + ' at entry ' + price(v?.price, m)}</small>
                      )}
                      {reach && <small>{STOP_SAYS.beside(reach, reach.makes && makes(reach.makes), price(reach.price, m), guarded)}</small>}
                    </span>
                  )}
                  {ifTarget != null && !v?.targets && (
                    <span>
                      {exitLabel('target')}
                      <b className={tone(ifTarget)}>{makes(ifTarget)}</b>
                      {aim?.limit && <small>{makes(aim.limit.makes) + ' opened at ' + price(aim.limit.price, m)}</small>}
                    </span>
                  )}
                </div>
                {v?.targets && stands('target') && <TargetResults list={v.targets} m={m} />}
              </div>
            )}
          </div>
        )}
        {(!v || v.value == null) && t.a && (
          <div className="estimate sizing">
            <Pair name="Available">{gets(t.free)}</Pair>
            {pos && (
              <Pair name="Unrealized PnL">
                <span className={tone(madeInCents(pos))}>{cash(madeInCents(pos), true)}</span>
              </Pair>
            )}
            {v && <Pair name="After reserve">{gets(v.after.free)}</Pair>}
            {q && <Pair name="Mark">{price(q.mark, m)}</Pair>}
          </div>
        )}
        <Exposure id={m.id} draft={editing || limit || instruction ? t.draft : null} preview={v} />
        <div className="orderAction">
          {once?.line}
          <small
            role="status"
            className={
              !t.next && ((!emptySize && t.issue) || t.warning)
                ? 'warn'
                : line != null
                  ? deskLine?.unread && orderLine == null
                    ? 'draftImpact unknown'
                    : 'draftImpact'
                  : !t.next && !t.issue && !t.warning && shownImpact
                    ? shownImpact.warn
                      ? 'draftImpact'
                      : 'draftImpact unknown'
                    : ''
            }
          >
            {guest ? null : line != null ? (
              line
            ) : emptySize && !t.warning ? null : !emptySize && t.issue && dollars(t.issue) ? (
              <>
                {t.next && does && <span className="does">{does}</span>}
                {dollars(t.issue)}
              </>
            ) : t.warning && dollars(t.warning) ? (
              dollars(t.warning)
            ) : !t.next && shownImpact ? (
              <>
                {does && <span className="does">{does}</span>}
                {shownImpact.parts.map((part, idx) => {
                  const text = hidden ? cover(part.text) : part.text;
                  return part.red ? (
                    <span key={idx} className="impactMark">
                      {text}
                    </span>
                  ) : (
                    text
                  );
                })}
                {shownImpact.cutLabel && shownImpact.safeBase && (
                  <>
                    {' '}
                    <button
                      type="button"
                      className="impactCut"
                      onClick={() => {
                        if (byLoss) t.stopTo(t.stopValue);
                        t.unitTo('base');
                        t.sizeTo(shownImpact.safeBase!);
                      }}
                    >
                      {hidden ? cover(shownImpact.cutLabel) : shownImpact.cutLabel}
                    </button>
                  </>
                )}
              </>
            ) : easy && (byLoss || does) ? (
              t.next ? null : (
                does
              )
            ) : t.trail && !selected ? (
              `${stopCap(side)} ${t.when != null || t.kind === 'limit' ? 'from the fill' : 'now'} ${price(t.stopValue, m)} · ${trailBehind(t.trail, side, (x) => price(x, m))}`
            ) : t.protect && !selected ? (
              t.when != null || t.kind === 'limit' ? (
                `${stopCap(side)} waits for a fill`
              ) : v?.price && valid(t.stopValue) ? (
                <StopHistory m={m} side={side} anchor={v.price} stop={t.stopValue} />
              ) : (
                `With a ${stopNoun(side)}`
              )
            ) : !selected && m.kind === 'perp' ? (
              noStopStatus(side)
            ) : (
              ''
            )}
            {t.fits && (
              <button
                type="button"
                className="useMost"
                onClick={() => {
                  t.unitTo('quote');
                  t.sizeTo(t.fits!);
                }}
              >
                Use {cash(t.fits)}
              </button>
            )}
          </small>
          {/* The one step that is missing stands where the review will stand: nothing moves when it is done. */}
          {guest ? (
            <button className={'cta ' + side} type="submit">
              Sign in to trade
            </button>
          ) : t.next ? (
            <button key={t.next.words} className={'cta ' + side} type="button" {...go}>
              {t.next.words}
            </button>
          ) : (
            <button
              className={'cta ' + (selected ? 'short' : side)}
              disabled={!missing && !t.shut && (!!t.issue || !v)}
              aria-disabled={t.shut || undefined}
              type="submit"
              ref={go.ref}
              onPointerDown={(e) => {
                go.onPointerDown();
                if (e.isPrimary && e.button === 0) (once?.goes ? once.warm : t.begins)();
              }}
              onClick={once?.click}
              {...whileItRests(once?.goes ? once.warm : t.begins)}
              onKeyDown={go.onKeyDown}
            >
              {once?.goes ? (
                <span>{once.label}</span>
              ) : m.open ? (
                <>
                  <span>Review · {label}</span> <kbd>{ENTER}</kbd>
                </>
              ) : (
                <>Market closed</>
              )}
            </button>
          )}
        </div>
        {q && t.account.is === 'known' && t.q.is === 'known' && !selected && <Profile m={m} t={t} />}
        {t.p.replayUntil !== undefined ? null : t.online && m.open ? <DepthCost m={m} /> : <Snapshot m={m} />}
        {(guest || bare) && t.online && m.open && <LastWeek m={m} />}
        {q && t.account.is === 'known' && t.q.is === 'known' && <AtLevels m={m} t={t} />}
        {pos && t.p.mode !== 'watching' && (
          <div className="chips">
            <button type="button" onClick={() => popup({ edit: pos })}>
              Edit exits
            </button>
            <button type="button" onClick={() => review({ do: 'flip', market: m.id })}>
              Reverse
            </button>
          </div>
        )}
      </form>
    </section>
  );
}
