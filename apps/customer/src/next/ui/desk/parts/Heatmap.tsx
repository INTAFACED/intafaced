import { memo, useDeferredValue, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { MarketId, Position } from '../../../plug';
import { base, Buffered, called, clock, compact, Icon, pct, price, State, tone, useFeed, usePlug, val } from '../core';
import { Head, Tabs } from '../look';
import { walk } from '../look/walk';
import type { BoxProps } from '../parts';
import {
  breadthOf,
  depthOf,
  laidOut,
  lettersFor,
  liquid,
  roomFor,
  SECTIONS,
  seatsOf,
  sectionOf,
  volumeOf,
  wayOf,
  wide,
  type Seat,
  type Section,
  type Way,
} from './heatmap-sums';
import { BTC, HOUR, rowsOf, sinceOf, SPANS, type Row, type Span } from './scanner';
import { scannerFeed } from './scanner-feed';
import './heatmap.css';

const NAMES: Record<Section, string> = { crypto: 'Crypto', stock: 'Shares', index: 'Indices', macro: 'Macro' };
const BYS = ['move', 'btc'] as const;
type By = (typeof BYS)[number];
const WHICH = ['all', 'list', ...SECTIONS] as const;
type Which = (typeof WHICH)[number];
export interface HeatmapChosen {
  span?: Span;
  which?: Which;
  by?: By;
}
const oneOf = <T,>(all: readonly T[], v: unknown, first: T): T => (all.includes(v as T) ? (v as T) : first);
const STRIP = 25;
const nobody = () => null;
/** "+12.4%": a cell has no room for a second place where it says little. */
const short = (v: number): string => pct(v, Math.abs(v) >= 0.0995 ? 1 : 2);

interface CellProps {
  id: MarketId;
  x: number;
  y: number;
  w: number;
  h: number;
  way: Way | 'none';
  depth: number;
  move: string;
  mark: string;
  volume: string;
  says: string;
  active: boolean;
  first: boolean;
  held: Position['side'] | undefined;
  show(id: MarketId): void;
}
const Cell = memo(function Cell({ id, x, y, w, h, way, depth, move, mark, volume, says, active, first, held, show }: CellProps) {
  const name = base(id),
    size = lettersFor(wide(name) + (held ? 0.85 : 0), w, h);
  return (
    <button
      type="button"
      className="heatCell"
      data-goes={`coin ${id}`}
      data-market={id}
      data-way={way}
      data-depth={depth}
      data-beside={size.beside || undefined}
      aria-current={active || undefined}
      aria-label={says}
      title={says}
      tabIndex={first ? 0 : -1}
      style={{ insetInlineStart: x, top: y, width: w, height: h }}
      onClick={() => show(id)}
    >
      <b style={{ fontSize: size.name, transform: size.scale < 1 ? `scaleX(${size.scale})` : undefined }}>
        {name}
        {held && <i className={held === 'long' ? 'pos' : 'neg'}>{held === 'long' ? '▲' : '▼'}</i>}
      </b>
      {size.move > 0 && <span style={{ fontSize: size.move }}>{move}</span>}
      {size.more && (
        <small>
          {mark}
          {h >= 92 && <em>{volume}</em>}
        </small>
      )}
    </button>
  );
});

/** The whole market at one look: a cell for each busy future, as large as it trades and as deep as it moved. A press shows that market; nothing here trades. */
export function Heatmap(props: BoxProps<HeatmapChosen>) {
  if (usePlug().replayAt !== undefined)
    return (
      <section className="panel heatmap">
        <Head name="Heatmap" />
        <div className="pending">
          <span className="muted">A recorded hour holds only its own market.</span>
        </div>
      </section>
    );
  return <Now {...props} />;
}
function Now({ market, show, w, h, chosen: kept, choose }: BoxProps<HeatmapChosen>) {
  const p = usePlug(),
    feed = scannerFeed(p),
    look = useDeferredValue(useSyncExternalStore(feed.watch, feed.read, feed.read)),
    positions = val(useFeed(p.positions)),
    listed = useFeed(p.watchlist),
    list = val(listed);
  // A press shows at once. Whatever the layout then says, also when it takes a step back, stands.
  const [chosen, take] = useState(kept),
    [was, follow] = useState(kept);
  if (was !== kept) {
    follow(kept);
    take(kept);
  }
  const span = oneOf(SPANS, chosen?.span, 24),
    which = oneOf(WHICH, chosen?.which, 'all'),
    by = oneOf(BYS, chosen?.by, 'move');
  const change = (next: HeatmapChosen) => {
    const all = { span, which, by, ...next };
    take(all);
    choose(all);
  };

  const markets = val(look.markets),
    quotes = val(look.quotes),
    days = val(look.days),
    exactListings = which === 'list';
  const every = useMemo(
    () => (markets && quotes ? rowsOf({ exactListings, markets, quotes, days: days ?? {}, now: look.at, span, since: nobody }) : undefined),
    [markets, quotes, days, look.at, span, exactListings],
  );
  const valueOf = useMemo(() => (by === 'btc' ? (row: Row) => row.strength : (row: Row) => row.move), [by]);
  // Somebody's own list stands here however little it trades.
  const rows = useMemo(() => {
    if (!every) return undefined;
    if (which === 'list') {
      const mine = new Set(list);
      return every.filter((row) => mine.has(row.id)).sort((a, b) => volumeOf(b) - volumeOf(a));
    }
    return liquid(which === 'all' ? every : every.filter((row) => sectionOf(row.m.group) === which));
  }, [every, which, list]);

  const mapW = Math.max(0, w - 8),
    mapH = Math.max(0, h - STRIP - 4),
    most = roomFor(mapW, mapH),
    byId = useMemo(() => new Map(rows?.map((row) => [row.id, row])), [rows]);

  // Places follow the volume once an hour and never under a hand: a cell that slides away takes the press that was meant for it.
  const [over, hold] = useState(false),
    [plan, seat] = useState<{ of: string; hour: number; total: number; seats: Seat[] }>({
      of: '',
      hour: 0,
      total: 0,
      seats: [],
    });
  const of = `${which} ${most} ${which === 'list' ? list?.join() : ''}`,
    hour = Math.floor(look.at / HOUR),
    total = rows?.length ?? 0,
    // Shares can get their prices after the coins: they don't wait for the next hour. One market that crosses the least volume does.
    others = plan.seats.length < Math.min(most, total) || Math.abs(total - plan.total) > Math.max(2, plan.total * 0.08);
  if (rows && (plan.of !== of || (!over && (plan.hour !== hour || others || plan.seats.some((one) => !byId.has(one.id))))))
    seat({ of, hour, total, seats: seatsOf(rows, most) });
  const laid = useMemo(() => laidOut(plan.seats, mapW, mapH, which === 'all'), [plan, mapW, mapH, which]);

  const breadth = useMemo(() => breadthOf(rows ?? [], valueOf), [rows, valueOf]),
    parts = useMemo(
      () =>
        new Map(
          SECTIONS.map((one) => [
            one,
            breadthOf(
              (rows ?? []).filter((row) => sectionOf(row.m.group) === one),
              valueOf,
            ),
          ]),
        ),
      [rows, valueOf],
    ),
    held = useMemo(() => new Map(positions?.map((one) => [one.market, one.side])), [positions]),
    groups = useMemo(() => new Set(every?.map((row) => sectionOf(row.m.group))), [every]);

  // The market in front can be another listing of the same asset than the busier one that stands here.
  const front = useMemo(() => {
    const m = markets?.find((one) => one.id === market);
    return every?.find((row) => row.id === market) ?? every?.find((row) => m && row.m.base === m.base && row.m.group === m.group);
  }, [every, markets, market]);
  const first = laid.cells.some((one) => one.id === front?.id) ? front?.id : laid.cells[0]?.id;

  const since = span === 24 ? 'in 24 hours' : `since ${clock(sinceOf(look.at, span))}`,
    against = by === 'btc' ? ' against bitcoin' : '',
    known = breadth.up + breadth.down + breadth.flat,
    whose =
      which === 'list'
        ? 'markets on your watchlist'
        : `${which === 'all' ? '' : NAMES[which].toLowerCase() + ' '}markets that traded $1M or more today`,
    status = look.quotes.is === 'known' ? look.markets : look.quotes;
  const mover = (row: Row | null, word: string): ReactNode =>
    row && (
      <button
        type="button"
        className="heatMover"
        title={`${word} of these ${known} markets ${since}${against}: ${called(row.id)}`}
        onClick={() => show(row.id)}
      >
        <span>{word}</span> <b>{base(row.id)}</b> <span className={tone(valueOf(row), 'percent')}>{short(valueOf(row)!)}</span>
      </button>
    );

  return (
    <section className="panel heatmap" data-old={look.quotes.is === 'old' || undefined}>
      <Head name="Heatmap">
        <span className="pick">
          <select aria-label="Which markets" value={which} onChange={(e) => change({ which: oneOf(WHICH, e.target.value, 'all') })}>
            <option value="all">All markets</option>
            <option value="list">Watchlist</option>
            {SECTIONS.filter((one) => groups.has(one) || which === one).map((one) => (
              <option key={one} value={one}>
                {NAMES[one]}
              </option>
            ))}
          </select>
          <Icon name="down" size={11} />
        </span>
        <i className="grow" />
        {look.quotes.is === 'old' && <State of={look.quotes} />}
        <button
          type="button"
          className="heatBy"
          aria-pressed={by === 'btc'}
          title="Colour each market by how it did against bitcoin"
          onClick={() => change({ by: by === 'btc' ? 'move' : 'btc' })}
        >
          vs BTC
        </button>
        <Tabs
          label="Change over"
          items={SPANS.map((one) => `${one}h`)}
          value={`${span}h`}
          onChange={(one) => change({ span: oneOf(SPANS, Number.parseInt(one, 10), span) })}
        />
      </Head>
      <Buffered of={status}>
        <div className="heatBreadth">
          {known ? (
            <>
              <span
                className="heatCount"
                title={`Of ${known} ${whose}, ${breadth.up} ${by === 'btc' ? 'did better than bitcoin' : 'went up'} ${since}, ${breadth.down} ${by === 'btc' ? 'did worse' : 'went down'} and ${breadth.flat} ${by === 'btc' ? 'went with it' : 'stayed flat'}.${breadth.unknown ? ` ${breadth.unknown} more aren’t known.` : ''}`}
              >
                <b className="pos">
                  {breadth.up} {by === 'btc' ? 'ahead' : 'up'}
                </b>
                <span className="heatBar" aria-hidden>
                  <i data-way="up" style={{ flexGrow: breadth.up }} />
                  <i data-way="flat" style={{ flexGrow: breadth.flat }} />
                  <i data-way="down" style={{ flexGrow: breadth.down }} />
                </span>
                <b className="neg">
                  {breadth.down} {by === 'btc' ? 'behind' : 'down'}
                </b>
              </span>
              {breadth.middle !== null && (
                <span title={`Half of these markets did better than this ${since}${against}, half did worse`}>
                  Median <b className={tone(breadth.middle, 'percent')}>{pct(breadth.middle)}</b>
                </span>
              )}
              {w >= 660 && breadth.share !== null && (
                <span
                  title={`How much of the 24-hour volume here is in markets that ${by === 'btc' ? 'did better than bitcoin' : 'went up'}`}
                >
                  <b>{Math.round(breadth.share * 100)}%</b> of volume {by === 'btc' ? 'ahead' : 'up'}
                </span>
              )}
            </>
          ) : (
            <span>{rows?.length ? (look.days.is === 'known' ? `No prices ${since} yet` : 'Hourly prices aren’t here yet') : null}</span>
          )}
          <i className="grow" />
          {known > 0 && span !== 24 && w >= 600 && (
            <span title="Counted from the full hour, the same moment for every market">{since}</span>
          )}
          {w >= 600 &&
            front &&
            !laid.cells.some((one) => one.id === front.id) &&
            valueOf(front) !== null &&
            !(by === 'btc' && front.id === BTC) && (
              <span title={`${called(front.id)}, the market you have open: ${since}${against}`}>
                <b>{base(front.id)}</b> <span className={tone(valueOf(front), 'percent')}>{short(valueOf(front)!)}</span>
              </span>
            )}
          {w >= 470 && mover(breadth.best, 'Best')}
          {w >= 470 && mover(breadth.worst, 'Worst')}
        </div>
        <div
          className="heatMap"
          role="group"
          aria-label={`Heatmap, change ${since}${against}`}
          style={{ width: mapW, height: mapH }}
          onKeyDown={(e) => walk(e, e.currentTarget)}
          onPointerEnter={(e) => e.pointerType !== 'touch' && hold(true)}
          onPointerLeave={() => hold(false)}
        >
          {laid.sections.map(({ section, at }) => {
            const middle = parts.get(section)?.middle ?? null;
            return (
              <button
                key={section}
                type="button"
                className="heatSection"
                tabIndex={-1}
                title={`Only ${NAMES[section].toLowerCase()}. The middle market there: ${middle === null ? 'unknown' : `${pct(middle)} ${since}${against}`}`}
                style={{ insetInlineStart: at.x, top: at.y, width: at.w }}
                onClick={() => change({ which: section })}
              >
                <b>{NAMES[section]}</b>
                {middle !== null && at.w >= 92 && <span className={tone(middle, 'percent')}>{pct(middle)}</span>}
              </button>
            );
          })}
          {laid.cells.map(({ id, at }) => {
            const row = byId.get(id);
            if (!row) return null;
            const v = valueOf(row),
              move = v === null ? '–' : short(v),
              mark = price(row.mark, row.m),
              volume = row.volume === null ? '' : compact(row.volume),
              mine = held.get(id);
            return (
              <Cell
                key={id}
                id={id}
                x={at.x}
                y={at.y}
                w={at.w}
                h={at.h}
                way={v === null ? 'none' : wayOf(v)}
                depth={v === null ? 0 : depthOf(v, span)}
                move={move}
                mark={mark}
                volume={volume}
                says={`${called(id)}${row.m.name ? ` · ${row.m.name}` : ''}: ${v === null ? `change ${since} unknown` : `${pct(v)} ${since}${against}`} · ${mark}${volume ? ` · ${volume} traded in 24 hours` : ''}${mine ? ` · You are ${mine}` : ''}`}
                active={id === front?.id}
                first={id === first}
                held={mine}
                show={show}
              />
            );
          })}
          {rows?.length === 0 && (
            <div className="pending">
              <span className="muted">
                {which === 'list' && !list ? (
                  <State of={listed} />
                ) : which === 'list' ? (
                  'No priced futures on your watchlist'
                ) : (
                  'No market here traded $1M today'
                )}
              </span>
            </div>
          )}
        </div>
      </Buffered>
    </section>
  );
}
