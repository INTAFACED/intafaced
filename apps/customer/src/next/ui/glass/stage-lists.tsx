import { someRead } from '../../base/known.ts';
import { useClosedList } from '../columns/closed-list.ts';
import type { Selection } from '../../base/period.ts';
/** The pages without a coin: everything he has, one place, what comes next, one line of what happened, what was said, and the coins to buy. Each in one narrow column, with one figure or one word that leads. */
import { dayGainOf, madeBy, madeUntil, gainOf } from '../../base/made.ts';
import { byForce } from '../../base/activity-amounts.ts';
import { isZero, toPixel } from '../../base/dec.ts';
import { missingOf } from '../../base/elsewhere.ts';
import { linesElsewhere, useElsewhere } from '../columns/beside.tsx';
import { drawn } from '../../base/cents.ts';
import { AlonePages } from '../columns/alone-pages.tsx';
import { stopNoun } from '../../base/stop-words.ts';
import { type CSSProperties, type JSX, type ReactNode, useContext, useId, useMemo, useRef, useState } from 'react';
import { useLive } from '../../base/use-live.ts';
import type { Dec, Holding, Plug, Point, Range, Live } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import type { Where } from '../../plug/money.ts';
import { inCents } from '../../base/total.ts';
import { pressedEnter } from '../columns/meant.ts';
import { buysWith } from '../../base/free-in.ts';
import { BecauseOf } from '../columns/because.tsx';
import { heldShort, notSaid, useByName, usePlaces, useLeaves } from '../columns/leaves.ts';
import { gets } from '../columns/cents.ts';
import { booked, listed } from '../columns/cents-of.ts';
import { Brings, sharesOf, shareText, swapOf, byTime, useSoon, waitingFor, type Soon } from '../columns/home.tsx';
import { Made } from '../columns/home-rows.tsx';
import {
  Away,
  Face,
  HouseIs,
  Left,
  Moved,
  Price,
  Sign,
  WaitsAt,
  biggest,
  day,
  everyTrade,
  hour,
  long,
  marketsBy,
  plain,
  useKnown,
  useMarket,
  usePlug,
  when,
  seenOf,
  useSomeRead,
} from '../columns/kit.tsx';
import { cash, many, pct, priced, tone } from '../columns/figure.ts';
import { baseOf, coinOf, known, placePage, type Page } from '../columns/trail.ts';
import { brought, onlyPaid } from '../columns/trade-line.ts';
import { SOME, useHad, useUnread, Why as Said } from '../columns/state.tsx';
import { Did } from '../columns/state-move.tsx';
import { shadeOf, useLook } from './tone.ts';
import { Copy, NAME, SIGN } from './money-form.tsx';
import { Lens } from './parts.tsx';
import { notYet, useMadeInADay } from './reach.ts';
import { SmallOf } from './small.tsx';
import { hasTrades, told, useSince } from './since.ts';
import { useGo } from './stage-own.tsx';
import { Group, Line, Say, Tell } from './stage-parts.tsx';
import { OrderSlip, Slip } from './stage-sure.tsx';
import { trades } from '../columns/landed.ts';
import { useRecordOf } from '../columns/made.ts';
import { useKept } from '../columns/kept.ts';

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
const RANGES = [
    ['1D', 'Day'],
    ['1W', 'Week'],
    ['1M', 'Month'],
    ['3M', '3 months'],
    ['1Y', 'Year'],
  ] as const,
  UNTIL: Record<string, string> = { '1D': 'in a day', '1W': 'in a week', '1M': 'in a month', '3M': 'in 3 months', '1Y': 'in a year' };
const Head = ({ name, more, children }: { name: ReactNode; more?: ReactNode; children?: ReactNode }): JSX.Element => (
  <header className="f-head">
    <b>{name}</b>
    {children ?? (more ? <small>{more}</small> : null)}
  </header>
);
const Coin = ({ m, plug }: { m: string; plug: Plug }): JSX.Element => (
  <Face of={baseOf(plug, m)} share={marketsBy(plug).get(m)?.group === 'stock'} />
);

