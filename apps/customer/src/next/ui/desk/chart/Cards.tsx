/** Beside the pointer: what a price would make of the account, what a pulled line would mean, and what was bought or sold there. */
import { useId, useLayoutEffect, useMemo, useRef } from 'react';
import { wholeOf } from '../../../base/aside';
import { atThat } from '../../../base/at-price';
import { abs, cmp, div, sub, toPixel } from '../../../base/dec';
import { dollars } from '../../../base/dollars';
import { aheadAt, atExit, losesAt, lossAtStop, winsAt } from '../../../base/exits.ts';
import { metNoun } from '../../../base/stop-words.ts';
import type { Dec, Market, Position } from '../../../plug';
import { cash, day, makes, pct, price, time as clock, tone, units, useFeed, usePlug, val } from '../core';
import { OneClick } from '../one-click';
import { entryOf, madeAt, useHands } from '../parts';
import { several } from '../protection';
import { useDaily, useHorizon } from './Band';
import { signed, useSlot } from './Chart';
import { timesRisk } from './marks';
import { noiseWords, reached } from './noise';
import { growing, onTheWay } from './point';
import { PointActions } from './PointActions';
import type { Card, Stage } from './stage';

/** What stands beside the pointer. */
export function Beside({ stage, m }: { stage: Stage; m: Market }) {
  const card = useSlot(stage.card),
    ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current,
      box = el?.parentElement;
    if (!el || !card || !box) return;
    // Batch all layout reads before any style writes so hovering doesn't force two synchronous layouts per frame.
    const boxW = box.clientWidth,
      boxH = box.clientHeight;
    let w = el.offsetWidth,
      h = el.offsetHeight;
    // What is pulled stands between the price and the hand: the words go to the other side of the line, or left of the last candles.
    const below = card.is === 'drag' && card.y > stage.yAt(stage.now),
      room = card.is === 'drag' && (below ? card.y + h + 44 < boxH : card.y - h - 14 > 4);
    if (card.is === 'point') {
      // Keep the candle clear. The shortest route into the actions is sideways.
      const right = stage.plotWidth - card.x,
        left = card.x;
      const space = Math.max(left, right) - 22;
      const hasActions = !!el.querySelector('.pointActions');
      const nextMax = Math.max(0, space) + 'px';
      const nextVis = space < 140 ? 'hidden' : '';
      const shrunk = w > space && el.style.maxWidth !== nextMax;
      if (el.style.maxWidth !== nextMax) el.style.maxWidth = nextMax;
      if (el.style.visibility !== nextVis) el.style.visibility = nextVis;
      if (shrunk) {
        w = el.offsetWidth;
        h = el.offsetHeight;
      }
      const x = right >= w + 22 || right >= left ? card.x + 18 : card.x - w - 18;
      const y = card.y - h + (hasActions ? 32 : -14);
      el.style.transform = 'translate(' + Math.round(x) + 'px,' + Math.round(Math.max(4, Math.min(boxH - h - 28, y))) + 'px)';
      return;
    }
    const x = card.is === 'drag' ? card.x - w - (room ? 14 : 150) : card.x + 18 + w > boxW - 90 ? card.x - w - 18 : card.x + 18;
    const y =
      card.is === 'drag'
        ? room
          ? below
            ? card.y + 14
            : card.y - h - 14
          : card.y - h / 2
        : card.y - h - 14 < 4
          ? card.y + 16
          : card.y - h - 14;
    el.style.transform = `translate(${Math.round(Math.max(4, x))}px,${Math.round(Math.max(4, Math.min(boxH - h - 28, y)))}px)`;
  });
  if (!card) return null;
  if (card.is === 'point') return <PointCard at={ref} card={card} m={m} stage={stage} />;
  if (card.is === 'drag') return <DragCard at={ref} card={card} m={m} />;
  return (
    <div className="atPointer" ref={ref}>
      {card.fills.slice(0, 4).map((f) => (
        <div className="pair" key={f.id}>
          <span>
            {f.side === 'buy' ? 'Bought' : 'Sold'} {units(f.size)}
          </span>
          <span>{price(f.price, m)}</span>
        </div>
      ))}
      {card.fills.length > 4 && <p className="quiet">and {card.fills.length - 4} more</p>}
      {card.fills[0] && (
        <p className="quiet">
          {day(card.fills[0].at)} {clock(card.fills[0].at)}
        </p>
      )}
    </div>
  );
}
type Of<K extends Card['is']> = Extract<Card, { is: K }>;
type Spot = { at: React.RefObject<HTMLDivElement | null> };
/** Point at any price, and the whole account answers. */
function PointCard({ card, m, at, stage }: { card: Of<'point'>; m: Market; stage: Stage } & Spot) {
  const plug = usePlug(),
    account = useFeed(plug.account),
    positions = useFeed(plug.positions),
    orders = val(useFeed(plug.orders)) ?? [],
    q = val(plug.quote(m.id).read());
  const mine = val(positions)?.find((p) => p.market === m.id),
    a = val(account),
    now = q?.mark;
  const away = now ? div(sub(card.price, now), now, 'half-up') : null;
  const live = account.is === 'known' && positions.is === 'known' && !!mine && !!a;
  const r = live ? plug.whatIf({ [m.id]: card.price }) : null,
    here = r?.positions.find((p) => p.market === m.id);
  const change = r && r.equity !== null ? (r.change ?? null) : null;
  const fills = now ? onTheWay(orders, m.id, now, card.price) : [];
  const fired = here?.ends ?? null,
    worth = here && atThat(here);
  const room = mine?.liquidation && !fired ? div(abs(sub(card.price, mine.liquidation)), card.price, 'half-up') : null;
  const roomy = stage.wide >= 460;
  return (
    <div className={'atPointer' + (roomy ? '' : ' tight')} ref={at}>
      <div className="first" style={live ? undefined : { margin: 0 }}>
        <b>{price(card.price, m)}</b>
        {away && <span className={tone(away)}>{pct(away)}</span>}
      </div>
      {r && (
        <>
          {roomy && change && <Curve stage={stage} m={m} at={card.price} equity={r.equity} pos={mine} />}
          <div className="worth">
            <b>{cash(r.equity)}</b>
            {change && <span className={tone(change)}>{signed(change)}</span>}
          </div>
          <div className="pair">
            <span>
              {m.base} {mine!.side}
            </span>
            <span className={tone(worth)}>{worth ? makes(worth) : 'Unknown'}</span>
          </div>
          {room && (
            <div className="pair">
              <span>To liquidation</span>
              <span className={cmp(room, '0.03') < 0 ? 'neg' : ''}>{pct(room, 1, false)}</span>
            </div>
          )}
          {fired && (
            <p className={fired === 'target' ? 'pos' : 'warn'}>
              {fired === 'liquidation'
                ? 'Liquidated on the way, at ' +
                  price(here!.price ?? mine!.liquidation, m) +
                  '. This is the least it costs' +
                  (r.worst ? ', at worst ' + makes(r.worst) : '') +
                  '.'
                : 'Your ' +
                  metNoun(fired, mine!.side) +
                  ' closes it on the way, at ' +
                  price(fired === 'stop' ? mine!.stop?.trigger : mine!.target?.trigger, m)}
            </p>
          )}
          {r.unsure && <p className="warn">A liquidation on the way can’t be ruled out.</p>}
          {fills.length > 0 && (
            <p>
              {fills.length === 1
                ? (fills[0]!.side === 'buy' ? 'Your buy' : 'Your sell') + ' at ' + price(fills[0]!.price, m) + ' fills on the way'
                : fills.length + ' of your orders fill on the way'}
            </p>
          )}
          {fired !== 'liquidation' && <PointActions row={mine!} price={card.price} waiting={growing(fills, mine!)} />}
        </>
      )}
      {!mine && positions.is === 'known' && roomy && away && now && <Untaken m={m} at={card.price} now={now} away={away} />}
      <OneClick part="chart" m={m} price={card.price} />
    </div>
  );
}
/** Without a position the price still answers: what the order in the ticket would make of it, and how often the market goes that far. */
function Untaken({ m, at, now, away }: { m: Market; at: Dec; now: Dec; away: Dec }) {
  const held = val(useFeed(useHands().held)),
    [within] = useHorizon(),
    daily = useDaily(m, within);
  const plan = held?.draft.market === m.id && held.preview.size ? held : null,
    long = plan?.draft.side === 'long',
    size = plan?.preview.size;
  const ends = (p: Dec | undefined, kind: 'stop' | 'target') =>
    !!p && p !== 'none' && (cmp(at, p) === 0 || cmp(at, p) < 0 === (long === (kind === 'stop')));
  const orders = plan?.draft.do === 'ladder' ? plan.draft.count : 1,
    from = (plan?.draft.do === 'open' ? plan.draft.when : null) ?? (plan && entryOf(plan)) ?? now,
    liquidation = plan?.preview.liquidation.after;
  // Without a stop that comes first, the exchange ends the trade there: farther away it makes no more.
  const gone = !!liquidation && plan?.draft.stop === 'none' && (long ? cmp(at, liquidation) <= 0 : cmp(at, liquidation) >= 0);
  // Past the first of several targets a part is closed already, and no one figure is true for all of it.
  const parted = !!plan?.preview.targets && ends(plan.draft.target, 'target');
  const end = plan ? (ends(plan.draft.stop, 'stop') ? 'stop' : ends(plan.draft.target, 'target') ? 'target' : null) : null;
  const result =
    !plan || !size || parted
      ? null
      : gone
        ? madeAt(plan, from, liquidation)
        : end === 'stop'
          ? lossAtStop(plan.preview)
          : end === 'target'
            ? winsAt(plan.preview)
            : madeAt(plan, from, at);
  const far = Math.abs(Number(away)),
    way = cmp(at, now) < 0 ? ('down' as const) : ('up' as const),
    n = daily && far >= 0.002 ? reached(daily, within, way, far, Date.now()) : null;
  return (
    <>
      {result && size && (
        <>
          <div className="worth">
            <b className={tone(result)}>{makes(result)}</b>
            <span>{gone ? 'or more, liquidated at ' + price(liquidation, m) : end ? 'at its ' + end : 'before fees'}</span>
          </div>
          <div className="pair">
            <span>
              The {long ? 'long' : 'short'} in your ticket{orders > 1 && ', all ' + orders + ' filled'}
            </span>
            <span>
              {units(size)} {m.base}
            </span>
          </div>
        </>
      )}
      {n && n.of > 0 && <p>{noiseWords(m.base, within, way, n)}.</p>}
    </>
  );
}
/** What the account is worth over all prices on the screen: flat where a stop or a target has ended the trade. */
function Curve({ stage, m, at, equity, pos }: { stage: Stage; m: Market; at: Dec; equity: Dec | null; pos?: Position }) {
  const plug = usePlug(),
    positions = useFeed(plug.positions),
    range = stage.shows();
  const key = range.map((v) => v.toPrecision(4)).join() + '|' + Math.floor(Date.now() / 1500) + '|' + positions.is;
  const worth = (v: Dec) => {
    const e = plug.whatIf({ [m.id]: v }).equity;
    return e == null ? NaN : toPixel(e);
  };
  const draw = () => {
    const [lo, hi] = range as [number, number];
    // Account equity vs one market price is piecewise linear with kinks at stop/target/liquidation/mark:
    // combine 13 grid points with those exact levels instead of 33 uniform whatIf calls.
    const samples: number[] = [];
    for (let i = 0; i <= 12; i++) samples.push(lo + ((hi - lo) * i) / 12);
    const mark = val(plug.quote(m.id).read())?.mark;
    for (const level of [mark, pos?.stop?.trigger, pos?.target?.trigger, pos?.liquidation]) {
      const n = level ? Number(level) : NaN;
      if (Number.isFinite(n) && n > lo && n < hi) samples.push(n);
    }
    samples.sort((a, b) => a - b);
    const seen = new Set<string>();
    const pts: (readonly [number, number])[] = [];
    for (const s of samples) {
      const v = stage.exact(s);
      if (seen.has(v)) continue;
      seen.add(v);
      pts.push([Number(v), worth(v)] as const);
    }
    const ys = pts.map((p) => p[1]),
      a = Math.min(...ys),
      b = Math.max(...ys),
      account = val(plug.account.read()),
      own = account && wholeOf(account).equity,
      now = own == null ? a : toPixel(own);
    return { d: (v: number) => ((v - lo) / (hi - lo)) * 200, y: (e: number) => (b === a ? 18 : 33 - ((e - a) / (b - a)) * 30), pts, now };
  };
  // `key` stands for the range and the moment: worked out every second and a half, not at every move.
  const kept = useRef<{ key: string; line: ReturnType<typeof draw> } | null>(null);
  if (kept.current?.key !== key) kept.current = { key, line: draw() };
  const { line } = kept.current;
  const x = line.d(Number(at)),
    y = line.y(equity == null ? NaN : toPixel(equity)),
    zero = line.y(line.now),
    up = y <= zero;
  const path = line.pts.map(([p, e], i) => (i ? 'L' : 'M') + line.d(p).toFixed(1) + ' ' + line.y(e).toFixed(1)).join(''),
    fill = useId();
  return (
    <svg className="curve" viewBox="0 0 200 36" preserveAspectRatio="none" aria-hidden style={{ color: up ? 'var(--up)' : 'var(--down)' }}>
      <defs>
        <clipPath id={fill}>
          <rect
            x={Math.min(x, line.d(toPixel(val(plug.quote(m.id).read())?.mark ?? at)))}
            y="0"
            width={Math.max(1, Math.abs(x - line.d(toPixel(val(plug.quote(m.id).read())?.mark ?? at))))}
            height="36"
          />
        </clipPath>
      </defs>
      <path d={'M0 ' + zero + 'H200'} stroke="var(--edge)" vectorEffect="non-scaling-stroke" />
      <path d={path + `L200 ${zero}L0 ${zero}Z`} fill="currentColor" opacity=".17" clipPath={`url(#${fill})`} />
      <path d={path} fill="none" stroke="var(--control)" strokeWidth="1.2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      <path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        vectorEffect="non-scaling-stroke"
        strokeLinejoin="round"
        clipPath={`url(#${fill})`}
      />
      <path d={`M${x} ${y}h.001`} stroke="var(--fg)" strokeWidth="6" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
/** What a stop, a target or an order would mean at the price it is dragged to. */
function DragCard({ card, m, at }: { card: Of<'drag'>; m: Market } & Spot) {
  const plug = usePlug(),
    held = val(useFeed(useHands().held)),
    [within] = useHorizon(),
    daily = useDaily(m, within);
  const q = val(useFeed(useMemo(() => plug.quote(m.id), [plug, m.id]))),
    mine = val(useFeed(plug.positions))?.find((p) => p.market === m.id);
  const drafted = card.mark.kind.startsWith('draft'),
    plan = drafted && held?.draft.market === m.id ? held : null;
  const preview = plan ? plan.preview : card.draft ? plug.preview(card.draft) : null;
  const no = preview?.problems.find((p) => p.weight === 'stops')?.words,
    refused = no && dollars(no);
  const away = q?.mark ? div(sub(card.price, q.mark), q.mark, 'half-up') : null;
  const stands = card.still && !drafted ? (card.as === 'stop' ? mine?.stop : mine?.target) : null;
  // Of several targets the one in the hand speaks for its own part.
  const one = card.as === 'target' ? preview?.targets?.find((x) => cmp(x.at, card.price) === 0) : undefined;
  const result = stands
    ? atExit(stands)
    : card.as === 'stop'
      ? losesAt(plan?.draft ?? card.draft, preview)
      : card.as === 'target'
        ? preview?.targets
          ? (one?.makes ?? null)
          : winsAt(preview)
        : null;
  const fromNow = card.as !== 'price' && (one ? !!one.ahead : stands ? stands.ahead !== undefined : aheadAt(preview, card.as) !== null);
  const parts = stands ? several(mine, card.as === 'stop' ? 'stop' : 'target') : 0;
  const kept = result && cmp(result, '0') >= 0,
    win = stands ? atExit(mine?.target) : winsAt(preview),
    lose = stands ? atExit(mine?.stop) : losesAt(plan?.draft ?? card.draft, preview),
    r = win && lose && cmp(lose, '0') < 0 ? timesRisk(win, lose) : null;
  const before = !card.still && card.as === 'stop' && !drafted && card.mark.kind === 'stop' ? atExit(mine?.stop) : null;
  const more = before && result ? sub(before, result) : null;
  const side = plan ? plan.draft.side : mine?.side;
  const from = (plan && entryOf(plan)) ?? q?.mark;
  const way = side === 'short' ? 'up' : 'down';
  const far = from && card.as === 'stop' ? Math.abs(toPixel(card.price) / Number(from) - 1) : 0;
  const n = card.as === 'stop' && daily && far > 0 ? reached(daily, within, way, far, Date.now()) : null;
  const name = card.mark.kind === 'entry' ? (card.as === 'stop' ? 'New stop loss' : 'New take profit') : card.mark.name;
  return (
    <div className="atPointer wide" ref={at} role="status">
      <div className="first">
        <span>{name}</span>
        <b>{price(card.price, m)}</b>
      </div>
      {refused ? (
        <p className="warn">{refused}</p>
      ) : (
        <>
          {result != null && (
            <div className="worth">
              <b className={tone(result)}>{makes(result)}</b>
              <span>
                {kept && card.as === 'stop'
                  ? 'kept at least'
                  : (card.as === 'stop' ? 'lost' : 'won') +
                    (parts ? ' at ' + (parts === 2 ? 'both ' : 'all ' + parts + ' ') + card.as + 's' : ' if it fires') +
                    (fromNow ? ', from now' : '')}
              </span>
            </div>
          )}
          <div className="pair">
            <span>From the price now</span>
            <span>{away ? pct(away) : 'Unknown'}</span>
          </div>
          {r && (
            <div className="pair">
              <span>Reward/risk</span>
              <span>{Number(r).toFixed(2)}R</span>
            </div>
          )}
          {more && cmp(more, '0') !== 0 && (
            <div className="pair">
              <span>Against now</span>
              <span className={cmp(more, '0') > 0 ? 'neg' : 'pos'}>
                {cmp(more, '0') > 0 ? cash(more) + ' more at risk' : cash(abs(more)) + ' less at risk'}
              </span>
            </div>
          )}
          {card.as === 'price' && preview?.value && (
            <div className="pair">
              <span>{plan?.draft.do === 'ladder' ? 'Value of all ' + plan.draft.count : 'Order value'}</span>
              <span>{cash(preview.value)}</span>
            </div>
          )}
          {n && n.of > 0 && <p>{noiseWords(m.base, within, way, n)}.</p>}
        </>
      )}
      {(!card.still || card.mark.drag) && (
        <p className="quiet">
          {card.still
            ? card.as === 'stop' && parts
              ? 'Drag to move it: it takes the place of the others'
              : drafted
                ? 'Not placed yet. Drag to move it'
                : 'Drag to move it'
            : (card.mark.kind === 'alert' || card.mark.kind === 'wait'
                ? 'Let go to set it here'
                : refused && !drafted
                  ? 'Let go and it stays where it was'
                  : drafted
                    ? 'Let go to keep it in the order'
                    : 'Let go to review') + ' · Esc puts it back'}
        </p>
      )}
    </div>
  );
}
