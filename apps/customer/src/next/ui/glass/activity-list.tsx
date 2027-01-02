import { CashDay } from '../columns/cash-day-later.tsx';
import { Win } from '../rooms/payday/win.tsx';
/** What happened, line by line and day by day. A press opens a line where it stands, with everything that led to it. */
import {
  memo,
  startTransition,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type JSX,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { MADE_BY_TRADING, byForce, dayResult, fillPrice, isBesideCash, isUnderway } from '../../base/activity-amounts.ts';
import { isZero } from '../../base/dec.ts';
import type { Dec, Known, Trade } from '../../plug.ts';
import type { ActivityAsk, Day, Drawn, Line } from '../../plug/money.ts';
import { booked, listed, listedLine, madeIn, pendingNotice } from '../columns/cents-of.ts';
import { PENDING } from '../columns/pending.ts';
import { paidOn, rowsOf, type Gathered } from '../columns/happened.ts';
import { Face, Sign, day, hour, plain, useKnown, usePlug, when } from '../columns/kit.tsx';
import { cash, inCoin, many, tone } from '../columns/figure.ts';
import { SaveList } from '../columns/paper.tsx';
import { Rest } from '../columns/rest.tsx';
import { Why } from '../columns/state.tsx';
import { summed } from '../columns/state-move.tsx';
import { WHOLE_TRADE, lastOf, madeBy, onlyFee, partOf, starts, tellsWhole } from '../columns/trade-line.ts';
import { baseOf } from '../columns/trail.ts';
import { daySpan, keyDay, longDay, useRoom, type Kind } from './activity-look.ts';
import { Story } from './activity-story.tsx';
import { KIND, coinIn } from './money-lately.tsx';
import { Lens } from './parts.tsx';
import { Pane } from './pool.tsx';
import { useOn, useOnLayout } from '../columns/kept.ts';
import { withKept } from '../columns/with-kept.ts';

/** One line of the list: one thing that happened, or the funding of a day (of an hour, for who asks for funding alone). */
type Row = { key: string; at: number; line: Line; all?: undefined } | { key: string; at: number; all: readonly Line[]; line?: undefined };
const rowOf = ({ key, at, of }: Gathered): Row => (of.length === 1 ? { key, at, line: of[0]! } : { key, at, all: of });
const wordsOf = (l: Line): ReactNode => {
  const c = coinIn(l);
  if (c)
    return (
      <>
        {c.way === 'bought' ? 'Bought' : 'Sold'} {many(c.size.replace(/,/g, ''))} {c.asset}
        <small>at {c.at}</small>
      </>
    );
  const [w, more] = plain(l.words).split(/\s+· /);
  return (
    <>
      {w}
      {byForce(l)}
      {isUnderway(l) ? <small>on its way</small> : null}
      {more || l.more ? (
        <small>
          {more
            ? `for ${more}`
            : plain(l.more!).replace(/^([\d.,]+) at ([\d.]+)$/, (_, a: string, p: string) => `${many(a)} at ${fillPrice(p)}`)}
        </small>
      ) : null}
    </>
  );
};

const nearEnd = (el: HTMLElement): boolean => el.scrollHeight - el.scrollTop - el.clientHeight < 500;
const FIRST_FRAME_ROWS = 30;
/** Lines that stand ready past each edge of what is seen, and by how many at once that part moves on. */
const BEYOND = 30,
  STEP = 10;
/** The lines `from` up to `to` stand on the page. All others are only as much room as they take, a line `row` high and the name of a day `head`. */
interface Part {
  from: number;
  to: number;
  row: number;
  head: number;
}
/** How high it stands, in the page's own points. Before it is laid out it has no height, and what the style sheet gives it counts. */
const highOf = (el: Element | null, or: number): number => (el && parseFloat(getComputedStyle(el).height)) || or;
const Space = ({ high }: { high: number }): JSX.Element => <div aria-hidden style={{ height: high }} />;

export function List({
  days,
  trades,
  seen,
}: {
  days: ReadonlyMap<string, Day>;
  trades: readonly Trade[];
  /** The last whole reading, which stands here until this list answers. */ seen?: Known<Drawn>;
}): JSX.Element {
  const plug = usePlug(),
    { look, put } = useRoom(),
    // The letter stands first, and what fits it comes right after: a full account is looked through in two or three ms.
    text = useDeferredValue(look.text.trim()),
    box = useRef<HTMLDivElement>(null),
    [far, setFar] = useState(false),
    /** Whoever is about to type sees what can be asked. */
    [asks, setAsks] = useState(false);
  const ask = useMemo<ActivityAsk>(
      () => ({
        what: look.kind,
        ...(look.span ? { from: look.span.from, to: look.span.to - 1 } : {}),
        ...(look.market ? { market: look.market } : {}),
        ...(text ? { text } : {}),
      }),
      [look.kind, look.span, look.market, text],
    ),
    live = useMemo(() => plug.money?.activity(ask), [plug, ask]);
  // The live reading already carries the last good value during a refresh.
  const now = useKnown(live);
  const narrowed = !!(look.span || look.market || text || look.kind !== 'all'),
    /** Only the list with everything: what fits a question isn't known from the few lines that are kept. */
    kept = narrowed || !seen || !('value' in seen) ? undefined : seen,
    a = useMemo(() => withKept(now, kept?.value ?? null), [now, kept]),
    sums = a?.sums,
    /** What the picked days made is what the calendar says of them, to the cent. What fits a search comes to what its lines say. */
    made = useMemo(() => {
      if (sums?.missingFees) return null;
      if (text) {
        const sum = a?.comesTo ?? null;
        if (look.market || (look.kind !== 'all' && look.kind !== 'trades') || !a?.lines.length || a.more) return sum;
        const first = keyDay(a.lines[0]!.at);
        return first === keyDay(a.lines.at(-1)!.at) ? dayResult(sum, days.get(first)) : sum;
      }
      if (!look.span || look.market || look.kind !== 'all') return sums?.earned ?? null;
      const { from, to } = look.span;
      const selected = [...days.values()].filter((d) => d.at >= from && d.at < to);
      return selected.some((d) => d.missingFees) ? null : madeIn(selected).made;
    }, [look.span, look.market, look.kind, text, days, sums, a]);
  const rows = useMemo(() => rowsOf(a?.lines ?? [], look.kind === 'funding' ? 'hour' : 'day', a?.more).map(rowOf), [a, look.kind]),
    /** Lines that stand together count as one, so who sees all of them hears a number only when the last one is read. */
    count = a?.more ? (sums?.lines ?? null) : rows.length,
    byId = useMemo(() => new Map(trades.map((t) => [t.id, t])), [trades]);
  const groups = useMemo(() => {
    /** `first`: which line of the whole list its first one is. */
    const out: { key: string; first: number; rows: Row[] }[] = [];
    for (const [i, r] of rows.entries()) {
      const k = keyDay(r.at);
      if (out.at(-1)?.key === k) out.at(-1)!.rows.push(r);
      else out.push({ key: k, first: i, rows: [r] });
    }
    return out;
  }, [rows]);
  const last = useMemo(() => lastOf(a?.lines ?? [], byId), [a, byId]);
  const tradeOf = (l: Line): Trade | undefined => (l.trade ? byId.get(l.trade) : undefined),
    inPart = (l: Line): boolean => partOf(l, tradeOf(l), last.has(l.id));
  /** Above a single line a sum has the digits of that line: a fee under a dime keeps more than its cents, and so does money that moved. */
  const headed = (sum: Dec | null): string => {
    const only = text && rows.length === 1 && !a?.more ? rows[0]!.line : undefined;
    if (!only || !a?.comesTo) return cash(sum, true);
    if (only.what === 'trade' && onlyFee(only, tradeOf(only), inPart(only))) return booked(a.comesTo, true);
    return only.what === 'trade' || only.what === 'funding' ? cash(sum, true) : listed(only.what, a.comesTo, true);
  };
  const open =
    look.open === null
      ? null
      : ((rows.find((r) => r.key === look.open) ?? rows.find((r) => r.line && r.line.trade === look.open && !starts(r.line)))?.key ?? null);
  const loose = !look.span && !!(look.market || text),
    /** Each day begins with its name. */
    named = !loose && !(look.span && groups.length === 1);
  const [expanded, expand] = useState(false),
    [part, setPart] = useState<Part>({ from: 0, to: FIRST_FRAME_ROWS, row: 30, head: 32 }),
    /** The line the keyboard stands on. It stays on the page however far the list is rolled, or the keyboard would lose its place. */
    [held, hold] = useState<string | null>(null);
  const openAt = useMemo(() => (open === null ? -1 : rows.findIndex((r) => r.key === open)), [rows, open]),
    heldAt = useMemo(() => (held === null ? -1 : rows.findIndex((r) => r.key === held)), [rows, held]);
  /** Puts the lines on the page that are seen now, and some on both sides. */
  const follow = (): void => {
    const el = box.current;
    if (!el) return;
    const row = highOf(el.querySelector('.a-line:not(.open)'), part.row),
      head = highOf(el.querySelector('h3'), part.head),
      tall = openAt < 0 ? 0 : Math.max(0, highOf(el.querySelector('[data-unfolded]'), row) - row);
    const lineAt = (y: number): number => {
      let top = 0;
      for (const g of groups) {
        const here = openAt >= g.first && openAt < g.first + g.rows.length,
          high = (named ? head : 0) + g.rows.length * row + (here ? tall : 0);
        if (y < top + high) {
          let down = y - top - (named ? head : 0);
          const opens = (openAt - g.first) * row;
          if (here && down > opens) down = Math.max(opens, down - tall);
          return g.first + Math.min(g.rows.length - 1, Math.max(0, Math.floor(down / row)));
        }
        top += high;
      }
      return Math.max(0, rows.length - 1);
    };
    const first = lineAt(el.scrollTop),
      last = lineAt(el.scrollTop + el.clientHeight),
      from = Math.max(0, Math.floor((first - BEYOND) / STEP) * STEP),
      to = Math.ceil((last + 1 + BEYOND) / STEP) * STEP;
    if (from === part.from && to === part.to && row === part.row && head === part.head) return;
    const move = (): void => setPart({ from, to, row, head });
    // Rolled further than what stands ready: it comes with this picture, and nobody sees the empty room.
    if (expanded && (first < part.from || last >= Math.min(part.to, rows.length))) flushSync(move);
    else move();
  };
  const following = useEffectEvent(follow);
  useEffect(() => {
    if (expanded) return;
    const raf = requestAnimationFrame(() =>
      startTransition(() => {
        expand(true);
        following();
      }),
    );
    return () => cancelAnimationFrame(raf);
  }, [expanded]);
  useEffect(() => {
    if (!expanded) return;
    const sizes = new ResizeObserver(() => following());
    sizes.observe(box.current!);
    return () => sizes.disconnect();
  }, [expanded]);
  useOnLayout([rows, open, named], () => {
    if (expanded) follow();
  });
  // What stands open is brought into sight, and a new question begins at its first line.
  useEffect(() => {
    if (open)
      box.current
        ?.querySelector('[data-unfolded]')
        ?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [open]);
  useOn([ask], () => {
    if (!look.open) box.current?.scrollTo({ top: 0 });
  });
  const older = (): void => {
    if (far || !a?.more || !live) return;
    setFar(true);
    void live.older().finally(() => setFar(false));
  };
  // A list whose end is near reads on by itself, for as long as that brings more: a hundred payments of funding may be one line.
  // Only what answers this question counts, and only when it really asks: the next lines are here before the last reading is over.
  const had = useRef(0);
  useOn([ask], () => void (had.current = 0));
  useOn([rows, far, expanded], () => {
    const el = box.current,
      n = now?.lines.length ?? 0;
    if (!expanded || !el || far || n <= had.current || !nearEnd(el)) return;
    had.current = n;
    older();
  });
  const walk = (e: React.KeyboardEvent): void => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const on = (document.activeElement as HTMLElement | null)?.dataset.line,
      i = on === undefined ? -1 : rows.findIndex((r) => r.key === on),
      to = rows[i + (e.key === 'ArrowDown' ? 1 : -1)] ?? rows[0];
    if (i < 0 && !(e.target as HTMLElement).matches('input')) return;
    e.preventDefault();
    e.stopPropagation();
    if (!to) return;
    const line = (): HTMLElement | undefined =>
      [...box.current!.querySelectorAll<HTMLElement>('[data-line]')].find((l) => l.dataset.line === to.key);
    if (!line()) flushSync(() => hold(to.key));
    line()?.focus();
  };
  /** The lines of one day that stand on the page: those in sight, and the open one and the keyboard's wherever they are. */
  const standing = (first: number, many: number): number[] => {
    const end = first + many,
      from = Math.max(first, part.from),
      to = Math.min(end, part.to),
      out = [...new Set([openAt, heldAt])].filter((i) => i >= first && i < end && (i < part.from || i >= part.to));
    for (let i = from; i < to; i++) out.push(i);
    return out.sort((x, y) => x - y);
  };
  const { row: rowHigh, head: headHigh } = part;
  const daysOf = (): ReactNode[] => {
    const out: ReactNode[] = [];
    let room = 0;
    for (const g of groups) {
      const here = standing(g.first, g.rows.length);
      if (!here.length) {
        room += (named ? headHigh : 0) + g.rows.length * rowHigh;
        continue;
      }
      if (room) out.push(<Space key={`before ${g.key}`} high={room} />);
      room = 0;
      const d = days.get(g.key),
        showDay = d && !look.market && !text && (look.kind === 'all' || look.kind === 'trades'),
        lines: ReactNode[] = [];
      let next = g.first;
      for (const i of here) {
        const r = g.rows[i - g.first]!;
        if (i > next) lines.push(<Space key={`before ${r.key}`} high={(i - next) * rowHigh} />);
        next = i + 1;
        lines.push(
          <OneRow
            key={r.key}
            r={r}
            day={!d?.missingFees && g.rows.length === 1 && !look.market && (look.kind === 'all' || look.kind === 'trades') ? d : undefined}
            loose={loose}
            on={open === r.key}
            trade={r.line && tradeOf(r.line)}
            part={!!r.line && inPart(r.line)}
          />,
        );
      }
      const after = g.first + g.rows.length - next;
      out.push(
        <section key={g.key}>
          {named ? (
            <h3>
              <button type="button" tabIndex={-1} onClick={() => put({ span: daySpan(g.rows[0]!.at), open: null })}>
                {longDay(g.rows[0]!.at)}
              </button>
              {showDay && d.missingFees ? (
                <span>Fee unknown</span>
              ) : showDay && (d.pending || Number(d.booked)) ? (
                <span>
                  {d.pending ? <small>{pendingNotice(d.pending)}</small> : null}
                  {isBesideCash(g.rows.flatMap(({ line }) => line ?? [])) ? <small>{MADE_BY_TRADING}</small> : null}
                  {Number(d.booked) ? <b className={tone(d.cents)}>{cash(d.cents, true)}</b> : null}
                </span>
              ) : null}
            </h3>
          ) : null}
          {lines}
          {after ? <Space key="after" high={after * rowHigh} /> : null}
        </section>,
      );
    }
    if (room) out.push(<Space key="after" high={room} />);
    return out;
  };
  const title =
      look.span?.name ??
      (look.market
        ? `Everything with ${baseOf(plug, look.market)}`
        : text
          ? 'What fits'
          : {
              all: 'All activity',
              trades: 'Every trade',
              money: 'Money in, out and between',
              funding: 'Funding, hour by hour',
            }[look.kind]),
    money = look.kind === 'money';
  return (
    <Pane className="a-list" edge={20} label="What happened">
      <div className="a-tools" onKeyDown={walk}>
        <label className="a-find">
          <Sign of="find" />
          <input
            value={look.text}
            placeholder={asks ? 'A coin, “>100”, “12 dec”' : 'Filter activity'}
            aria-label="Filter activity"
            onFocus={() => setAsks(true)}
            onBlur={() => setAsks(false)}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => put({ text: e.target.value, open: null })}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && look.text) {
                e.preventDefault();
                e.stopPropagation();
                put({ text: '' });
              }
            }}
          />
          {look.text ? (
            <button type="button" aria-label="Clear" onClick={() => put({ text: '' })}>
              <Sign of="shut" />
            </button>
          ) : null}
        </label>
        <Lens<Kind>
          of={[
            ['all', 'All'],
            ['trades', 'Trades'],
            ['money', 'Money'],
            ['funding', 'Funding'],
          ]}
          on={look.kind}
          set={(kind) => put({ kind, open: null })}
          label="What kind"
        />
      </div>
      <header className="a-head">
        <h2>{title}</h2>
        {look.span && look.market ? (
          <button type="button" className="a-chip" onClick={() => put({ market: null })}>
            {baseOf(plug, look.market)}
            <Sign of="shut" />
          </button>
        ) : null}
        {look.span || look.market ? (
          <button type="button" className="a-chip" onClick={() => put({ span: null, market: null, open: null })}>
            Show all
            <Sign of="shut" />
          </button>
        ) : null}
        <span>
          {a ? (
            <>
              {count === null || (!count && a.coming?.length) || (a.more && look.kind === 'all')
                ? ''
                : count === 1
                  ? 'one line'
                  : `${count} lines`}
              {!named && sums?.pending ? <i>{pendingNotice(sums.pending)}</i> : null}
              {!sums ? null : money ? (
                <>
                  {Number(sums.in) ? <b className="up">{cash(sums.in, true)}</b> : null}
                  {Number(sums.out) ? <b>{cash(sums.out, true)}</b> : null}
                </>
              ) : (look.span || (text && !look.market)) && Number(made) ? (
                <>
                  {!text && look.kind === 'all' && isBesideCash(rows.flatMap(({ line }) => line ?? [])) ? <i>{MADE_BY_TRADING}</i> : null}
                  {/* money that went out is no loss */}
                  <b className={text && Number(made) < 0 && !Number(sums.closed) && !Number(sums.funding) ? undefined : tone(made)}>
                    {headed(made)}
                  </b>
                </>
              ) : null}
            </>
          ) : null}
        </span>
      </header>
      {!look.span && !look.market && !look.text && (look.kind === 'all' || look.kind === 'money') ? (
        <>
          <CashDay />
          <Win />
        </>
      ) : null}
      <div
        className="list a-lines"
        ref={box}
        onKeyDown={walk}
        onFocus={(e) => {
          const line = e.target.closest('.a-line')?.querySelector<HTMLElement>('[data-line]')?.dataset.line;
          if (line !== undefined) hold(line);
        }}
        onScroll={(e) => {
          if (!expanded || e.target !== e.currentTarget) return;
          follow();
          if (nearEnd(e.currentTarget)) older();
        }}
      >
        {daysOf()}
        {a ? null : <Why what="What happened" of={[live]} />}
        {a && !rows.length && !a.coming?.length && (narrowed || !a.unconnected) ? (
          <p className="words a-none">
            {narrowed
              ? 'Nothing fits. Try fewer words, or “Show all”.'
              : 'Nothing has happened yet. What you trade, send and receive stands here, each line with what led to it.'}
          </p>
        ) : null}
        {a?.more ? (
          <button type="button" className="a-older" onClick={older}>
            {far ? 'Reading…' : 'Earlier'}
          </button>
        ) : a && rows.length ? (
          <>
            {look.span && rows.some((r) => r.line && tellsWhole(r.line, tradeOf(r.line), inPart(r.line))) ? (
              <p className="a-note">{WHOLE_TRADE}</p>
            ) : null}
            <SaveList ask={ask} className="a-older" />
          </>
        ) : null}
      </div>
      {live ? <Rest of={live} {...(kept ? { seen: kept } : {})} /> : null}
    </Pane>
  );
}
/** On what it was paid, and how often if that was more than once. */
function Funding({ of }: { of: readonly Line[] }): JSX.Element {
  const plug = usePlug(),
    { markets, times } = paidOn(of);
  return (
    <>
      {markets.length === 1 ? `${baseOf(plug, markets[0]!)} funding` : `Funding of ${markets.length} trades`}
      {times > 1 ? <small>{times} times</small> : null}
    </>
  );
}
const OneRow = memo(function OneRow({
  r,
  day: alone,
  on,
  trade,
  loose,
  part,
}: {
  r: Row;
  day: Day | undefined;
  on: boolean;
  /** One fill of several: it says what it did itself. */ part: boolean;
  /** No day stands above it, so the line says its own. */ loose: boolean;
  trade: Trade | undefined;
}): JSX.Element {
  const plug = usePlug(),
    { put, lamp } = useRoom(),
    l = r.line,
    b = l?.market ? baseOf(plug, l.market) : null,
    ends = trade && l && !part && !starts(l) ? trade : undefined,
    c = l ? coinIn(l) : null,
    paid = !!l && !c && onlyFee(l, trade, part);
  const shines = useRef(false);
  // A line that leaves the page as the list rolls on hears no more that the hand has left it.
  useEffect(
    () => () => {
      if (shines.current) lamp.light(null);
    },
    [lamp],
  );
  const lit = (now?: boolean): void => {
      if (!ends) return;
      shines.current = true;
      lamp.light({ key: ends.id, ids: new Set([ends.id]) }, now);
    },
    dim = (): void => {
      if (!ends) return;
      shines.current = false;
      lamp.light(null);
    },
    result = l ? madeBy(l, trade, part) : summed(r.all!),
    sum: Dec | null = !l || l.what === 'funding' || l.what === 'trade' ? dayResult(result, alone) : result;
  const dollars = l?.pending
      ? PENDING
      : c?.usd
        ? cash(c.usd)
        : !sum
          ? l
            ? ''
            : 'not known'
          : l
            ? listedLine(l, sum, l.what !== 'transfer')
            : cash(sum, true),
    figure = (l ? inCoin(l) : null) ?? dollars,
    // What hasn't arrived is neither won nor gone.
    colour =
      l?.pending || l?.state === 'on its way'
        ? 'dim'
        : c?.usd || (l && (l.what === 'transfer' || l.what === 'withdrawal'))
          ? ''
          : tone(l?.coin ?? sum);
  return (
    <div className={`a-line${on ? ' open' : ''}${l?.state === 'failed' ? ' failed' : ''}`} data-unfolded={on || undefined}>
      <button
        type="button"
        className="item"
        data-line={r.key}
        aria-expanded={on}
        onPointerEnter={() => lit()}
        onPointerLeave={dim}
        onFocus={() => lit(true)}
        onBlur={dim}
        onClick={() => put({ open: on ? null : r.key })}
      >
        {c ? (
          <Face of={c.asset} />
        ) : b ? (
          <Face of={b} share={l!.market!.includes(':')} />
        ) : (
          <Sign of={l && !l.pending ? (KIND[l.what] ?? 'line') : 'clock'} />
        )}
        <span className="name">{l ? wordsOf(l) : <Funding of={r.all!} />}</span>
        {paid ? (
          <span className="n dim fee">{l!.fee === null ? 'fee not known' : !isZero(l!.fee) ? `${booked(l!.fee)} fee` : ''}</span>
        ) : (
          <span className={`n ${colour}`}>{figure}</span>
        )}
        <span className="n far">{r.all && paidOn(r.all).times > 1 ? (loose ? day(r.at) : '') : loose ? when(r.at) : hour(r.at)}</span>
      </button>
      {on ? <Story of={l ? [l] : r.all!} trade={ends ?? (part ? trade : undefined)} /> : null}
    </div>
  );
});
