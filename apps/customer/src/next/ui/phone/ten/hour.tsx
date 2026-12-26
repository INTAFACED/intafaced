/**
 * The half hour before, minute by minute, and the room of the ten minutes that nobody has seen yet. A stop stands in it as a line with a grip, and
 * the thumb pulls it: anywhere on the chart, because a finger covers the line it wants to take.
 */
import { memo, useLayoutEffect, useMemo, useRef, useState, type JSX, type KeyboardEvent, type PointerEvent } from 'react';
import { add, cmp, fromPixel, max, min, sub, toPixel } from '../../../base/dec.ts';
import { coin, figure } from '../../../base/recorded-words.ts';
import { clockTime } from '../../../base/shared.ts';
import { stopNoun } from '../../../base/stop-words.ts';
import type { Dec } from '../../../plug.ts';
import type { ReplayCandle, ReplayPosition, ReplayScenarioPublic } from '../../../plug/replay.ts';
import { tick } from '../touch.ts';

const MINUTE = 60_000,
  /** So many minutes stand before the ten that are hidden. */ SHOWN = 30,
  GUTTER = 56,
  FOOT = 18,
  AIR = 10;

export interface Stop {
  readonly at: Dec;
  /** The prices it can stand at, from one to the other. */ readonly from: Dec;
  readonly to: Dec;
  readonly step: Dec;
  set(price: Dec): void;
}
/** Time runs: what has been seen of the ten minutes so far, and nothing of what comes after it. */
export interface Runs {
  readonly atMs: number;
  readonly candles: readonly ReplayCandle[];
  readonly mark: Dec | null;
  /** Where they decided: the price it closed at, or the stop. */ readonly line: { readonly price: Dec; readonly word: string } | null;
}
const shape = (c: ReplayCandle) => ({
  t: c.openMs,
  o: toPixel(c.openPrice),
  h: toPixel(c.highPrice),
  l: toPixel(c.lowPrice),
  c: toPixel(c.closePrice),
});

