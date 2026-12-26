import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Candle, Dec, Fill, Live, MarketId } from '../../../plug';
import type { Before } from '../../../plug/copy';
import type { Results } from '../../../plug/money';
import { NOT_YET, still } from '../../../base/known';
import { show } from '../../../base/format';
import {
  useQuote,
  pct,
  base,
  called,
  Buffered,
  cash,
  makes,
  clock,
  compact,
  day,
  price,
  State,
  Tabs,
  tone,
  units,
  useFeed,
  useMarket,
  usePlug,
  useShell,
  val,
} from '../core';
import { abs, cmp, div, isDec, isZero, neg, sub } from '../../../base/dec';
import { dollars } from '../../../base/dollars';
import { dayDate } from '../../../base/shared';
import { booked, listed } from '../../columns/cents.ts';
import { usePlayed, Picture, Why } from '../after';
import { dateTime } from '../../replay/format';
import { snapped } from '../chart/snap';
import { pressRow } from '../look/walk';
import { useTheirs } from '../recorded/theirs';
import { useBusiest } from './busiest';
import { useGuest } from './TakeOver';

const NO_RESULTS: Live<Results> = still({ is: 'unknown', why: '' });

function formatFee(value: Dec | null | undefined): string | null {
  if (value == null || !isDec(value)) return null;
  // Results.fees is negative when paid; negate so fees paid read "$1.24" and net rebates read "−$0.45".
  return booked(neg(value));
}

function formatFunding(value: Dec | null | undefined): string | null {
  if (value == null || !isDec(value)) return null;
  return small(value) ? booked(value, true) : cash(value, true);
}

/** Under a cent, and not nothing: the fee of a small buy. */
const small = (value: Dec): boolean => !isZero(value) && cmp(abs(value), '0.005') < 0;
const feeOf = (r: Results) => formatFee(r.fees);
const fundingOf = (r: Results) => formatFunding(r.funding);

function ResultsSummary({ label, format }: { label: string; format: (r: Results) => string | null }) {
  const p = usePlug();
  const watching = p.mode === 'watching',
    // An example in a recorded hour has no week behind it either.
    guest = useGuest() || p.replayUntil !== undefined;
  const weekSource = useMemo<Live<Results>>(() => (watching ? NOT_YET : (p.money?.results('1W') ?? NO_RESULTS)), [p.money, watching]);
  const monthSource = useMemo<Live<Results>>(() => (watching ? NOT_YET : (p.money?.results('1M') ?? NO_RESULTS)), [p.money, watching]);
  const week = useFeed(weekSource);
  const month = useFeed(monthSource);
  if (watching || guest) return null;
  const old = week.is === 'old' || month.is === 'old';
  const why = (week.is === 'unknown' && week.why) || (month.is === 'unknown' && month.why) || undefined;
  const title = old ? (why ? `Last read · ${why}` : 'Last read') : why;
  return (
    <small className="muted" title={title}>
      {label} 7d {show(week, format)} · 30d {show(month, format)}
    </small>
  );
}

export function FeesSummary() {
  return <ResultsSummary label="Fees" format={feeOf} />;
}

export function FundingSummary() {
  return <ResultsSummary label="Funding" format={fundingOf} />;
}