/** What a sum of money did, against where it began. The hand reads any moment of it. */
function Past({ points, range, of }: { points: readonly Point[] | null; range: Range; of: Live<unknown> }): JSX.Element {
  const id = useId(),
    box = useRef<HTMLDivElement>(null),
    [at, put] = useState<number | null>(null),
    W = 400,
    H = 116;
  const all = useMemo(() => {
    if (!points || points.length < 2) return null;
    const vs = points.map((p) => p.v),
      lo = Math.min(...vs),
      hi = Math.max(...vs),
      t0 = points[0]!.t,
      t1 = points.at(-1)!.t,
      y = (v: number): number => 14 + (1 - (v - lo) / (hi - lo || 1)) * (H - 24),
      x = (t: number): number => ((t - t0) / (t1 - t0 || 1)) * W;
    return {
      lo,
      hi,
      t0,
      t1,
      x,
      y,
      d: points.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`).join(''),
      up: vs.at(-1)! >= vs[0]!,
      from: y(vs[0]!),
    };
  }, [points]);
  if (!all)
    return (
      <div className="l-past empty">
        <Said what="What it was worth" of={[of]} none="Nothing has moved yet." />
      </div>
    );
  const p = at === null ? null : points!.reduce((a, b) => (Math.abs(b.t - at) < Math.abs(a.t - at) ? b : a)),
    foot = (t: number): string => (range === '1D' ? hour(t) : day(t));
  return (
    <div
      className={`l-past ${all.up ? 'up' : 'down'}`}
      ref={box}
      onPointerMove={(e) => {
        const r = box.current!.getBoundingClientRect();
        put(all.t0 + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (all.t1 - all.t0));
      }}
      onPointerLeave={() => put(null)}
    >
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="currentColor" stopOpacity=".20" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={`${all.d}L${W} ${H}L0 ${H}Z`} fill={`url(#${id})`} />
        <path className="from" d={`M0 ${all.from}H${W}`} vectorEffect="non-scaling-stroke" />
        <path className="over" d={all.d} vectorEffect="non-scaling-stroke" />
      </svg>
      {p ? (
        <>
          <i style={{ left: `${(all.x(p.t) / W) * 100}%` }} />
          <i className="dot" style={{ left: `${(all.x(p.t) / W) * 100}%`, top: `${all.y(p.v)}px` }} />
          <b className={p.t > (all.t0 + all.t1) / 2 ? 'left' : ''} style={{ left: `${(all.x(p.t) / W) * 100}%` }}>
            {range === '1D' ? hour(p.t) : range === '1W' ? `${day(p.t)}, ${hour(p.t)}` : day(p.t)}
            <strong>{cash(drawn(p.v))}</strong>
          </b>
        </>
      ) : null}
      <footer>
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i}>{i === 4 ? 'now' : foot(all.t0 + ((all.t1 - all.t0) * i) / 4)}</span>
        ))}
      </footer>
    </div>
  );
}
/** Parts of one sum, from the same middle: what brought some to the right, what took some to the left. */
function Why({ of }: { of: readonly (readonly [string, Dec])[] }): JSX.Element {
  const most = Math.max(1, ...of.map(([, v]) => Math.abs(Number(v))));
  return (
    <div className="l-why">
      {of.map(([w, v]) => {
        const n = Number(v),
          wide = Math.max(n ? 1.2 : 0, (Math.abs(n) / most) * 50);
        return (
          <div key={w}>
            <span>{w}</span>
            <i className={n < 0 ? 'down' : 'up'}>
              <b style={n < 0 ? { right: '50%', width: `${wide}%` } : { left: '50%', width: `${wide}%` }} />
            </i>
            <em className={tone(v)}>{cash(v, true)}</em>
          </div>
        );
      })}
    </div>
  );
}

