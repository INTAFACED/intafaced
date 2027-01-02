/** What the shown weeks made: the one figure with its way there, what it came from, and the best and the worst of it. */
import { useMemo, useState, type CSSProperties, type JSX, type ReactNode } from 'react';
import type { Dec, Plug, Trade } from '../../plug.ts';
import { largestFirst } from '../../base/all-of-it.ts';
import { counted, factorSaid } from '../../base/results-said.ts';
import { withChecks } from '../../base/trade-checks.ts';
import { withSetups } from '../../base/trade-notes.ts';
import { FEW, NO_SETUP, tickedOf, tradeResults } from '../../base/trade-results.ts';
import { useChecked } from '../../base/use-checked.ts';
import { useNoted } from '../../base/use-note.ts';
import { add, isZero } from '../../base/dec.ts';
import { BY_IDEAS, closedByIdeas, closedParts, noneEnded } from '../../base/ended.ts';
import type { Day } from '../../plug/money.ts';
import {
  booked,
  feeNotice,
  groupedCents,
  knownSubtotal,
  madeIn,
  missingFees,
  partsIn,
  pendingIn,
  pendingNotice,
  withRest,
} from '../columns/cents-of.ts';
import { AsksTrading, useAsksTrading } from '../columns/asks-trading.tsx';
import { Face, Sign, day, everyTrade, useKnown, usePlug, useSize } from '../columns/kit.tsx';
import { cash, pct, tone } from '../columns/figure.ts';
import { Why, useGap } from '../columns/state.tsx';
import { baseOf } from '../columns/trail.ts';
import { Few, said } from './activity-days.tsx';
import { ENDED, daySpan, keyDay, longDay, together, useLamp, useRoom } from './activity-look.ts';
import { Lens, Title } from './parts.tsx';
import { Pane } from './pool.tsx';

