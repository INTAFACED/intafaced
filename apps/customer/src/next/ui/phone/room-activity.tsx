import { useOpens } from './opens.ts';
import { CashDay } from '../columns/cash-day-later.tsx';
import { Win } from '../rooms/payday/win.tsx';
/** Phone Activity room: daily PnL bars and chronological journal. */
import { dateWords, numberWords } from '../columns/locale.ts';
import { memo, startTransition, useEffect, useMemo, useState, type JSX } from 'react';
import { MADE_BY_TRADING, byForce, dayResult, isBesideCash } from '../../base/activity-amounts.ts';
import { isZero } from '../../base/dec.ts';
import { closedByIdeas, closedParts, noneEnded, tradeHistory } from '../../base/ended.ts';
import { NOT_YET } from '../../base/known.ts';
import { useLive } from '../../base/use-live.ts';
import { noteOf, useNoted } from '../../base/use-note.ts';
import type { Trade } from '../../plug.ts';
import type { ActivityAsk, Day, Line as Told } from '../../plug/money.ts';
import { AsksTrading, useAsksTrading } from '../columns/asks-trading.tsx';
import { booked, feeNotice, knownSubtotal, madeIn, missingFees, partsIn, pendingIn, pendingNotice } from '../columns/cents-of.ts';
import { PENDING } from '../columns/pending.ts';
import { paidOn, rowsOf } from '../columns/happened.ts';
import { swapped } from '../columns/home.tsx';
import { Made } from '../columns/home-rows.tsx';
import { Face, Sign, day, hour, plain, useKnown, usePlug } from '../columns/kit.tsx';
import { cash, inCoin, many, tone } from '../columns/figure.ts';
import { SaveList } from '../columns/paper.tsx';
import { Rest, sinceWhen } from '../columns/rest.tsx';
import { Why, useGap } from '../columns/state.tsx';
import { Did, summed } from '../columns/state-move.tsx';
import { briefTrade, WHOLE_TRADE, lastOf, madeBy, onlyFee, partOf, tellsWhole } from '../columns/trade-line.ts';
import { baseOf } from '../columns/trail.ts';
import { Lens } from '../glass/parts.tsx';
import { saidOf } from './add.tsx';
import { Line, Title, fit, isShare } from './home.tsx';
import { Pane } from './pool.tsx';
import { Results } from './results.tsx';
import { Lead } from './room-lead.tsx';
import { useOn } from '../columns/kept.ts';
import { withKept } from '../columns/with-kept.ts';
import { later } from '../columns/later.tsx';
import type { RealTrades } from '../../plug/real-trades.ts';

const Real = later<{ real: RealTrades }>(() => import('./real.tsx').then((m) => m.Real));

