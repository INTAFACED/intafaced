import { ShutWallet, useShut } from '../../columns/shut.tsx';
import { dayOf, sinceWords } from '../../../base/day';
import { DaySpan, NyMark } from '../../../base/day-words';
import { madeInCents } from '../../../base/total.ts';
import { EquityCurve } from './Equity';
import { memo, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Candle, Market, MarketId } from '../../../plug';
import { wholeOf } from '../../../base/aside';
import { cmp, div, toPixel } from '../../../base/dec';
import { shownShort } from '../../../base/dollars';
import { madeBy, madeUntil } from '../../../base/made';
import {
  Tick,
  base,
  called,
  Buffered,
  Cash,
  cash,
  gets,
  compact,
  Icon,
  inTrading,
  Pair,
  pct,
  price,
  State,
  tone,
  Tool,
  units,
  useFeed,
  useLast,
  useMarket,
  useOnline,
  usePlug,
  useShell,
  useDisplay,
  useOpening,
  val,
} from '../core';
import { Head, More, Named } from '../look';
import { fit, useFinish, whole } from '../look/finish';
import { useFrame } from '../parts';
import { useBusiest } from './busiest';
import type { MarketsPart } from '../../../plug/markets';
import { useNearLiquidation } from '../protection';
import { useLook } from '../look-up';
import { NextFunding } from '../after';
import { usePrices } from '../../../base/prices';
import { useMarketPeek, useChartPriority } from './MarketPeek';
import { useRowMenu } from './RowMenu';
import { extra } from '../../columns/later';
import { GuestAccount, useGuest } from './TakeOver';
import { useRecorded } from '../recorded/now';
import { clockTime, dayDate } from '../../../base/shared';
import { NO_DAYS, Spark, useBox, trendInk } from '../chart';
import { nextFrame } from '../../../base/windows';
import { useFigures } from '../../../base/use-live';

const MarketPeek = extra<NonNullable<ReturnType<typeof useMarketPeek>['peek']>>(() => import('./PeekCard').then((it) => it.MarketPeek));