export const Hour = memo(function Hour({
  of: s,
  position: p,
  stop = null,
  runs = null,
}: {
  of: ReplayScenarioPublic;
  position: ReplayPosition;
  stop?: Stop | null;
  runs?: Runs | null;
}): JSX.Element {
  const host = useRef<HTMLDivElement>(null),
    held = useRef<number | null>(null),
    [{ w, h }, measure] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const read = (): void =>
      measure((was) => (was.w === el.clientWidth && was.h === el.clientHeight ? was : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const eye = new ResizeObserver(read);
    eye.observe(el);
    return () => eye.disconnect();
  }, []);
  const rows = useMemo(
    () =>
      (s.leadCandles.find((c) => c.symbol === p.symbol)?.candles ?? [])
        .filter((c) => c.openMs < s.startMs)
        .slice(-SHOWN)
        .map(shape),
    [s, p.symbol],
  );
  const seen = (runs?.candles ?? [])
    .filter((c) => c.openMs >= s.startMs && c.openMs < s.endMs && c.openMs <= runs!.atMs)
    .map((c) => {
      const one = shape(c);
      if (runs!.atMs >= c.openMs + MINUTE || !runs!.mark) return one;
      // The minute that is running: it says no more than the price has said.
      const at = toPixel(runs!.mark);
      return { ...one, c: at, h: Math.max(one.o, at), l: Math.min(one.o, at) };
    });
  const price = runs?.mark ?? p.markPrice,
    mark = toPixel(price),
    decided = runs?.line ?? null,
    moved = [...[...rows, ...seen].flatMap((c) => [c.h, c.l]), mark, ...(decided ? [toPixel(decided.price)] : [])],
    // What the price did fills the height. A line farther away than one and a half of it would press it flat, so that one isn't drawn.
    reach = 1.5 * (Math.max(...moved) - Math.min(...moved)),
    drawn = (v: Dec | null): number | null => (v === null || Math.abs(toPixel(v) - mark) > reach ? null : toPixel(v)),
    entry = drawn(p.entryPrice),
    end = drawn(p.liquidationPrice),
    all = [...moved, ...(entry === null ? [] : [entry]), ...(end === null ? [] : [end]), ...(stop ? [toPixel(stop.to)] : [])],
    top = Math.max(...all),
    low = Math.min(...all),
    hidden = Math.round((s.endMs - s.startMs) / MINUTE),
    right = w - GUTTER,
    slot = right / (rows.length + hidden),
    body = Math.max(2, Math.floor(slot * 0.62)),
    floor = h - FOOT,
    span = floor - AIR * 2,
    y = (v: number): number => AIR + ((top - v) / (top - low || 1)) * span,
    start = Math.round(rows.length * slot),
    now = runs ? Math.min(right, Math.round((rows.length + (runs.atMs - s.startMs) / MINUTE) * slot)) : start,
    line = (v: number): number => Math.round(y(v)) + 0.5,
    at = stop ? toPixel(stop.at) : null;
  const pull = (e: PointerEvent<HTMLDivElement>): void => {
    if (!stop || held.current === null || !host.current) return;
    const place = e.clientY - host.current.getBoundingClientRect().top - held.current,
      to = fromPixel(top - ((place - AIR) / span) * (top - low), stop.step),
      next = max(min(to, max(stop.from, stop.to)), min(stop.from, stop.to));
    if (cmp(next, stop.at) === 0) return;
    tick();
    stop.set(next);
  };
  const take = (e: PointerEvent<HTMLDivElement>): void => {
    if (!stop || at === null || !e.isPrimary || !host.current) return;
    // Near the line it is taken where the finger lies. Farther away it comes to the finger.
    const by = e.clientY - host.current.getBoundingClientRect().top - y(at);
    held.current = Math.abs(by) < 34 ? by : 0;
    host.current.setPointerCapture(e.pointerId);
    pull(e);
  };
  const let_go = (): void => void (held.current = null);
  const keys = (e: KeyboardEvent): void => {
    const up = e.key === 'ArrowUp' || e.key === 'ArrowRight';
    if (!stop || (!up && e.key !== 'ArrowDown' && e.key !== 'ArrowLeft')) return;
    e.preventDefault();
    const next = up ? add(stop.at, stop.step) : sub(stop.at, stop.step);
    if (cmp(next, min(stop.from, stop.to)) >= 0 && cmp(next, max(stop.from, stop.to)) <= 0) stop.set(next);
  };
  // The prices at the right edge. Two that lie on each other are read as neither.
  const words = [
    ...(entry === null ? [] : [{ at: y(entry), says: figure(p.entryPrice), kind: '' }]),
    ...(end === null ? [] : [{ at: y(end), says: figure(p.liquidationPrice!), kind: 'end' }]),
    { at: y(mark), says: figure(price), kind: 'now' },
  ].sort((a, b) => a.at - b.at);
  for (let i = 1; i < words.length; i++) words[i]!.at = Math.max(words[i]!.at, words[i - 1]!.at + 14);
  /** Two names on each other are read as neither, and what they decided comes first. */
  const clash = (v: number): boolean => decided !== null && Math.abs(y(v) - y(toPixel(decided.price))) < 13;
  const draw = w > 150 && h > 70 && rows.length > 1;
  return (
    <div
      className="tn-hour"
      ref={host}
      data-pulls={stop ? '' : undefined}
      onPointerDown={take}
      onPointerMove={pull}
      onPointerUp={let_go}
      onPointerCancel={let_go}
    >
      {draw ? (
        <svg width={w} height={h} aria-hidden>
          <rect className="room" x={now} y={0} width={right - now} height={floor} />
          <line className="edge" x1={start + 0.5} x2={start + 0.5} y1={0} y2={floor} />
          {runs && now > start && now < right ? <line className="edge now" x1={now + 0.5} x2={now + 0.5} y1={0} y2={floor} /> : null}
          {at === null ? null : (
            <rect className="risk" x={now} y={Math.min(y(at), y(mark))} width={right - now} height={Math.abs(y(at) - y(mark))} />
          )}
          {entry === null ? null : <line className="level" x1={0} x2={right} y1={line(entry)} y2={line(entry)} />}
          {end === null ? null : <line className="level end" x1={0} x2={right} y1={line(end)} y2={line(end)} />}
          <line className="level now" x1={now} x2={right} y1={line(mark)} y2={line(mark)} />
          {decided ? (
            <line className="level told" x1={0} x2={right} y1={line(toPixel(decided.price))} y2={line(toPixel(decided.price))} />
          ) : null}
          {[...rows, ...seen].map((c, i) => {
            const x = Math.round(i * slot + slot / 2),
              high = y(Math.max(c.o, c.c)),
              foot = y(Math.min(c.o, c.c));
            return (
              <g key={c.t} className={c.c >= c.o ? 'rise' : 'fall'}>
                <rect x={x - 0.5} y={y(c.h)} width={1} height={Math.max(1, y(c.l) - y(c.h))} />
                <rect x={x - body / 2} y={high} width={body} height={Math.max(1.5, foot - high)} />
              </g>
            );
          })}
          <circle className="bead" cx={now} cy={y(mark)} r={3} />
          {entry === null || clash(entry) ? null : (
            <text className="name" x={0} y={y(entry) - 5}>
              Entry
            </text>
          )}
          {decided ? (
            <text className="name told" x={0} y={y(toPixel(decided.price)) - 5}>
              {decided.word} {figure(decided.price)}
            </text>
          ) : null}
          {end === null || clash(end) || (at !== null && Math.abs(y(at) - y(end)) < 30) ? null : (
            <text className="name end" x={0} y={y(end) - 5}>
              Liquidation
            </text>
          )}
          {words.map((one) => (
            <text key={one.kind} className={one.kind} x={w} y={one.at + 3.5} textAnchor="end">
              {one.says}
            </text>
          ))}
          <text x={0} y={h - 4}>
            {clockTime(rows[0]!.t, 'device', { bare: true })}
          </text>
          <text className={runs ? '' : 'now'} x={start} y={h - 4} textAnchor="middle">
            {clockTime(s.startMs, 'device', { bare: true })}
          </text>
          <text x={right} y={h - 4} textAnchor="end">
            {clockTime(s.endMs, 'device', { bare: true })}
          </text>
        </svg>
      ) : null}
      {draw && stop && at !== null ? (
        <div
          className="tn-stop"
          style={{ transform: `translateY(${y(at).toFixed(1)}px)` }}
          role="slider"
          tabIndex={0}
          aria-label={`Price of the ${stopNoun(p.side)}`}
          aria-orientation="vertical"
          aria-valuemin={toPixel(min(stop.from, stop.to))}
          aria-valuemax={toPixel(max(stop.from, stop.to))}
          aria-valuenow={at}
          aria-valuetext={`${coin(p)} at ${figure(stop.at)}`}
          onKeyDown={keys}
        >
          <i />
          <b>{figure(stop.at)}</b>
        </div>
      ) : null}
    </div>
  );
});
