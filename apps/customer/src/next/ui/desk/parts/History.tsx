import { SpreadRows, useSpreads } from '../../columns/spread';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Candle, Dec, Fill, Live, MarketId, Trade } from '../../../plug';
import type { Before } from '../../../plug/copy';
import type { Measure } from '../../../plug/measured';
import type { Activity as Happened, Results } from '../../../plug/money';
import { NOT_YET, still } from '../../../base/known';
import { orderType } from '../../../base/distance';
import { age, show } from '../../../base/format';
import { counted, riskSaid } from '../../../base/results-said';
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
import { abs, cmp, isDec, isZero, neg } from '../../../base/dec';
import { dollars } from '../../../base/dollars';
import { dayDate } from '../../../base/shared';
import { riskedFor, tradeResults, type Closed } from '../../../base/trade-results';
import { noteOf } from '../../../base/use-note';
import { NOT_PUBLISHED, booked, listed } from '../../columns/cents-of.ts';
import { PENDING } from '../../columns/pending.ts';
import { keep } from '../../columns/paper.tsx';
import { Note } from '../after/Note';
import { PayMyself } from '../after/PayMyself';
import { Picture } from '../after/Picture';
import { usePlayed, Why } from '../after/SaidWas';
import { nothing } from '../after/memory';
import { snapped } from '../chart/snap';
import { pressRow } from '../look/walk';
import { useBusiest } from './busiest';
import { PickBar, Results as TradeResults, useGaps, usePick } from './Results';
import { useGuest } from './TakeOver';
import './history.css';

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
const fundingOf = (r: Results) => (r.pending && isZero(r.funding) ? 'pending' : formatFunding(r.funding));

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
  row: (x: T) => ReactNode;
  /** The list begins at its top again when this changes. Left out: with every new `source`. */
  fresh?: string;
  above?: ReactNode;
  omit?: (item: T) => boolean;
}
export function Table<T>({ source, cols, empty, row, fresh, above, omit }: TableOf<T>) {
  const live = useFeed(source),
    items = omit ? val(live)?.filter((item) => !omit(item)) : val(live),
    begins = fresh ?? source,
    [limit, extend] = useState(HISTORY_PAGE);
  useEffect(() => {
    extend(HISTORY_PAGE);
  }, [begins]);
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
      {above}
      <Buffered of={live}>
        {items?.length ? (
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
        ) : live.is === 'known' && empty ? (
          // One quiet line: the price ranges to pick a limit from stand in Open orders, on a wide screen right beside it.
          <div className="historyEmpty">
            <small>{empty}</small>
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
    guest = !!p.borrowed,
    // Activity knows which hour was taken and has no amount yet. This list has only what was paid.
    lately = useFeed<Happened | null>(useMemo(() => (guest ? nothing : (p.money?.activity({ what: 'funding' }) ?? nothing)), [p, guest])),
    owed = val(lately)?.lines.filter((l) => l.pending) ?? [],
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
        ) : items?.length || owed.length ? (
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
              {owed.map((l) => (
                <tr key={l.id} title={NOT_PUBLISHED}>
                  <td colSpan={2}>{l.words}</td>
                  <td className="muted">{PENDING}</td>
                  <td>
                    {day(l.at)} · {clock(l.at)}
                  </td>
                </tr>
              ))}
              {items?.slice(0, limit).map((e) => (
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
        ) : s.is === 'known' && val(lately) === undefined ? (
          // nobody knows yet whether an hour waits for its amount
          <State of={lately} />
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
function useShown(rows: number) {
  const own = useFeed(usePlug().watchlist),
    busiest = useBusiest();
  return { own, ids: [...new Set([...(val(own) ?? []), ...busiest])].slice(0, rows) };
}
function FundingRates({ rows = 12 }: { rows?: number }) {
  const { own, ids } = useShown(rows);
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
function Today({ rows = 12 }: { rows?: number }) {
  const { own, ids } = useShown(rows),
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
  // What a coin brought when it was sold there isn't told, and it is no entry.
  const made = ({ side, market, profit }: Fill) =>
    profit == null && (side === 'buy' || market.endsWith('-PERP')) ? 'Entry' : cash(profit, true);
  return (
    <Table<Fill>
      source={usePlug().fills}
      empty={why ?? 'No fills yet'}
      cols={['Market', 'Side', 'Size', 'Price', 'Fee', 'Realized PnL', 'Time']}
      row={(r) => (
        <tr key={r.id}>
          <td>
            <MarketLink id={r.market} />
          </td>
          <td className={r.side === 'buy' ? 'pos' : 'neg'}>
            {r.side === 'buy' ? '▲ Buy' : '▼ Sell'}
            {r.liquidation ? ' · Liquidation' : null}
          </td>
          <td data-own>{units(r.size)}</td>
          <td>{price(r.price)}</td>
          <td>{r.fee === null ? cash(null) : booked(r.fee)}</td>
          <td className={tone(r.profit)}>
            {r.liquidation || r.settlementAdjustment !== undefined ? (
              <>
                By price {made(r)}
                {r.settlementAdjustment !== undefined ? (
                  <span className={tone(r.settlementAdjustment)}> · Collateral adjustment {booked(r.settlementAdjustment, true)}</span>
                ) : null}
                <span className={tone(r.brings)}> · Net fill {booked(r.brings, true)}</span>
              </>
            ) : (
              made(r)
            )}
          </td>
          <td>
            {day(r.at)} · {clock(r.at)}
          </td>
        </tr>
      )}
    />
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
  const asClosed = useMemo(
    () =>
      still<readonly Closed[]>(
        'value' in known ? { ...known, value: known.value.closed.map((one) => ({ ...one, closedAt: one.at })) } : known,
      ),
    [known],
  );
  const since = before?.from == null ? '' : ` since ${lent ? utcDay(before.from) : day(before.from)}`;
  return (
    <>
      <div className="historyNav">
        <Tabs items={['Closed trades', 'Results', ...(lent ? [] : ['Fills'])]} value={tab} onChange={choose} kind="under" />
        {before && tab !== 'Fills' ? <small className="muted">After fees, before funding{since ? ` ·${since}` : null}</small> : null}
      </div>
      {tab === 'Fills' ? (
        <Fills why={`No fills${since}`} />
      ) : tab === 'Results' ? (
        <TradeResults of={asClosed} utcDays={lent} note={`After fees, before funding${since}`} />
      ) : (
        <Table
          source={closed}
          empty={`No trade closed${since}`}
          cols={['Market', 'Side', 'Result', lent ? 'Day (UTC)' : 'Closed']}
          row={(r) => (
            <tr key={r.id}>
              <td>
                <MarketLink id={r.market} />
              </td>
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
/** How far the price went from its entry while it was open. */
const Reach = ({ of }: { of: Measure | undefined }) => (
  <td title="Maximum adverse and favorable price moves from average entry">
    {of?.against && of.favour ? `${pct(of.against, 2, false)} / ${pct(of.favour, 2, false)}` : <span className="muted">–</span>}
  </td>
);
/** The trades that Results adds up, one by one. */
function ClosedTrades({ of }: { of: Live<readonly Trade[]> }) {
  const p = usePlug(),
    play = usePlayed(),
    known = useFeed(of),
    picked = usePick(val(known) ?? null),
    { all, shown, noted, measures, period, market, side, setup, only } = picked,
    gaps = useGaps(picked),
    [saved, tell] = useState(''),
    choice = [period, market, side, setup, only?.name].join(),
    source = useMemo(() => still<typeof shown>('value' in known ? { ...known, value: shown } : known), [known, shown]),
    total = useMemo(() => tradeResults(shown).total, [shown]),
    // Only some engines know what a stop had said it would cost: without one there is nothing to put in these columns.
    said = shown.some((one) => one.said !== undefined),
    risked = shown.some((one) => one.risk),
    reach = (one: Trade) => measures?.get(one.closingFillId ?? ''),
    reached = shown.some((one) => reach(one)?.against);
  useEffect(() => tell(''), [choice]);
  const save = () => {
    const trades = shown.map((one) => ({
      ...one,
      note: noteOf(noted, one)?.words ?? '',
      against: reach(one)?.against ?? null,
      favour: reach(one)?.favour ?? null,
    }));
    void keep(p.money!.file({ trades, gaps }), tell);
  };
  return (
    <>
      <PickBar of={picked}>
        {shown.length ? (
          <small className="muted">
            {counted(shown.length, 'trade')} <span className={tone(total)}>{cash(total, true)}</span>
          </small>
        ) : null}
        {shown.length && p.money ? (
          <button className="resultsSave" title="Save these trades as a file, with your setups and notes" onClick={save}>
            {saved || 'Save as a file'}
          </button>
        ) : null}
      </PickBar>
      <Table
        source={source}
        fresh={choice}
        above={all && gaps.length ? <p className="resultsNotes muted">{gaps.join(' · ')}</p> : null}
        empty=""
        cols={[
          'Market',
          'Side',
          'Size',
          'Entry',
          'Exit',
          ...(said ? ['Est. at SL', 'PnL', 'Difference'] : ['PnL']),
          ...(risked ? ['R'] : []),
          ...(reached ? ['MAE / MFE'] : []),
          'Held',
          'Closed by',
          'Closed',
          ...(p.notes ? ['Setup and note'] : []),
          '',
        ]}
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
            {said && <td>{r.said ? makes(r.said.amount) : r.said === null ? <span className="muted">No stop</span> : null}</td>}
            <td className={tone(r.result)}>{small(r.result) ? booked(r.result, true) : cash(r.result, true)}</td>
            {said && (
              <td>
                <Why trade={r} />
              </td>
            )}
            {risked && (
              <td
                className={tone(riskedFor(r))}
                title={r.risk ? `Initial risk at stop loss · ${cash(r.risk)}` : 'Initial stop loss missing or risk unknown'}
              >
                {riskSaid(riskedFor(r))}
              </td>
            )}
            {reached && <Reach of={reach(r)} />}
            <td>{age(r.openedAt, r.closedAt)}</td>
            <td>{r.ended === 'unknown' ? 'Unknown' : r.ended}</td>
            <td>
              {day(r.closedAt)} · {clock(r.closedAt)}
            </td>
            {p.notes && (
              <td>
                <Note of={r} />
              </td>
            )}
            <td>
              <PayMyself of={[r]} as="word" />
              <Picture trade={r} short />
            </td>
          </tr>
        )}
      />
    </>
  );
}
export function Activity({ funding = false, orders = false, rows = 12 }: { funding?: boolean; orders?: boolean; rows?: number }) {
  const p = usePlug(),
    { popup } = useShell(),
    [tab, choose] = useState(orders && p.past ? 'Orders' : 'Fills');
  const guest = useGuest();
  const spreads = useSpreads(p);
  const children = new Set(val(spreads)?.flatMap((row) => row.childIds));
  if (guest && !p.borrowed)
    return (
      <div className="scroll historyTable" onClick={pressRow}>
        {funding ? <FundingRates rows={rows} /> : <Today rows={rows} />}
      </div>
    );
  if (funding) return <Funding />;
  if (p.borrowed) return <BorrowedPast of={p.borrowed.before ?? NOT_READ} lent={p.borrowed.address === null} />;
  return (
    <>
      <div className="historyNav">
        <Tabs
          items={['Fills', ...(p.past ? ['Orders'] : []), ...(p.trades ? ['Closed trades', 'Results'] : []), 'Activity']}
          value={tab}
          onChange={choose}
          kind="under"
        />
        {p.real && (tab === 'Results' || tab === 'Closed trades') ? (
          <button className="resultsSave" title="View trading results for a public address" onClick={() => popup('real')}>
            View address history
          </button>
        ) : null}
      </div>
      {tab === 'Orders' && p.past ? (
        <Table
          source={p.past}
          above={<SpreadRows plug={p} history />}
          omit={({ order }) => children.has(order.id)}
          empty={children.size ? '' : 'No past orders'}
          cols={['Market', 'Side', 'Type', 'Price', 'Filled', 'Size', 'Status', 'Placed', 'Ended']}
          row={({ order: r, ended, words: original, why: words = original, at, endedAt }) => (
            <tr key={r.id + at} data-order-ref={r.venueId ?? r.id}>
              <td>
                <MarketLink id={r.market} />
              </td>
              <td>{r.side}</td>
              <td>{r.liquidation ? 'Liquidation' : orderType(r)}</td>
              <td>
                {r.trigger === null && r.price === null && r.kind === 'market' ? (
                  <span title="No limit price. See Fills for execution prices.">Market</span>
                ) : (
                  price(r.trigger ?? r.price)
                )}
              </td>
              <td data-own>{typeof r.filled === 'string' ? units(r.filled) : 'Unknown'}</td>
              <td data-own>{units(r.size)}</td>
              <td title={words || undefined}>
                {ended}
                {words && words.toLowerCase() !== ended.toLowerCase() ? <small className="muted"> · {words}</small> : null}
              </td>
              <td title={r.venueId ?? r.id}>
                {day(at)} · {clock(at)}
              </td>
              <td>{endedAt === undefined ? 'Unknown' : `${day(endedAt)} · ${clock(endedAt)}`}</td>
            </tr>
          )}
        />
      ) : tab === 'Closed trades' && p.trades ? (
        // Every trade the exchange still lists, and not only those of the last week.
        <ClosedTrades of={p.money?.trades ?? p.trades} />
      ) : tab === 'Results' && p.trades ? (
        <TradeResults of={p.money?.trades ?? p.trades} list={() => choose('Closed trades')} />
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
