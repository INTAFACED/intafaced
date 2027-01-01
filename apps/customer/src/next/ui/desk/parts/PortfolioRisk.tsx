/** Everything that is open, by what can go wrong with it: how far each trade is from being closed by force, whether its stop holds, and what that costs. */
import { feesOf, feesSay } from '../../../base/at-price.ts';
import { hundredths } from '../../../base/cents.ts';
import { memo, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { shareCovered, several } from '../../../base/cover';
import { abs, cmp, div, max, min, toPixel } from '../../../base/dec';
import { money } from '../../../base/format';
import { wholeOf } from '../../../base/aside';
import { still } from '../../../base/known';
import { liquidationOf } from '../../../base/liquidation';
import { stopCap, stopNoun } from '../../../base/stop-words';
import { usePart } from '../../../base/use-live';
import type { Account, Dec, Known, Live, Market, MarketId, Owned } from '../../../plug';
import {
  base,
  Buffered,
  cash,
  gets,
  makes,
  Pair,
  pct,
  price,
  State,
  tone,
  units,
  useAccountScope,
  useDisplay,
  useFeed,
  useMarket,
  useOnline,
  usePlug,
  useShell,
  val,
} from '../core';
import { Head } from '../look';
import { pressRow } from '../look/walk';
import type { BoxProps } from '../parts';
import { aged, coverage, useNearLiquidation } from '../protection';
import { byDanger, rowOf, stressOf, sumsOf, waitingIn, type Row, type Stress } from './portfolio-risk-sums';
import { Linked } from './linked';
import { useBusiest } from './busiest';
import { rangeOf } from './scanner-rules';
import { scannerFeed } from './scanner-feed';
import { useVisits } from './TakeOver';
import './portfolio-risk.css';

const NO_COINS: Live<readonly Owned[]> = still<readonly Owned[]>({ is: 'known', value: [], at: 0 });
const NO_MARKETS: readonly Market[] = [];
/** The desk's own: nearer than a tenth, the engine counts a trade among those near their liquidation. */
const CLOSE = '0.1';
/** A whole track. Further away than this, the length says nothing more, and the figure beside it does. */
const TRACK = div('1', '4', 'half-up');
/** Rows of a very large account are drawn once somebody asks for them. */
const FIRST = 40;
/** Fewer in a narrow box: an amount is never cut off to make room for another. */
const MOVES: Record<'two' | 'four' | 'six', readonly Dec[]> = {
  two: ['-0.1', '0.1'],
  four: ['-0.1', '-0.05', '0.05', '0.1'],
  six: ['-0.2', '-0.1', '-0.05', '0.05', '0.1', '0.2'],
};

export function PortfolioRisk({ market, show, w, h }: BoxProps) {
  // Another account begins with nothing of the one before it.
  const scope = useAccountScope();
  return (
    <Linked market={market} show={show}>
      <Panel key={scope ?? ''} w={w} h={h} />
    </Linked>
  );
}

function Panel({ w, h }: { w: number; h: number }) {
  const p = usePlug(),
    online = useOnline(),
    visits = useVisits(),
    positions = useDisplay(useFeed(p.positions)),
    account = useDisplay(useFeed(p.account)),
    dangers = useFeed(p.dangers),
    listed = val(useFeed(p.markets)) ?? NO_MARKETS;
  const list = val(positions),
    /** Only then may a sum or a missing stop be said of now. */ fresh = online && positions.is === 'known';
  const a = online && account.is === 'known' ? account.value : null;
  const rows = useMemo(() => list?.map((one) => rowOf(fresh ? one : aged(one), dangers, a)).sort(byDanger), [list, fresh, dangers, a]);
  const markets = useMemo(() => new Map(listed.map((m) => [m.id, m])), [listed]);
  return (
    <section className="panel riskBox">
      <Head
        name={
          <>
            <b>Exposure</b>
            {fresh && !!rows?.length && <small className="tally">{rows.length}</small>}
          </>
        }
      >
        <i className="grow" />
        {!online ? <small className="warn">Offline</small> : list && <State of={positions} />}
        {!!rows?.length && !fresh && <small className="warn">Stops not checked</small>}
      </Head>
      {!rows ? (
        visits ? (
          <Guest w={w} h={h} />
        ) : (
          <Buffered of={positions}>{null}</Buffered>
        )
      ) : !rows.length ? (
        <Flat fresh={fresh} account={account} markets={markets} />
      ) : (
        <Open rows={rows} fresh={fresh} a={a} markets={markets} w={w} h={h} />
      )}
    </section>
  );
}

/** Until sign-in, show only public moves. Reuse the scanner's snapshot, without subscribing to more quotes. */
function Guest({ w, h }: { w: number; h: number }) {
  const { popup, go, market } = useShell(),
    p = usePlug(),
    feed = scannerFeed(p),
    look = useSyncExternalStore(feed.watch, feed.read, feed.read),
    busiest = useBusiest(),
    quotes = look.quotes.is === 'known' ? look.quotes.value : null,
    days = look.days.is === 'known' ? look.days.value : undefined,
    markets = look.markets.is === 'known' ? look.markets.value : null,
    rows =
      quotes && markets
        ? busiest.slice(0, Math.min(36, Math.ceil(h / 20))).flatMap((id) => {
            const q = quotes[id],
              m = markets.find((one) => one.id === id);
            if (!q || !m) return [];
            const range = rangeOf(days?.[id], q);
            if (!range) return [];
            const mark = toPixel(q.mark);
            return [{ m, q, at: range.at, down: range.low / mark - 1, up: range.high / mark - 1 }];
          })
        : [];
  return (
    <div className="riskEmpty riskGuest">
      <div className="guestRiskIntro">
        <b>{rows.length ? 'Market ranges · 24h' : 'What your trades can cost you'}</b>
        <span>Sign in to see liquidation distances and trades without stops.</span>
        <button type="button" onClick={() => popup('signIn')}>
          Sign in
        </button>
      </div>
      {!!rows.length && (
        <div className="scroll" onClick={pressRow}>
          <table aria-label="Public market ranges">
            <thead>
              <tr>
                <th>Market</th>
                {w >= 560 && <th>Mark</th>}
                {w >= 690 && <th>24h change</th>}
                <th>To low</th>
                {w >= 460 && <th>24h range</th>}
                <th>To high</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ m, q, at, down, up }) => (
                <tr key={m.id} className={m.id === market ? 'selected' : ''}>
                  <td>
                    <button type="button" onClick={() => go('desk', m.id)} title={m.id}>
                      <b>{base(m.id)}</b>
                    </button>
                  </td>
                  {w >= 560 && <td>{price(q.mark, m)}</td>}
                  {w >= 690 && <td className={tone(q.change24h, 'percent')}>{pct(q.change24h)}</td>}
                  <td className={tone(down, 'percent')}>{pct(down)}</td>
                  {w >= 460 && (
                    <td>
                      <span className="guestRange" title={pct(at, 0, false) + ' of the 24h range'}>
                        <i style={{ left: at * 100 + '%' }} />
                      </span>
                    </td>
                  )}
                  <td className={tone(up, 'percent')}>{pct(up)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Nothing is open: what there is to trade with, and what would open by itself. */
function Flat({ fresh, account, markets }: { fresh: boolean; account: Known<Account>; markets: ReadonlyMap<MarketId, Market> }) {
  const p = usePlug(),
    orders = useDisplay(useFeed(p.orders)),
    list = val(orders),
    waits = useMemo(() => list && waitingIn(list, markets), [list, markets]),
    a = val(account);
  return (
    <div className="riskEmpty">
      <b>{fresh ? 'No open positions' : 'No open positions when last read'}</b>
      <Pair name="Orders that would open one">
        {waits ? (
          <>
            {waits.count ? <Waiting of={waits} /> : 'None'} <State of={orders} />
          </>
        ) : (
          <State of={orders} />
        )}
      </Pair>
      <Pair name="Available">
        {a ? (
          <>
            {gets(wholeOf(a).free)} <State of={account} />
          </>
        ) : (
          <State of={account} />
        )}
      </Pair>
    </div>
  );
}
const Waiting = ({ of: { count, value } }: { of: ReturnType<typeof waitingIn> }) => (
  <>
    {value === null ? 'Value unknown' : cash(value)} <small>in {count}</small>
  </>
);

function Open({
  rows,
  fresh,
  a,
  markets,
  w,
  h,
}: {
  rows: readonly Row[];
  fresh: boolean;
  a: Account | null;
  markets: ReadonlyMap<MarketId, Market>;
  w: number;
  h: number;
}) {
  // A row must not leave from under the pointer that is about to press it.
  const [held, hold] = useState<readonly MarketId[] | null>(null);
  const [all, more] = useState(false);
  const shown = useMemo(() => {
    if (!held) return rows;
    const rank = new Map(held.map((id, i) => [id, i]));
    return [...rows].sort((x, y) => (rank.get(x.p.market) ?? Infinity) - (rank.get(y.p.market) ?? Infinity));
  }, [rows, held]);
  const keep = () => hold((was) => was ?? rows.map((r) => r.p.market));
  const size: Size = w >= 1100 ? 'wide' : w >= 640 ? 'usual' : w >= 460 ? 'narrow' : 'least';
  return (
    <>
      <Totals rows={rows} fresh={fresh} a={a} markets={markets} low={h < 170 || w < 460} />
      <div className="scroll" onClick={pressRow}>
        <table
          data-size={size}
          onMouseEnter={keep}
          onMouseLeave={(e) => {
            if (!e.currentTarget.contains(document.activeElement)) hold(null);
          }}
          onFocus={keep}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget) && !e.currentTarget.matches(':hover')) hold(null);
          }}
        >
          <thead>
            <tr>
              <th>Market</th>
              {size === 'wide' && <th>Size</th>}
              {(size === 'wide' || size === 'usual') && <th>Value</th>}
              {size === 'wide' && <th>Mark</th>}
              <th>To liquidation</th>
              {size === 'wide' && <th>Liquidation</th>}
              <th>Stop</th>
              {size !== 'least' && (
                <th title="From the price of now. Without a stop: what the case beside it would cost.">Loss from now</th>
              )}
              {size === 'wide' && <th>Margin</th>}
              {size === 'wide' && <th title="At this size and this moment’s rate">Funding a day</th>}
            </tr>
          </thead>
          <tbody>
            {(all ? shown : shown.slice(0, FIRST)).map((r) => (
              <Line key={r.p.market} row={r} size={size} fresh={fresh} equity={a && wholeOf(a).equity} />
            ))}
          </tbody>
        </table>
        {!all && rows.length > FIRST && (
          <button type="button" className="riskMore" onClick={() => more(true)}>
            Show {rows.length - FIRST} more
          </button>
        )}
      </div>
      {h >= 180 && w >= 480 && (
        <IfAll rows={rows} fresh={fresh} markets={markets} moves={MOVES[w >= 1500 ? 'six' : w >= 960 ? 'four' : 'two']} />
      )}
    </>
  );
}
type Size = 'wide' | 'usual' | 'narrow' | 'least';

/** `of` as a multiple of what the account is worth, never shown smaller than it is. Null: that isn't known, or there is nothing. */
const times = (of: Dec, equity: Dec | null | undefined): string | null =>
  equity && cmp(equity, '0') > 0 ? money(hundredths(div(of, equity, 'ceil'), 'ceil')) + '×' : null;

function Stat({ name, title, children }: { name: string; title?: string | undefined; children: ReactNode }) {
  return (
    <div className="riskStat" title={title}>
      <span>{name}</span>
      <span>{children}</span>
    </div>
  );
}
/** The most pressing first: what has no room on the first line stands on the next. */
function Totals({
  rows,
  fresh,
  a,
  markets,
  low,
}: {
  rows: readonly Row[];
  fresh: boolean;
  a: Account | null;
  markets: ReadonlyMap<MarketId, Market>;
  low: boolean;
}) {
  const orders = useFeed(usePlug().orders),
    resting = orders.is === 'known' ? orders.value : null,
    waits = useMemo(() => resting && waitingIn(resting, markets), [resting, markets]);
  const s = useMemo(() => sumsOf(rows, a), [rows, a]);
  const own = a && wholeOf(a),
    /** A multiple of a part of it would read like that of all. */ whole = s.apart.length ? null : own?.equity;
  const way = s.net === null ? null : cmp(s.net, '0'),
    near = s.nearest;
  const names = s.apart.map((x) => base(x.market)).join(', ');
  const without = s.apart.length ? `Conversion rate unavailable for ${names}` : undefined;
  const doubts = [s.unsure ? `${s.unsure} not certain` : '', s.unread ? `${s.unread} not checked` : ''].filter(Boolean).join(' · ');
  return (
    <div className="riskTotals" data-low={low || undefined}>
      <Stat name="Unprotected" title={without}>
        {!fresh ? (
          <span className="muted">Not checked</span>
        ) : s.bare.count ? (
          <span className="warn">
            {s.bare.value === null ? 'Unknown' : cash(s.bare.value)}{' '}
            <small>
              in {s.bare.count}
              {!low && ` of ${rows.length}`}
            </small>
          </span>
        ) : doubts ? null : (
          'None'
        )}
        {fresh && doubts && <small className="warn"> {doubts}</small>}
      </Stat>
      {/* In a low box the first row says it. */}
      {!low && (
        <Stat name="Nearest liquidation">
          {near ? (
            <span className={cmp(near.room!, CLOSE) < 0 ? 'warn' : ''}>
              {base(near.market)} {pct(near.room, 1, false)}
            </span>
          ) : s.blind ? (
            'Unknown'
          ) : (
            'None at size'
          )}
          {near && !!s.blind && <small className="warn"> {s.blind} unknown</small>}
        </Stat>
      )}
      <Stat name={low && way !== null && way !== 0 ? (way > 0 ? 'Net long' : 'Net short') : 'Net'} title={without}>
        {s.net === null || way === null
          ? 'Unknown'
          : way === 0
            ? 'Even'
            : `${way > 0 ? '▲' : '▼'}${low ? '' : way > 0 ? ' Long' : ' Short'} ${cash(abs(s.net))}`}{' '}
        {!low && s.net !== null && <small>{times(abs(s.net), whole)}</small>}
      </Stat>
      <Stat name="Gross" title={without ?? `Long ${cash(s.long)}, short ${cash(s.short)}`}>
        {s.gross === null ? (
          'Unknown'
        ) : (
          <>
            {cash(s.gross)} <small>{times(s.gross, whole)}</small>
          </>
        )}
      </Stat>
      {fresh && s.atStops.count > 0 && (
        <Stat
          name={
            s.atStops.count === rows.length
              ? 'If every stop fills'
              : `If ${s.atStops.count} ${s.atStops.count === 1 ? 'stop fills' : 'stops fill'}`
          }
          title={without}
        >
          <span className={tone(s.atStops.ahead)}>{s.atStops.ahead === null ? 'Unknown' : makes(s.atStops.ahead)}</span>
        </Stat>
      )}
      {own?.equity && own.marginUsed && cmp(own.equity, '0') > 0 && (
        <Stat name="Margin used">{pct(div(own.marginUsed, own.equity, 'half-up'), 1, false)}</Stat>
      )}
      {!!waits?.count && (
        <Stat name="Waiting to open" title="Orders that would open a trade or add to one, at their own prices">
          <Waiting of={waits} />
        </Stat>
      )}
      {!!s.apart.length && (
        <Stat name="Missing rate" title={without}>
          <span className="warn">{names}</span>
        </Stat>
      )}
    </div>
  );
}

/** What stands in the place of its stop, and the whole sentence for whoever asks. */
function stopSays(r: Row, m: Market | undefined): { words: ReactNode; title: string; warn: boolean } {
  const { p, risk } = r,
    noun = stopNoun(p.side);
  switch (risk.is) {
    case 'whole': {
      const more = several(p);
      return {
        words: (
          <>
            {price(risk.at, m)} <small>{more ? `first of ${more}` : pct(r.toStop, 1, false)}</small>
          </>
        ),
        title: r.guarded === 'held' ? `The ${noun} covers all of it` : `Whether this ${noun} holds isn’t checked yet`,
        warn: false,
      };
    }
    case 'part':
      return {
        words: `${shareCovered(risk, p.size)} covered`,
        title: `${units(risk.bare)} of ${units(p.size)} ${base(p.market)} has no ${noun}`,
        warn: true,
      };
    case 'late':
      return { words: `Late ${price(risk.at, m)}`, title: `This ${noun} doesn’t clear liquidation`, warn: true };
    case 'fired':
      return { words: `${stopCap(p.side)} fired`, title: `Its ${noun} fired and isn’t filled yet`, warn: true };
    case 'unsafe':
      return { words: 'Not certain', title: risk.why, warn: true };
    case 'none':
      return { words: coverage(p).status, title: `No ${noun} protects this trade`, warn: true };
    case 'unread':
      return p.guardsCome
        ? { words: 'Reading…', title: 'An order just left. Its stop is being read.', warn: false }
        : p.guardsRead === 'old'
          ? { words: 'Not checked', title: 'Nobody could check its stop just now', warn: false }
          : { words: 'Unknown', title: 'Its stop can’t be read right now', warn: true };
  }
}

const Line = memo(function Line({ row: r, size, fresh, equity }: { row: Row; size: Size; fresh: boolean; equity: Dec | null }) {
  const { p } = r,
    plug = usePlug(),
    { market, go, popup } = useShell(),
    m = useMarket(p.market),
    near = useNearLiquidation(p),
    /** The same cents as beside this trade in Money. */ behind = usePart(plug.account, (a) => a.behind?.[p.market] ?? null);
  const name = base(p.market),
    watching = plug.mode === 'watching',
    wide = size === 'wide',
    end = liquidationOf(p),
    stop = stopSays(r, m),
    close = p.room !== null && cmp(p.room, CLOSE) < 0,
    share = p.dollar === undefined ? times(abs(p.value), equity) : null;
  return (
    <tr className={market === p.market ? 'selected' : ''} data-market={p.market}>
      <td>
        <button type="button" className="riskMarket" data-goes={`coin ${p.market}`} onClick={() => go('desk', p.market)}>
          <b>{name}</b>
          <small className={p.side === 'long' ? 'pos' : 'neg'}>
            {size === 'least' ? (p.side === 'long' ? '▲' : '▼') : p.side === 'long' ? '▲ Long' : '▼ Short'} {p.leverage}×
          </small>
        </button>
      </td>
      {wide && <td data-own>{units(p.size)}</td>}
      {(wide || size === 'usual') && (
        <td>
          {cash(p.value)} {share && <small title="Of what the account is worth">{share}</small>}
        </td>
      )}
      {wide && <td>{price(p.mark, m)}</td>}
      <td className={close ? 'warn' : ''}>
        {size !== 'least' && <Track row={r} close={close} />}
        {end.is === 'none' ? (
          <span title="No price closes it at this size, all else staying as it is">None at size</span>
        ) : p.room !== null ? (
          <>
            {near ? '⚠ ' : ''}
            {pct(p.room, 1, false)}
          </>
        ) : end.is === 'price' && !wide ? (
          price(end.price, m)
        ) : (
          'Unknown'
        )}
      </td>
      {wide && <td>{end.is === 'price' ? price(end.price, m) : end.is === 'none' ? 'None' : 'Unknown'}</td>}
      <td className={stop.warn ? 'warn' : ''}>
        {watching || !fresh ? (
          <span title={stop.title}>{stop.words}</span>
        ) : (
          <button type="button" title={stop.title} aria-label={`Edit ${name} exits. ${stop.title}`} onClick={() => popup({ edit: p })}>
            {stop.words}
          </button>
        )}
      </td>
      {size !== 'least' && (
        <td>
          {r.ahead === null ? (
            <span className="muted">{fresh ? 'Unknown' : 'Not checked'}</span>
          ) : (
            <>
              <span className={tone(r.ahead)}>{makes(r.ahead)}</span> {r.move !== null && <small>at {pct(r.move, 1)}</small>}
            </>
          )}
        </td>
      )}
      {wide && (
        <td>
          {cash((fresh && !watching && val(behind)) || p.margin)} <small>{p.marginMode === 'isolated' ? 'Isolated' : 'Cross'}</small>
        </td>
      )}
      {wide && (
        <td>{p.carry ? <span className={tone(p.carry.day)}>{cash(p.carry.day, true)}</span> : <span className="muted">Unknown</span>}</td>
      )}
    </tr>
  );
});

/** The way to the liquidation, the same length for the same distance in every row, with the stop on it. A short one is a near one. */
function Track({ row: { p, toStop, risk }, close }: { row: Row; close: boolean }) {
  if (p.room === null) return null;
  const at = (x: Dec): number => toPixel(div(min(TRACK, max('0', x)), TRACK, 'half-up')) * 100;
  const stands = toStop !== null && risk.is !== 'unread' && cmp(toStop, TRACK) <= 0;
  return (
    <span className="riskTrack" data-close={close || undefined} aria-hidden>
      <i style={{ inlineSize: at(p.room) + '%' }} />
      {stands && <b style={{ insetInlineStart: at(toStop) + '%' }} />}
    </span>
  );
}

/** What the whole account does if every price moves at once, from the exchange's own rules. Only from the newest of everything it is worked out from. */
function IfAll({
  rows,
  fresh,
  markets,
  moves,
}: {
  rows: readonly Row[];
  fresh: boolean;
  markets: ReadonlyMap<MarketId, Market>;
  moves: readonly Dec[];
}) {
  const p = usePlug(),
    account = useFeed(p.account),
    orders = useFeed(p.orders),
    owned = useFeed(p.owned ?? NO_COINS);
  const all = useMemo(
    () =>
      // The account is what `whatIf` counts from, and a coin without a price would be missing in the sum.
      fresh && account.is === 'known' && orders.is === 'known' && owned.is === 'known' && owned.value.every((o) => o.value !== null)
        ? stressOf(
            p.whatIf,
            { positions: rows.map((r) => r.p), orders: orders.value, owned: owned.value, markets, quotes: val(p.quotes.read()) ?? {} },
            moves,
            base,
          )
        : null,
    [p, fresh, account, rows, orders, owned, markets, moves],
  );
  return (
    <div className="riskAll">
      <span
        title={`From now, ${feesSay(feesOf((all ?? []).map((one) => one.fees)))}. Your coins in trading and the orders that fill on the way are counted.`}
      >
        If every price moves
      </span>
      {all ? all.map((one) => <Then key={one.move} {...one} />) : <span className="muted">Waiting for the newest figures</span>}
    </div>
  );
}
function Then({ move, change, worst, forced, uncounted }: Stress) {
  const gone = forced && (forced.startsWith('can’t') ? 'liquidation possible' : `liquidates ${forced}`);
  const left = uncounted ? `${uncounted} waiting ${uncounted === 1 ? 'order' : 'orders'} not counted` : '';
  const amount = change === null ? 'Unknown' : (worst ? 'at worst ' : '') + makes(change);
  return (
    <span className="riskThen" title={[`${pct(move, 0)}: ${amount}`, gone, left].filter(Boolean).join(' · ')}>
      <span>
        <small>{pct(move, 0)}</small> <b className={tone(change)}>{amount}</b>
      </span>
      {(gone || left) && <small className="warn"> {[gone, left].filter(Boolean).join(' · ')}</small>}
    </span>
  );
}
