import { hourDays } from '../../base/begins.ts';
import { noBetter } from '../../base/cents.ts';
import { NOT_YET } from '../../base/known';
import { dayOf } from '../../base/day';
import { DaySpan } from '../../base/day-words';
import {
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type HTMLAttributes,
  type ReactNode,
  type RefObject,
} from 'react';
import { useNear } from '../../base/use-live.ts';
import type { Candle, Dec, Known, Live, Market, Quote, Side } from '../../plug';
import type { Moved } from '../../plug/markets';
import { add, cmp, div, sub, mul, min, toPixel } from '../../base/dec';
import { dollars } from '../../base/dollars';
import { lossAtStop } from '../../base/exits';
import { useLink, useProposal } from './Link';
import {
  base,
  Buffered,
  cash,
  gets,
  makes,
  Icon,
  pct,
  price,
  tone,
  useFeed,
  useMarket,
  usePlug,
  useQuote,
  useShell,
  units,
  val,
  State,
} from './core';
import { NO_DAYS, snapped, Spark, trendInk, useBars, useTrendBars } from './chart';
import { useChartPriority } from './parts/MarketPeek';
import { useGuest, useOwnTrades } from './parts/TakeOver';
import { shifted, stopPrice } from './parts/plan';
import './first-trade.css';
import { keys } from '../../base/keys';

/** What stands over the markets: that nothing is open only where that is known. */
const useHeading = (): string => (val(useFeed(usePlug().positions))?.length === 0 ? 'No open positions' : 'Markets');

/** Each choice is a preview of the actual ticket. Selecting a row changes only its draft stop. */
function StopStudy({ m, swap }: { m: Market; swap: ReactNode }) {
  const p = usePlug(),
    heading = useHeading(),
    plan = useProposal(m.id);
  if (!plan || plan.draft.stop === 'none' || !plan.preview.price || plan.draft.size.in === 'risk') return <MarketStudy swap={swap} />;
  const { draft, preview, move } = plan;
  const direction = draft.side === 'long' ? '−' : '+';
  const options = ['0.005', '0.01', '0.015', '0.02', '0.03', '0.04', '0.05', '0.075'];
  const rows = options
    .map((distance) => {
      const stop = shifted(m, preview.price!, draft.side === 'long' ? sub('1', distance) : add('1', distance));
      const trial = p.preview({ ...draft, stop }, 'comparison');
      const loss = lossAtStop(trial);
      if (loss == null || trial.problems.some((x) => x.weight === 'stops')) return null;
      return { stop, loss, distance, chosen: cmp(stop, draft.stop) === 0 };
    })
    .filter((x) => x !== null);
  if (!rows.length) return <MarketStudy swap={swap} />;
  const scale = Math.max(1e-8, ...rows.map((r) => Math.abs(+r.loss)));
  return (
    <div className="study">
      <div className="studyHead">
        <b>{heading}</b>
        <small>
          {m.base} {draft.side} · Try a stop
        </small>
        <small>After fees</small>
        {swap}
      </div>
      <table>
        <thead>
          <tr>
            <th>Distance</th>
            <th>Stop price</th>
            <th className="plotCell"></th>
            <th>If filled</th>
            <th>Use stop</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.distance} className={r.chosen ? 'selected' : ''}>
              <td>
                {direction}
                {pct(r.distance, 1, false)}
              </td>
              <td>{price(r.stop)}</td>
              <td className="plotCell">
                <div className="lossbar">
                  <i style={{ width: (Math.abs(+r.loss) / scale) * 100 + '%' }} />
                </div>
              </td>
              <td className={tone(r.loss)}>{makes(r.loss)}</td>
              <td>
                <button onClick={() => move(r.stop)} aria-label={'Use stop ' + r.stop}>
                  {r.chosen ? (
                    <>
                      <Icon name="check" size={12} /> Chosen
                    </>
                  ) : (
                    <>
                      Use stop <Icon name="arrow" size={12} />
                    </>
                  )}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function RangeRow({ id, kept, live }: { id: string; kept: readonly Candle[] | undefined; live: boolean }) {
  const { go } = useShell(),
    replay = usePlug().replayAt !== undefined,
    quote = useQuote(id),
    q = val(quote),
    { move, closed } = dayOf(q),
    history = useTrendBars(id, kept, live);
  const bars = history?.length && q ? [...history, { t: history.at(-1)!.t, v: toPixel(q.mark) }] : history;
  return (
    <tr>
      <td>
        <button onClick={() => go('desk', id)}>{base(id)}</button>
      </td>
      <td>{price(q?.mark)}</td>
      {!replay && (
        <td className={tone(move, 'percent')}>
          {pct(move)}{' '}
          <small>
            <DaySpan closed={closed} else="24h" />
          </small>
        </td>
      )}
      <td className="plotCell">
        {replay && (!bars || bars.length < 3) ? (
          <small>Not enough history</small>
        ) : (
          !!bars?.length && (
            <div className="rangeSpark">
              <Spark points={bars} color={trendInk(move)} />
            </div>
          )
        )}
      </td>
      <td>
        <button onClick={() => go('desk', id)}>
          Open <Icon name="arrow" size={12} />
        </button>
      </td>
    </tr>
  );
}
function MarketStudy({
  swap,
  bare,
  ids,
  moving,
  stays,
}: {
  swap: ReactNode;
  ids?: readonly string[];
  /** These are the ones that moved furthest in a day, and where that was read. */ moving?: Live<unknown>;
  stays?: HTMLAttributes<HTMLDivElement>;
  /** The free money, when it is too little for any order. */ bare?: Dec;
}) {
  const p = usePlug(),
    watch = useFeed(p.watchlist),
    heading = useHeading(),
    moves = useFeed(moving ?? NOT_ASKED),
    { popup, go, market } = useShell(),
    rows = (ids ?? val(watch) ?? []).slice(0, moving ? 14 : 8),
    days = val(useFeed(p.lately ?? NO_DAYS)),
    // A failed batch isn't eight missing markets. A successful empty reply can mean the service keeps no lines.
    missing = days ? rows.filter((id) => !days[id]?.length) : [],
    ready = useChartPriority(market, missing, []);
  return (
    <div className="study" {...stays}>
      <div className="studyHead">
        <b>{bare ? gets(bare) + ' free' : moving ? 'Moving most' : heading}</b>
        {bare && (
          <>
            <small>Too little for an order</small>
            <button onClick={() => go('money')}>
              Add money <Icon name="arrow" size={12} />
            </button>
          </>
        )}
        <i className="grow" />
        {!moving && (
          <button onClick={() => popup('search')}>
            Find a market <kbd>{keys('mod K')}</kbd>
          </button>
        )}
        {swap}
      </div>
      <Buffered of={moving ? moves : watch}>
        <table>
          <thead>
            <tr>
              <th>Market</th>
              <th>Mark</th>
              {p.replayAt === undefined && <th>Change</th>}
              <th className="plotCell">{p.replayAt !== undefined && 'Before the start · 1m'}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((id) => (
              <RangeRow key={id} id={id} kept={days?.[id]} live={ready.has(id) && missing.includes(id)} />
            ))}
          </tbody>
        </table>
      </Buffered>
    </div>
  );
}
const NOT_ASKED: Live<never> = { read: () => NO_MOVES, watch: () => () => {} },
  NO_MOVES = { is: 'loading' } as const;