function MarketLink({ id }: { id: MarketId }) {
  const { go } = useShell();
  return (
    <button onClick={() => go('desk', id)} title={called(id)}>
      <b>{base(id)}</b>
    </button>
  );
}
const HISTORY_PAGE = 50;
const EMPTY = { is: 'known', value: true, at: 0 } as const;
interface TableOf<T> {
  source: Live<readonly T[]>;
  cols: string[];
  empty: string;
  /** What there is to say all the same where the list is empty. */ instead?: ReactNode;
  row: (x: T) => ReactNode;
}
function Table<T>({ source, cols, empty, instead, row }: TableOf<T>) {
  const live = useFeed(source),
    items = val(live),
    guest = useGuest(),
    [limit, extend] = useState(HISTORY_PAGE);
  useEffect(() => {
    extend(HISTORY_PAGE);
  }, [source]);
  const total = items?.length ?? 0;
  return (
    <div
      className="scroll historyTable"
      onClick={pressRow}
      onScroll={(e) => {
        if (limit >= total) return;
        const el = e.currentTarget;
        if (el.scrollTop + el.clientHeight >= el.scrollHeight - 120) extend((n) => Math.min(total, n + HISTORY_PAGE));
      }}
    >
      {/* Nobody is signed in: what anybody may know about these markets stands here, and no word about an account. */}
      <Buffered of={guest && !items ? EMPTY : live}>
        {guest && !items ? (
          <Today />
        ) : items?.length ? (
          <table>
            <thead>
              <tr>
                {cols.map((col) => (
                  <th key={col}>{col}</th>
                ))}
              </tr>
            </thead>
            <tbody>{items.slice(0, limit).map(row)}</tbody>
          </table>
        ) : live.is === 'known' ? (
          // One quiet line: the price ranges to pick a limit from stand in Open orders, on a wide screen right beside it.
          <div className="historyEmpty">
            <small>{empty}</small>
            {instead}
          </div>
        ) : null}
      </Buffered>
    </div>
  );
}
/** How long one line stands for: "Paid for 96 hours". Without it the line contradicts the rate of this hour. */
const spell = (words: string) => {
  const said = words.split(' funding ').at(-1)!;
  return said.charAt(0).toUpperCase() + said.slice(1);
};
function Funding() {
  const p = usePlug(),
    s = useFeed(p.events),
    items = val(s)?.filter((e) => e.what === 'funding'),
    // What a borrowed account paid isn't read. The rates of the market are anybody's.
    guest = useGuest() || !!p.borrowed,
    [limit, extend] = useState(HISTORY_PAGE);
  const total = items?.length ?? 0;
  return (
    <div
      className="scroll historyTable"
      onClick={pressRow}
      onScroll={(e) => {
        if (limit >= total) return;
        const el = e.currentTarget;
        if (el.scrollTop + el.clientHeight >= el.scrollHeight - 120) extend((n) => Math.min(total, n + HISTORY_PAGE));
      }}
    >
      <Buffered of={guest && !items ? EMPTY : s}>
        {guest && !items ? (
          <FundingRates />
        ) : items?.length ? (
          <table>
            <thead>
              <tr>
                <th>Market</th>
                <th>Funding</th>
                <th>Amount</th>
                <th>Time</th>
              </tr>
            </thead>
            <tbody>
              {items.slice(0, limit).map((e) => (
                <tr key={e.id}>
                  <td>{e.market ? <MarketLink id={e.market} /> : e.words}</td>
                  <td>{e.state === 'done' ? spell(e.words) : e.state}</td>
                  <td className={tone(e.amount)}>{cash(e.amount, true)}</td>
                  <td>
                    {day(e.at)} · {clock(e.at)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : s.is === 'known' ? (
          <div className="historyEmpty">
            <small>No funding payments yet</small>
            <FundingRates />
          </div>
        ) : (
          <State of={s} />
        )}
      </Buffered>
    </div>
  );
}
/** The watchlist, then the busiest markets: as many as such a list has room for on a large screen. */
function useShown() {
  const own = useFeed(usePlug().watchlist),
    busiest = useBusiest();
  return { own, ids: [...new Set([...(val(own) ?? []), ...busiest])].slice(0, 12) };
}
function FundingRates() {
  const { own, ids } = useShown();
  return (
    <Buffered of={own}>
      <table>
        <thead>
          <tr>
            <th>Market</th>
            <th>Rate</th>
            <th>Interval</th>
            <th>Next funding</th>
          </tr>
        </thead>
        <tbody>
          {ids.map((id) => (
            <Rate key={id} id={id} />
          ))}
        </tbody>
      </table>
    </Buffered>
  );
}
/** The last day of the watchlist and of the busiest markets, for whoever has no trades here yet. Their funding stands in its own list. */
function Today() {
  const { own, ids } = useShown(),
    days = val(useFeed(usePlug().lately ?? NOT_YET));
  return (
    <Buffered of={own}>
      <table>
        <thead>
          <tr>
            <th>Market</th>
            <th>24h low</th>
            <th>24h high</th>
            <th>24h volume</th>
            <th>Open interest</th>
          </tr>
        </thead>
        <tbody>
          {ids.map((id) => (
            <Day key={id} id={id} hours={days?.[id]} />
          ))}
        </tbody>
      </table>
    </Buffered>
  );
}
/** `hours`: its last day by the hour. The exchange tells low and high only for the market that is open. */
function Day({ id, hours }: { id: MarketId; hours: readonly Candle[] | undefined }) {
  const q = val(useQuote(id)),
    m = useMarket(id),
    last = hours && hours.length >= 24 ? hours.slice(-24) : null,
    end = (told: Dec | null, of: (all: readonly Candle[]) => number) => price(told ?? (last && m ? snapped(m, of(last)) : null), m);
  return q ? (
    <tr>
      <td>
        <MarketLink id={id} />
      </td>
      <td>{end(q.low24h, (all) => Math.min(...all.map((one) => one.l)))}</td>
      <td>{end(q.high24h, (all) => Math.max(...all.map((one) => one.h)))}</td>
      <td>{compact(q.volume24h)}</td>
      <td>{compact(q.openInterest)}</td>
    </tr>
  ) : null;
}
function Rate({ id }: { id: MarketId }) {
  const s = useQuote(id),
    f = val(s)?.funding;
  return f ? (
    <tr>
      <td>
        <MarketLink id={id} />
      </td>
      <td>{pct(f.rate, 4)}</td>
      <td>{f.everyHours}h</td>
      <td>{s.is === 'known' ? clock(f.next) : <State of={s} />}</td>
    </tr>
  ) : null;
}
/** `why`: these are of an account that somebody only looks at, and why it has none. */
function Fills({ why }: { why?: string }) {
  const looks = why !== undefined;
  // What a coin brought when it was sold there isn't told, and it is no entry.
  const made = ({ side, market, profit }: Fill) =>
    profit == null && !(looks && side === 'sell' && !market.endsWith('-PERP')) ? 'Entry' : cash(profit, true);
  return (
    <Table<Fill>
      source={usePlug().fills}
      empty={why ?? 'No fills yet'}
      cols={['Market', 'Side', 'Size', 'Price', 'Fee', 'Realised', 'Time']}
      row={(r) => (
        <tr key={r.id}>
          <td>
            <MarketLink id={r.market} />
          </td>
          <td className={r.side === 'buy' ? 'pos' : 'neg'}>{r.side === 'buy' ? '▲ Buy' : '▼ Sell'}</td>
          <td data-own>{units(r.size)}</td>
          <td>{price(r.price)}</td>
          <td>{r.fee === null ? cash(null) : booked(r.fee)}</td>
          <td className={tone(r.profit)}>{made(r)}</td>
          <td>
            {day(r.at)} · {clock(r.at)}
          </td>
        </tr>
      )}
    />
  );
}
/**
 * What became of the trades of its ten minutes. Three of the first who came had seen 1.42 BTC there and 0.87 on the desk, asked History for the rest and
 * read "No trade closed": nothing was, it had only become smaller.
 */
function SinceThen() {
  const now = val(useFeed(usePlug().positions)),
    held = useTheirs()?.held;
  if (!held || !now) return null;
  const far = (change: Dec | null): Dec => (change === null ? '2' : abs(change));
  const rows = held.each
    .map(({ of }) => {
      const left = now.find((one) => one.market === of.symbol),
        same = !left || left.side === of.side;
      return { of, left, same, change: same ? div(sub(left?.size ?? '0', of.size), of.size, 'half-up') : null };
    })
    // What changed most stands first, and what turned around before all of it.
    .sort((a, b) => cmp(far(b.change), far(a.change)));
  if (rows.every((one) => one.change !== null && isZero(one.change))) return null;
  return (
    <table>
      <thead>
        <tr>
          <th>Market</th>
          <th>Side</th>
          <th>{dateTime(held.startMs)}</th>
          <th>Now</th>
          <th>Change</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ of, left, same, change }) => (
          <tr key={of.symbol}>
            <td>
              <b title={called(of.symbol)}>{base(of.symbol)}</b>
            </td>
            <td>{of.side}</td>
            <td data-own>{units(of.size)}</td>
            <td data-own>{!left ? 'None' : same ? units(left.size) : `${units(left.size)} ${left.side}`}</td>
            <td>{change === null ? 'Turned' : isZero(change) ? 'Unchanged' : pct(change)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
const NOT_READ: Live<Before> = still({ is: 'loading' });
const utcDay = (at: number): string => dayDate(at, 'UTC');
/**
 * What a looked-at account did before. Of the one we lend it is only market, side, result and day: the exchange's public list of trades names both
 * sides of each, so anything exact would tell whose account it is.
 */
function BorrowedPast({ of, lent }: { of: Live<Before>; lent: boolean }) {
  const [tab, choose] = useState('Closed trades'),
    known = useFeed(of),
    before = val(known),
    // Of one answer always the same list, or the page would begin at its top with every price.
    closed = useMemo(() => still<Before['closed']>('value' in known ? { ...known, value: known.value.closed } : known), [known]);
  // Of a busy account only the newest are told, and its list is whole from the next full day on: a day after the ones that stand here.
  const cut = before?.closed.some((one) => one.at < (before.from ?? 0)),
    since =
      before?.from == null ? '' : cut ? ` the latest ${before.closed.length}` : ` since ${lent ? utcDay(before.from) : day(before.from)}`;
  return (
    <>
      <div className="historyNav">
        <Tabs items={['Closed trades', ...(lent ? [] : ['Fills'])]} value={tab} onChange={choose} kind="under" />
        {before && tab === 'Closed trades' ? (
          <small className="muted">
            After fees, before funding{since ? ` ·${since}` : null}
            {lent && before.closed.length ? ' · no entry or exit, they would tell whose account this is' : null}
          </small>
        ) : null}
      </div>
      {tab === 'Fills' ? (
        <Fills why={`No fills${since}`} />
      ) : (
        <Table
          source={closed}
          empty={`No trade closed${since}`}
          instead={<SinceThen />}
          cols={['Market', 'Side', 'Result', lent ? 'Day (UTC)' : 'Closed']}
          row={(r) => (
            <tr key={r.id}>
              {/* Five of the first who came pressed such a row for the trade and got the market of today. Where there is nothing more to see, nothing is to press. */}
              <td>{lent ? <b title={called(r.market)}>{base(r.market)}</b> : <MarketLink id={r.market} />}</td>
              <td>{r.side}</td>
              <td className={tone(r.result)}>{small(r.result) ? booked(r.result, true) : cash(r.result, true)}</td>
              <td>{lent ? utcDay(r.at) : `${day(r.at)} · ${clock(r.at)}`}</td>
            </tr>
          )}
        />
      )}
    </>
  );
}
export function Activity({ funding = false, orders = false }: { funding?: boolean; orders?: boolean }) {
  const p = usePlug(),
    play = usePlayed(),
    [tab, choose] = useState(orders && p.past ? 'Orders' : 'Fills');
  if (funding) return <Funding />;
  if (p.borrowed) return <BorrowedPast of={p.borrowed.before ?? NOT_READ} lent={p.borrowed.address === null} />;
  return (
    <>
      <div className="historyNav">
        <Tabs
          items={['Fills', ...(p.past ? ['Orders'] : []), ...(p.trades ? ['Closed trades'] : []), 'Activity']}
          value={tab}
          onChange={choose}
          kind="under"
        />
      </div>
      {tab === 'Orders' && p.past ? (
        <Table
          source={p.past}
          empty="No past orders"
          cols={['Market', 'Side', 'Type', 'Price', 'Filled', 'Size', 'Status', 'Time']}
          row={({ order: r, ended, words, at }) => (
            <tr key={r.id + at}>
              <td>
                <MarketLink id={r.market} />
              </td>
              <td>{r.side}</td>
              <td>{r.kind}</td>
              <td>{price(r.trigger ?? r.price)}</td>
              <td data-own>{typeof r.filled === 'string' ? units(r.filled) : 'Unknown'}</td>
              <td data-own>{units(r.size)}</td>
              <td title={words}>{ended}</td>
              <td>
                {day(at)} · {clock(at)}
              </td>
            </tr>
          )}
        />
      ) : tab === 'Closed trades' && p.trades ? (
        <Table
          source={p.trades}
          empty="No closed trades"
          cols={['Market', 'Side', 'Size', 'Entry', 'Exit', 'Said at stop', 'Was', 'Between them', 'Closed by', 'Time', '']}
          row={(r) => (
            <tr key={r.id}>
              <td>
                <button aria-label={'Play back ' + base(r.market) + ' ' + r.side} onClick={() => play(r)}>
                  <b>{base(r.market)}</b>
                </button>
              </td>
              <td>{r.side}</td>
              <td data-own>{units(r.size)}</td>
              <td>{price(r.entry)}</td>
              <td>{price(r.exit)}</td>
              <td>{r.said ? makes(r.said.amount) : r.said === null ? <span className="muted">No stop</span> : null}</td>
              <td className={tone(r.result)}>{cash(r.result, true)}</td>
              <td>
                <Why trade={r} />
              </td>
              <td>{r.ended}</td>
              <td>
                {day(r.closedAt)} · {clock(r.closedAt)}
              </td>
              <td>
                <Picture trade={r} short />
              </td>
            </tr>
          )}
        />
      ) : tab === 'Activity' ? (
        <Table
          source={p.events}
          empty="No activity"
          cols={['Activity', 'Amount', 'Status', 'Time']}
          row={(e) => {
            const shown = e.effect ?? e.amount;
            return (
              <tr key={e.id}>
                <td>{dollars(e.words)}</td>
                <td className={tone(shown)}>
                  {shown === null ? cash(null) : small(shown) ? booked(shown, true) : listed(e.what, shown, true)}
                </td>
                <td>{e.state}</td>
                <td>
                  {day(e.at)} · {clock(e.at)}
                </td>
              </tr>
            );
          }}
        />
      ) : (
        <Fills />
      )}
    </>
  );
}