export function Everything(): JSX.Element {
  const plug = usePlug(),
    go = useGo(),
    [range, set] = useState<Range>('1W'),
    a = useKnown(seenOf(plug).account),
    unread = useUnread().length > 0,
    had = useHad() ?? (unread ? SOME : null),
    c = madeUntil(useLive(plug.change(range, 'everything')), a?.everything),
    points = useKnown(plug.worth(range, 'everything')),
    { places, gaps, byPlace } = usePlaces(),
    elsewhere = useElsewhere(plug),
    missing = useKnown(missingOf(plug));
  useLive(seenOf(plug).holdings);
  useLook();
  const parts = sharesOf(plug),
    why = !c
      ? []
      : (
          [
            ['You added', c.deposits],
            ['You took out', c.withdrawals],
            ['Your coins', c.coins],
            ['Your trades', c.trading],
            ['Funding', c.funding],
            ['Fees', c.fees],
          ] as const
        ).filter(([, v]) => !isZero(v));
  const made = c && madeBy(c);
  return (
    <div className="lists">
      <Head name="Everything you have">
        <Lens<Range> label="How far back" of={RANGES.map(([k, w]) => [k, w === '3 months' ? '3 m' : w] as const)} on={range} set={set} />
      </Head>
      <div className="l-lead">
        <strong>{a?.everything ? cash(a.everything) : '–'}</strong>
        {had ? (
          <span>{had}</span>
        ) : made === null ? null : (
          <span>
            <b className={tone(made)}>{cash(made, true)}</b> {UNTIL[range]}
          </span>
        )}
      </div>
      <Past points={points} range={range} of={plug.worth(range, 'everything')} />
      {why.length ? (
        <Group name="What changed it" more={c?.note}>
          <Why of={why} />
        </Group>
      ) : null}
      <Group name="Where it is" more="share">
        {places.map((p) => (
          <Line
            key={p.where}
            to={placePage(p.where)}
            face={<Sign of={SIGN[p.where]} />}
            name={NAME[p.where]}
            more={p.where === 'wallet' ? 'only you hold it' : heldShort(p)}
            a={p.read === 'unknown' ? 'Not read' : cash(p.value)}
            b={p.read === 'unknown' ? '–' : p.aside ? 'not counted' : (byPlace.get(p.where) ?? '–')}
          />
        ))}
        {elsewhere.flatMap(linesElsewhere).map((x) => (
          <Line
            key={x.id}
            to={{ k: 'worth' }}
            face={<Sign of="wallet" />}
            name={x.name}
            more={x.id.endsWith('-way') ? 'in the total' : 'not open now'}
            a={x.amount === null ? 'Not read' : cash(x.amount)}
            b=""
          />
        ))}
        {(missing ?? gaps).map((g) => (
          <Say key={g.id} warn>
            {g.words}
          </Say>
        ))}
      </Group>
      <Group name="What it is made of" more="share">
        <div className="l-made">
          {parts.map((x) => (
            <button key={x.id} type="button" disabled={x.id === 'USDC'} onClick={() => go({ k: 'coin', id: x.id })}>
              <Face of={x.id} />
              <span>{x.name}</span>
              <i className="l-bar" style={{ '--of': shadeOf(x.id, parts) } as CSSProperties}>
                <b style={{ width: x.tenths === null ? 0 : `${Math.max(0.8, (x.v / parts[0]!.v) * 100)}%` }} />
              </i>
              <em>{cash(x.cents)}</em>
              <small>{shareText(x)}</small>
            </button>
          ))}
        </div>
      </Group>
    </div>
  );
}