/** The height above the line where the name and the sum of a day stand, so that nothing of the line runs through them. */
const NAME = 18;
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
    Y = (v: number): number => NAME + (1 - (v - lo) / (hi - lo || 1)) * (h - NAME - 8),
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
                <path className="z at" d={`M${X(i! + 1)} ${NAME - 3}V${h}`} />
                <circle cx={X(i! + 1)} cy={Y(vs[i! + 1]!)} r="3.5" />
              </>
            ) : null}
          </svg>
          {on ? (
            <span className="a-tip" style={{ left: X(i! + 1), translate: `${(-100 * X(i! + 1)) / w}%` }}>
              {/* A narrow chart has room for the short name only; the list says the long one. */}
              {w < 260 ? day(on.at) : longDay(on.at)}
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
/** What a coin that was sold in these days brought, with the fees of buying and selling it: it is no trade, and the figure above counts it. */
const soldIn = (days: readonly Day[]): { market: string; at: number; made: Dec }[] =>
  [...new Set(days.flatMap((d) => (d.markets ?? []).flatMap((x) => (x.sold ? x.market : []))))].map((market) => {
    const of = days.flatMap((d) => (d.markets ?? []).flatMap((x) => (x.market === market ? [{ at: d.at, made: x.made ?? '0' }] : [])));
    return { market, at: of.at(-1)!.at, made: add('0', ...of.map((x) => x.made)) };
  });
/** One thing that ended: a trade, or a coin that was sold. */
interface Ended {
  key: string;
  market: string;
  at: number;
  made: Dec;
  trade: Trade | null;
}
/**
 * Before there is a line, what ended so far stands here, the largest of it in the order it ended. All that stands here comes to the figure above:
 * what has no block of its own is in the last one. `none`: said where nothing ended.
 */
function Outcomes({ of, days, none }: { of: readonly Trade[]; days: readonly Day[]; none: string }): JSX.Element {
  const plug = usePlug(),
    { put } = useRoom(),
    ideas = closedByIdeas(days) ? 'ideas, copies, ' : '',
    [box, { w, h }] = useSize<HTMLDivElement>(),
    on = days.length === 1 ? days[0]!.at : null,
    { all, rest } = useMemo(() => {
      const ended = [
          ...of.map((t): Ended => ({ key: t.id, market: t.market, at: t.closedAt, made: t.result, trade: t })),
          ...soldIn(days).map((x): Ended => ({ ...x, key: `sold ${x.market}`, trade: null })),
        ],
        // what is still open and some fees belong to nothing that ended, and the figure above counts them
        { lines, rest } = withRest(
          ended.map((x) => x.made),
          madeIn(days).made,
          add('0', ...days.map((d) => d.booked)),
        );
      return {
        all: largestFirst(
          ended.map((x, i): Ended => ({ ...x, made: lines[i]! })),
          (x) => x.made,
        ),
        rest,
      };
    }, [of, days]),
    fits = Math.max(1, Math.floor(w / 78)),
    // So many have a block of their own. The last place is for the others and for that rest.
    own = rest === null && all.length <= fits ? all.length : Math.min(all.length, fits - 1),
    others = all.length - own,
    more = own < all.length || rest !== null ? add(rest ?? '0', ...all.slice(own).map((x) => x.made)) : null,
    shown = all.slice(0, own).sort((a, b) => a.at - b.at),
    vs = shown.map((x) => Number(x.made)),
    won = Math.sqrt(Math.max(0, ...vs)),
    lost = Math.sqrt(Math.max(0, ...vs.map((v) => -v))),
    one = Math.min(132, w / (own + (more === null ? 0 : 1) || 1));
  return (
    <div className="a-few done" ref={box} style={{ '--zero': `${((won / (won + lost || 1)) * 100).toFixed(1)}%` } as CSSProperties}>
      {w ? (
        <Few
          k={Math.min((h - 26) / 1.25 / (won + lost || 1), (one * 0.36) / (Math.max(won, lost) || 1)) ** 2}
          w={one}
          of={shown.map(({ key, market, at, made, trade }) => ({
            key,
            market,
            made,
            says: trade ? said(trade, baseOf(plug, market)) : `${baseOf(plug, market)} sold, ${cash(made, true)}`,
            press: () =>
              put(
                trade
                  ? { span: daySpan(at), market: null, kind: 'all', text: '', open: trade.id }
                  : { span: on === null ? null : daySpan(on), market, kind: 'all', text: '', open: null },
              ),
          }))}
        />
      ) : null}
      {/* "And 133 more" beside nothing is the figure above, said twice. */}
      {w && own && more !== null ? (
        <button
          type="button"
          className="more"
          onClick={() => put({ span: on === null ? null : daySpan(on), market: null, kind: 'trades', text: '', open: null })}
        >
          <span>
            {others ? `and ${others} more${rest === null ? '' : `, ${ideas}fees`}` : `${ideas}open trades, fees`}
            <b className={tone(more)}>{cash(more, true)}</b>
          </span>
        </button>
      ) : null}
      {all.length ? null : <p className="words">{none}</p>}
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
    missing = missingFees(days),
    pending = pendingIn(days),
    [closed, funding, fees] = !sums
      ? [gap, gap, gap]
      : missing
        ? [booked(sums.closed, true), booked(sums.funding, true), booked(sums.fees, true)]
        : partsIn(sums),
    busy = days.filter((d) => Number(d.booked)).length,
    ended = useMemo(() => [...trades.values()].flat(), [trades]),
    results = useMemo(() => tradeResults(ended), [ended]),
    { won } = results,
    ideas = closedByIdeas(days),
    few =
      !left.length && ended.length && ended.length < FEW
        ? `${counted(ended.length, ideas ? 'own trade' : 'trade')}: too few to judge`
        : null,
    // figures of the last visit say so once, by the time in the headline's name, and not each by itself
    label = left.length ? ' counted' : '',
    parts = !!sums && days.some(closedParts),
    subtotal = sums && missing ? knownSubtotal(sums) : null,
    [whole, cents] = (!sums ? gap : !missing ? cash(sums.made, true) : subtotal === null ? 'Not known' : booked(subtotal, true)).split('.');
  const fact = (n: string, v: ReactNode, more?: ReactNode): JSX.Element => (
    <div>
      <span>{n}</span>
      <b>{v}</b>
      {more}
    </div>
  );
  return (
    <Pane className="a-lead" label="Your trades and fees">
      <div className="a-made">
        <h2>{missing ? `Known subtotal · ${name}` : name}</h2>
        <strong className={tone(missing ? subtotal : sums?.made)}>
          {whole}
          {cents ? <i>{`.${cents}`}</i> : null}
        </strong>
        {missing ? (
          <span>{feeNotice(missing)}</span>
        ) : pending ? (
          <span>{pendingNotice(pending)}</span>
        ) : few ? (
          <span className="a-fewer">{few}</span>
        ) : null}
      </div>
      {missing || !days.length ? (
        <div className="a-course" aria-hidden />
      ) : busy >= LINE ? (
        <Course days={days} trades={trades} />
      ) : (
        <Outcomes
          of={ended}
          days={days}
          none={
            history === 'checking' && !left.length
              ? 'Checking your trades…'
              : `${noneEnded({ parts, untold: !!left.length, ideas, when: history === 'none' ? 'yet' : 'in these weeks' })}.`
          }
        />
      )}
      <div className="a-facts">
        {fact(
          sums && !isZero(sums.sold)
            ? 'Closed and sold before fees'
            : parts && !ideas && !ended.length && !left.length
              ? 'Parts closed before fees'
              : 'Closed before fees',
          <span className={tone(sums?.closed)}>{closed}</span>,
        )}
        {fact(
          pending && sums && !isZero(sums.funding) ? 'Funding so far' : 'Funding',
          pending && sums && isZero(sums.funding) ? 'Pending' : <span className={tone(sums?.funding)}>{funding}</span>,
        )}
        {fact(
          missing ? 'Known fees' : 'Fees',
          <span className={tone(sums?.fees)}>{missing && sums && isZero(sums.fees) ? '–' : fees}</span>,
        )}
        {fact(
          ideas && ended.length ? 'Own win rate, after fees' : 'Win rate, after fees',
          ended.length ? `${label ? '' : `${pct(results.winRate, 0, false)}, `}${won} of ${ended.length}${label}` : '–',
          ended.length && !label ? (
            <i className="a-split">
              <i style={{ width: `${(won / ended.length) * 100}%` }} />
            </i>
          ) : undefined,
        )}
        {ended.length ? (
          <>
            {fact('Average win', <Each of={results.averageWin} />)}
            {fact('Average loss', <Each of={results.averageLoss} />)}
            {fact('Average trade', <Each of={results.average} />)}
            {fact('Profit factor', factorSaid(results))}
          </>
        ) : null}
      </div>
    </Pane>
  );
}
const Each = ({ of }: { of: Dec | null }): JSX.Element => <span className={tone(of)}>{of === null ? '–' : cash(of, true)}</span>;

/** Trades that ended in these weeks and that no figure of a single trade can hold, because the exchange no longer lists all of them. */
export type LeftOut = readonly { market: string; at: number }[];
/** Their coins, each once: "SKHY and BTC", "SKHY, BTC and 2 more". */
function coinsOf(plug: Plug, left: LeftOut): string {
  const all = [...new Set(left.map((one) => baseOf(plug, one.market)))],
    [shown, more] = all.length > 3 ? [all.slice(0, 2), all.length - 2] : [all, 0];
  const names = more ? [...shown, `${more} more`] : shown;
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '');
}

type By = 'coin' | 'end' | 'side' | 'setup' | 'ticks';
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
    [turned, turn] = useState<By>('coin'),
    [pin, hold] = useState<string | null>(null),
    noted = useNoted(plug),
    named = !!noted?.setups.length,
    checked = useChecked(plug),
    by = (turned === 'setup' && !named) || (turned === 'ticks' && !checked) ? 'coin' : turned,
    ticks = useMemo(() => new Map(checked ? withChecks(trades, checked).map((t) => [t.id, tickedOf(t)]) : []), [trades, checked]),
    setups = useMemo(() => new Map(noted ? withSetups(trades, noted).map((t) => [t.id, t.setup ?? NO_SETUP]) : []), [trades, noted]);
  const groups = useMemo<Group[]>(() => {
    const m = new Map<string, Trade[]>();
    for (const t of trades) {
      const k =
        by === 'coin'
          ? t.market
          : by === 'end'
            ? t.ended
            : by === 'side'
              ? t.side
              : by === 'ticks'
                ? ticks.get(t.id)!
                : (setups.get(t.id) ?? NO_SETUP);
      m.set(k, [...(m.get(k) ?? []), t]);
    }
    // coins that were sold in these weeks, with the fees of buying and selling them, so that nothing large is missing from the list
    const sold = new Map(by === 'coin' ? soldIn(days).map((x) => [x.market, x.made]) : []);
    const all = [...m, ...[...sold.keys()].map((key): [string, Trade[]] => [key, []])].map(([key, all]) => ({
      key,
      all,
      sum: all.length ? together(all) : (sold.get(key) ?? '0'),
      name:
        by === 'coin'
          ? baseOf(plug, key)
          : by === 'setup' || by === 'ticks'
            ? key
            : by === 'end'
              ? {
                  target: 'Take profit reached',
                  stop: 'Stopped',
                  'by hand': 'Ended by hand',
                  liquidation: 'Liquidated',
                  unknown: 'Not known',
                }[key]!
              : key === 'long'
                ? 'Long'
                : 'Short',
      face:
        by === 'coin' ? (
          <Face of={baseOf(plug, key)} share={key.includes(':')} />
        ) : (
          <Sign
            of={
              by === 'setup' || by === 'ticks'
                ? 'chart'
                : by === 'end'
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
  }, [trades, days, by, plug, setups, ticks]);
  // what is still open and some fees belong to no line, and the headline counts them. Coins that were sold have a line only by coin
  const { lines, rest } = useMemo(() => {
    const sums = groups.map((g) => g.sum),
      exact = days.reduce<Dec>((n, d) => add(n, d.booked), '0');
    return days.length && !missingFees(days) ? groupedCents(groups, madeIn(days).made, exact) : { lines: sums, rest: null };
  }, [groups, days]);
  const sales = by !== 'coin' && days.some((d) => d.markets?.some((x) => x.sold));
  const ideas = closedByIdeas(days),
    more = `${sales ? 'coins, ' : ''}${ideas ? 'ideas, copies, ' : ''}open trades, fees`;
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
            ...(named ? ([['setup', 'Setup']] as const) : []),
            ...(checked ? ([['ticks', 'Checklist']] as const) : []),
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
      {/* the longest sum says how wide their column is */}
      <div
        className="list"
        style={{ '--fig': Math.max(0, ...[...lines, ...(rest === null ? [] : [rest])].map((x) => cash(x, true).length)) } as CSSProperties}
        onPointerLeave={back}
      >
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
            <span className="name" style={{ flex: 1 }} title={`The rest: ${more}`}>
              The rest<span className="a-rest">: {more}</span>
            </span>
            <span className={`n fig ${tone(rest)}`}>{cash(rest, true)}</span>
          </div>
        ) : null}
        {left.length ? (
          <p className="words">
            {`Without ${left.length > 1 ? `${left.length} trades of ` : ''}${coinsOf(plug, left)}: the exchange no longer lists all of ${left.length > 1 ? 'them' : 'it'}.`}
          </p>
        ) : groups.length ? null : (
          <None is={ideas ? `${BY_IDEAS}. Their trades are in the list.` : 'No closed trades in these weeks.'} />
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
export function Extremes({ trades, days, left }: { trades: readonly Trade[]; days: readonly Day[]; left: LeftOut }): JSX.Element {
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
    /** The best and the worst are of their own trades: what an idea or a copy closed is on its own page. */
    none = closedByIdeas(days) ? 'None of your own.' : 'None yet.',
    asks = useAsksTrading();
  return (
    <>
      <Pane className="a-best" label="The best trades">
        <Title more={without}>The best</Title>
        <div className="a-rows" ref={box}>
          {won.map((t) => (
            <One key={t.id} t={t} top={top} />
          ))}
          {won.length ? null : <None is={none} />}
        </div>
      </Pane>
      <Pane className="a-worst" label="The worst trades">
        <Title more={without ?? (asks ? <AsksTrading /> : null)}>The worst</Title>
        <div className="a-rows">
          {lost.map((t) => (
            <One key={t.id} t={t} top={top} />
          ))}
          {lost.length ? null : <None is={none} />}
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
