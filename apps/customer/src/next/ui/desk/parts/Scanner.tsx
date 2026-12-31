import {
  memo,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from 'react';
import type { Market, MarketId, Position } from '../../../plug';
import { base, Buffered, called, clock, compact, Icon, pct, price, State, time, tone, useFeed, usePlug, val, type Numeric } from '../core';
import { Head, Tabs } from '../look';
import { pressRow, walk } from '../look/walk';
import type { BoxProps } from '../parts';
import {
  BTC,
  coversOf,
  heldTo,
  middleOf,
  moveOf,
  OUT,
  rowsOf,
  sinceOf,
  SPANS,
  stands,
  type Out,
  type Row,
  type Sort,
  type Span,
} from './scanner-rules';
import { scannerFeed } from './scanner-feed';
import { ScanMenu, type Tally } from './ScanMenu';
import {
  conditionWords,
  FLOOR_WORDS,
  FLOORS,
  GROUPS,
  HOW,
  sourceHours,
  matchOf,
  matching,
  scanPool,
  reasonsOf,
  reasonWords,
  settled,
  wantOf,
  type Condition,
  type Floor,
  type Metric,
  type ScannerChosen,
  type Which,
} from './scans';
import './scanner.css';

export type { ScannerChosen } from './scans';

/** `least`: the pixels it needs. `rank`: which columns go first when there is no room for all. */
const COLUMNS: readonly { id: Sort; least: number; rank: number }[] = [
  { id: 'market', least: 104, rank: 0 },
  { id: 'mark', least: 96, rank: 6 },
  { id: 'day', least: 82, rank: 5 },
  { id: 'strength', least: 88, rank: 1 },
  { id: 'turnover', least: 68, rank: 2 },
  { id: 'btc4h', least: 102, rank: 11 },
  { id: 'rsi', least: 80, rank: 12 },
  { id: 'interest', least: 96, rank: 3 },
  { id: 'funding', least: 100, rank: 4 },
  { id: 'volume', least: 78, rank: 7 },
  { id: 'open', least: 94, rank: 10 },
  { id: 'range', least: 84, rank: 8 },
  { id: 'out', least: 172, rank: 9 },
];
/** What a condition asks about comes before the rest, right behind the name. */
function columnsFor(w: number, asked: readonly Condition[]): readonly Sort[] {
  let room = w - 12;
  const in_ = new Set<Sort>(),
    rank = (one: (typeof COLUMNS)[number]): number => (one.rank && asked.some((x) => x.of === one.id) ? one.rank / 100 : one.rank);
  for (const one of [...COLUMNS].sort((a, b) => rank(a) - rank(b))) {
    if ((room -= one.least) < 0 && in_.size) break;
    in_.add(one.id);
  }
  return COLUMNS.filter((one) => in_.has(one.id)).map((one) => one.id);
}
const WORDS: Record<Out, string> = { strength: 'Strength', turnover: 'Volume', interest: 'Open interest', funding: 'Funding' };
const outWords = (row: Row): string =>
  OUT.filter((what) => stands(row, what))
    .map((what) => WORDS[what])
    .join(', ');
const times = (v: number): string => `${v >= 100 ? v.toFixed(0) : v.toFixed(1)}×`;

const PAGE = 40;
const None = ({ why }: { why: string }) => (
  <span className="none" title={why} role="img" aria-label={`Unknown. ${why}`}>
    –
  </span>
);
/** A change with its sign. `plain`: up is neither good nor bad, so it takes no colour. A figure among the most extreme also stands on a plate, which its title explains. */
function Change({ v, digits = 2, out, plain, title }: { v: Numeric; digits?: number; out?: boolean; plain?: boolean; title: string }) {
  return (
    <span className={(plain ? '' : tone(v, 'percent')) + (out ? ' far' : '')} title={(out ? 'Among the most extreme here. ' : '') + title}>
      {pct(v, digits)}
    </span>
  );
}
const way = (v: number): string => (v > 0.0005 ? '↑' : v < -0.0005 ? '↓' : '→');
const wayWords = (v: number): string => (v > 0.0005 ? 'up' : v < -0.0005 ? 'down' : 'flat');

interface Basis {
  span: Span;
  /** The full hour from which strength counts. */
  from: number;
  /** How much time the change of open interest covers in most markets. Null: it only just began. */
  covers: string | null;
}
function cellOf(row: Row, col: Sort, { span, from, covers }: Basis): ReactNode {
  const m = row.m,
    since = span === 24 ? 'in 24 hours' : `since ${clock(from)}`;
  switch (col) {
    case 'market':
      return null;
    case 'mark':
      return price(row.mark, m);
    case 'day':
      return row.day === null ? <None why="The change of 24 hours can’t be read." /> : <Change v={row.day} title="Change in 24 hours" />;
    case 'strength':
      return row.strength === null ? (
        <None why={`Its price ${span === 24 ? 'a day ago' : `at ${clock(from)}`} isn’t known.`} />
      ) : (
        <Change
          v={row.strength}
          out={stands(row, col)}
          title={`${pct(Math.abs(row.strength), 2, false)} ${row.strength < 0 ? 'behind' : 'ahead of'} bitcoin ${since}. It moved ${pct(row.move)} itself.`}
        />
      );
    case 'btc4h':
    case 'rsi':
      return row[col] === null ? <None why={HOW[col].missing} /> : <span title={sourceHours(row, col)}>{HOW[col].show(row)}</span>;
    case 'turnover':
      return row.turnover === null ? (
        <None why="Its trading by the hour isn’t known." />
      ) : (
        <span
          className={stands(row, col) ? 'far' : row.turnover < 1 ? 'low' : ''}
          title={`${stands(row, col) ? 'Among the most extreme here. ' : ''}${clock(row.turnoverHour!)} to ${clock(row.turnoverHour! + 36e5)} traded ${times(row.turnover)} the average of the ${row.turnoverOf} hours before`}
        >
          {times(row.turnover)}
        </span>
      );
    case 'interest':
      return row.interest === null || row.interestFrom === null ? (
        <None why="No earlier open interest of this market was noted yet." />
      ) : (
        <>
          {row.interestCovers !== covers && <small className="less">{row.interestCovers} </small>}
          <Change
            v={row.interest}
            plain
            out={stands(row, col)}
            title={`Contracts open since ${clock(row.interestFrom)}: ${pct(row.interest)}. ${row.interestPrice === null ? 'The price in that time isn’t known right now.' : `The price went ${wayWords(row.interestPrice)} in that time: ${pct(row.interestPrice)}.`}`}
          />
          {row.interestPrice === null ? (
            <i className="with" />
          ) : (
            <i
              className={'with ' + tone(row.interestPrice, 'percent')}
              role="img"
              aria-label={`Price ${wayWords(row.interestPrice)}`}
              title={`Price ${wayWords(row.interestPrice)} ${pct(row.interestPrice)} since ${clock(row.interestFrom)}`}
            >
              {way(row.interestPrice)}
            </i>
          )}
        </>
      );
    case 'funding':
      return row.funding === null ? (
        <None why="Its funding can’t be read." />
      ) : (
        <Change
          v={row.funding}
          digits={1}
          plain
          out={stands(row, col)}
          title={`${row.funding < 0 ? 'Shorts pay longs' : 'Longs pay shorts'} ${pct(row.rate, 4)} every ${row.every === 1 ? 'hour' : `${row.every} hours`}. A year at this rate, not compounded.`}
        />
      );
    case 'volume':
      return row.volume === null ? <None why="Its volume can’t be read." /> : compact(row.volume);
    case 'open':
      return row.open === null ? <None why="Its open interest can’t be read." /> : compact(row.open);
    case 'range': {
      if (row.range === null) return <None why="The low and the high of its day aren’t known." />;
      const at = `${Math.round(row.range * 100)}%`,
        says = `At ${at} of its 24h range, ${price(row.low, m)} to ${price(row.high, m)}`;
      return (
        <span className="rangeBar" role="img" aria-label={says} title={says}>
          <i style={{ insetInlineStart: at }} />
        </span>
      );
    }
    case 'out': {
      const words = outWords(row);
      return words ? (
        <span className="why" title={`Among the most extreme here: ${words}`}>
          {words}
        </span>
      ) : null;
    }
  }
}

interface LineProps {
  row: Row;
  cols: readonly Sort[];
  basis: Basis;
  active: boolean;
  held: Position['side'] | undefined;
  show: (id: MarketId) => void;
  when: readonly Condition[];
}
const same = (a: Row, b: Row): boolean => a === b || (Object.keys(a) as (keyof Row)[]).every((key) => Object.is(a[key], b[key]));
const Line = memo(
  function Line({ row, cols, basis, active, held, show, when }: LineProps) {
    // Under a hand a market that stopped matching keeps its place, and says so.
    const gone = when.length > 0 && matchOf(row, when) !== 'yes';
    return (
      <tr className={(active ? 'selected' : '') + (gone ? ' gone' : '')} data-market={row.id}>
        {cols.map((col) => (
          <td key={col} data-col={col}>
            {col === 'market' ? (
              <button
                data-goes={`coin ${row.id}`}
                aria-current={active || undefined}
                title={[called(row.id), row.m.name, held && `You are ${held}`, when.length > 0 && reasonWords(row, when, basis.span)]
                  .filter(Boolean)
                  .join(' · ')}
                onClick={(e) => {
                  // Also after a press elsewhere in the row the arrows go on from here.
                  e.currentTarget.focus({ preventScroll: true });
                  show(row.id);
                }}
              >
                <b>{base(row.id)}</b>
                {held && <small className={held === 'long' ? 'pos' : 'neg'}>{held === 'long' ? '▲' : '▼'}</small>}
                {gone && <small>out</small>}
              </button>
            ) : (
              cellOf(row, col, basis)
            )}
          </td>
        ))}
      </tr>
    );
  },
  (a, b) =>
    a.cols === b.cols &&
    a.active === b.active &&
    a.held === b.held &&
    a.show === b.show &&
    a.when === b.when &&
    a.basis.span === b.basis.span &&
    a.basis.from === b.basis.from &&
    a.basis.covers === b.basis.covers &&
    same(a.row, b.row),
);

/** Why the market one points at is in this scan, or why it isn't: the one on the desk while nobody points. */
function Why({
  row,
  of,
  when,
  span,
  tally,
  at,
}: {
  row: Row | undefined;
  of: string;
  when: readonly Condition[];
  span: Span;
  tally: Tally;
  at: number;
}) {
  const is = row && matchOf(row, when);
  return (
    <div className="whyLine">
      <p title={row && reasonWords(row, when, span)}>
        <b>{of}</b>
        {!row ? (
          <span>{'isn’t among the markets of this scan'}</span>
        ) : (
          <>
            <span>{is === 'yes' ? 'matches' : is === 'no' ? 'doesn’t match' : 'can’t be checked'}</span>
            {reasonsOf(row, when, span).map((one) => (
              <span key={one.of} title={one.source || undefined} data-meets={one.meets === null ? 'unknown' : one.meets ? 'yes' : 'no'}>
                <i role="img" aria-label={one.meets === null ? 'Unknown:' : one.meets ? 'Met:' : 'Not met:'}>
                  {one.meets === null ? '?' : one.meets ? '✓' : '✕'}
                </i>
                {one.name} <b>{one.is}</b>{' '}
                {one.of !== 'volumeChange' && (
                  <small role="img" aria-label={one.want}>
                    {one.sign}
                  </small>
                )}
              </span>
            ))}
          </>
        )}
      </p>
      <small title={`Checked at ${time(at)} with the prices of then`}>
        {tally.match} of {tally.of} match{tally.unknown > 0 && ` · ${tally.unknown} unknown`}
      </small>
    </div>
  );
}

/** Every future of the exchange, to sort by what is unusual about it. It follows no market and shows the pressed one in its link. */
export function Scanner(props: BoxProps<ScannerChosen>) {
  if (usePlug().replayAt !== undefined)
    return (
      <section className="panel scanner">
        <Head name="Scanner" />
        <div className="pending">
          <span className="muted">A recorded hour holds only its own market.</span>
        </div>
      </section>
    );
  const problem = settled(props.chosen).unsupported;
  if (problem)
    return (
      <section className="panel scanner">
        <Head name="Scanner" />
        <div className="nothing" role="status">
          {problem} <button onClick={() => props.choose({})}>Clear panel</button>
        </div>
      </section>
    );
  return <Now {...props} />;
}
function Now({ market, show, w, chosen: kept, choose }: BoxProps<ScannerChosen>) {
  const p = usePlug(),
    feed = scannerFeed(p),
    look = useDeferredValue(useSyncExternalStore(feed.watch, feed.read, feed.read)),
    positions = val(useFeed(p.positions)),
    list = val(useFeed(p.watchlist));
  // A press shows at once. Whatever the layout then says, also when it takes a step back, stands.
  const [chosen, take] = useState(kept),
    [was, follow] = useState(kept);
  if (was !== kept) {
    follow(kept);
    take(kept);
  }
  const set = useMemo(() => settled(chosen), [chosen]),
    scan = typeof chosen?.scan === 'string' ? chosen.scan : undefined;
  const put = (next: ScannerChosen) => {
    take(next);
    choose(next);
  };
  const change = (next: ScannerChosen) => put({ ...set, ...(scan ? { scan } : {}), ...next });
  const { span, sort, up, which, floor, when } = set;
  const cols = useMemo(() => columnsFor(w, when), [w, when]);

  const markets = val(look.markets),
    quotes = val(look.quotes),
    days = look.days.is === 'known' ? look.days.value : undefined;
  // Everything below stands on one look, and is worked out again only for the next one.
  const exactListings = which === 'held' || which === 'list';
  const every = useMemo(
    () =>
      markets && quotes
        ? rowsOf({
            exactListings,
            markets,
            quotes,
            days: days ?? {},
            rsis: look.rsis,
            now: look.at,
            span,
            since: feed.interest.since(look.at, span),
          })
        : undefined,
    [markets, quotes, days, look.rsis, look.at, span, feed, exactListings],
  );
  const held = useMemo(() => new Map(positions?.map((one) => [one.market, one.side])), [positions]);
  // The markets that are looked through. What stands out, stands out among them, however few of them a scan then leaves.
  const pool = useMemo(() => {
    if (!every) return undefined;
    const mine = which === 'list' ? new Set(list) : which === 'held' ? held : null;
    // Their own markets stand here however little they trade.
    return scanPool(every, { which, floor }, mine);
  }, [every, which, floor, list, held]);
  const rows = useMemo(() => pool && matching(pool, set), [pool, set]);
  const tally = useMemo<Tally | null>(() => {
    if (!pool || !rows) return null;
    const each: Partial<Record<Metric, number | null>> = {};
    for (const one of when) {
      const known = pool.map((row) => matchOf(row, [one])).filter((is) => is !== 'unknown');
      each[one.of] = known.length ? known.filter((is) => is === 'yes').length : null;
    }
    return { of: pool.length, match: rows.length, unknown: pool.filter((row) => matchOf(row, when) === 'unknown').length, each };
  }, [pool, rows, when]);

  // Under a hand, and while the arrows walk through them, the places stay: a row that slides away takes the press that was meant for it.
  const [over, hold] = useState(false),
    [keyed, holdKeys] = useState(false),
    places = useRef<{ of: string; ids: readonly MarketId[] }>({ of: '', ids: [] }),
    asked = JSON.stringify(set),
    holds = (over || keyed) && places.current.of === asked && !!places.current.ids.length;
  const lines = rows && (holds ? heldTo(rows, places.current.ids, pool) : rows);
  useEffect(() => {
    if (lines) places.current = { of: asked, ids: lines.map((row) => row.id) };
  }, [lines, asked]);
  const waits = holds && !!rows && !!lines && rows.some((row, i) => lines[i]?.id !== row.id);

  const [limit, extend] = useState(PAGE),
    scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    extend(PAGE);
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [asked]);

  const from = sinceOf(look.at, span),
    noted = feed.interest.from(look.at, span),
    covers = noted === null ? null : coversOf(look.at, noted, span),
    basis: Basis = { span, from, covers },
    btc = quotes ? moveOf(BTC, { quotes, days: days ?? {}, now: look.at, span }) : null,
    ahead = pool?.filter((row) => row.strength !== null && row.id !== BTC) ?? [],
    lead = ahead.filter((row) => row.strength! > 0).length,
    usual = useMemo(() => middleOf(pool?.map((row) => row.turnover) ?? []), [pool]),
    groups = useMemo(() => new Set(every?.map((row) => row.m.group)), [every]);
  const since = span === 24 ? 'in 24 hours' : `since ${clock(from)}`;
  const HEADS: Record<Sort, readonly [string, string]> = {
    market: ['Market', 'By name'],
    mark: ['Mark', 'Mark price'],
    day: ['24h', 'Change in 24 hours'],
    strength: [`vs BTC ${span}h`, `How far each market went against bitcoin ${since}`],
    btc4h: ['BTC · 4h close', 'Relative return vs BTC over the last four complete hours'],
    rsi: ['RSI 14 · 1h', 'RSI of the hour that closed last, the same number as on the hourly chart'],
    turnover: [
      'Vol 1h',
      `The last full hour against the average hour of the day before it${usual === null ? '' : `. The middle market here is at ${times(usual)}`}`,
    ],
    interest: [
      covers === null ? 'OI change' : `OI ${covers}`,
      noted === null
        ? p.interestSince?.read().is === 'loading'
          ? 'Change of the contracts open. It is being read'
          : 'Change of the contracts open. It is measured from now on, and shows after a minute'
        : `Change of the contracts open since ${clock(noted)}, as noted ${feed.interest.isTold(look.at, span) ? 'every five minutes, also while no desk is open' : 'while this desk was open'}. The arrow is the price in that time`,
    ],
    funding: ['Funding/yr', 'The funding rate of now, times a year. Above zero longs pay shorts'],
    volume: ['24h volume', 'Traded in 24 hours, in dollars'],
    range: ['24h range', 'Where the price stands between the low and the high of 24 hours'],
    out: ['Stands out', 'What is among the most extreme 5% of the markets shown here'],
    open: ['Open interest', 'Value of all open contracts of now, in dollars'],
  };
  // The market the pointer or the keyboard is on, else the one on the desk.
  const [pointed, point] = useState<MarketId | null>(null),
    why = when.length > 0 && tally ? (pointed ?? market) : null,
    pointAt = (target: EventTarget) => {
      if (when.length) point((target as Element).closest<HTMLElement>('tbody tr')?.dataset['market'] ?? null);
    };
  const status = look.quotes.is === 'known' ? look.markets : look.quotes;

  return (
    <section className="panel scanner">
      <Head name="Scanner">
        <span className="pick">
          <select aria-label="Which markets" value={which} onChange={(e) => change({ which: e.target.value as Which })}>
            <option value="all">All</option>
            <option value="list">Watchlist</option>
            {(held.size > 0 || which === 'held') && <option value="held">Your positions</option>}
            {(Object.keys(GROUPS) as Market['group'][])
              .filter((one) => groups.has(one) || which === one)
              .map((one) => (
                <option key={one} value={one}>
                  {GROUPS[one]}
                </option>
              ))}
          </select>
          <Icon name="down" size={11} />
        </span>
        {which !== 'list' && which !== 'held' && (w >= 620 || (!scan && !when.length)) && (
          <span className="pick">
            <select
              aria-label="Least volume in 24 hours"
              title="Least volume in 24 hours"
              value={floor}
              onChange={(e) => change({ floor: Number(e.target.value) as Floor })}
            >
              {FLOORS.map((one, i) => (
                <option key={one} value={one}>
                  {FLOOR_WORDS[i]}
                </option>
              ))}
            </select>
            <Icon name="down" size={11} />
          </span>
        )}
        <ScanMenu set={set} scan={scan} tally={tally} narrow={w < 620} take={put} />
        <i className="grow" />
        {look.quotes.is === 'old' && <State of={look.quotes} />}
        {w >= 620 && waits && (
          <small className="muted" title="The rows keep their places while you point at them">
            Order held
          </small>
        )}
        {w >= 620 && btc !== null && (
          <small className="muted" title={`Bitcoin ${since}, and how many of the markets here did better`}>
            BTC <span className={tone(btc, 'percent')}>{pct(btc)}</span> · {lead} of {ahead.length} ahead
          </small>
        )}
        <Tabs
          label="Compared over"
          items={SPANS.map((one) => `${one}h`)}
          value={`${span}h`}
          onChange={(one) => change({ span: SPANS.find((x) => `${x}h` === one) ?? span })}
        />
      </Head>
      <div
        className={'scroll' + (why ? ' asking' : '') + (w < 520 ? ' slim' : '')}
        ref={scroll}
        onClick={pressRow}
        onKeyDown={(e) => {
          holdKeys(true);
          walk(e, e.currentTarget);
        }}
        onPointerEnter={(e) => e.pointerType !== 'touch' && hold(true)}
        onPointerLeave={() => {
          hold(false);
          holdKeys(false);
          point(null);
        }}
        onPointerOver={(e) => pointAt(e.target)}
        onFocus={(e) => pointAt(e.target)}
        onBlur={(e) => {
          if (e.currentTarget.contains(e.relatedTarget)) return;
          holdKeys(false);
          point(null);
        }}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (lines && limit < lines.length && el.scrollTop + el.clientHeight >= el.scrollHeight - 240)
            extend((n) => Math.min(lines.length, n + PAGE));
        }}
      >
        <Buffered of={status}>
          <table aria-label="Market scanner" aria-rowcount={(lines?.length ?? 0) + 1}>
            <colgroup>
              {cols.map((col) => (
                <col key={col} style={{ width: COLUMNS.find((one) => one.id === col)!.least } as CSSProperties} />
              ))}
            </colgroup>
            <thead>
              <tr>
                {cols.map((col) => (
                  <th key={col} data-col={col} aria-sort={sort === col ? (up ? 'ascending' : 'descending') : undefined}>
                    <button
                      title={[HEADS[col][1], ...when.filter((x) => x.of === col).map((x) => `This scan asks ${wantOf(x)}`)].join('. ')}
                      className={(sort === col ? 'active' : '') + (when.some((x) => x.of === col) ? ' asked' : '')}
                      onClick={() => change(sort === col ? { up: !up } : { sort: col, up: col === 'market' })}
                    >
                      {HEADS[col][0]}
                      {sort === col && <span aria-hidden>{up ? '↑' : '↓'}</span>}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {lines?.slice(0, limit).map((row) => (
                <Line
                  key={row.id}
                  row={row}
                  cols={cols}
                  basis={basis}
                  active={row.id === market}
                  held={held.get(row.id)}
                  show={show}
                  when={when}
                />
              ))}
            </tbody>
          </table>
          {lines?.length === 0 && (
            <div className="nothing">
              {tally && tally.of > 0 && when.length ? (
                <div className="noMatch">
                  {tally.unknown > 0
                    ? `Nothing matches so far. ${tally.unknown} can’t be checked yet`
                    : `None of ${tally.of} markets matches ${when.length === 1 ? 'this' : `all ${when.length}`} now`}
                  <small>{when.map((one) => `${conditionWords(one, span)}: ${tally.each[one.of] ?? 'not known yet'}`).join(' · ')}</small>
                </div>
              ) : which === 'list' ? (
                'No priced futures from your watchlist'
              ) : which === 'held' ? (
                positions?.length === 0 ? (
                  'No open positions'
                ) : (
                  'No prices for positions yet'
                )
              ) : floor ? (
                <button onClick={() => change({ floor: 0 })}>
                  No market here traded {FLOOR_WORDS[FLOORS.indexOf(floor)]} today. Show all
                </button>
              ) : (
                'No open futures here'
              )}
            </div>
          )}
        </Buffered>
      </div>
      {why && tally && <Why row={pool?.find((row) => row.id === why)} of={base(why)} when={when} span={span} tally={tally} at={look.at} />}
    </section>
  );
}