/** What it did for him today, and only since he has it: the same share as on the coin's own page. */
const OwnDay = ({ h }: { h: Holding }): JSX.Element => {
  const v = gainOf(h.value, dayGainOf(h));
  return <span className={tone(v, 4)}>{pct(v)}</span>;
};
export function PlaceIs({ where }: { where: Where }): JSX.Element {
  const plug = usePlug(),
    go = useGo(),
    { leave } = useContext(HouseIs),
    /** The span Home opens with: its prices are there already, and a month reads those of every coin first. */ [range, set] =
      useState<Range>('1W'),
    p = useKnown(plug.money?.places)?.find((x) => x.where === where),
    may = useLeaves(p),
    byName = useByName(p),
    ways = useSomeRead(plug.money?.ways),
    trades = where === 'trading',
    points = useKnown(trades ? plug.worth(range, 'place') : undefined),
    today = useMadeInADay(trades ? 'place' : null, p?.value),
    mine = (useKnown(plug.holdings) ?? [])
      .filter((h) => h.where === where && !h.onItsWay)
      .sort((a, b) => Number(b.value ?? 0) - Number(a.value ?? 0)),
    done = useKnown(plug.trades) ?? [],
    coins = mine.some((h) => h.asset !== 'USDC');
  if (!p || !may)
    return (
      <div className="lists">
        <Head name={NAME[where]} />
        <Said className="say-so" what={NAME[where]} of={[plug.money?.places]} none="Nothing of yours is kept here." />
      </div>
    );
  const act = (w: string, page: Page): JSX.Element => (
      <button key={w} type="button" onClick={() => go(page)}>
        {w}
      </button>
    ),
    others = (['trading', 'wallet', 'spending'] as const).filter((x) => x !== where && ways.some((w) => w.from === where && w.to === x));
  return (
    <div className="lists">
      <Head name={NAME[where]}>
        {trades ? (
          <Lens<Range> label="How far back" of={RANGES.map(([k, w]) => [k, w === '3 months' ? '3 m' : w] as const)} on={range} set={set} />
        ) : (
          <small>{where === 'wallet' ? 'Only you hold it' : p.keptBy ? `Kept by ${p.keptBy}` : null}</small>
        )}
      </Head>
      <div className="l-lead">
        <strong>{p.read === 'unknown' ? 'Not read' : cash(p.value)}</strong>
        <span>
          {today ? (
            <>
              <b className={tone(today)}>{cash(today, true)}</b> in 24h,{' '}
            </>
          ) : null}
          {p.read === 'unknown' ? (
            'It is still yours'
          ) : (
            <>
              {today ? may.label[0]!.toLowerCase() + may.label.slice(1) : may.label}{' '}
              <b>{may.amount === null ? notSaid(p).toLowerCase() : cash(may.amount).replace(/\.\d+$/, '')}</b>
            </>
          )}
        </span>
      </div>
      <BecauseOf of={p.because} />
      {trades ? <Past points={points} range={range} of={plug.worth(range, 'place')} /> : null}
      <nav className="s-do" aria-label="What you can do">
        {where === 'wallet' ? act('Add money', { k: 'add' }) : null}
        {others.map((o) => act(o === 'wallet' ? 'To your wallet' : `To ${o}`, { k: 'shift', from: where, to: o }))}
        {byName ? act('Pay by name', { k: 'pay' }) : null}
        {ways.some((w) => w.from === where && w.to === 'somebody') ? act('Send', { k: 'people' }) : null}
        {where === 'ideas' && leave ? (
          <AlonePages
            plug={plug}
            leave={leave}
            row={({ id, name, go }) => (
              <button key={id} type="button" onClick={go}>
                {name}
              </button>
            )}
          />
        ) : null}
        {where === 'savings' && leave ? (
          <button type="button" onClick={() => leave({ room: 'more', part: 'savings' })}>
            Open your savings
          </button>
        ) : null}
      </nav>
      {byName ? (
        <Group name="Can be paid by name now, free" more={cash(byName.amount)} className="sum">
          <Say>{byName.needs}.</Say>
        </Group>
      ) : null}
      {(byName?.stuck ?? p.stuck).map((s) => (
        <Group key={s.why} name={s.words} more={cash(s.amount)} className="sum">
          {s.parts?.map((x) => (
            <Line
              key={x.id}
              {...(x.free ? { to: { k: 'sure' as const, draft: x.free.draft } } : {})}
              face={x.market ? <Coin m={x.market} plug={plug} /> : <Sign of="line" />}
              name={x.words}
              more={x.free?.words.toLowerCase()}
              a={cash(x.amount)}
            />
          ))}
        </Group>
      ))}
      <Group name="Balance" more={coins ? '24h' : ''}>
        {mine.map((h) => {
          const usd = h.asset === 'USDC';
          return (
            <Line
              key={h.asset}
              {...(usd ? {} : { to: { k: 'coin' as const, id: h.asset } })}
              face={<Face of={h.asset} />}
              name={usd ? 'Dollars' : (h.name ?? h.asset)}
              more={usd ? '' : <span data-own>{many(h.amount)}</span>}
              a={cash(inCents(h))}
              {...(coins ? { b: usd ? '' : <OwnDay h={h} /> } : {})}
            />
          );
        })}
        {mine.length ? null : <Say>{p.read === 'unknown' ? 'Balance unknown right now.' : 'No balance yet.'}</Say>}
      </Group>
      {p.address ? (
        <Group name="Its address" more={<Copy text={p.address} />}>
          <p className="l-address">{p.address}</p>
        </Group>
      ) : null}
      {trades && done.length ? (
        <Group name="Closed trades" more="brought">
          {done.slice(0, 14).map((t) => (
            <Line
              key={t.id}
              to={plug.deal ? { k: 'deal', market: t.market, id: t.id } : coinOf(plug, t.market)}
              face={<Coin m={t.market} plug={plug} />}
              name={baseOf(plug, t.market)}
              more={`${t.side}${t.ended === 'by hand' || t.ended === 'unknown' ? '' : t.ended === 'stop' ? `, at ${stopNoun(t.side)}` : t.ended === 'target' ? ', at take profit' : ', liquidated'}`}
              a={<span className={tone(t.result)}>{cash(t.result, true)}</span>}
              b={when(t.closedAt)}
            />
          ))}
        </Group>
      ) : null}
    </div>
  );
}

