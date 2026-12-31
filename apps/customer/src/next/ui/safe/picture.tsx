/**
 * An answer about the whole account, drawn: the account now and then on one strip, with each trade's part cut out of it, and under it one line for each
 * trade with its own way, all on one scale. It works nothing out; every figure stands in `AccountPicture`. The desk, Home and the phone each give it
 * their own ink (`picture.css` has the layout, their own style sheet the rest).
 */
import { useState, type CSSProperties, type JSX, type ReactNode } from 'react';
import type { AccountPicture, PictureCase, PictureRow } from '../../base/command/account-picture.ts';
import { abs, add, cmp, div, isZero, max, sign, sub, toPixel } from '../../base/dec.ts';
import { noStopStatus, stopCap, stopNoun } from '../../base/stop-words.ts';
import type { Dec, MarketId } from '../../plug.ts';
import './picture.css';

/** How this screen writes its figures. */
export interface Ink {
  cash(of: Dec, signed?: boolean): string;
  price(market: MarketId, of: Dec): string;
  /** "2.0%", without a sign. */
  far(of: Dec): string;
  face?(row: PictureRow): ReactNode;
}
/** What a bad day costs is said in whole dollars, so its line has no cents either. */
const written = (ink: Ink, of: Dec, at: PictureCase): string =>
  at === 'worst day' || at === 'ten' ? ink.cash(of, true).replace(/\.00$/, '') : ink.cash(of, true);
const at = (share: number): string => `${Math.round(share * 1e4) / 100}%`;
const ENDS: Record<Exclude<PictureCase, null>, string> = {
  stop: 'Ends at its stop',
  target: 'Ends at its target',
  liquidation: 'Is liquidated',
  open: 'Stays open',
  'worst day': '',
  ten: '',
};

export function Picture({
  of: x,
  ink,
  act,
  press,
  walked,
}: {
  of: AccountPicture;
  ink: Ink;
  /** What Enter does with the trade that stands out. */
  act?: string | null;
  press?: () => void;
  /** The trade that the arrow keys stand on: its marks say what they are, as they do under the pointer. */
  walked?: number | null;
}): JSX.Element {
  const move = x.of === 'move',
    stopCol = x.rows.some((r) => r.side === 'short') ? 'Auto-close' : 'Auto-sell';
  return (
    <div className="ap" data-of={x.of}>
      {x.now === null ? null : <Strip x={x} now={x.now} ink={ink} />}
      <div className="ap-rows" role="table" aria-label={move ? 'What each trade does' : 'Each open trade'}>
        <div className="ap-head" role="row">
          {(move
            ? ['Trade', 'Price now', 'Price then', 'How it ends', 'Change']
            : ['Trade', 'Price now', stopCol, 'Liquidation', x.beforeFees ? 'Cost before fees' : 'Cost']
          ).map((w) => (
            <span key={w} role="columnheader">
              {w}
            </span>
          ))}
        </div>
        <Lines x={x} ink={ink} act={act ?? null} press={press} walked={walked ?? null} />
      </div>
    </div>
  );
}

