// The bar of a trade that is played back on its chart.
import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import { toPixel } from '../../../base/dec';
import type { Market, Time } from '../../../plug';
import { day, pct, time as clock, tone, Tool, units, usePlug, useShell, val } from '../core';
import { Glyph, signed, useSlot, type Played } from './Chart';
import type { Stage } from './stage';
import { fitting, lasts } from './steps';
import './replay.css';

export function Replay({ trade: t, stage, m, close }: { trade: Played; stage: Stage; m: Market; close: () => void }) {
  const plug = usePlug(),
    { popup } = useShell(),
    [at, go] = useState(0),
    [runs, run] = useState(true),
    long = t.side === 'long';
  const lead = (t.closedAt - t.openedAt) * 0.12 + lasts(fitting(t)) * 4,
    from = t.openedAt - lead,
    to = t.closedAt + lead * 0.5,
    now: Time = from + (to - from) * at;
  const marks = useMemo(() => {
    const own = (t.whose ? [] : (val(plug.fills.read()) ?? [])).filter(
      (f) => f.market === t.market && f.at >= t.openedAt - 1000 && f.at <= t.closedAt + 1000,
    );
    return own.length
      ? own.map((f) => ({ t: f.at, p: toPixel(f.price), side: f.side }))
      : [
          { t: t.openedAt, p: Number(t.entry), side: long ? ('buy' as const) : ('sell' as const) },
          { t: t.closedAt, p: Number(t.exit), side: long ? ('sell' as const) : ('buy' as const) },
        ];
  }, [plug, t, long]);
  useEffect(() => {
    if (!runs) return;
    let id = 0,
      last = performance.now();
    const step = (n: number) => {
      const by = (n - last) / 6500;
      last = n;
      go((v) => Math.min(1, v + by));
      id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [runs]);
  useEffect(() => {
    if (at >= 1) run(false);
  }, [at]);
  const n = useSlot(stage.state);
  // The trade that is played never changes while it plays; only its moment does.
  const show = useEffectEvent(() => {
    stage.play({ until: now, marks, trade: { from: t.openedAt, to: t.closedAt, entry: Number(t.entry), long } }, { from, to });
  });
  useEffect(() => show(), [stage, now, n]);
  useEffect(() => () => stage.play(null), [stage]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [close]);
  const c = stage.candles.findLast((c) => c.t <= now && c.c === c.c),
    open = now >= t.openedAt && now < t.closedAt,
    move = c && open ? (c.c / Number(t.entry) - 1) * (long ? 1 : -1) : null;
  return (
    <div className="replay" role="group" aria-label="Trade played back">
      <span>
        {m.base} {t.side} {units(t.size)}
      </span>
      {t.whose ? (
        <button
          type="button"
          className="whose"
          title="Back to its trades"
          onClick={() => {
            close();
            popup('real');
          }}
        >
          {t.whose}
        </button>
      ) : null}
      <span className="muted">
        {day(now)} {clock(now)}
      </span>
      {now >= t.closedAt ? (
        <b className={tone(t.result)}>{signed(t.result)}</b>
      ) : (
        <b className={tone(move)}>{move === null ? '' : pct(move)}</b>
      )}
      {now >= t.closedAt && (
        <span className="muted">{t.ended === 'by hand' ? 'closed by hand' : t.ended === 'unknown' ? 'closed' : 'by ' + t.ended}</span>
      )}
      <input
        type="range"
        aria-label="Moment"
        min={0}
        max={1000}
        value={Math.round(at * 1000)}
        onKeyDown={(e) => {
          // Home on the first frame leaves the range at zero and fires no change event. It still means to stop there.
          if (e.key !== 'Home' && e.key !== 'End') return;
          e.preventDefault();
          run(false);
          go(e.key === 'Home' ? 0 : 1);
        }}
        onChange={(e) => {
          run(false);
          go(+e.target.value / 1000);
        }}
      />
      <button
        type="button"
        className="tool"
        aria-label={runs ? 'Pause' : 'Play'}
        onClick={() => {
          if (at >= 1) go(0);
          run(!runs);
        }}
      >
        <Glyph size={13} d={runs ? 'M8 5v14M16 5v14' : 'M7 4l12 8-12 8z'} />
      </button>
      <Tool name="close" size={12} label="Back to chart" click={close} />
    </div>
  );
}