/** One thing that will happen by itself: at which price, what it brings, how far away it is. */
function Then({ x }: { x: Soon }): JSX.Element {
  const go = useGo();
  return (
    <button type="button" className="l-then" onClick={() => go(x.page)}>
      {x.face}
      <span className="name">{x.name}</span>
      <em>{x.at && x.market ? <WaitsAt market={x.market} at={x.at} unread="–" /> : ''}</em>
      <b>
        <Brings x={x} />
      </b>
      <small>{x.until ? <Left to={x.until} /> : x.market && x.at ? <Away id={x.market} to={x.at} /> : ''}</small>
    </button>
  );
}
export function NextIs(): JSX.Element {
  const plug = usePlug(),
    all = useSoon(),
    leaving = useKnown(plug.leaving),
    timed = all.filter(byTime),
    near = all.filter((x) => !byTime(x)),
    funded = [...someRead(plug.positions.read())]
      .filter((p) => p.carry)
      .sort((a, b) => Math.abs(Number(b.carry!.day)) - Math.abs(Number(a.carry!.day)));
  return (
    <div className="lists">
      <Head name="Upcoming" more="Scheduled activity and price triggers" />
      {leaving ? <Say>{leaving.words}</Say> : null}
      {timed.length ? (
        <Group name="At a time" more="in">
          {timed.map((x) => (
            <Then key={x.id} x={x} />
          ))}
        </Group>
      ) : null}
      {near.length ? (
        <Group name="Nearest price triggers" more="Change · Distance">
          {near.map((x) => (
            <Then key={x.id} x={x} />
          ))}
        </Group>
      ) : (
        <Said {...waitingFor(plug)} />
      )}
      {funded.length ? (
        <Group name="What holding brings" more="a day">
          {funded.map((p) => (
            <Line
              key={p.market}
              to={coinOf(plug, p.market)}
              face={<Coin m={p.market} plug={plug} />}
              name={baseOf(plug, p.market)}
              more={p.side}
              a={<span className={tone(p.carry!.day)}>{cash(p.carry!.day, true)}</span>}
            />
          ))}
        </Group>
      ) : null}
    </div>
  );
}
export function ToldIs({ words, good, title }: { words: string; good: boolean; title?: string }): JSX.Element {
  const [at] = useState(() => Date.now()),
    all = useSoon().slice(0, 10);
  if (title)
    return (
      <div className="form receipt">
        <div className="slip">
          <h2>{title}</h2>
          <hr />
          <Say>{words}</Say>
        </div>
      </div>
    );
  return (
    <div className="form receipt">
      {good ? (
        <Slip title={plain(words)} at={hour(at)} />
      ) : (
        <div className="slip bad">
          <i className="mark">
            <Sign of="warn" />
          </i>
          <h2>It didn’t happen</h2>
          <small>{hour(at)}</small>
          <hr />
          <Say warn>{plain(words)}</Say>
        </div>
      )}
      {all.length ? (
        <Group name="Upcoming" more="Change · Distance">
          {all.map((x) => (
            <Then key={x.id} x={x} />
          ))}
        </Group>
      ) : null}
    </div>
  );
}