export function Strip({ m }: { m: Market }) {
  const { popup } = useShell(),
    p = usePlug(),
    feed = useDisplay(useFigures(useMemo(() => p.quote(m.id), [p, m.id]))),
    q = val(feed),
    positions = useDisplay(useFigures(p.positions)),
    pos = val(positions)?.find((r) => r.market === m.id);
  const urgent = useNearLiquidation(pos),
    told = usePrices(feed),
    { move, closed } = dayOf(q);
  const info = [
    ['24h change', <span className={tone(move, 'percent')}>{pct(move)}</span>],
    ['Mark', price(q?.mark, m)],
    ['Index', price(q?.index, m)],
    ['Funding', null],
    ['24h volume', <span data-open>{compact(q?.volume24h)}</span>],
    ['Open interest', <span data-open>{compact(q?.openInterest)}</span>],
  ] as const;
  const recorded = useRecorded();
  const strip = useRef<HTMLElement>(null),
    hasAsOf = feed.is === 'old';
  useLayoutEffect(() => {
    const root = strip.current?.closest('.summit');
    if (!root) return;
    root.toggleAttribute('data-as-of', hasAsOf);
    return () => root.removeAttribute('data-as-of');
  }, [hasAsOf]);
  return (
    <section ref={strip} className="strip panel">
      <Named more={false} />
      <button onClick={() => popup('search')}>
        <b>{called(m.id)}</b>
        <Icon name="down" size={13} />
      </button>
      <strong
        className={q?.last && q.tradesOf !== undefined ? 'before' : undefined}
        title={
          q
            ? q.last
              ? q.tradesOf === undefined
                ? 'Last trade'
                : `Last trade, as of ${clockTime(q.tradesOf, 'device')}`
              : 'Mark price'
            : undefined
        }
      >
        {q ? <Tick value={price(q.last ?? q.mark, m)} /> : <State of={feed} />}
      </strong>
      {hasAsOf && <small className={told.quiet ? 'muted asOf' : 'warn asOf'}>{told.say}</small>}
      {recorded && (
        <div className="stat">
          <small>Recorded</small>
          <b>
            {dayDate(recorded.scenario.startMs, 'device')}, {clockTime(recorded.scenario.startMs, 'device')}
          </b>
        </div>
      )}
      {q && (
        <div className="stats">
          {info.map(([label, value], i) => {
            // A replay has no 24h change, index, funding rate, volume or open interest — omit instead of repeating "Unknown".
            if (p.replayAt !== undefined && i !== 1) return null;
            return i === 3 ? (
              <NextFunding key={label} m={m} />
            ) : (
              <div key={label} className={'stat stat' + i}>
                <small>{i === 0 ? <DaySpan closed={closed} else={label} /> : label}</small>
                <b>{value}</b>
              </div>
            );
          })}
        </div>
      )}
      <More />
      {pos && (
        <button className={'stripPos' + (urgent ? ' urgent' : '')} onClick={() => popup(p.mode === 'watching' ? 'account' : { edit: pos })}>
          <small>Position</small>
          <span className={pos.side === 'long' ? 'pos' : 'neg'}>
            {pos.side} {units(pos.size)} · {pos.leverage}×
          </span>
          <b className={tone(madeInCents(pos))}>{cash(madeInCents(pos), true)}</b>
          {pos.room != null && (
            <b className={urgent ? 'warn' : 'muted'}>
              {urgent ? '⚠ ' : ''}Liq. {pct(pos.room, 1, false)}
            </b>
          )}
          <State of={positions} />
        </button>
      )}
    </section>
  );
}
export function Wallet() {
  const guest = useGuest(),
    recorded = useRecorded();
  const { popup } = useShell(),
    p = usePlug(),
    online = useOnline(),
    now = useFeed(p.account),
    then = useLast(now, p.seen?.account),
    // what all their wallets hold can be known while nobody has read this trading account, and then no figure of it stands here
    last = then && inTrading(then.value).all !== null ? then : null,
    current = useDisplay(now),
    a: typeof now = last ? { is: 'known', value: last.value, at: 0 } : current,
    v = val(a),
    lies = v && inTrading(v),
    sums = v && wholeOf(v),
    // with coins beside the dollars, the dollars alone would tell a coin that was bought as a loss
    coins = !!v && !!lies?.all && (v.equity === null || cmp(lies.all, v.equity) !== 0);
  const history = useDisplay(useFeed(useMemo(() => p.worth('1D', coins ? 'place' : 'trading'), [p, coins]))),
    points = val(history),
    // the one count of a day that every room shows
    day = useDisplay(useFeed(useMemo(() => p.change('1D', 'place'), [p]))),
    until = lies?.all ? madeUntil(day, lies.all) : null,
    made = until && madeBy(until);
  const visitor = val(useFeed(p.who))?.as === 'visitor',
    shut = useShut(p),
    { look, message, busy } = useLook();
  const [address, type] = useState('');
  // A line of now never ends in a total of then.
  const flat = !!last || !points?.length || points.every((x) => x.v === points[0]!.v);
  // What can be used for a new trade is never the figure of the last visit.
  const unread = last && <span className="muted">{now.is === 'unknown' ? 'Can’t be read' : 'Reading…'}</span>;
  return (
    <section className="panel wallet">
      <Head name={recorded ? 'Example account' : 'Trading'}>
        <i className="grow" />
        <Tool label="Account details" name="expand" click={() => popup('account')} size={13} />
      </Head>
      {!v && guest && online ? (
        <GuestAccount />
      ) : !v && !online ? (
        <div className="offlineWallet">
          <strong>Offline</strong>
          <small>Balance unavailable</small>
          <div className="grow" />
          <small>Reconnecting…</small>
        </div>
      ) : shut ? (
        <>
          {v && <strong>{lies!.all === null ? '…' : <Cash of={lies!.all} />}</strong>}
          {last && <small>{last.from}</small>}
          <ShutWallet next={shut} press="" />
        </>
      ) : (
        <Buffered of={a}>
          {v && (
            <>
              <strong>{lies!.all === null ? '…' : <Cash of={lies!.all} />}</strong>
              {p.replayAt === undefined && (
                <small>
                  {last ? (
                    last.from
                  ) : p.borrowed ? (
                    // What a public account made in a day isn't read, so this says what kind of figure stands above.
                    'Account value'
                  ) : (
                    <>
                      {made !== null ? <b className={tone(made)}>{cash(made, true)}</b> : day.is === 'unknown' ? <State of={day} /> : '…'} ·
                      24h
                    </>
                  )}
                  {!flat && history.is === 'old' && <State of={history} />}
                </small>
              )}
              {visitor && p.look && p.mode !== 'watching' ? (
                <form
                  className="watchAddress"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void look(address.trim());
                  }}
                >
                  <div className="field">
                    <input
                      aria-label="Public address"
                      placeholder="Public address"
                      value={address}
                      onChange={(e) => type(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button disabled={busy || !address.trim()}>View positions</button>
                  </div>
                  {message && (
                    <small className="warn" role="alert">
                      {message}
                    </small>
                  )}
                </form>
              ) : (
                <div className="worthline">
                  {flat ? (
                    // The panel has room for five rows. What lies apart in it comes first, and "Withdrawable" stands in the account's details as well.
                    <>
                      {lies!.parts.length > 2 ? null : <Pair name="Unrealized PnL">{cash(v.openProfit, true)}</Pair>}
                      {!lies!.parts.length && !v.unread?.includes('withdrawable') && (
                        <Pair name="Withdrawable">{unread ?? gets(v.withdrawable)}</Pair>
                      )}
                    </>
                  ) : (
                    <EquityCurve points={points} equity={lies!.all ?? v.equity} change={made} />
                  )}
                </div>
              )}
              {lies!.parts.map(({ name, of, cents }) => (
                <Pair key={name} name={name}>
                  <Cash of={of} says={cents} />
                </Pair>
              ))}
              <Pair name="Available">{unread ?? <Cash of={sums!.free} says={shownShort(sums!).free} />}</Pair>
              <Pair name="Margin used">
                {unread ??
                  (sums!.equity !== null && sums!.marginUsed !== null && cmp(sums!.equity, '0') > 0
                    ? pct(div(sums!.marginUsed, sums!.equity, 'half-up'), 1, false)
                    : cash(sums!.marginUsed))}
              </Pair>
            </>
          )}
        </Buffered>
      )}
    </section>
  );
}
/** `day`: this market's last day from the one read for the whole list. The price of now is its last point. */
function RowTrend({
  id,
  live,
  mark,
  change,
  day,
}: {
  id: MarketId;
  live: boolean;
  mark?: string;
  change?: string | null;
  day?: readonly Candle[];
}) {
  const p = usePlug(),
    source = useMemo(() => p.candles(id, '1h'), [p, id]);
  const snapshot = useMemo(() => ({ read: source.read, watch: () => () => {} }), [source]);
  const state = useFeed(live ? source : snapshot),
    own = val(state),
    bars = own && own.length > 1 ? own : day;
  const samples = useRef<{ t: number; v: number }[]>([]);
  useEffect(() => {
    if (!mark || (bars && bars.length > 1) || samples.current.at(-1)?.v === toPixel(mark)) return;
    samples.current.push({ t: Date.now(), v: toPixel(mark) });
    if (samples.current.length > 24) samples.current.shift();
  }, [mark, bars]);
  const hours = bars && bars.length > 1 ? bars.slice(-25) : null;
  const series = hours
    ? bars === day && mark
      ? [...hours, { t: hours.at(-1)!.t, v: toPixel(mark) }]
      : hours
    : samples.current.length >= 3
      ? samples.current
      : []; // two points are a ruler, not a trend
  const title = hours ? (bars === own && state.is === 'old' ? 'Recorded · hourly' : 'Hourly') : 'Mark since you opened the desk';
  return (
    <span title={title} className={'trend' + (series.length > 1 ? '' : ' wait')}>
      {series.length > 1 && <Spark points={series} color={trendInk(change)} />}
    </span>
  );
}
const WatchRow = memo(function WatchRow({
  id,
  active,
  trend,
  live,
  day,
  select,
  reveal,
  hide,
}: {
  id: MarketId;
  active: boolean;
  trend: boolean;
  live: boolean;
  day?: readonly Candle[];
  select: (id: MarketId) => void;
  reveal: ReturnType<typeof useMarketPeek>['reveal'];
  hide: () => void;
}) {
  const p = usePlug(),
    s = useDisplay(useFigures(useMemo(() => p.quote(id), [p, id]))),
    q = val(s),
    { move, closed } = dayOf(q),
    m = useMarket(id);
  if (!m)
    return (
      <div className="watchrow">
        <b>{base(id)}</b>
        <i />
        <span>Not listed</span>
      </div>
    );
  return (
    <button
      className={'watchrow ' + (active ? 'selected' : '')}
      data-goes={`coin ${id}`}
      data-row={id}
      onContextMenu={hide}
      onClick={() => {
        hide();
        select(id);
      }}
      title={p.replayAt === undefined ? called(id) + ' · ' + (closed === null ? '24h' : sinceWords(closed)) : called(id)}
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') reveal(id, e.currentTarget);
      }}
      onPointerLeave={hide}
      onFocus={(e) => {
        if (e.currentTarget.matches(':focus-visible')) reveal(id, e.currentTarget, 0);
      }}
      onBlur={hide}
    >
      <b>{m.base}</b>
      {trend ? <RowTrend id={id} change={move} mark={s.is === 'known' ? q?.mark : undefined} live={live} day={day} /> : <i />}
      {q ? (
        <>
          <span>{price(q.mark, m)}</span>
          {p.replayAt === undefined ? (
            <span className={s.is === 'old' ? 'past' : tone(move, 'percent')}>
              {pct(move)}
              <NyMark closed={closed} hangs />
            </span>
          ) : (
            <span />
          )}
        </>
      ) : (
        <State of={s} />
      )}
    </button>
  );
});
export function Watch() {
  const daily = usePlug().daily;
  return daily ? <CustomWatch daily={daily} /> : <WatchPanel />;
}
function CustomWatch({ daily }: { daily: MarketsPart }) {
  const state = useFeed(daily.lists);
  return <WatchPanel lists={val(state)} />;
}
const NO_POSITIONS: import('../../../plug').Live<readonly import('../../../plug').Position[]> = {
  read: () => ({ is: 'loading' }),
  watch: () => () => {},
};
function WatchPanel({ lists }: { lists?: readonly import('../../../plug/markets').List[] }) {
  const p = usePlug(),
    { go, market, popup } = useShell(),
    [mode, setMode] = useState('Watchlist');
  const selectMarket = useCallback((id: MarketId) => go('desk', id), [go]);
  const watch = useFeed(p.watchlist),
    positions = useFeed(mode === 'Held markets' ? p.positions : NO_POSITIONS),
    markets = useFeed(p.markets),
    busiest = useBusiest();
  const popular = useMemo(() => busiest.filter((id) => !val(watch)?.includes(id)), [busiest, watch]);
  const tabs = useFrame()?.tabs;
  // Render the visible viewport slice on Frame 1 (sized to fill even tall monitors) and expand below-fold rows on the next frame.
  const [visible, more] = useState(() => Math.max(24, Math.ceil((typeof window !== 'undefined' ? window.innerHeight : 900) / 34)));
  useEffect(() => {
    if (visible >= 48) return;
    return nextFrame(() => startTransition(() => more((n) => (n < 48 ? 48 : n))));
  }, [visible]);
  const panel = useRef<HTMLElement>(null),
    scroll = useRef<HTMLDivElement>(null),
    { h, mark: ofScroll } = useBox(scroll);
  // The same width the stylesheet asks for its column: inside a scrollbar that takes room, the list is narrower than its panel.
  const { w: wide, mark: ofPanel } = useBox(panel),
    lines = wide >= 280;
  const [first, setFirst] = useState(0);
  const rowOf = useFinish().watch;
  const seats = Math.max(1, Math.round(h / rowOf));
  const trend = (i: number) => lines && i >= first - 1 && i <= first + seats + 1;
  const custom = lists?.find((x) => x.id === mode);
  const source = custom ? markets : mode === 'Watchlist' ? watch : mode === 'Held markets' ? positions : markets;
  const display = useDisplay<unknown>(source);
  const waiting = useOpening() && display.is === 'loading';
  const ids = waiting
    ? undefined
    : custom
      ? custom.markets
      : mode === 'Watchlist'
        ? val(watch)
        : mode === 'Held markets'
          ? val(positions)?.map((p) => p.market)
          : val(markets)?.map((m) => m.id);
  const extra =
    !waiting && mode !== 'All markets'
      ? popular.filter((id) => !ids?.includes(id)).slice(0, Math.max(12, visible - (ids?.length ?? 0)))
      : [];
  const { peek, hide, reveal } = useMarketPeek();
  const rowMenu = useRowMenu((of) => ({ is: 'market', market: of.dataset.row! }));
  const lately = useFeed(p.lately ?? NO_DAYS),
    days = val(lately),
    hasBatch = !!p.lately,
    hasDays = useMemo(() => {
      if (!days) return false;
      for (const _ in days) return true;
      return false;
    }, [days]);
  // Only a market that isn't in the one read asks the exchange for its own candles.
  // When batch day-lines exist, wait until they arrive non-empty instead of fanning out 18+ per-market candle calls on failure/boot.
  const asks = (id: MarketId) => (hasBatch ? hasDays && !days?.[id] : lately.is !== 'loading' && !days?.[id]);
  const ready = useChartPriority(
    market,
    (ids ?? []).slice(first, first + seats + 1).filter(asks),
    lines ? extra.filter((id, i) => trend(i + (ids?.length ?? 0)) && asks(id)) : [],
  );
  const split = !!extra.length && (ids?.length ?? 0) < seats;
  const room = h - (split ? whole(20) : 0) - (waiting || source.is === 'known' ? 0 : whole(20)),
    { row, rows } = fit(room, rowOf),
    rowHeight = h > 65 ? row : whole(rowOf);
  const choose = (
    <>
      <select
        value={mode}
        aria-label="Watchlist view"
        onChange={(e) => {
          setMode(e.target.value);
          scroll.current?.scrollTo(0, 0);
        }}
      >
        {['Watchlist', 'Held markets', 'All markets'].map((k) => (
          <option key={k}>{k}</option>
        ))}
        {lists?.slice(1).map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
          </option>
        ))}
      </select>
      <Icon name="down" size={11} />
    </>
  );
  return (
    <section className="panel watch" ref={panel} {...ofPanel}>
      <Head name={choose}>
        {tabs && choose}
        <i className="grow" />
        {lists && p.mode !== 'watching' && <Tool name="list" size={13} label="Manage watchlists" click={() => popup('lists')} />}
        <Tool name="search" label="Find a market" click={() => popup('search')} />
      </Head>
      {peek && <MarketPeek {...peek} />}
      {rowMenu.menu}
      <div className="watchrow labels">
        <span>Market</span>
        <i className="trend" />
        <span>Mark</span>
        <span>{p.replayAt === undefined ? '24h' : ''}</span>
      </div>
      <div
        className="scroll"
        ref={scroll}
        {...ofScroll}
        {...rowMenu.on}
        style={
          {
            '--watch-row': rowHeight + 'px',
            clipPath: h > 65 ? `inset(0 0 ${Math.max(0, room - row * rows)}px)` : undefined,
          } as CSSProperties
        }
        onScroll={(e) => {
          hide();
          setFirst(Math.floor(e.currentTarget.scrollTop / rowHeight));
        }}
      >
        {!waiting && source.is !== 'known' && (
          <div className="subhead">
            <State of={source} />
          </div>
        )}
        {ids?.slice(0, visible).map((id, i) => (
          <WatchRow
            key={id}
            reveal={reveal}
            hide={hide}
            trend={trend(i)}
            live={ready.has(id)}
            day={days?.[id]}
            id={id}
            active={id === market}
            select={selectMarket}
          />
        ))}
        {ids && ids.length > visible && (
          <button className="pad" onClick={() => more((n) => n + 36)}>
            Show more
          </button>
        )}
        {!!extra.length && (
          <>
            <div className="subhead spread">Most traded</div>
            {extra.map((id, i) => (
              <WatchRow
                key={id}
                reveal={reveal}
                hide={hide}
                trend={trend(i + (ids?.length ?? 0))}
                live={ready.has(id)}
                day={days?.[id]}
                id={id}
                active={id === market}
                select={selectMarket}
              />
            ))}
          </>
        )}
        {ids?.length === 0 && (
          <button className="pad" onClick={() => setMode('All markets')}>
            Browse all markets <Icon name="arrow" />
          </button>
        )}
      </div>
    </section>
  );
}