const byMove = (a: { by: Dec }, b: { by: Dec }): number => Math.abs(Number(b.by)) - Math.abs(Number(a.by));
/**
 * What stands under Positions while nobody is signed in: what moved furthest in a day, counted as on Home, and one quiet way to their own trades.
 * The list holds still while somebody points at it.
 */
function Movers({ of }: { of: Live<Moved> }) {
  const p = usePlug(),
    own = useOwnTrades(),
    moved = val(useFeed(of)),
    [held, hold] = useState<readonly string[] | null>(null);
  const ids = useMemo(() => {
    const quotes = val(p.quotes.read());
    return [...(moved?.up ?? []), ...(moved?.down ?? [])]
      .flatMap(({ future }) => (future ? [{ id: future, by: dayOf(quotes?.[future]).move ?? '0' }] : []))
      .sort(byMove)
      .map((one) => one.id);
  }, [moved, p]);
  return (
    <MarketStudy
      moving={of}
      ids={held ?? ids}
      stays={{
        onMouseEnter: () => hold(ids),
        onMouseLeave: () => hold(null),
        onFocusCapture: () => hold((was) => was ?? ids),
        onBlur: (e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) hold(null);
        },
      }}
      swap={
        <button type="button" className="guestOwn" onClick={own}>
          Use my own trades <Icon name="arrow" size={12} />
        </button>
      }
    />
  );
}
function LimitStudy({ m, age }: { m: Market; age?: ReactNode }) {
  const [s] = useBars(m.id, '1h'),
    bars = val(s),
    { at } = useShell();
  const source = useQuote(m.id),
    mark = val(source)?.mark,
    watching = usePlug().mode === 'watching',
    guest = useGuest();
  const periods = useMemo(() => {
    if (!bars?.length) return [];
    const hour = 3600000,
      last = bars.at(-1)!.t + hour,
      { days, week, lastWeek, zone } = hourDays(Date.now(), 2);
    const rows: { name: string; low: Dec; high: Dec }[] = [];
    function range(name: string, from: number, to: number) {
      const sample = bars!.filter((b) => b.t >= from && b.t < to);
      if (!sample.length || sample.length !== (to - from) / hour) return;
      const low = snapped(m, Math.min(...sample.map((x) => x.l))),
        high = snapped(m, Math.max(...sample.map((x) => x.h)));
      rows.push({ name, low, high });
    }
    range('Today' + zone, days[0]!, last);
    range('Yesterday' + zone, days[1]!, days[0]!);
    range('This week' + zone, week, last);
    range('Last week' + zone, lastWeek, week);
    for (const n of [1, 4, 12, 24, 48, 72, 168]) range('Last ' + n + 'h', last - n * hour, last);
    return rows;
  }, [bars, m]);
  const distance = (price: Dec) => (mark && cmp(mark, '0') > 0 ? div(sub(price, mark), mark, 'half-up') : null);
  return (
    <div className="study">
      <div className="studyHead">
        {/* Whose orders they are is not known here, so nothing says that there are none. */}
        <b>{guest ? 'Price ranges' : 'No open orders'}</b>
        <small>
          {m.base} · {watching ? 'Price ranges' : 'Pick a limit'}
        </small>
        {age}
        <i className="grow" />
        <small>From mark</small>
        <State of={source} />
        <State of={s} />
      </div>
      {bars?.length ? (
        <table>
          <thead>
            <tr>
              <th>Period</th>
              <th>Low</th>
              <th>Distance</th>
              <th className="plotCell"> </th>
              <th>High</th>
              <th>Distance</th>
            </tr>
          </thead>
          <tbody>
            {periods.map(({ name, low, high }) => {
              const l = distance(low),
                h = distance(high);
              return (
                <tr key={name}>
                  <td>{name}</td>
                  <td>
                    <button disabled={watching} title="Use low as limit" onClick={() => at(low, m.id)}>
                      {price(low, m)}
                    </button>
                  </td>
                  <td className={tone(l, 'percent')}>{pct(l)}</td>
                  <td className="plotCell">
                    <div className="priceRange">
                      {mark && (
                        <i
                          style={{
                            left:
                              Math.max(0, Math.min(100, (100 * (toPixel(mark) - toPixel(low))) / (toPixel(high) - toPixel(low) || 1))) +
                              '%',
                          }}
                        />
                      )}
                    </div>
                  </td>
                  <td>
                    <button disabled={watching} title="Use high as limit" onClick={() => at(high, m.id)}>
                      {price(high, m)}
                    </button>
                  </td>
                  <td className={tone(h, 'percent')}>{pct(h)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <div className="pending">Waiting for hourly prices</div>
      )}
    </div>
  );
}

type Prepare = ReturnType<typeof useShell>['prepare'];
/** The newest way into the ticket behind one that stays the same: only a press asks for it, and by then the newest stands. */
function usePrepare(): Prepare {
  const { prepare } = useShell(),
    newest = useRef(prepare);
  useLayoutEffect(() => {
    newest.current = prepare;
  }, [prepare]);
  return useCallback<Prepare>((...asked) => newest.current(...asked), []);
}

/** What keeps a row from the ticket, in two words. The whole sentence stands behind it. */
const SHORT: Record<string, string> = { stop: 'Stop too late', size: 'Not this size', leverage: 'Less leverage', price: 'No price' };
/**
 * Another market on the desk moves only the mark on a row: its example stays the same, and working out twelve of them held up the press itself. `around`:
 * another object as soon as anything else changed that an example rests on. Its own price it hears by itself.
 */
interface Fits {
  m: Market;
  amount: Dec;
  side: Side;
  leverage: Dec;
  selected: boolean;
  prepare: Prepare;
}
const FitRow = memo(function FitRow({ around: _, ...of }: Fits & { around: object }) {
  const p = usePlug(),
    row = useRef<HTMLTableRowElement>(null),
    [feed, draws] = useNear(
      useMemo(() => p.quote(of.m.id), [p, of.m.id]),
      row,
    ),
    drawn = useRef<ReactNode>(null);
  if (draws) drawn.current = <Fit {...of} feed={feed} row={row} />;
  return drawn.current;
});
function Fit({
  m,
  amount,
  side,
  leverage,
  selected,
  prepare,
  feed,
  row,
}: Fits & { feed: Known<Quote>; row: RefObject<HTMLTableRowElement | null> }) {
  const p = usePlug(),
    q = val(feed);
  const fit = p.fits?.([m.id], leverage, side)[0];
  const stop = q && stopPrice(m, q.mark, side);
  const unit = fit ? 'base' : 'quote',
    quantity = fit ? fit.size : amount,
    lev = fit?.leverage ?? '1';
  const trial =
    feed.is === 'known' && stop && quantity && !fit?.why
      ? p.preview(
          {
            do: 'open',
            side,
            market: m.id,
            kind: 'market',
            size: { in: unit, amount: quantity },
            stop,
            target: 'none',
            leverage: lev,
          },
          'comparison',
        )
      : null;
  const bad = trial?.problems.find((x) => x.weight === 'stops'),
    why = fit?.why ?? bad?.words,
    problem = why && dollars(why);
  if (fit?.why && fit.size == null)
    return (
      <tr ref={row} className={selected ? 'selected' : ''}>
        <td>
          <b>{m.base}</b>
        </td>
        <td>
          {price(q?.mark, m)} <State of={feed} />
        </td>
        <td colSpan={9} className="fitReason" title={problem}>
          {problem}
        </td>
      </tr>
    );
  const liq = fit ? fit.liquidation : trial?.liquidation.after;
  const none = fit ? fit.noLiquidation : trial?.noLiquidationAfter;
  const room = fit
    ? fit.room
    : liq && q && cmp(q.mark, '0') > 0
      ? div(side === 'long' ? sub(q.mark, liq) : sub(liq, q.mark), q.mark, 'half-up')
      : null;
  const ready = !!(trial && !problem && stop && quantity);
  // Its order book hasn't answered yet: the row waits with its price, and doesn't say "Unknown" six times.
  const waits = !fit && trial?.size == null;
  const note =
    fit && cmp(fit.leverage, leverage) < 0
      ? 'Max ' + fit.leverage + '×'
      : trial?.problems.some((x) => x.field === 'size' && x.weight === 'warns')
        ? 'Book depth'
        : quantity && unit === 'base' && cmp(quantity, mul(m.sizeStep, '20', 'floor')) < 0
          ? 'Step ' + units(m.sizeStep)
          : null;
  function select() {
    if (ready && stop && quantity)
      prepare({ market: m.id, action: 'Try trade', example: { amount: quantity, unit, leverage: lev, stop, side } });
  }
  return (
    <tr ref={row} className={selected ? 'selected' : ''} title={problem ?? undefined} onClick={select}>
      <td>
        <button disabled={!ready} title={problem ?? undefined}>
          <b>{m.base}</b>
        </button>
      </td>
      <td>
        {price(q?.mark, m)} <State of={feed} />
      </td>
      <td data-own>
        {waits ? '' : units(fit ? fit.size : trial?.size)} {note && <small title={'Size step ' + m.sizeStep + ' ' + m.base}>{note}</small>}
      </td>
      <td>{waits ? '' : cash(fit ? fit.value : trial?.value)}</td>
      <td className="fitExtra">{waits ? '' : cash(fit ? fit.margin : trial?.margin)}</td>
      <td>{waits ? '' : none ? 'None at size' : price(liq, m)}</td>
      <td className="fitRoom">{waits ? '' : none ? 'None' : pct(room, 1, false)}</td>
      {p.fits && (
        <td title="Median daily move, before fees">
          {fit?.usualDay?.amount != null ? (
            <>
              {cash(fit.usualDay.amount)} <small>{pct(fit.usualDay.share, 1, false)}</small>
            </>
          ) : (
            'Unknown'
          )}
        </td>
      )}
      <td className="fitExtra">{price(stop, m)}</td>
      <td className={tone(lossAtStop(trial))}>{waits ? '' : makes(lossAtStop(trial))}</td>
      <td>
        <button disabled={!ready} aria-label={'Try ' + m.base + ' ' + side + ' at ' + lev + '×'}>
          {waits && !SHORT[bad?.field ?? ''] ? (
            ''
          ) : (
            <>
              {problem ? (SHORT[bad?.field ?? ''] ?? 'Not now') : 'Try ' + side} <Icon name="arrow" size={12} />
            </>
          )}
        </button>
      </td>
    </tr>
  );
}

function BuyingPower({ m, swap, held = '' }: { m: Market; swap: ReactNode; held?: string }) {
  const p = usePlug(),
    account = useFeed(p.account),
    markets = useFeed(p.markets),
    watch = useFeed(p.watchlist),
    link = useLink();
  // Each row sizes its own example. A quote or size edit alone never reprices the other markets.
  const side = useSyncExternalStore(link.watchTickets, () => {
    const ticket = link.ticket(m.id);
    return ticket === 'several' ? ticket : (ticket?.side ?? 'long');
  });
  const leverage = useSyncExternalStore(link.watchTickets, () => {
    const ticket = link.ticket(m.id);
    return ticket && ticket !== 'several' ? ticket.leverage : '1';
  });
  // A limit can change while both the market and the ticket are quiet.
  const changes = useFeed(p.previewChanges ?? NOT_YET),
    rules = useFeed(p.rest?.rules ?? NOT_YET),
    who = useFeed(p.who ?? NOT_YET);
  const around = useMemo(() => ({ account, markets, watch, changes, rules, who }), [account, markets, watch, changes, rules, who]),
    prepare = usePrepare();
  const money = val(account)?.free ?? null;
  const list = useMemo(() => {
    const all = val(markets) ?? [],
      quotes = val(p.quotes.read());
    const own = val(watch) ?? [];
    const leaders = all
      .filter((x) => x.open && x.kind === 'perp' && x.group === 'crypto' && quotes?.[x.id]?.volume24h)
      .sort((a, b) => Number(quotes?.[b.id]?.volume24h) - Number(quotes?.[a.id]?.volume24h));
    const exclude = new Set(held.split('|'));
    // A market press highlights a row without moving it to the top. Keep
    // personal markets first, and reserve room for a market outside the list.
    const ids = [...new Set([...own, ...leaders.map((x) => x.id)])].filter((id) => !exclude.has(id)).slice(0, 12);
    if (!exclude.has(m.id) && !ids.includes(m.id)) ids.splice(11, 1, m.id);
    return ids.map((id) => all.find((x) => x.id === id)).filter((x): x is Market => !!x && x.open && x.kind === 'perp');
  }, [markets, watch, m.id, p, held]);
  if (!money || !list.length || p.mode === 'watching' || cmp(money, '0') <= 0 || list.every((x) => cmp(money, x.minValue) < 0))
    return (
      <MarketStudy
        swap={swap}
        ids={list.length ? list.map((x) => x.id) : undefined}
        bare={money && p.mode !== 'watching' && list.length ? money : undefined}
      />
    );
  if (side === 'several') return <div className="pending">Show a single {m.base} ticket to compare order sizes.</div>;
  const amount = min('500', noBetter(div(mul(money, '99', 'floor'), '100', 'floor')));
  return (
    <div className="study fits">
      <div className="studyHead">
        <b>What fits · {gets(money)}</b>
        <small className="fitHow">
          <span title={`Follows the side of the visible ${m.base} opening ticket. Without one, the example starts long.`}>
            {p.fits ? '99% of available' : cash(amount)} · {leverage}× {side} · 2% stop example
          </span>
        </small>
        {swap}
      </div>
      <table>
        <thead>
          <tr>
            <th>Market</th>
            <th>Mark</th>
            <th>Size</th>
            <th>Value</th>
            <th className="fitExtra">Margin</th>
            <th>Liquidation</th>
            <th className="fitRoom">Distance</th>
            {p.fits && <th title="Median of recent absolute daily moves, before fees">Median daily move</th>}
            <th className="fitExtra">Stop</th>
            <th title="Estimated profit or loss if filled at the stop">At stop</th>
            <th>Order</th>
          </tr>
        </thead>
        <tbody>
          {list.map((x) => (
            <FitRow
              key={x.id}
              m={x}
              amount={amount}
              side={side}
              leverage={leverage}
              selected={x.id === m.id}
              prepare={prepare}
              around={around}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** `age` says how old the empty list is, when it couldn't be read again: the study stays, and its head says it once. */
export function FirstSteps({ orders, held, age, guest }: { orders: boolean; held?: string; age?: ReactNode; guest?: boolean }) {
  const m = useMarket(useShell().market),
    p = usePlug(),
    { popup } = useShell(),
    [stops, show] = useState(false);
  if (!m) return null;
  if (orders) return <LimitStudy m={m} age={age} />;
  const moved = guest && p.daily?.moved();
  if (moved) return <Movers of={moved} />;
  if (held) return <BuyingPower m={m} held={held} swap={null} />;
  const swap = (
    <>
      {age}
      {p.real && p.mode !== 'watching' && (
        <button className="studySwitch" title="Paste the public address you already trade with" onClick={() => popup('real')}>
          See my real trades
        </button>
      )}
      {p.mode !== 'watching' && (
        <button className="studySwitch" onClick={() => show(!stops)}>
          {stops ? 'What fits' : 'Compare stops'} <Icon name="right" size={11} />
        </button>
      )}
    </>
  );
  return stops ? <StopStudy m={m} swap={swap} /> : <BuyingPower m={m} swap={swap} />;
}
