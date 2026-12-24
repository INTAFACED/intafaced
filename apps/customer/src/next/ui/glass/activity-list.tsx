/** What happened, line by line and day by day. A press opens a line where it stands, with everything that led to it. */
import { numberWords } from '../columns/locale.ts';
import { useDeferredValue, useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react';
import { isZero } from '../../base/dec.ts';
import type { Dec, Trade } from '../../plug.ts';
import type { Activity, ActivityAsk, Day, Line } from '../../plug/money.ts';
import { booked } from '../columns/cents.ts';
import { Face, Sign, cash, hour, inCoin, many, plain, tone, useKnown, usePlug, when } from '../columns/kit.tsx';
import { Why, summed } from '../columns/state.tsx';
import { lastOf, madeBy, onlyFee, partOf, starts } from '../columns/trade-line.ts';
import { baseOf } from '../columns/trail.ts';
import { daySpan, keyDay, longDay, useRoom, type Kind } from './activity-look.ts';
import { Story } from './activity-story.tsx';
import { KIND, coinIn } from './money-lately.tsx';
import { Lens } from './parts.tsx';
import { Pane } from './pool.tsx';
import { useOn } from '../columns/kept.ts';

/** One line of the list: one thing that happened, or the funding of one hour. */
type Row = { key: string; at: number; line: Line; all?: undefined } | { key: string; at: number; all: readonly Line[]; line?: undefined };
/** Funding that comes with the end of a trade belongs to that trade and stands in its story. */
function rowsOf(lines: readonly Line[], alone: boolean): Row[] {
  const out: Row[] = [],
    ends = lines.filter((l) => / closed/.test(l.words));
  let hourly: Line[] = [];
  const put = (): void => {
    if (hourly.length === 1) out.push({ key: hourly[0]!.id, at: hourly[0]!.at, line: hourly[0]! });
    else if (hourly.length) out.push({ key: `h${hourly[0]!.id}`, at: hourly[0]!.at, all: hourly });
    hourly = [];
  };
  for (const l of lines) {
    if (l.what === 'funding') {
      if (!alone && ends.some((e) => e.market === l.market && Math.abs(e.at - l.at) < 60_000)) continue;
      if (hourly.length && Math.floor(hourly[0]!.at / 3_600_000) !== Math.floor(l.at / 3_600_000)) put();
      hourly.push(l);
      continue;
    }
    put();
    out.push({ key: l.id, at: l.at, line: l });
  }
  put();
  return out;
}
const wordsOf = (l: Line): ReactNode => {
  const c = coinIn(l);
  if (c)
    return (
      <>
        {c.way === 'bought' ? 'Bought' : 'Sold'} {many(c.size.replace(/,/g, ''), 5)} {c.asset}
        <small>at {c.at}</small>
      </>
    );
  const [w, more] = plain(l.words).split(/\s+· /);
  return (
    <>
      {w}
      {more || l.more ? (
        <small>
          {more
            ? `for ${more}`
            : plain(l.more!).replace(
                /^([\d.,]+) at ([\d.]+)$/,
                (_, a: string, p: string) => `${many(a, 4)} at ${numberWords(Number(p), { maximumFractionDigits: 6 })}`,
              )}
        </small>
      ) : null}
    </>
  );
};

export function List({ days, trades }: { days: ReadonlyMap<string, Day>; trades: readonly Trade[] }): JSX.Element {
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
  const now = useKnown(live),
    was = useRef<Activity | null>(null);
  if (now) was.current = now;
  const a = now ?? was.current,
    sums = a?.sums,
    narrowed = !!(look.span || look.market || text || look.kind !== 'all');
  const rows = useMemo(() => rowsOf(a?.lines ?? [], look.kind === 'funding'), [a, look.kind]),
    byId = useMemo(() => new Map(trades.map((t) => [t.id, t])), [trades]);
  const groups = useMemo(() => {
    const out: { key: string; rows: Row[] }[] = [];
    for (const r of rows) {
      const k = keyDay(r.at);
      if (out.at(-1)?.key === k) out.at(-1)!.rows.push(r);
      else out.push({ key: k, rows: [r] });
    }
    return out;
  }, [rows]);
  const last = useMemo(() => lastOf(a?.lines ?? [], byId), [a, byId]);
  const open =
    look.open === null
      ? null
      : ((rows.find((r) => r.key === look.open) ?? rows.find((r) => r.line && r.line.trade === look.open && !starts(r.line)))?.key ?? null);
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
  // A list that doesn't fill its room reads on by itself, for as long as that brings more.
  const had = useRef(0);
  useOn([ask], () => void (had.current = 0));
  useOn([rows, far], () => {
    const el = box.current,
      n = a?.lines.length ?? 0;
    if (!el || n <= had.current || el.scrollHeight > el.clientHeight + 1) return;
    had.current = n;
    older();
  });
  const walk = (e: React.KeyboardEvent): void => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = [...box.current!.querySelectorAll<HTMLElement>('[data-line]')],
      i = all.indexOf(document.activeElement as HTMLElement),
      to = all[i + (e.key === 'ArrowDown' ? 1 : -1)];
    if (i < 0 && !(e.target as HTMLElement).matches('input')) return;
    e.preventDefault();
    e.stopPropagation();
    (to ?? all[0])?.focus();
  };
  const loose = !look.span && !!(look.market || text),
    title =
      look.span?.name ??
      (look.market
        ? `Everything with ${baseOf(plug, look.market)}`
        : text
          ? 'What fits'
          : {
              all: 'Everything that happened',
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
          {sums ? (
            <>
              {(a!.more ? sums.lines : rows.length) === 1 ? 'one line' : `${a!.more ? sums.lines : rows.length} lines`}
              {money ? (
                <>
                  {Number(sums.in) ? <b className="up">{cash(sums.in, true)}</b> : null}
                  {Number(sums.out) ? <b>{cash(sums.out, true)}</b> : null}
                </>
              ) : text && !look.span && !look.market && !Number(sums.closed) && !Number(sums.funding) && Number(sums.net) ? (
                // only money that came or went fits: what the lines come to together, and not what their fees took
                <b className={Number(sums.net) > 0 ? 'up' : undefined}>{cash(sums.net, true)}</b>
              ) : (look.span || (text && !look.market)) && Number(sums.earned) ? (
                <b className={tone(sums.earned)}>{cash(sums.earned, true)}</b>
              ) : null}
            </>
          ) : null}
        </span>
      </header>
      <div
        className="list a-lines"
        ref={box}
        onKeyDown={walk}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.scrollHeight - el.scrollTop - el.clientHeight < 500) older();
        }}
      >
        {a?.gaps.map((g) => (
          <p key={g} className="words warn">
            {g}
          </p>
        ))}
        {groups.map((g) => {
          const d = days.get(g.key);
          return (
            <section key={g.key}>
              {loose || (look.span && groups.length === 1) ? null : (
                <h3>
                  <button type="button" tabIndex={-1} onClick={() => put({ span: daySpan(g.rows[0]!.at), open: null })}>
                    {longDay(g.rows[0]!.at)}
                  </button>
                  {d && !look.market && !text && (look.kind === 'all' || look.kind === 'trades') && Number(d.booked) ? (
                    <span className={tone(d.booked)}>{cash(d.booked, true)}</span>
                  ) : null}
                </h3>
              )}
              {g.rows.map((r) => (
                <OneRow
                  key={r.key}
                  r={r}
                  loose={loose}
                  on={open === r.key}
                  trade={r.line?.trade ? byId.get(r.line.trade) : undefined}
                  part={!!r.line?.trade && partOf(r.line, byId.get(r.line.trade), last.has(r.line.id))}
                />
              ))}
            </section>
          );
        })}
        {a ? null : <Why what="What happened" of={[live]} />}
        {a && !rows.length ? (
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
            {look.span && rows.some((r) => r.line?.trade && byId.has(r.line.trade) && !starts(r.line)) ? (
              <p className="a-note">What a trade made counts everything it paid since its first day, also before this one.</p>
            ) : null}
            <Save ask={ask} n={rows.length} />
          </>
        ) : null}
      </div>
    </Pane>
  );
}
function OneRow({
  r,
  on,
  trade,
  loose,
  part,
}: {
  r: Row;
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
  const lit = (now?: boolean): void => {
      if (ends) lamp.light({ key: ends.id, ids: new Set([ends.id]) }, now);
    },
    dim = (): void => {
      if (ends) lamp.light(null);
    },
    sum: Dec | null = l ? madeBy(l, trade, part) : summed(r.all!);
  const dollars = c?.usd ? cash(c.usd) : !sum ? (l ? '' : 'not known') : l && l.what === 'transfer' ? cash(sum) : cash(sum, true),
    figure = (l ? inCoin(l) : null) ?? dollars,
    colour = c?.usd || (l && (l.what === 'transfer' || l.what === 'withdrawal')) ? '' : tone(l?.coin ?? sum);
  return (
    <div className={`a-line${on ? ' open' : ''}${l?.state === 'failed' ? ' failed' : ''}`} data-unfolded={on || undefined}>
      <button
        type="button"
        className="item"
        data-line=""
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
          <Sign of={l ? (KIND[l.what] ?? 'line') : 'clock'} />
        )}
        <span className="name">{l ? wordsOf(l) : <>Funding of {r.all!.length} trades</>}</span>
        {paid ? (
          <span className="n dim fee">{l!.fee === null ? 'fee not known' : !isZero(l!.fee) ? `${booked(l!.fee)} fee` : ''}</span>
        ) : (
          <span className={`n ${colour}`}>{l?.state === 'on its way' ? 'on its way' : figure}</span>
        )}
        <span className="n far">{loose ? when(r.at) : hour(r.at)}</span>
      </button>
      {on ? <Story of={l ? [l] : r.all!} trade={ends ?? (part ? trade : undefined)} /> : null}
    </div>
  );
}
/** The lines that stand here as a file, with all that wasn't read yet. */
function Save({ ask, n }: { ask: ActivityAsk; n: number }): JSX.Element {
  const plug = usePlug(),
    [said, tell] = useState('');
  const save = async (): Promise<void> => {
    const f = await plug.money!.file({ activity: ask }).catch(() => null);
    if (!f || 'refused' in f) {
      tell(f && 'refused' in f ? f.words : 'It didn’t work. Try again.');
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([f.text], { type: f.type }));
    a.download = f.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    tell('Saved');
  };
  useEffect(() => tell(''), [ask]);
  return (
    <button type="button" className="a-older" onClick={() => void save()}>
      {said || (n === 1 ? 'Save this line as a file' : `Save these ${n} lines as a file`)}
    </button>
  );
}