/** One line of what happened, as a slip of paper: what it was, what it did to his money, and the whole trade it belongs to. */
export function LineIs({ id }: { id: string }): JSX.Element {
  const plug = usePlug(),
    l = useKnown(plug.money?.activity({ id }))?.lines[0] ?? null,
    e = useKnown(plug.events)?.find((x) => x.id === id),
    x = l ?? e,
    t = useSomeRead(everyTrade(plug)).find((y) => l?.trade === y.id),
    made = useRecordOf(id),
    m = useMarket(x?.market),
    b = x?.market ? baseOf(plug, x.market) : null;
  if (!x) return <Head name="What happened" more="Reading…" />;
  const swap = swapOf(plug, x),
    paid = !!l && onlyPaid(l),
    more = l?.more ? /^([\d.]+) at ([\d.]+)$/.exec(l.more) : null,
    away = t ? (Number(t.exit) / Number(t.entry) - 1) * (t.side === 'long' ? 1 : -1) : 0;
  return (
    <div className="form receipt">
      {made ? (
        <OrderSlip made={made} title={plain(x.words) + byForce(l)} />
      ) : (
        <div className="slip">
          <i className="mark plain">{b ? <Face of={b} share={m?.group === 'stock'} /> : <Sign of={KIND[x.what] ?? 'line'} />}</i>
          <h2>{plain(x.words) + byForce(l)}</h2>
          {swap ? (
            <strong>{swap.came}</strong>
          ) : brought(x) ? (
            <strong className={tone(brought(x))}>{listed(x.what, brought(x)!, true)}</strong>
          ) : null}
          <small>
            {day(x.at)}, {hour(x.at)}
          </small>
          <hr />
          {swap ? (
            <>
              {swap.bought || !swap.sized ? null : <Tell name="Sold">{swap.coin}</Tell>}
              {swap.price ? <Tell name="Price">{priced(m, swap.price)}</Tell> : null}
              {swap.bought ? <Tell name="Worth">{cash(swap.usd)}</Tell> : null}
            </>
          ) : more ? (
            <Tell name={`At ${priced(m, more[2]!)}`}>
              {many(more[1]!)} {b}
            </Tell>
          ) : l?.more ? (
            <Say>{plain(l.more)}</Say>
          ) : null}
          {x.did && !more && !swap ? (
            <Tell name={`At ${priced(m, x.did.price)}`}>
              {many(x.did.size)} {b}
            </Tell>
          ) : null}
          {l ? (
            <>
              {paid ? null : (
                <Tell name={swap && !swap.bought ? 'Made by its price, after this fee' : 'Changed what you have by'}>
                  <Did of={l.effect} what={l.what} />
                </Tell>
              )}
              {l.fee === null ? (
                <Tell name="Fee inside it">not known</Tell>
              ) : !isZero(l.fee) ? (
                <Tell name={paid ? 'Fee' : 'Fee inside it'}>{booked(l.fee)}</Tell>
              ) : null}
            </>
          ) : null}
        </div>
      )}
      {t ? (
        <Group
          name={
            <>
              The whole <span className={t.side}>{t.side}</span>
            </>
          }
          more={`held ${long(t.closedAt - t.openedAt)}`}
        >
          <div className="g-lead">
            <strong className={tone(t.result)}>{cash(t.result, true)}</strong>
            <span>after fees and funding</span>
          </div>
          <div className="l-trip">
            <span>
              Entry price<b>{priced(m, t.entry)}</b>
            </span>
            <i className={away < 0 ? 'down' : 'up'}>
              <em>{pct(String(away), 1)}</em>
            </i>
            <span>
              Exit price<b>{priced(m, t.exit)}</b>
            </span>
          </div>
          {t.said ? <Tell name={`Planned PnL at ${stopNoun(t.side)}`}>{cash(t.said.amount, true)}</Tell> : null}
        </Group>
      ) : null}
      <div className="from-here">
        {plug.deal && made && trades(x.market) ? (
          <Line to={{ k: 'deal', market: x.market, id: made.record!.id }} face={<Sign of="chart" />} name="View trade history" />
        ) : null}
        {x.market ? (
          <Line to={coinOf(plug, x.market)} face={<Face of={b!} share={m?.group === 'stock'} />} name={`Open market · ${m?.name ?? b}`} />
        ) : (
          <Line to={{ k: 'worth' }} face={<Sign of="wallet" />} name="Everything you have" />
        )}
        {l?.move ? <Line to={{ k: 'move', id: l.move }} face={<Sign of="between" />} name="Where this money is" /> : null}
      </div>
    </div>
  );
}
/** The page behind the card on Home: the same sum, and every part of it. */
export function AwayIs(): JSX.Element {
  const plug = usePlug(),
    { from, away: was, is, checking, blank, without, last, still, why, of } = useSince(),
    away = useKnown(plug.daily?.away),
    events = useKnown(plug.events) ?? [],
    did = events.filter((e) => e.at > from && (was || e.what !== 'funding')).slice(0, 40),
    t = is ? told(is, 12) : null,
    trades = !!is && hasTrades(plug, is, blank, did),
    sum = (v: Dec): JSX.Element => (blank ? <span className="dim">–</span> : <span className={tone(v)}>{cash(v, true)}</span>);
  return (
    <div className="lists">
      <Head
        name={was ? 'Since you left' : 'In the last 24 hours'}
        more={checking || without ? last : was ? `${day(from)}, ${hour(from)}` : (last ?? '')}
      />
      {is && t ? (
        <>
          <div className="l-lead">
            <strong className={blank ? 'dim' : tone(is.made)}>{blank ? '–' : cash(is.made, true)}</strong>
            <span>
              {!blank && Number(is.put) ? (
                <>
                  <b>{cash(is.put.replace('-', ''))}</b> you {is.put.startsWith('-') ? 'took out' : 'added'} isn’t in it
                </>
              ) : (
                'in all'
              )}
            </span>
          </div>
          <Group name="What it is made of" more="price since then">
            {t.each.map((x) => (
              <Line
                key={x.asset}
                to={{ k: 'coin', id: known(plug.daily?.asset(x.asset).read())?.id ?? x.asset }}
                face={<Face of={x.asset} />}
                name={x.name}
                a={sum(x.made)}
                b={blank || x.share === null ? '' : <span className={tone(String(x.share), 4)}>{pct(String(x.share), 1)}</span>}
              />
            ))}
            {t.more > 0 || Number(t.rest) ? (
              <Line to={{ k: 'worth' }} face={<Sign of="line" />} name={t.name} a={sum(t.rest)} b="" />
            ) : null}
            {trades ? (
              <Line to={{ k: 'activity' }} face={<Sign of="chart" />} name="Your trades and other fees" a={sum(is.trades)} b="" />
            ) : null}
            {without ? <Say>{without}</Say> : !t.each.length && !Number(t.rest) && !trades ? <Say>{still}</Say> : null}
          </Group>
        </>
      ) : why ? (
        <Say>{notYet(why)}.</Say>
      ) : (
        <Said what="What changed" of={[plug.account, of]} />
      )}
      {did.length ? (
        <Group name="What happened" more="at">
          {did.map((e) => (
            <Line
              key={e.id}
              to={{ k: 'line', id: e.id }}
              face={e.market ? <Coin m={e.market} plug={plug} /> : <Sign of={KIND[e.what] ?? 'line'} />}
              name={plain(e.words)}
              a={<Made what={e.what} words={e.words} amount={brought(e)} />}
              b={when(e.at)}
            />
          ))}
        </Group>
      ) : null}
      {away?.told.length ? (
        <Group name="What we told you" more="at">
          {away.told.map((x) => (
            <Tell key={x.id} name={x.words || x.title}>
              {when(x.at)}
            </Tell>
          ))}
        </Group>
      ) : null}
    </div>
  );
}

