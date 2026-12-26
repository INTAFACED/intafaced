/** What the shown weeks made: the one figure with its way there, what it came from, and the best and the worst of it. */
import { useMemo, useState, type CSSProperties, type JSX, type ReactNode } from 'react';
import type { Dec, Plug, Trade } from '../../plug.ts';
import { largestFirst } from '../../base/all-of-it.ts';
import { add, isZero, sign } from '../../base/dec.ts';
import { closedParts, noneEnded } from '../../base/ended.ts';
import type { Day } from '../../plug/money.ts';
import { madeIn, partsIn, withRest } from '../columns/cents.ts';
import { AsksTrading, useAsksTrading } from '../columns/asks-trading.tsx';
import { Face, Sign, cash, day, everyTrade, tone, useKnown, usePlug, useSize } from '../columns/kit.tsx';
import { Why, useGap } from '../columns/state.tsx';
import { baseOf } from '../columns/trail.ts';
import { Few, said } from './activity-days.tsx';
import { ENDED, daySpan, keyDay, longDay, together, useLamp, useRoom } from './activity-look.ts';
import { Lens, Title } from './parts.tsx';
import { Pane } from './pool.tsx';

/** The sum on its way through the days. The line runs level where nothing was booked, and the hand reads it day by day. */
function Course({ days, trades }: { days: readonly Day[]; trades: ReadonlyMap<string, readonly Trade[]> }): JSX.Element {
  const { look, put, lamp } = useRoom(),
    [box, { w, h }] = useSize<HTMLDivElement>(),
    [at, stand] = useState<number | null>(null),
    start = days[0] ? Number(days[0].soFar) - Number(days[0].booked) : 0,
    vs = [0, ...days.map((d) => Number(d.soFar) - start)];
  const lo = Math.min(...vs),
    hi = Math.max(...vs),
    X = (i: number): number => 3 + (i / Math.max(1, vs.length - 1)) * (w - 6),
    Y = (v: number): number => 8 + (1 - (v - lo) / (hi - lo || 1)) * (h - 16),
    zero = Math.max(0, Y(0));
  const d = vs.map((v, i) => (i ? `H${X(i).toFixed(1)}V${Y(v).toFixed(1)}` : `M${X(0)} ${Y(v).toFixed(1)}`)).join(''),
    picked = days.findIndex((x) => x.at === look.span?.from && look.span.to - look.span.from < 100_000_000),
    pointed = days.findIndex((x) => x.at === at),
    i = pointed >= 0 ? pointed : picked >= 0 ? picked : null,
    on = i === null ? null : days[i]!;
  const find = (e: { clientX: number; currentTarget: Element }): number => {
    const { left, width } = e.currentTarget.getBoundingClientRect(),
      n = Math.ceil(((e.clientX - left - 3) / Math.max(1, width - 6)) * days.length) - 1;
    return Math.max(0, Math.min(days.length - 1, n));
  };
  // The name of the day goes to the corner beside its mark where the line leaves it room.
  const tip = (): CSSProperties => {
    const x = X(i! + 1),
      wide = 190;
    let best: CSSProperties = {},
      least = Infinity;
    for (const right of x > w * 0.5 ? [false, true] : [true, false])
      for (const top of [true, false]) {
        const a = right ? x + 10 : x - 10 - wide,
          z = a + wide;
        if (a < 0 || z > w) continue;
        const ys = vs.filter((_, n) => X(n + 1) > a - 4 && X(n) < z + 4).map(Y),
          hits = ys.filter((y) => (top ? y < 20 : y > h - 18)).length;
        if (hits < least) {
          least = hits;
          best = { ...(right ? { left: x + 10 } : { right: w - x + 10 }), ...(top ? { top: -2 } : { bottom: -2 }) };
        }
      }
    return best;
  };
  const rest = (n: number, now?: boolean): void => {
      const day = days[n]!.at;
      stand(day);
      lamp.light({ key: 'day', ids: new Set((trades.get(keyDay(day)) ?? []).map((t) => t.id)) }, now);
    },
    told = on ?? days.at(-1);
  // The keyboard walks it day by day, and Enter does what a press does.
  const keys = (e: React.KeyboardEvent): void => {
    const last = days.length - 1,
      from = i ?? last,
      to = {
        ArrowLeft: from - 1,
        ArrowDown: from - 1,
        ArrowRight: from + 1,
        ArrowUp: from + 1,
        PageDown: from - 7,
        PageUp: from + 7,
        Home: 0,
        End: last,
      }[e.key];
    if (to !== undefined) rest(Math.max(0, Math.min(last, to)), true);
    else if (e.key === 'Enter' || e.key === ' ') put({ span: daySpan(days[from]!.at), open: null });
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div
      className="a-course"
      ref={box}
      role="slider"
      tabIndex={0}
      aria-label="Day by day. Enter shows what happened on it"
      aria-valuemin={1}
      aria-valuemax={days.length}
      aria-valuenow={(i ?? days.length - 1) + 1}
      aria-valuetext={told ? `${longDay(told.at)}, ${cash(told.cents, true)}` : undefined}
      onKeyDown={keys}
      onFocus={(e) => {
        if (e.currentTarget.matches(':focus-visible')) rest(i ?? days.length - 1, true);
      }}
      onBlur={() => {
        stand(null);
        lamp.light(null);
      }}
      onPointerMove={(e) => {
        const n = find(e);
        if (n !== pointed) rest(n);
      }}
      onPointerLeave={() => {
        stand(null);
        lamp.light(null);
      }}
      onClick={(e) => put({ span: daySpan(days[find(e)]!.at), open: null })}
    >
      {w ? (
        <>
          <svg width={w} height={h} aria-hidden>
            <defs>
              <clipPath id="a-over">
                <rect width={w} height={zero} />
              </clipPath>
              <clipPath id="a-under">
                <rect y={zero} width={w} height={h} />
              </clipPath>
            </defs>
            <path className="z" d={`M0 ${zero}H${w}`} />
            {(['over', 'under'] as const).map((k) => (
              <g key={k} clipPath={`url(#a-${k})`} className={k === 'over' ? 'up' : 'down'}>
                <path className="f" d={`${d}V${zero}H${X(0)}Z`} />
              </g>
            ))}
            <path className="l" d={d} />
            {on ? (
              <>
                <path className="z at" d={`M${X(i! + 1)} 0V${h}`} />
                <circle cx={X(i! + 1)} cy={Y(vs[i! + 1]!)} r="3.5" />
              </>
            ) : null}
          </svg>
          {on ? (
            <span className="a-tip" style={tip()}>
              {longDay(on.at)}
              <b className={tone(on.cents)}>{cash(on.cents, true)}</b>
            </span>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
/** So many days with something booked make a line. Fewer are a corner that says nothing. */
const LINE = 4;
/** Before there is a line, the trades stand here that ended so far, the largest of them in the order they ended. `day`: all of them ended on it. `none`: said where none did. */
function Outcomes({ of, day: on, none }: { of: readonly Trade[]; day: number | null; none: string }): JSX.Element {
  const plug = usePlug(),
    { put } = useRoom(),
    [box, { w, h }] = useSize<HTMLDivElement>(),
    fits = Math.max(1, Math.floor(w / 78)),
    many = of.length > fits,
    shown = useMemo(
      () =>
        [...of]
          .sort((a, b) => Math.abs(Number(b.result)) - Math.abs(Number(a.result)))
          .slice(0, many ? fits - 1 : fits)
          .sort((a, b) => a.closedAt - b.closedAt),
      [of, fits, many],
    ),
    /** What the trades without a place here brought, so that all that stands here is all there was. */
    others = useMemo(() => together(of.filter((t) => !shown.includes(t))), [of, shown]),
    vs = shown.map((t) => Number(t.result)),
    won = Math.sqrt(Math.max(0, ...vs)),
    lost = Math.sqrt(Math.max(0, ...vs.map((v) => -v))),
    one = Math.min(132, w / (shown.length + (many ? 1 : 0) || 1));
  return (
    <div className="a-few done" ref={box} style={{ '--zero': `${((won / (won + lost || 1)) * 100).toFixed(1)}%` } as CSSProperties}>
      {w ? (
        <Few
          k={Math.min((h - 26) / 1.25 / (won + lost || 1), (one * 0.36) / (Math.max(won, lost) || 1)) ** 2}
          w={one}
          of={shown.map((t) => ({
            key: t.id,
            market: t.market,
            made: t.result,
            says: said(t, baseOf(plug, t.market)),
            press: () => put({ span: daySpan(t.closedAt), market: null, kind: 'all', text: '', open: t.id }),
          }))}
        />
      ) : null}
      {w && many ? (
        <button
          type="button"
          className="more"
          onClick={() => put({ span: on === null ? null : daySpan(on), market: null, kind: 'trades', text: '', open: null })}
        >
          <span>
            and {of.length - shown.length} more
            <b className={tone(others)}>{cash(others, true)}</b>
          </span>
        </button>
      ) : null}
      {of.length ? null : <p className="words">{none}</p>}
    </div>
  );
}
export function Lead({
  history = 'checking',
  read,
  days,
  trades,
  name,
  left,
}: {
  history?: 'checking' | 'some' | 'none';
  /** The days are here. */ read: boolean;
  days: readonly Day[];
  trades: ReadonlyMap<string, readonly Trade[]>;
  name: string;
  left: LeftOut;
}): JSX.Element {
  const plug = usePlug(),
    gap = useGap(plug.seen?.activity),
    sums = useMemo(() => (read ? madeIn(days) : null), [read, days]),
    [closed, funding, fees] = sums ? partsIn(sums) : [gap, gap, gap],
    busy = days.filter((d) => Number(d.booked)).length,
    ended = useMemo(() => [...trades.values()].flat(), [trades]),
    won = ended.filter((t) => sign(t.result) > 0).length,
    // figures of the last visit say so once, by the time in the headline's name, and not each by itself
    label = left.length ? ' counted' : '',
    parts = !!sums && closedParts(sums),
    [whole, cents] = (sums ? cash(sums.made, true) : gap).split('.');
  const fact = (n: string, v: ReactNode, more?: ReactNode): JSX.Element => (
    <div>
      <span>{n}</span>
      <b>{v}</b>
      {more}
    </div>
  );
  return (
    <Pane className="a-lead" label="What trading made">
      <div className="a-made">
        <h2>{name}</h2>
        <strong className={tone(sums?.made)}>
          {whole}
          {cents ? <i>{`.${cents}`}</i> : null}
        </strong>
      </div>
      {!days.length ? (
        <div className="a-course" aria-hidden />
      ) : busy >= LINE ? (
        <Course days={days} trades={trades} />
      ) : (
        <Outcomes
          of={ended}
          day={days.length === 1 ? days[0]!.at : null}
          none={
            history === 'checking' && !left.length
              ? 'Checking your trades…'
              : `${noneEnded({ parts, untold: !!left.length, when: history === 'none' ? 'yet' : 'in these weeks' })}.`
          }
        />
      )}
      <div className="a-facts">
        {fact(
          sums && !isZero(sums.sold) ? 'Closed and sold' : parts && !ended.length && !left.length ? 'Parts closed' : 'Trades closed',
          <span className={tone(sums?.closed)}>{closed}</span>,
        )}
        {fact('Funding', <span className={tone(sums?.funding)}>{funding}</span>)}
        {fact('Fees', <span className={tone(sums?.fees)}>{fees}</span>)}
        {fact(
          'Won',
          ended.length ? `${won} of ${ended.length}${label}` : '–',
          ended.length && !label ? (
            <i className="a-split">
              <i style={{ width: `${(won / ended.length) * 100}%` }} />
            </i>
          ) : undefined,
        )}
      </div>
    </Pane>
  );
}

/** Trades that ended in these weeks and that no figure of a single trade can hold, because the exchange no longer lists all of them. */
export type LeftOut = readonly { market: string; at: number }[];
/** Their coins, each once: "SKHY and BTC", "SKHY, BTC and 2 more". */
function coinsOf(plug: Plug, left: LeftOut): string {
  const all = [...new Set(left.map((one) => baseOf(plug, one.market)))],
    [shown, more] = all.length > 3 ? [all.slice(0, 2), all.length - 2] : [all, 0];
  const names = more ? [...shown, `${more} more`] : shown;
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '');
}

type By = 'coin' | 'end' | 'side';
interface Group {
  key: string;
  name: string;
  face: ReactNode;
  /** Empty for a coin that was bought and sold itself: that is no trade that was won or lost. */
  all: readonly Trade[];
  sum: Dec;
}
export function Sources({ trades, days, left }: { trades: readonly Trade[]; days: readonly Day[]; left: LeftOut }): JSX.Element {
  const plug = usePlug(),
    { look, put, lamp } = useRoom(),
    [by, turn] = useState<By>('coin'),
    [pin, hold] = useState<string | null>(null);
  const groups = useMemo<Group[]>(() => {
    const m = new Map<string, Trade[]>();
    for (const t of trades) {
      const k = by === 'coin' ? t.market : by === 'end' ? t.ended : t.side;
      m.set(k, [...(m.get(k) ?? []), t]);
    }
    // coins that were sold in these weeks, with the fees of buying and selling them, so that nothing large is missing from the list
    const sold = by === 'coin' ? [...new Set(days.flatMap((d) => (d.markets ?? []).flatMap((x) => (x.sold ? x.market : []))))] : [],
      brought = (market: string): Dec =>
        days.flatMap((d) => (d.markets ?? []).filter((x) => x.market === market)).reduce<Dec>((n, x) => add(n, x.booked), '0');
    const all = [...m, ...sold.map((key): [string, Trade[]] => [key, []])].map(([key, all]) => ({
      key,
      all,
      sum: all.length ? together(all) : brought(key),
      name:
        by === 'coin'
          ? baseOf(plug, key)
          : by === 'end'
            ? { target: 'Target reached', stop: 'Stopped', 'by hand': 'Ended by hand', liquidation: 'Liquidated', unknown: 'Not known' }[
                key
              ]!
            : key === 'long'
              ? 'Long'
              : 'Short',
      face:
        by === 'coin' ? (
          <Face of={baseOf(plug, key)} share={key.includes(':')} />
        ) : (
          <Sign
            of={
              by === 'end'
                ? { target: 'check', stop: 'shut', 'by hand': 'person', liquidation: 'warn', unknown: 'line' }[key]!
                : key === 'long'
                  ? 'chart'
                  : 'out'
            }
          />
        ),
    }));
    // the list goes on below the edge: what cost most stands as high as what brought most
    return largestFirst(all, (g) => g.sum);
  }, [trades, days, by, plug]);
  // what is still open and some fees belong to no line, and the headline counts them. Coins that were sold have a line only by coin
  const { lines, rest } = useMemo(() => {
    const sums = groups.map((g) => g.sum),
      exact = days.reduce<Dec>((n, d) => add(n, d.booked), '0');
    return days.length ? withRest(sums, madeIn(days).made, exact) : { lines: sums, rest: null };
  }, [groups, days]);
  const sales = by !== 'coin' && days.some((d) => d.markets?.some((x) => x.sold));
  const vs = groups.map((g) => Number(g.sum)),
    lo = Math.min(0, ...vs),
    hi = Math.max(0, ...vs),
    X = (v: number): number => ((v - lo) / (hi - lo || 1)) * 100,
    shines = useLamp((lit) => (groups.some((g) => g.key === lit?.key) ? lit!.key : null)),
    show = (g: Group | null, now?: boolean): void => lamp.light(g ? { key: g.key, ids: new Set(g.all.map((t) => t.id)) } : null, now);
  const press = (g: Group): void => {
      if (by === 'coin') {
        const on = look.market === g.key;
        put({ market: on ? null : g.key, open: null });
        hold(null);
      } else {
        const on = pin === g.key;
        hold(on ? null : g.key);
        show(on ? null : g);
      }
    },
    back = (): void => {
      const g = groups.find((x) => x.key === (by === 'coin' ? look.market : pin));
      show(g ?? null);
    };
  return (
    <Pane className="a-from" label="Where it came from">
      <header className="title">
        <h2>Made by</h2>
        <Lens<By>
          of={[
            ['coin', 'Coin'],
            ['side', 'Side'],
            ['end', 'Ending'],
          ]}
          on={by}
          set={(v) => {
            turn(v);
            hold(null);
            lamp.light(null);
          }}
          label="Where it came from"
        />
      </header>
      <div className="list" onPointerLeave={back}>
        {groups.map((g, i) => {
          const v = Number(g.sum),
            won = g.all.filter((t) => Number(t.result) > 0).length;
          return (
            <button
              key={g.key}
              type="button"
              className={`item a-src${shines === g.key ? ' on' : ''}`}
              aria-pressed={by === 'coin' ? look.market === g.key : pin === g.key}
              onPointerEnter={() => show(g)}
              onFocus={() => show(g, true)}
              onBlur={back}
              onClick={() => press(g)}
            >
              {g.face}
              <span className="name">
                {g.name}
                {/* the coin itself, beside the trades in it */}
                {g.all.length ? null : <small>sold</small>}
              </span>
              <i className="a-bar">
                <i style={{ left: `${X(0)}%` }} />
                <b
                  className={v >= 0 ? 'up' : 'down'}
                  style={{ left: `${Math.min(X(0), X(v))}%`, width: `${Math.max(0.8, Math.abs(X(v) - X(0)))}%` }}
                />
              </i>
              <span className="n won">
                {g.all.length ? (
                  <>
                    {won}
                    <small> of {g.all.length}</small>
                  </>
                ) : null}
              </span>
              <span className={`n fig ${tone(lines[i])}`}>{cash(lines[i]!, true)}</span>
            </button>
          );
        })}
        {groups.length && rest !== null ? (
          <div className="item a-src">
            <Sign of="line" />
            <span className="name" style={{ flex: 1 }}>
              {sales ? 'The rest: coins, open trades, fees' : 'The rest: open trades, fees'}
            </span>
            <span className={`n fig ${tone(rest)}`}>{cash(rest, true)}</span>
          </div>
        ) : null}
        {left.length ? (
          <p className="words">
            {`Without ${left.length > 1 ? `${left.length} trades of ` : ''}${coinsOf(plug, left)}: the exchange no longer lists all of ${left.length > 1 ? 'them' : 'it'}.`}
          </p>
        ) : groups.length ? null : (
          <None is="No trade ended in these weeks." />
        )}
      </div>
    </Pane>
  );
}
/** What nothing here means, once the trades were read. Why they weren't read, the calendar and the list say. */
function None({ is }: { is: string }): JSX.Element | null {
  const plug = usePlug(),
    of = plug.seen?.activity ?? everyTrade(plug);
  return useKnown<unknown>(of) ? <Why what="Your trades" of={[of]} none={is} /> : null;
}
export function Extremes({ trades, left }: { trades: readonly Trade[]; left: LeftOut }): JSX.Element {
  const [box, { h }] = useSize<HTMLDivElement>(),
    n = Math.max(1, Math.floor(h / 30)),
    all = useMemo(() => [...trades].sort((a, b) => Number(b.result) - Number(a.result)), [trades]),
    won = all.filter((t) => Number(t.result) > 0).slice(0, n),
    lost = all
      .filter((t) => Number(t.result) < 0)
      .reverse()
      .slice(0, n),
    top = Math.max(1, ...[won[0], lost[0]].map((t) => Math.abs(Number(t?.result ?? 0)))),
    // one of them could have been the best or the worst
    without = left.length ? `without ${left.length === 1 ? 'one trade' : `${left.length} trades`}` : null,
    asks = useAsksTrading();
  return (
    <>
      <Pane className="a-best" label="The best trades">
        <Title more={without}>The best</Title>
        <div className="a-rows" ref={box}>
          {won.map((t) => (
            <One key={t.id} t={t} top={top} />
          ))}
          {won.length ? null : <None is="None yet." />}
        </div>
      </Pane>
      <Pane className="a-worst" label="The worst trades">
        <Title more={without ?? (asks ? <AsksTrading /> : null)}>The worst</Title>
        <div className="a-rows">
          {lost.map((t) => (
            <One key={t.id} t={t} top={top} />
          ))}
          {lost.length ? null : <None is="None yet." />}
        </div>
      </Pane>
    </>
  );
}
/** A press shows its day in the calendar and opens it in the list. */
function One({ t, top }: { t: Trade; top: number }): JSX.Element {
  const plug = usePlug(),
    { look, put, lamp } = useRoom(),
    b = baseOf(plug, t.market),
    lit = (now?: boolean): void => lamp.light({ key: t.id, ids: new Set([t.id]) }, now),
    v = Number(t.result);
  return (
    <button
      type="button"
      className={`item a-one${look.open === t.id ? ' on' : ''}`}
      onPointerEnter={() => lit()}
      onPointerLeave={() => lamp.light(null)}
      onFocus={() => lit(true)}
      onBlur={() => lamp.light(null)}
      onClick={() => put({ span: daySpan(t.closedAt), market: null, kind: 'all', text: '', open: t.id })}
    >
      <i className={`a-wash ${v > 0 ? 'up' : 'down'}`} style={{ width: `${(Math.abs(v) / top) * 100}%` }} />
      <Face of={b} share={t.market.includes(':')} />
      <span className="name">
        {b} {t.side}
        <small>{ENDED[t.ended]}</small>
      </span>
      <span className={`n ${tone(t.result)}`}>{cash(t.result, true)}</span>
      <span className="n far">{day(t.closedAt)}</span>
    </button>
  );
}