const KIND: Record<string, string> = {
  deposit: 'in',
  withdrawal: 'out',
  transfer: 'between',
  funding: 'clock',
  fee: 'line',
  trade: 'chart',
  stop: 'shut',
  target: 'check',
  liquidation: 'warn',
};
/** In a list, the short way to say how a trade ended. */
const brief = (t: string): string => briefTrade(saidOf(t).replace(/^\$[\d.,]+ in transit to/, 'On its way to'));
const dayName = (t: number): string => {
  const d = new Date(t),
    y = new Date(Date.now() - 86_400_000);
  return d.toDateString() === new Date().toDateString()
    ? 'Today'
    : d.toDateString() === y.toDateString()
      ? 'Yesterday'
      : dateWords(d, { weekday: 'long', day: 'numeric', month: 'long' });
};
export function ActivityRoom(): JSX.Element {
  const open = useOpens();
  const plug = usePlug(),
    gap = useGap(plug.seen?.activity),
    [what, set] = useState<NonNullable<ActivityAsk['what']>>('all'),
    [many, more] = useState(14),
    asks = useAsksTrading(),
    ask = useMemo<ActivityAsk>(() => ({ what }), [what]),
    live = plug.money?.activity(ask),
    now = useKnown(live),
    // One reading for the figure, its days and the first lines, the last whole one until the newest is there.
    drawn = useLive(plug.seen?.activity ?? NOT_YET),
    until = sinceWhen(drawn),
    kept = 'value' in drawn ? drawn.value : null,
    { trades, untold } = kept ?? { trades: null, untold: null },
    a = useMemo(() => withKept(now, what === 'all' ? kept : null), [now, kept, what]),
    /** Thirty days and the one that runs. */
    days = useMemo(() => {
      const first = new Date(Date.now() - 30 * 86_400_000).setHours(0, 0, 0, 0);
      return kept && !kept.uncounted ? kept.days.filter((d) => d.at >= first) : null;
    }, [kept]),
    [on, pick] = useState<number | null>(null);
  const byId = useMemo(() => new Map((trades ?? []).map((t) => [t.id, t])), [trades]),
    last = useMemo(() => lastOf(a?.lines ?? [], byId), [a, byId]);
  const rows = useMemo(() => rowsOf(a?.lines ?? [], what === 'funding' ? 'each' : 'day', a?.more), [a, what]),
    cut = rows.length > many || !!a?.more,
    by: { name: string; rows: (typeof rows)[number][] }[] = [];
  const noted = useNoted(plug),
    setupOf = (t: Trade | undefined): string | null => (t && noteOf(noted, t)?.setup) ?? null;
  for (const r of rows.slice(0, many)) {
    const n = dayName(r.at);
    if (by.at(-1)?.name !== n) by.push({ name: n, rows: [] });
    by.at(-1)!.rows.push(r);
  }
  const fromBefore = (l: Told, at: number): boolean => {
    const t = l.trade ? byId.get(l.trade) : undefined;
    return !!t && t.openedAt < new Date(at).setHours(0, 0, 0, 0) && tellsWhole(l, t, partOf(l, t, last.has(l.id)));
  };
  const own = what === 'all' || what === 'trades',
    /** What each day came to, as the engine says it: its lines leave out what a transfer cost, and those of trades the funding too. */
    made = useMemo(() => new Map((kept?.days ?? []).map((d) => [new Date(d.at).toDateString(), d])), [kept]);
  // A hundred payments of funding may be one line: it reads on until there are as many lines as were asked for.
  useEffect(() => {
    if (many >= 40) return;
    const raf = requestAnimationFrame(() => startTransition(() => more((n) => (n < 40 ? 40 : n))));
    return () => cancelAnimationFrame(raf);
  }, [many]);
  useOn([a, many], () => {
    if (many >= 40 && a?.more && rows.length < many) void live?.older();
  });
  const all = useMemo(() => (days ? madeIn(days).made : null), [days]),
    one = on === null ? null : (days?.[on] ?? null),
    won = one ? one.won : (days?.reduce((n, d) => n + d.won, 0) ?? 0),
    lost = one ? one.lost : (days?.reduce((n, d) => n + d.lost, 0) ?? 0),
    seen = one ? [one] : (days ?? []),
    feesMissing = missingFees(seen),
    pending = pendingIn(seen),
    known = feesMissing ? madeIn(seen) : null,
    [closed, funding, fees] = known ? partsIn(known, feesMissing) : [],
    figure = known ? knownSubtotal(known) : one ? one.cents : all,
    from = seen[0]?.at ?? Infinity,
    heading = feesMissing ? 'Known subtotal' : 'Your trades and fees',
    history = tradeHistory(drawn),
    inView = (at: number) => at >= from && (!one || new Date(at).toDateString() === new Date(one.at).toDateString()),
    missing = !!untold?.some((x) => inView(x.at)),
    ideas = closedByIdeas(seen),
    flat = !won && !lost && trades?.some((t) => inView(t.closedAt) && isZero(t.result)),
    none =
      won || lost
        ? null
        : !missing && flat
          ? ideas
            ? 'Your own trades broke even'
            : 'Closed trades broke even'
          : !missing && history === 'checking'
            ? 'Checking your trades…'
            : noneEnded({
                parts: seen.some(closedParts),
                untold: missing,
                ideas,
                when: one ? 'that day' : history === 'none' ? 'yet' : 'in 30 days',
              });
  return (
    <div className="activity">
      <Lead
        label={
          one
            ? feesMissing
              ? `Known subtotal · ${dayName(one.at)}`
              : dayName(one.at)
            : days?.length
              ? `${heading} since ${dateWords(from, { day: 'numeric', month: 'long' })}${until ? `, until ${until}` : ''}`
              : heading
        }
        figure={
          figure === null ? (
            known ? (
              'Not known'
            ) : (
              gap
            )
          ) : (
            <span className={tone(figure)}>{known ? booked(figure, true) : cash(figure, true)}</span>
          )
        }
      >
        {feesMissing ? (
          feeNotice(feesMissing)
        ) : days && none && figure !== null ? (
          <>
            <span>{none}</span>
            {pending ? <span>{pendingNotice(pending)}</span> : Number(figure) ? <span>all fees inside</span> : null}
          </>
        ) : days ? (
          <>
            {ideas ? <span>Your own trades</span> : null}
            <span>{won} won</span>
            <span>{lost} lost</span>
            <span>{missing ? 'some trades missing' : pending ? pendingNotice(pending) : 'all fees inside'}</span>
          </>
        ) : (
          ' '
        )}
      </Lead>
      {known ? (
        <p className="words">
          {isZero(known.sold) ? 'Closed' : 'Closed and sold'} before fees {closed} · Funding {funding} · Known fees{' '}
          {isZero(known.fees) ? '–' : fees}
        </p>
      ) : null}
      {days?.some((d) => !d.missingFees && Number(d.booked)) ? <Bars days={days} on={on} pick={pick} /> : null}
      <Results />
      {!one && (what === 'all' || what === 'money') ? (
        <>
          <CashDay />
          <Win open={(id) => open({ k: 'move', id }, -1)} />
        </>
      ) : null}
      {plug.real && !plug.borrowed ? <Real real={plug.real} /> : null}
      {asks ? <AsksTrading className="further" /> : null}
      <div className="filter">
        <Lens<NonNullable<ActivityAsk['what']>>
          of={[
            ['all', 'All'],
            ['trades', 'Trades'],
            ['money', 'Money'],
            ['funding', 'Funding'],
          ]}
          on={what}
          set={(w) => {
            set(w);
            more(40);
          }}
          label="What to show"
        />
      </div>
      {by.map((d, i) => {
        const whole = !(cut && i === by.length - 1),
          // Until the day's own figure is read, no other one stands in its place. Only funding is the sum of its lines, once all of them are here.
          booked = own ? made.get(new Date(d.rows[0]!.at).toDateString()) : undefined,
          alone = whole && d.rows.length === 1 && !booked?.missingFees ? booked : undefined,
          // The day above says what it brought itself, and a trade from before it says all of what it made.
          before = own && d.rows.some(({ of }) => fromBefore(of[0]!, d.rows[0]!.at)),
          told = d.rows.flatMap((r) => r.of.filter((l) => !l.pending)),
          sum = own ? booked?.cents : what === 'funding' && whole ? summed(told) : null,
          // a page of funding has no day of its own here, so its lines say what is missing
          untoldYet = own ? (booked?.pending ?? 0) : d.rows.flatMap((r) => r.of).length - told.length;
        return (
          <Pane key={d.name} className="dayof" label={d.name}>
            <Title
              more={
                booked?.missingFees ? (
                  <span>Fee unknown</span>
                ) : untoldYet || (sum && !isZero(sum)) ? (
                  <>
                    {untoldYet ? `${pendingNotice(untoldYet)} ` : null}
                    {sum && !isZero(sum) ? (
                      <>
                        {isBesideCash(d.rows.flatMap((r) => r.of)) ? `${MADE_BY_TRADING} ` : null}
                        <span className={tone(sum)}>{cash(sum, true)}</span>
                      </>
                    ) : null}
                  </>
                ) : null
              }
            >
              {d.name}
            </Title>
            {d.rows.map(({ key, of }) =>
              of.length > 1 ? (
                <Funding
                  key={key}
                  of={of}
                  alone={alone}
                  press={() => {
                    set('funding');
                    more(40);
                  }}
                />
              ) : (
                <OneLine
                  key={key}
                  alone={alone}
                  l={of[0]!}
                  trade={of[0]!.trade ? byId.get(of[0]!.trade) : undefined}
                  last={last.has(of[0]!.id)}
                  setup={setupOf(byId.get(of[0]!.trade ?? ''))}
                />
              ),
            )}
            {before ? <p className="words">{WHOLE_TRADE}</p> : null}
          </Pane>
        );
      })}
      {cut ? (
        <button type="button" className="further" onClick={() => more(many + 60)}>
          Show older
        </button>
      ) : null}
      {rows.length ? <SaveList ask={ask} className="further" /> : null}
      {a ? null : (
        <Pane label="What happened">
          <Title>What happened</Title>
          <Why what="What happened" of={[plug.money?.activity({ what })]} />
        </Pane>
      )}
      {a && !a.lines.length && !a.coming?.length && !a.unconnected ? (
        <Pane label="Nothing yet">
          <Title>Nothing yet</Title>
          <p className="words">What you do shows up here.</p>
        </Pane>
      ) : null}
      {live ? <Rest of={live} {...(what === 'all' ? { seen: drawn } : {})} /> : null}
      <div className="home-end" />
    </div>
  );
}
/** What happened, how large and at which price under it; at the right what it brought, and when. An order that only opened cost its fee and lost nothing, so it says that. */
const OneLine = memo(function OneLine({
  l,
  alone,
  trade,
  last,
  setup,
}: {
  l: Told;
  alone: Day | undefined;
  trade: Trade | undefined;
  /** It stands for the whole trade. */ last: boolean;
  /** What they call this kind of trade. */ setup: string | null;
}): JSX.Element {
  const plug = usePlug(),
    b = l.market ? baseOf(plug, l.market) : null,
    x = swapped(plug, l),
    part = partOf(l, trade, last),
    at = /^([\d.,]+) at ([\d.,]+)$/.exec(plain(l.more ?? ''));
  const sub = at ? `${many(at[1]!.replace(/,/g, ''), 5)}${b ? ` ${b}` : ''} at ${plainPrice(at[2]!)}` : plain(l.more ?? '');
  return (
    <Line
      className="told"
      to={{ k: 'line', id: l.id }}
      face={b ? <Face of={b} share={isShare(plug, l.market!)} /> : <Sign of={KIND[l.what] ?? 'line'} />}
      name={x ?? plain(brief(l.words)) + byForce(l)}
      sub={[sub, l.fee === null ? 'Fee unknown' : '', last ? setup : ''].filter(Boolean).join(' · ')}
      b={
        x ? (
          ''
        ) : onlyFee(l, trade, part) ? (
          <span className="dim">{l.fee && !isZero(l.fee) ? `${booked(l.fee)} fee` : ''}</span>
        ) : l.what === 'trade' ? (
          <Did of={dayResult(madeBy(l, trade, part), alone)} />
        ) : l.pending ? (
          <span className="dim">{PENDING}</span>
        ) : (
          <Made
            what={l.what}
            words={l.words}
            amount={l.what === 'funding' ? dayResult(l.amount, alone) : l.amount}
            coin={inCoin(l)}
            savings={l.savings}
          />
        )
      }
      d={<span className="dim">{hour(l.at)}</span>}
    />
  );
});
/** The exchange takes at most six digits, and the average of several parts has no end. */
const plainPrice = (p: string): string => numberWords(Number(p.replace(/,/g, '')), { maximumSignificantDigits: 6 });
function Funding({ of, alone, press }: { of: readonly Told[]; alone: Day | undefined; press(): void }): JSX.Element {
  const plug = usePlug(),
    { markets, times } = paidOn(of),
    on = markets.map((m) => baseOf(plug, m)),
    all = fit(on, 36),
    some = fit(on, 28),
    left = on.length - some.split(', ').length;
  return (
    <Line
      className="told"
      press={press}
      face={<Sign of="clock" />}
      name={on.length === 1 ? `${on[0]} funding` : `Funding of ${on.length} trades`}
      sub={on.length === 1 ? '' : all === on.join(', ') ? all : `${some} and ${left} more`}
      b={<Did of={dayResult(summed(of), alone)} />}
      d={<span className="dim">{times > 1 ? `${times} times` : hour(of[0]!.at)}</span>}
    />
  );
}
/** A month of days: what each brought, up or down from one line. A finger along it reads them. */
function Bars({ days, on, pick }: { days: readonly Day[]; on: number | null; pick(i: number | null): void }): JSX.Element {
  const values = days.map((d) => (d.missingFees ? 0 : Number(d.booked))),
    top = Math.max(...values, 0),
    low = Math.min(...values, 0),
    all = top - low || 1,
    zero = (top / all) * 100,
    best = top > 0 ? values.indexOf(top) : -1,
    worst = low < 0 ? values.indexOf(low) : -1,
    read = (e: React.PointerEvent): void => {
      const r = e.currentTarget.getBoundingClientRect();
      pick(Math.max(0, Math.min(days.length - 1, Math.floor(((e.clientX - r.left - 16) / (r.width - 32)) * days.length))));
    };
  return (
    <div
      className="bars nodrag"
      role="img"
      aria-label="What each day brought"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        read(e);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) read(e);
      }}
      onPointerUp={() => pick(null)}
      onPointerCancel={() => pick(null)}
    >
      <div className="b-in">
        <i className="zero" style={{ top: `${zero}%` }} />
        {days.map((d, i) => {
          const v = values[i]!,
            h = (Math.abs(v) / all) * 100;
          return (
            <span key={d.at} className={on === null || on === i ? '' : 'off'}>
              {v ? (
                <i
                  className={v > 0 ? 'up' : 'down'}
                  style={v > 0 ? { bottom: `${100 - zero}%`, height: `max(2px,${h}%)` } : { top: `${zero}%`, height: `max(2px,${h}%)` }}
                />
              ) : null}
            </span>
          );
        })}
        {on === null
          ? [
              [best, 'up'],
              [worst, 'down'],
            ].map(([i, c]) =>
              Number(i) < 0 ? null : (
                <small
                  key={c}
                  className={c as string}
                  style={{ left: `clamp(30px,${((Number(i) + 0.5) / days.length) * 100}%,100% - 30px)` }}
                >
                  {cash(days[Number(i)]!.cents, true)}
                </small>
              ),
            )
          : null}
      </div>
      <p>
        <span>{day(days[0]!.at)}</span>
        {days.length > 2 ? <span>{day(days[Math.floor(days.length / 2)]!.at)}</span> : null}
        <span>today</span>
      </p>
    </div>
  );
}
