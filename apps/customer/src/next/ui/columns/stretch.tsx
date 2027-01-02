/** The picture of Home's one line, where a page shows it at its full width. */
import { useLayoutEffect, useRef, useSyncExternalStore, type JSX } from 'react';
import type { HeadParts } from '../sheet/engine.ts';
import { drawHead } from '../sheet/head.ts';
import { momentAt, placeOf } from '../sheet/moment.ts';
import { useOnLayout } from './kept.ts';
import { useSize } from './kit.tsx';
import { useTimes } from './times.tsx';

const PAD = 13,
  AXIS = 22,
  SAID = 43;
/** The picture itself. Over it the line follows the hand; pressing holds it there, dragging moves it, and with the keys on it ← and → do. */
export function Stretch({ high }: { high: number }): JSX.Element {
  const t = useTimes(),
    [box, size] = useSize<HTMLDivElement>(),
    lanes = Math.max(0, size.w - 2 * PAD),
    ahead = Math.min(420, Math.max(210, Math.round(lanes * 0.42))),
    then = Math.max(1, lanes - ahead),
    head = high - AXIS - SAID;
  const canvas = useRef<HTMLCanvasElement>(null),
    axis = useRef<HTMLCanvasElement>(null),
    tag = useRef<HTMLSpanElement>(null),
    rule = useRef<HTMLDivElement>(null),
    veil = useRef<HTMLDivElement>(null),
    words = useRef<HTMLSpanElement>(null),
    parts = useRef<HeadParts | null>(null),
    down = useRef<{ x: number; moved: boolean } | null>(null);
  useLayoutEffect(() => {
    const p = {
      words: words.current!,
      canvas: canvas.current!,
      axis: axis.current!,
      tag: tag.current!,
      rule: rule.current!,
      veil: veil.current!,
    };
    parts.current = p;
    return t.show(p, drawHead);
  }, [t]);
  useOnLayout([t, lanes, then, ahead, head, devicePixelRatio], () => {
    if (parts.current && lanes) t.size(parts.current, { ...t.engine.shape, past: then, ahead, head });
  });
  const is = useSyncExternalStore(t.watch, () => t.at.is),
    span = useSyncExternalStore(t.line.watch, () => t.line.span),
    spot = (e: React.PointerEvent): number => e.clientX - box.current!.getBoundingClientRect().left - PAD,
    line = t.line;
  const put = (x: number, held?: boolean): void => {
    t.put(momentAt(Math.max(0, Math.min(lanes, x)), then, ahead, line.span), held);
  };
  return (
    <div
      ref={box}
      className="stretch"
      data-is={is}
      data-row="line"
      tabIndex={-1}
      role="slider"
      aria-label="The time, or a move of every price"
      aria-valuetext={t.word() || 'Now'}
      aria-valuenow={0}
      style={{ height: high }}
      onPointerMove={(e) => {
        const x = spot(e),
          d = down.current;
        if (d) {
          if (!d.moved && Math.abs(e.clientX - d.x) > 4) {
            d.moved = true;
            box.current!.setPointerCapture(e.pointerId);
          }
          if (d.moved) put(x, true);
        } else if (!line.held) put(x);
      }}
      onPointerLeave={() => {
        if (!line.held && !down.current) line.now();
      }}
      onPointerDown={(e) => {
        if (!e.button) down.current = { x: e.clientX, moved: false };
      }}
      onPointerUp={(e) => {
        const d = down.current;
        down.current = null;
        if (!d) return;
        if (d.moved ? line.moment.is === 'now' : false) line.now();
        else if (!d.moved) {
          const m = momentAt(spot(e), then, ahead, line.span);
          if (m.is === 'now') line.now();
          else t.put(m, true);
        }
      }}
      onPointerCancel={() => {
        down.current = null;
      }}
    >
      <canvas ref={canvas} />
      <canvas ref={axis} />
      <div className="over" style={{ height: head + AXIS }}>
        <div ref={veil} className="veil" hidden />
        <div className="mid" style={{ left: Math.round(placeOf(0, then, ahead) * devicePixelRatio) / devicePixelRatio }} />
        <div ref={rule} className="rule">
          <span ref={tag} className="tag" />
        </div>
      </div>
      <p>
        <span>
          Move the line: left goes back {{ day: 'a day', week: 'a week', month: 'a month', quarter: 'three months', year: 'a year' }[span]},
          right moves every price. The figures here and in the first column go with it.
        </span>
        <span ref={words} />
      </p>
    </div>
  );
}
