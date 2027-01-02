import { SpreadRows, useOverTime, useSpreads } from '../../columns/spread';
import { workingSpread } from '../../../base/spread';
import { trailShown } from '../../../base/trail-same.ts';
import { guestTitle } from './guest-title';
import { madeInCents } from '../../../base/total.ts';
import { coverAll, coverOf, endSays, unsureSays } from '../../../base/cover.ts';
import { stopNoun } from '../../../base/stop-words.ts';
import { cmp, plain } from '../../../base/dec';
import { targetFiredSays } from '../../../base/fired.ts';
import { orderType } from '../../../base/distance.ts';
import { canGoToEntry, TO_ENTRY, useEntryOffer, type EntryOffer } from '../../../base/stop-to-entry.ts';
import { toEntry as allToEntry } from '../../../base/to-entry.ts';
import { listed } from '../../../base/keys';
import { usePart } from '../../../base/use-live';
import { ManualMark } from '../../../base/manual-mark';
import { useStopKeys, useStopMove } from './StopKeys';
import { useKeyOf } from '../key-of';
import { RowExit } from './RowExit';
import { useRowMenu } from './RowMenu';
import { watchRows } from './steady';
import { memo, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Account, Live, Position, Order } from '../../../plug';
import { useAgainst } from './Borrowed';
import { KeepContext, SizeCell, useKeep } from './Keep';
import { LastOrders, LastPositions, LastVisit } from './LastVisit';
import { later } from '../../columns/later.tsx';
import { aged, asRead, coverage, urgency, useNearLiquidation } from '../protection';
import { Head } from '../look';
import { pressRow } from '../look/walk';
import { AfterLine } from '../after';
import { Note } from '../after/Note';
import { StopClears } from './StopClears';
import { UsualLine, takes, usualFor, useUsual } from './UsualStop';
import { useWaits, WaitRow } from '../waits';
import { recordedOffered } from '../../../base/recorded';
import { TakeOver, useGuest } from './TakeOver';
import { useRecorded } from '../recorded/now';
import {
  base,
  Buffered,
  cash,
  doneAt,
  Icon,
  pct,
  price,
  State,
  tone,
  Tool,
  units,
  useAccountScope,
  useFeed,
  useLast,
  useMarket,
  useOnline,
  usePlug,
  useShell,
  useDisplay,
  val,
} from '../core';