/** The account as one bar, true to scale from nothing to all of it. What is lost is cut off its end; what is won stands behind it. */
function Strip({ x, now, ink }: { x: AccountPicture; now: Dec; ink: Ink }): JSX.Element {
  const own = x.parts.filter((p) => p.own),
    // Cut from the end, so that they stand from the left as the lines do from the top.
    lost = x.parts.filter((p) => sign(p.makes) < 0).reverse(),
    won = x.parts.filter((p) => sign(p.makes) > 0),
    whole = max(now, add(now, '0', ...won.map((p) => p.makes))),
    of = (a: Dec): number => (sign(whole) > 0 ? Math.min(1, Math.max(0, toPixel(div(a, whole, 'half-up')))) : 0);
  let edge = now;
  const cut = lost.map((p) => {
    const from = add(edge, p.makes);
    edge = from;
    return { ...p, from: of(from), wide: of(abs(p.makes)) };
  });
  const stays = of(edge);
  let top = now;
  const more = won.map((p) => {
    const from = of(top);
    top = add(top, p.makes);
    return { ...p, from, wide: of(p.makes) };
  });
  const up = x.change !== null && sign(x.change) > 0,
    share = x.change !== null && sign(now) > 0 ? div(abs(x.change), now, 'half-up') : null,
    then = (
      <span className="ap-then">
        {x.says} <b>{x.after === null ? x.unsaid : ink.cash(x.after)}</b>
      </span>
    ),
    is = (
      <span className="ap-now">
        Account now <b>{ink.cash(now)}</b>
      </span>
    );
  return (
    <div className="ap-strip" data-up={up || undefined}>
      <div className="ap-ends">
        {up ? is : then}
        {up ? then : is}
      </div>
      <div className="ap-bar" aria-hidden data-open={x.change === null || undefined}>
        <i className="ap-stays" style={{ width: at(stays) }} />
        {[...cut, ...more].map((p) => (
          <i
            key={p.key}
            className="ap-part"
            data-at={p.at ?? undefined}
            data-way={sign(p.makes) > 0 ? 'up' : 'down'}
            data-own={p.own}
            style={{ insetInlineStart: at(p.from), width: `max(3px, ${at(p.wide)})` }}
          >
            <b>{p.name}</b>
          </i>
        ))}
      </div>
      {x.change === null || isZero(x.change) ? null : (
        <div className="ap-change" data-way={up ? 'up' : 'down'} style={{ '--ap-at': at(up ? of(now) : stays) } as CSSProperties}>
          <b>{written(ink, x.change, x.parts[0]?.at ?? null)}</b>
          {share === null ? null : <span>{ink.far(share)} of the account</span>}
          {x.beforeFees ? <span className="ap-fees">before fees</span> : null}
        </div>
      )}
      {own.length || x.left?.length ? (
        <div className="ap-own">
          {own.map((p) => (
            <span key={p.key} data-way={sign(p.makes) > 0 ? 'up' : 'down'}>
              {p.name} <b>{ink.cash(p.makes, true)}</b>
            </span>
          ))}
          {x.left?.map((words) => (
            <span key={words}>{words}</span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Round steps for a scale that ends there, never more than six of them. */
function steps(end: number): number[] {
  const step = [0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5].find((s) => end / s <= 6) ?? 1,
    out: number[] = [];
  for (let v = step; v < end * 0.985; v += step) out.push(v);
  return out;
}
const pixel = (a: Dec | null): number | null => (a === null ? null : toPixel(a));
/** How far the scale goes: to the furthest thing that is drawn. A forced close further than half the price away lies beyond it. */
function reach(x: AccountPicture): number {
  const near = x.rows.flatMap((r) => [pixel(x.of === 'move' ? r.goes : r.away), pixel(r.move)].filter((v): v is number => v !== null)),
    rooms = x.of === 'move' ? [] : x.rows.flatMap((r) => (r.room !== null && !r.never ? [Math.min(0.5, toPixel(r.room))] : [])),
    most = Math.max(...near, ...rooms, 0.02);
  return x.of === 'move' ? most : most * 1.03;
}

function Lines({
  x,
  ink,
  act,
  press,
  walked,
}: {
  x: AccountPicture;
  ink: Ink;
  act: string | null;
  press?: () => void;
  walked: number | null;
}): JSX.Element {
  const [over, point] = useState<string | null>(null),
    told = x.rows.find((r) => r.market === over) ?? (walked === null ? undefined : x.rows[walked]);
  const end = reach(x),
    ticks = steps(end),
    move = x.of === 'move';
  return (
    <>
      {x.rows.map((r) => (
        <div
          key={r.market}
          role="row"
          className="ap-row"
          data-cover={move ? undefined : r.cover}
          data-leads={r.leads || undefined}
          onMouseDown={r.leads ? (e) => e.preventDefault() : undefined}
          data-press={(r.leads && !!press) || undefined}
          data-on={r === told || undefined}
          onPointerEnter={(e) => {
            if (e.pointerType === 'mouse') point(r.market);
          }}
          onPointerLeave={() => point(null)}
          onClick={r.leads && press ? press : () => point(over === r.market ? null : r.market)}
        >
          <span role="cell" className="ap-trade">
            {ink.face?.(r)}
            <b>{r.name}</b>
            <small className={r.side}>
              {r.side === 'long' ? 'Long' : 'Short'} {r.leverage}×
            </small>
          </span>
          <span role="cell" data-name="Now">
            {ink.price(r.market, r.now)}
          </span>
          {move ? (
            <>
              <span role="cell" data-name="Then">
                {r.there === null ? 'Not known' : ink.price(r.market, r.there)}
              </span>
              <span role="cell" className="ap-end" data-name="">
                {r.at === 'stop' ? `Ends at ${stopNoun(r.side)}` : r.at ? ENDS[r.at] : 'Not known'}
              </span>
            </>
          ) : (
            <>
              <span role="cell" className="ap-stop" data-name={r.stop === null ? '' : stopCap(r.side)}>
                <Stop r={r} ink={ink} act={act} />
              </span>
              <span role="cell" data-name="Liq.">
                {r.never ? (
                  'None'
                ) : r.liquidation === null ? (
                  <em>Not known</em>
                ) : (
                  <>
                    {ink.price(r.market, r.liquidation)} {r.room === null ? null : <small>{ink.far(r.room)}</small>}
                  </>
                )}
              </span>
            </>
          )}
          <span
            role="cell"
            className="ap-cost"
            data-name=""
            data-way={r.makes === null ? undefined : sign(r.makes) > 0 ? 'up' : isZero(r.makes) ? undefined : 'down'}
          >
            {!move && r.makes !== null && r.at !== 'stop' ? (
              <small>
                {r.at === 'worst day'
                  ? `worst day${r.move === null ? '' : ` ${ink.far(r.move)}`}`
                  : `${r.side === 'long' ? 'falls' : 'rises'} 10%`}{' '}
              </small>
            ) : null}
            {r.makes === null ? <em>{x.reading ? 'Reading…' : 'Not known'}</em> : <b>{written(ink, r.makes, r.at)}</b>}
          </span>
          <Way r={r} end={end} ticks={ticks} move={move} />
        </div>
      ))}
      <div className="ap-scale" aria-hidden>
        {told ? (
          apart(marksOf(told, end, move, ink)).map((tag, n) => (
            <i
              key={tag.map((m) => m.what).join()}
              className="ap-tag"
              data-end={tag[0]!.at < 0.14 ? 'start' : tag.at(-1)!.at > 0.86 ? 'end' : undefined}
              style={{ insetInlineStart: at((tag[0]!.at + tag.at(-1)!.at) / 2) }}
            >
              {n === 0 && x.rows.length > 1 ? <b>{told.name}</b> : null}
              {tag.map((m) => (
                <span key={m.what}>
                  {m.what} <b>{m.price}</b>
                </span>
              ))}
            </i>
          ))
        ) : (
          <>
            <i style={{ insetInlineStart: '0%' }}>Now</i>
            {ticks.map((v) => (
              <i key={v} data-far={v / end > 0.8 ? 'far' : v / end > 0.6 ? 'mid' : undefined} style={{ insetInlineStart: at(v / end) }}>
                {`${Math.round(v * 1000) / 10}%`}
              </i>
            ))}
            <span>{move ? x.says : 'price against you'}</span>
          </>
        )}
      </div>
    </>
  );
}
function Stop({ r, ink, act }: { r: PictureRow; ink: Ink; act: string | null }): JSX.Element {
  if (r.cover === 'none')
    return (
      <>
        <strong>{noStopStatus(r.side)}</strong>
        {r.leads && act ? <kbd>Enter</kbd> : null}
      </>
    );
  if (r.cover === 'fired') return <strong>Filling now</strong>;
  if (r.stop === null) return <em>Not known</em>;
  return (
    <>
      {ink.price(r.market, r.stop)}{' '}
      {r.cover === 'whole' ? (
        r.away === null ? null : (
          <small>{ink.far(r.away)}</small>
        )
      ) : (
        <strong>{r.cover === 'part' ? 'for a part' : 'too late'}</strong>
      )}
    </>
  );
}
/** The way the price can go against the trade: to its stop where it has one, else all the way to the forced close. Every line has the same scale. */
function Way({ r, end, ticks, move }: { r: PictureRow; end: number; ticks: readonly number[]; move: boolean }): JSX.Element {
  const on = (v: number): string => at(Math.min(1, v / end)),
    stop = r.cover === 'none' ? null : pixel(r.away),
    room = r.never ? null : pixel(r.room),
    goes = pixel(r.goes),
    stands = r.there === null ? null : Math.abs(toPixel(div(sub(r.there, r.now), r.now, 'half-up'))),
    open = move
      ? (stands ?? 0)
      : r.cover === 'whole' && stop !== null
        ? stop
        : r.cover === 'unread' || r.cover === 'fired'
          ? 0
          : (room ?? end),
    good = move && r.makes !== null && cmp(r.makes, '0') > 0;
  const worst = !move && r.cover !== 'whole' && r.move !== null ? toPixel(r.move) : null;
  return (
    <span className="ap-way" aria-hidden>
      {ticks.map((v) => (
        <i key={v} className="ap-tick" style={{ insetInlineStart: at(v / end) }} />
      ))}
      {move && goes !== null && goes > open ? (
        <i className="ap-past" style={{ insetInlineStart: on(open), width: on(goes - open) }} />
      ) : null}
      <i className="ap-open" data-way={good ? 'up' : 'down'} style={{ width: `max(2px, ${on(open)})` }} />
      {worst !== null ? <i className="ap-worst" style={{ insetInlineStart: on(worst) }} /> : null}
      {stop !== null && stop <= end && (!move || r.at === 'stop') ? <i className="ap-at" style={{ insetInlineStart: on(stop) }} /> : null}
      {room !== null && room <= end ? <i className="ap-gone" style={{ insetInlineStart: on(room) }} /> : null}
    </span>
  );
}
interface Mark {
  readonly what: string;
  /** Its place on the scale, 0 to 1. */
  readonly at: number;
  readonly price: string;
}
/** The marks on a trade's line, with their prices. They stand on the scale while somebody points at that trade. */
function marksOf(r: PictureRow, end: number, move: boolean, ink: Ink): Mark[] {
  const marks: Mark[] = [],
    add = (what: string, at: number | null, price: Dec | null): void => {
      if (at !== null && at <= end && price !== null) marks.push({ what, at: at / end, price: ink.price(r.market, price) });
    };
  if (r.cover !== 'none' && (!move || r.at === 'stop')) add(stopCap(r.side), pixel(r.away), r.stop);
  if (!move && r.cover !== 'whole') add(r.at === 'ten' ? '10% away' : 'Worst day', pixel(r.move), r.there);
  if (move && r.at !== 'stop' && r.at !== 'liquidation')
    add(
      r.at === 'target' ? 'Target' : 'Then',
      r.there === null ? null : Math.abs(toPixel(div(sub(r.there, r.now), r.now, 'half-up'))),
      r.there,
    );
  if (!r.never) add('Liquidation', pixel(r.room), r.liquidation);
  return marks;
}
/** From the nearest price on. Two that stand too close for a word each share one tag, in their order. */
function apart(marks: readonly Mark[]): Mark[][] {
  const tags: Mark[][] = [];
  for (const m of [...marks].sort((a, b) => a.at - b.at)) {
    const last = tags.at(-1);
    if (last && m.at - last.at(-1)!.at < 0.3) last.push(m);
    else tags.push([m]);
  }
  return tags;
}