/** To buy: the coins people know, the largest first, each with its day. */
export function Buy(): JSX.Element {
  const plug = usePlug(),
    go = useGo(),
    all = useKnown(plug.daily?.assets) ?? [],
    board = useKnown(plug.daily?.board),
    paths = useKnown(plug.daily?.paths?.('1D')),
    [text, set] = useState(''),
    can = buysWith(useKnown(plug.account)),
    list = useKept([all, !!board], () => biggest(all, (a) => toPixel(board?.rows[a.id]?.volume ?? '0'))),
    q = text.trim().toLowerCase();
  // A name containing the typed ticker must not take its place when Enter opens the first result.
  const matches = list.filter((a) => !q || a.symbol.toLowerCase().startsWith(q) || (a.name ?? '').toLowerCase().includes(q)),
    exact = q && matches.find((a) => a.symbol.toLowerCase() === q),
    shown = (exact ? [exact, ...matches.filter((a) => a !== exact)] : matches).slice(0, 60),
    row = (a: Asset): JSX.Element => (
      <button key={a.id} type="button" className="l-buy" onClick={() => go({ k: 'swap', id: a.id, way: 'buy' })}>
        <Face of={a.symbol} />
        <span className="name">
          {a.name ?? a.symbol}
          <small>{a.symbol}</small>
        </span>
        <SmallOf id={a.main} path={paths?.[a.id]} />
        <b>
          <Price id={a.own ?? a.main} />
        </b>
        <em>
          <Moved id={a.own ?? a.main} />
        </em>
      </button>
    );
  return (
    <div className="lists">
      <Head name="Buy a coin" more={can ? `You can use ${gets(can)}` : 'Pick one, then say how much'} />
      <label className="small-field wide l-find">
        <Sign of="find" />
        <input
          data-main=""
          value={text}
          placeholder="Bitcoin, or any other"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => set(e.target.value)}
          onKeyDown={(e) => {
            if (shown[0] && pressedEnter(e)) go({ k: 'swap', id: shown[0].id, way: 'buy' });
          }}
        />
      </label>
      <div className="l-rows">
        {shown.map(row)}
        {!shown.length ? (
          <Said
            className="say-so"
            what="The coins you can buy"
            of={[plug.daily?.assets]}
            none={q ? 'No coin has that name.' : 'No coin can be bought here right now.'}
          />
        ) : null}
      </div>
    </div>
  );
}

export function ClosedList({ selection }: { selection: Selection }): JSX.Element {
  const list = useClosedList(selection),
    sum = (v: string | undefined) => (v === undefined ? 'Unknown' : <span className={tone(v)}>{booked(v, true)}</span>);
  return (
    <div className="lists">
      <Head name="Closed trades" more={list.subtitle} />
      {list.why || list.gap ? <Say>{list.why || list.gap}</Say> : null}
      {list.total != null ? (
        <Group name="Net PnL" more={sum(list.total)}>
          {list.facts?.map((x) => (
            <Line key={x.name} name={x.name} more={x.more} b={sum(x.amount)} />
          ))}
        </Group>
      ) : null}
      {list.count ? (
        <Group name={list.count} more="Net PnL">
          {list.rows?.map((t) => (
            <Line key={t.id} name={t.name} more={t.more} {...(t.to ? { to: t.to } : {})} b={sum(t.amount)} />
          ))}
          {list.older ? <Line name="Show older" press={list.older} /> : null}
        </Group>
      ) : null}
    </div>
  );
}