const SavedHours = later<{ orders: boolean }>(() => import('./Snapshot').then((m) => m.SavedHours));
/** It stands there while the line is down, when no file comes either, so it is here before (`base/way-out.ts`). */
export const savedHere = (): Promise<void> => SavedHours.prefetch();
const FirstSteps = later<{ orders: boolean; held?: string; age?: ReactNode; guest?: boolean }>(() =>
  import('../FirstTrade').then((m) => m.FirstSteps),
);
/** "Partial · 0.1 of 0.3". The whole size stands in its own column too, so a narrower table leaves it out here (desk.css). */
function ExitStatus({ of }: { of: string }) {
  const [part, all] = of.split(' of ');
  return (
    <>
      {part}
      {all && <span className="ofAll"> of {all}</span>}
    </>
  );
}
const PositionRow = memo(function PositionRow({
  row: r,
  spread,
  old,
  stopKeys,
  coming,
  against,
  offer,
}: {
  row: Position;
  spread: boolean;
  /** Only on a borrowed account: what the trade makes if its price moves against it. Null: it can't be told. */ against?: string | null;
  old?: boolean;
  /** Waiting for the current position or its stop. */ coming: boolean;
  /** This trade is ahead by what it risked, and its stop can go to the entry. */ offer?: EntryOffer | null;
  stopKeys: ReturnType<typeof useStopKeys>;
}) {
  const { market, go, popup, review } = useShell(),
    m = useMarket(r.market),
    keyOf = useKeyOf(),
    watching = usePlug().mode === 'watching';
  // Nothing new from the exchange: the exits stand here as they were, and the head says once that nobody could check them.
  const stop = old ? asRead(r) : coverage(r),
    target = old ? asRead(r, 'target') : coverage(r, 'target');
  const near = useNearLiquidation(r);
  const result = stopKeys.result(r, m);
  const p = usePlug(),
    /** The same cents as beside this trade in Money. */ behind = usePart(p.account, (a) => a.behind?.[r.market] ?? null),
    margin = (!old && !watching && 'value' in behind && behind.value) || r.margin,
    bare = !old && !watching && m?.kind === 'perp' && Boolean(stop.none) && !coming,
    habit = useUsual(bare),
    [tabbed, tab] = useState(false);
  const cover = coverOf(r),
    part = !old && !watching && !coming && cover.is === 'part' ? cover : null,
    rest = part && coverAll(r),
    /** The liquidation comes before its stop, or a day of fees can bring it there. */
    threat = !old && !watching && !coming && p.replayAt === undefined && r.guardsRead === 'known' ? endSays(r, r.stop?.trigger) : null;
  const usual =
      bare && !result
        ? usualFor(p, m, habit, r.side, r.entry, (at) => ({ do: 'protect', market: r.market, stop: at, target: 'keep' }))
        : null,
    // A stop that is being moved already needs no offer.
    toEntry = !old && !coming && !result && !threat ? offer : null;
  return (
    <>
      <tr
        data-row
        data-market={r.market}
        tabIndex={-1}
        aria-keyshortcuts={stopKeys.ready ? 'S' : undefined}
        data-moving={result ? true : undefined}
        onKeyDown={(e) => {
          if (usual && !tabbed && e.target === e.currentTarget && !e.defaultPrevented && takes(e)) {
            e.preventDefault();
            tab(true);
            review(usual.draft);
          } else stopKeys.keys(e, r, m);
        }}
        onBlur={(e) => {
          if (result && !e.currentTarget.contains(e.relatedTarget)) stopKeys.clear();
        }}
        onClickCapture={(e) => {
          if (!(e.target as Element).closest('button,input')) e.currentTarget.focus({ preventScroll: true });
        }}
        data-near={near || undefined}
        className={market === r.market ? 'selected' : ''}
      >
        <td>
          <button className="marketLink" data-goes={`coin ${r.market}`} onClick={() => go('desk', r.market)}>
            <b>{base(r.market)}</b>
            <small className={r.side === 'long' ? 'pos' : 'neg'}>
              {r.side === 'long' ? '▲ Long' : '▼ Short'} {r.leverage}×
            </small>
          </button>
        </td>
        <SizeCell row={r} />
        <td className="extra">{cash(r.value)}</td>
        <td className="entryPrice">
          <data value={r.entry}>{price(r.entry, m)}</data>
        </td>
        <td>{price(r.mark, m)}</td>
        <td className={tone(madeInCents(r))}>
          {cash(madeInCents(r), true)} <span>{pct(r.share, 1)}</span>
        </td>
        <td className={near ? 'warn' : ''}>
          {r.liquidation == null
            ? r.noLiquidation && !r.unread?.includes('liquidation')
              ? 'None at size'
              : 'Unknown'
            : price(r.liquidation, m)}{' '}
          {r.room != null && (
            <small className="room">
              {near ? '⚠ ' : ''}
              {pct(r.room, 1, false)}
            </small>
          )}
        </td>
        <td className="extra">
          {r.marginMode === 'isolated' && !watching ? (
            <button
              title={'Add or remove margin' + keyOf('Edit margin')}
              aria-label={'Edit ' + base(r.market) + ' margin'}
              onClick={() => popup({ margin: r })}
            >
              {cash(margin)} <Icon name="edit" size={11} />
            </button>
          ) : (
            cash(margin)
          )}
        </td>
        <td>
          <button
            disabled={watching}
            className={old ? 'past' : (stop.unsure || threat || (!stop.full && !stop.all)) && p.replayAt === undefined ? 'warn' : ''}
            title={
              old
                ? 'Not checked'
                : !stop.full && stop.status === 'After liquidation'
                  ? 'This stop doesn’t clear liquidation'
                  : stop.unsure
                    ? (stop.unsure === 'server' ? 'Edit exits: ' : 'This stop may not hold: ') +
                      unsureSays({ is: 'unsure', at: '', why: stop.unsure }, 'stop')
                    : `Edit exits · ${listed(stopKeys.key)} to move stop`
            }
            aria-label={'Edit ' + base(r.market) + ' exits'}
            onClick={() => popup({ edit: r })}
          >
            {stop.unsure && (stop.unsure === 'server' ? 'Server ' : 'Unsure ')}
            {stop.full ? (
              price(stop.trigger, m) + (r.stop?.trail ? ` trails ${trailShown(r.stop.trail, (x) => price(x, m))}` : '')
            ) : stop.status === 'After liquidation' ? (
              'Late ' + price(stop.trigger, m)
            ) : (
              <ExitStatus of={stop.status} />
            )}{' '}
            /{' '}
            {r.targetFired ? (
              targetFiredSays(plain(r.targetFired.left))
            ) : target.full ? (
              price(target.trigger, m)
            ) : target.status === 'No take profit' ? (
              'None'
            ) : (
              <ExitStatus of={target.status} />
            )}{' '}
            {!watching && <Icon name="edit" size={11} />}
          </button>
        </td>
        <td>
          {result}
          {against === undefined ? null : against === null ? (
            'Unknown'
          ) : (
            <span className={`keep ${tone(against)}`}>{cash(against, true)}</span>
          )}
          {!watching && (
            <div className="rowActions">
              <Note of={r} icon />
              <button
                className="reverse"
                title="Reverse position"
                aria-label={'Reverse ' + m?.base}
                onClick={() => review({ do: 'flip', market: r.market })}
              >
                <Icon name="move" size={12} />
              </button>
              <RowExit position={r} share="0.5" />
              <RowExit position={r} share="1" />
            </div>
          )}
        </td>
      </tr>
      {spread && (
        <tr>
          <td colSpan={10}>
            <SpreadRows plug={p} markets={[r.market]} />
          </td>
        </tr>
      )}
      {(usual || rest || toEntry || (threat && !result)) && (
        <tr className="offerRow">
          {/* The same columns as the row above it, so it stands under the stop at every width. */}
          <td />
          <td />
          <td className="extra" />
          <td className="entryPrice" />
          <td />
          <td />
          <td />
          <td className="extra" />
          <td>
            {threat && !result && <StopClears of={r} says={threat} m={m} />}
            {usual && <UsualLine of={usual} m={m} tab={!tabbed} take={() => review(usual.draft)} />}
            {toEntry && (
              <span className="offer">
                <button type="button" onClick={() => review(toEntry.draft)}>
                  {TO_ENTRY}, {price(toEntry.at, m)} with fees
                </button>
                <button type="button" className="muted" onClick={toEntry.leave}>
                  Leave it
                </button>
              </span>
            )}
            {part && rest && !threat && (
              <button type="button" className="offer" onClick={() => review(rest)}>
                <span className="keep" data-own>
                  {units(part.bare)} has no {stopNoun(r.side)}.
                </span>{' '}
                <span className="keep">Cover all of it at {price(part.at, m)}</span>
              </button>
            )}
          </td>
          <td />
        </tr>
      )}
    </>
  );
});
const OrderRow = memo(function OrderRow({ row: r, selected, toggle }: { row: Order; selected?: boolean; toggle: (id: string) => void }) {
  const { market, go, popup, review } = useShell(),
    m = useMarket(r.market),
    watching = usePlug().mode === 'watching';
  const filled = typeof r.filled === 'string' ? r.filled : null;
  const partial = filled !== null && cmp(filled, '0') > 0 && cmp(filled, r.size) < 0;
  const ref = r.venueId ?? r.id;
  return (
    <tr className={market === r.market ? 'selected' : ''} data-row={r.id} data-order-ref={ref || undefined}>
      <td>
        {selected != null && (
          <input
            className="pickOrder"
            type="checkbox"
            aria-label={'Select ' + orderType(r).toLowerCase() + ' ' + base(r.market) + ' ' + (r.trigger ?? r.price)}
            checked={selected}
            onChange={() => toggle(r.id)}
          />
        )}
        <button data-goes={`coin ${r.market}`} onClick={() => go('desk', r.market)}>
          <b>{base(r.market)}</b>
        </button>
      </td>
      <td className={r.side === 'buy' ? 'pos' : 'neg'}>{r.side === 'buy' ? '▲ Buy' : '▼ Sell'}</td>
      <td>
        {orderType(r)}
        {r.waitsFor ? ' · Waiting' : ''}
      </td>
      <td>
        <button disabled={watching} title="Change order" onClick={() => popup({ edit: r })}>
          {price(r.trigger ?? r.price, m)} {!watching && <Icon name="edit" size={11} />}
        </button>
      </td>
      <td data-own>{typeof r.filled === 'string' ? units(r.size) : `${units(r.filled.remaining)} left`}</td>
      <td
        data-own
        className={partial ? 'partial' : ''}
        aria-label={partial ? units(filled) + ' of ' + units(r.size) + ' filled' : undefined}
      >
        {filled === null ? 'Unknown' : units(filled)}
        {partial && <small> / {units(r.size)}</small>}
      </td>
      <td>{r.closesOnly ? 'Yes' : 'No'}</td>
      {watching && r.undated ? null : <td title={ref || undefined}>{r.undated ? 'Unknown' : doneAt(r.at)}</td>}
      <td>
        {!watching && (
          <Tool
            name="close"
            label={'Cancel ' + base(r.market) + ' ' + orderType(r).toLowerCase()}
            click={() => review({ do: 'cancel', orders: [r.id] })}
          />
        )}
      </td>
    </tr>
  );
});
/** The markets where a stop is on its way, as `onItsWay` tells it for one: here for all of them at once, without a look at every order for each. */
function marketsComing(orders: readonly Order[]): ReadonlySet<string> {
  const waiting = orders.filter((o) => o.role === 'stop' && o.waitsFor),
    awaited = new Set(waiting.map((o) => o.waitsFor));
  // Nothing of the order it waits for is filled yet: then it isn't on its way.
  const untouched = new Set<string | undefined>();
  if (awaited.size)
    for (const o of orders) if (awaited.has(o.id) && typeof o.filled === 'string' && cmp(o.filled, '0') <= 0) untouched.add(o.id);
  return new Set(waiting.filter((o) => !untouched.has(o.waitsFor)).map((o) => o.market));
}
const NO_POSITIONS: Live<readonly Position[]> = { read: () => ({ is: 'loading' }), watch: () => () => {} };
const NO_ACCOUNT: Live<Account> = { read: () => ({ is: 'loading' }), watch: () => () => {} };
/** Positions or open orders. Which of them share a place is up to the boxes around them. */
export function Ledger({ type }: { type: 'Positions' | 'Open orders' }) {
  const p = usePlug(),
    isPositions = type === 'Positions',
    { review, market, popup } = useShell(),
    positions = useFeed(isPositions ? p.positions : NO_POSITIONS),
    latestOrders = useFeed(p.orders),
    orders = useDisplay(latestOrders),
    waits = useWaits(),
    keyOf = useKeyOf();
  const [picks, pick] = useState<string[] | null>(null);
  const toggleOrder = useCallback(
    (id: string) => pick((current) => (current?.includes(id) ? current.filter((x) => x !== id) : [...(current ?? []), id])),
    [],
  );
  const keep = useKeep(isPositions);
  const rowMenu = useRowMenu((of) => (isPositions ? { is: 'position', market: of.dataset.market! } : { is: 'order', id: of.dataset.row! }));
  const guest = useGuest(),
    recorded = useRecorded();
  const [rows, extend] = useState(32);
  const [held, freeze] = useState<string[] | null>(null);
  const watching = p.mode === 'watching',
    online = useOnline();
  const accountScope = useAccountScope(isPositions);
  const previous = useRef<{ plug: typeof p; scope: string; positions: typeof positions } | undefined>(undefined);
  if (accountScope === null || previous.current?.plug !== p || previous.current.scope !== accountScope) previous.current = undefined;
  if (accountScope !== null && (positions.is === 'known' || positions.is === 'old'))
    previous.current = { plug: p, scope: accountScope, positions };
  const retained = previous.current?.positions;
  const latest = val(positions)
    ? positions
    : retained && (retained.is === 'known' || retained.is === 'old')
      ? { ...retained, is: 'old' as const }
      : positions;
  const { move } = useStopMove(),
    order = isPositions ? (move?.order ?? held) : held;
  const visible = useDisplay(latest);
  const openThen = useLast(latest, isPositions ? p.seen?.positions : undefined),
    restedThen = useLast(latestOrders, isPositions ? undefined : p.seen?.orders),
    then = isPositions ? openThen : restedThen;
  const visibleList = val(visible);
  const ps = useMemo(() => {
    if (!visibleList) return undefined;
    if (!order) return visibleList.slice().sort((a, b) => urgency(a) - urgency(b));
    const rank = new Map<string, number>();
    order.forEach((id, i) => rank.set(id, i));
    return visibleList.slice().sort((a, b) => (rank.get(a.market) ?? Infinity) - (rank.get(b.market) ?? Infinity));
  }, [visibleList, order]);
  const os = val(orders);
  const spreads = useSpreads(p);
  const timed = useOverTime(p);
  const working = [...(val(spreads)?.filter(workingSpread) ?? []).map((s) => s.symbol), ...(val(timed) ?? []).map((t) => t.market)];
  // What stands in an empty table comes in files of its own, and a hidden desk runs no effects: asked for only once somebody saw the desk, it stood last.
  if (isPositions && !ps?.length) FirstSteps.near();
  const comingMarkets = useMemo(() => (isPositions && os?.length ? marketsComing(os) : null), [isPositions, os]);
  const against = useAgainst(isPositions ? ps : undefined);
  const offer = useEntryOffer(p, isPositions && !watching ? ps : null);
  /** Two or more can go there now. For one alone the line under its row says it. */
  const severalToEntry =
    isPositions && visible.is === 'known' && !p.borrowed && p.replayAt === undefined && (ps?.filter(canGoToEntry).length ?? 0) > 1;
  const missing = ps?.find((r) => urgency(r) === -1)?.market;
  const scroll = useRef<HTMLDivElement>(null),
    panel = useRef<HTMLElement>(null);
  const stopKeys = useStopKeys(isPositions ? ps : undefined, online && visible.is === 'known', panel);
  useEffect(() => (isPositions && panel.current ? watchRows(panel.current) : undefined), [isPositions]);
  // A stop that is being moved must not scroll the table under the hand.
  const toTop = useEffectEvent(() => {
    if (!isPositions || move) return;
    if (missing) freeze(null);
    // Also once it stands again: the row goes back to its place, and the
    // browser would follow it and leave the first one out of sight.
    scroll.current?.scrollTo(0, 0);
  });
  useLayoutEffect(() => toTop(), [isPositions, missing]);
  const choice = useMemo(() => {
      if (!picks) return undefined;
      const open = new Set(os?.map((o) => o.id));
      return picks.filter((id) => open.has(id));
    }, [picks, os]),
    chosen = useMemo(() => choice && new Set(choice), [choice]);
  const marketOrders = os?.some((o) => o.market === market && !o.closesOnly && !o.waitsFor);
  const account = useDisplay(useFeed(isPositions ? p.account : NO_ACCOUNT)),
    pnl = val(account)?.openProfit;
  const remainder =
    type === 'Positions' &&
    !watching &&
    online &&
    positions.is === 'known' &&
    account.is === 'known' &&
    +(account.value.free ?? 0) > 0 &&
    ps?.length &&
    ps.length <= 3
      ? ps.map((r) => r.market).join('|')
      : null;
  return (
    <KeepContext.Provider value={keep}>
      <section className="panel ledger" ref={panel}>
        <Head
          name={
            <>
              <b>
                {guest && online && !(isPositions ? ps : os) ? guestTitle(isPositions ? 'positions' : 'orders', recordedOffered()) : type}
              </b>
              <small className="tally">
                {type === 'Positions'
                  ? visible.is === 'known'
                    ? ps?.length
                    : null
                  : orders.is === 'known' && os && timed.is === 'known'
                    ? os.length + waits.length + working.length
                    : null}
              </small>
            </>
          }
        >
          <AfterLine head kind={type === 'Positions' ? 'positions' : 'orders'} />
          <i className="grow" />
          {keep.head}
          {then && <small className="muted">{then.from}</small>}
          {type === 'Positions' && visible.is === 'old' && !!ps?.some((r) => r.stop || r.target) && (
            <small className="warn">Exits not checked</small>
          )}
          {type === 'Positions' && stopKeys.ready && !move && (
            <small className="stopHint">
              <kbd>{listed(stopKeys.key)}</kbd> Move stop
            </small>
          )}
          {type === 'Positions' &&
            (move ? (
              stopKeys.status
            ) : (
              <>
                {!then && !guest && (
                  <>
                    <small>Unrealized PnL before fees</small>
                    {(pnl != null || account.is === 'known') && <b className={tone(pnl)}>{cash(pnl, true)}</b>}
                    <State of={account} />
                  </>
                )}
                {!watching && !!ps?.length && (
                  <>
                    {severalToEntry && (
                      <button
                        title={'Every stop to where its trade ends without a loss, fees included' + keyOf('All stops to entry')}
                        onClick={() => review(allToEntry(ps.map((r) => r.market)))}
                      >
                        Stops to entry
                      </button>
                    )}
                    {p.walkAway && (
                      <button data-goes="leave" onClick={() => popup('leave')}>
                        Walk away
                      </button>
                    )}
                    <button className="dangerAction" onClick={() => review({ do: 'close all' })}>
                      Close all
                    </button>
                  </>
                )}
              </>
            ))}
          {type === 'Open orders' && !watching && p.waits && (
            <button onClick={() => popup('search', 'if ' + base(market).toLowerCase() + ' ')}>Wait for a price</button>
          )}
          {type === 'Open orders' && !watching && !!os?.length && (
            <>
              <button onClick={() => pick(picks ? null : [])}>{picks ? 'Done' : 'Select'}</button>
              {choice ? (
                <button className="dangerAction" disabled={!choice.length} onClick={() => review({ do: 'cancel', orders: choice })}>
                  Cancel selected ({choice.length})
                </button>
              ) : (
                <>
                  {marketOrders && (
                    <button
                      className="dangerAction"
                      title={'Cancel ' + base(market) + keyOf('Cancel market orders')}
                      onClick={() => review({ do: 'cancel', orders: 'all', market })}
                    >
                      Cancel {base(market)}
                    </button>
                  )}
                  <button
                    className="dangerAction"
                    title={'Cancel all' + keyOf('Cancel all orders')}
                    onClick={() => review({ do: 'cancel', orders: 'all' })}
                  >
                    Cancel all
                  </button>
                </>
              )}
            </>
          )}
        </Head>
        <AfterLine kind={type === 'Positions' ? 'positions' : 'orders'} />
        <div
          className="scroll"
          ref={scroll}
          {...rowMenu.on}
          onClick={pressRow}
          onScroll={(e) => {
            const el = e.currentTarget;
            if (el.scrollTop + el.clientHeight >= el.scrollHeight - 90)
              extend((n) => Math.min(Math.max(n, ps?.length ?? 0, os?.length ?? 0), n + 32));
          }}
        >
          {(!isPositions || (working.length > 0 && !ps?.length)) && <SpreadRows plug={p} />}
          {!online && !(type === 'Positions' ? ps : os) ? (
            <SavedHours orders={type === 'Open orders'} />
          ) : guest && isPositions && !ps ? (
            recordedOffered() ? (
              <TakeOver />
            ) : (
              <FirstSteps orders={false} guest />
            )
          ) : guest && !isPositions && !os ? (
            <FirstSteps orders />
          ) : type === 'Positions' ? (
            ps && !ps.length ? (
              <FirstSteps orders={false} age={account.is === 'known' ? <State of={visible} /> : null} />
            ) : openThen ? (
              <LastVisit now={visible} none="No positions" table={openThen.value.length > 0 && <LastPositions rows={openThen.value} />} />
            ) : (
              <Buffered of={visible}>
                {ps?.length ? (
                  <table
                    className="openPositions"
                    onFocusCapture={() => {
                      if (!held) freeze(ps.map((x) => x.market));
                    }}
                    onMouseEnter={() => {
                      if (!keep.edits) freeze(ps.map((x) => x.market));
                    }}
                    onMouseLeave={() => {
                      if (!keep.edits) freeze(null);
                    }}
                    onBlur={(e) => {
                      if (!keep.edits && !e.currentTarget.contains(e.relatedTarget)) freeze(null);
                    }}
                  >
                    <thead>
                      <tr>
                        <th>Market</th>
                        <th>Size</th>
                        <th className="extra">Value</th>
                        <th className="entryPrice">Entry</th>
                        <th>Mark</th>
                        <th title="Before fees and funding. “At each level” counts them.">
                          Unrealized PnL<span className="roe"> / ROE</span>
                          <small> before fees</small>
                        </th>
                        <th>
                          Liquidation <ManualMark page="leverage" what="liquidation" />
                        </th>
                        <th className="extra">Margin</th>
                        <th>
                          SL / TP <ManualMark page="stop-loss" what="a stop loss" />
                        </th>
                        <th title={against ? 'Change from now per position, before fees' : undefined}>
                          {against ? `If ${against.percent}% against it` : watching ? '' : 'Exit'}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {ps.slice(0, rows).map((r) => (
                        <PositionRow
                          spread={working.includes(r.market)}
                          stopKeys={stopKeys}
                          key={r.market}
                          coming={visible.is !== 'known' || !os || (comingMarkets?.has(r.market) ?? false)}
                          row={visible.is === 'known' ? r : aged(r)}
                          old={visible.is === 'old'}
                          against={against?.of.get(r.market)}
                          offer={offer?.market === r.market ? offer : null}
                        />
                      ))}
                    </tbody>
                  </table>
                ) : null}
              </Buffered>
            )
          ) : type === 'Open orders' ? (
            os && !(os.length + waits.length) ? (
              working.length || timed.is === 'unknown' || timed.is === 'old' ? null : (
                <FirstSteps orders age={<State of={orders} />} />
              )
            ) : restedThen ? (
              <LastVisit now={orders} none="No open orders" table={restedThen.value.length > 0 && <LastOrders rows={restedThen.value} />} />
            ) : (
              <Buffered of={orders}>
                {os && os.length + waits.length ? (
                  <table className="openOrders">
                    <thead>
                      <tr>
                        {['Market', 'Side', 'Type', 'Price', 'Size', 'Filled', 'Reduce only', 'Placed', '']
                          .filter((l) => l !== 'Placed' || !(watching && os[0]?.undated))
                          .map((l) => (
                            <th key={l}>{l}</th>
                          ))}
                      </tr>
                    </thead>
                    <tbody>
                      {waits.map((w) => (
                        <WaitRow key={w.id} wait={w} />
                      ))}
                      {os.slice(0, rows).map((r) => (
                        <OrderRow key={r.id} row={r} selected={chosen?.has(r.id)} toggle={toggleOrder} />
                      ))}
                    </tbody>
                  </table>
                ) : null}
              </Buffered>
            )
          ) : null}
        </div>
        {recorded && isPositions && !!ps?.length && <recorded.Decide />}
        {remainder && !recorded && (
          <div className="scroll remainder">
            <FirstSteps orders={false} held={remainder} />
          </div>
        )}
      </section>
      {keep.window}
      {rowMenu.menu}
    </KeepContext.Provider>
  );
}
