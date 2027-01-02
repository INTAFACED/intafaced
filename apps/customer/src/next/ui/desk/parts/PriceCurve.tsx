/** What the trade and the order in the ticket make at any price within five percent. It comes with the first position or the first size. */
import { useId, useRef, useState, type PointerEvent } from 'react';
import { cmp, isDec, toPixel } from '../../../base/dec';
import type { Dec, Market, Order, Position } from '../../../plug';
import { makes, Pair, price, tone, useFeed, usePlug, val } from '../core';
import { coverage } from '../protection';
import { atPrice, returnsAt, studyExits } from './Levels';
import { shifted, type Plan } from './plan';

/** The desk can draw straight lines between exits. At the cursor it always
 * asks the engine again, including any stop or target on the way. */
export function Profile({ m, t }: { m: Market; t: Plan }) {
  const orders = useFeed(usePlug().orders);
  const allOrders = val(orders);
  const gradient = useId(),
    [step, change] = useState(-50);
  const select = (n: number) => change(Math.max(-50, Math.min(50, n)));
  const position = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    select(Math.round(((e.clientX - rect.left) * 100) / rect.width) - 50);
  };
  const mark = t.quote?.mark;
  const exits = studyExits(t);
  const draftKey =
    t.draft?.do === 'open'
      ? `${JSON.stringify(t.draft)}|${t.preview?.price ?? ''}|${t.preview?.size ?? ''}|${t.preview?.effect ?? ''}|${exits?.ifStop ?? ''}|${exits?.ifTarget ?? ''}|${t.preview?.problems.some((x) => x.weight === 'stops') ? 1 : 0}`
      : '';
  type CurveData = {
    left: ReturnType<typeof returnsAt>;
    right: ReturnType<typeof returnsAt>;
    draft: boolean;
    current: boolean;
    existing: string;
    line: string;
    x: (value: Dec) => number;
    y: (val: Dec | null | undefined) => number;
    index: 0 | 1;
  } | null;
  const curveCache = useRef<{
    key: string;
    m: Market;
    pos: Position | undefined;
    orders: readonly Order[] | undefined;
    p: Plan['p'];
    curve: CurveData;
  } | null>(null);
  const curveKey = `${mark ?? ''}#${draftKey}`;
  // Recompute the ±5% curve only when mark/position/orders/draft change — scrubbing `step` only evaluates the cursor point.
  let curve: CurveData;
  if (
    curveCache.current &&
    curveCache.current.key === curveKey &&
    curveCache.current.m === m &&
    curveCache.current.pos === t.pos &&
    curveCache.current.orders === allOrders &&
    curveCache.current.p === t.p
  ) {
    curve = curveCache.current.curve;
  } else {
    curve = (() => {
      if (!mark || m.kind === 'spot') return null;
      const low = shifted(m, mark, '0.95'),
        high = shifted(m, mark, '1.05');
      if (cmp(low, high) >= 0) return null;
      const left = returnsAt(m, t, low),
        right = returnsAt(m, t, high);
      const draft = left[1] != null && right[1] != null,
        current = left[0] != null && right[0] != null;
      if (!draft && !current) return null;
      const range = Math.max(0.001, ...[...left, ...right].map((x) => Math.abs(+(x ?? '0'))));
      const y = (v: Dec | null | undefined) => 50 - (+(v ?? '0') * 44) / range;
      const x = (value: Dec) => ((toPixel(value) - toPixel(low)) * 260) / (toPixel(high) - toPixel(low));
      const checkpoints =
        t.pos && current
          ? [coverage(t.pos).trigger, coverage(t.pos, 'target').trigger, t.pos.liquidation]
              .filter((v): v is Dec => !!v && cmp(v, low) > 0 && cmp(v, high) < 0)
              .sort(cmp)
              .flatMap((value) => {
                const result = atPrice(t, m.id, value);
                return result?.ends ? ['L' + x(value) + ' ' + y(result.profit)] : [];
              })
          : [];
      const existing = 'M0 ' + y(left[0]) + checkpoints.join('') + 'L260 ' + y(right[0]);
      const own =
        draft && t.draft?.do === 'open'
          ? [t.draft.stop, t.draft.target]
              .filter((v): v is Dec => !!v && isDec(v) && cmp(v, low) > 0 && cmp(v, high) < 0)
              .sort(cmp)
              .map((v) => 'L' + x(v) + ' ' + y(returnsAt(m, t, v)[1]))
          : [];
      const line = draft ? 'M0 ' + y(left[1]) + own.join('') + 'L260 ' + y(right[1]) : existing;
      return { left, right, draft, current, existing, line, x, y, index: (draft ? 1 : 0) as 0 | 1 };
    })();
    curveCache.current = { key: curveKey, m, pos: t.pos, orders: allOrders, p: t.p, curve };
  }
  if (!mark || !curve) return null;
  const { left, right, draft, current, existing, line, x, y, index } = curve;
  const level = shifted(m, mark, ((1000 + step) / 1000).toFixed(3));
  const chosen = step === -50 ? left : step === 50 ? right : returnsAt(m, t, level);
  const location = Math.max(3, Math.min(257, x(level)));
  const shift = (step < 0 ? '−' : step > 0 ? '+' : '') + Math.abs(step / 10) + '%';
  return (
    <div className="profile">
      <Pair name={<b>Position at price</b>}>
        <button type="button" onClick={() => change(step > 0 ? -50 : 50)}>
          {shift} ⇄
        </button>
      </Pair>
      {current && (
        <Pair name="Current exits">
          <span className={tone(chosen[0])}>{makes(chosen[0])}</span>
        </Pair>
      )}
      {draft && (
        <Pair name="With this order">
          <span className={tone(chosen[1])}>{makes(chosen[1])}</span>
        </Pair>
      )}
      <svg
        viewBox="0 0 260 100"
        preserveAspectRatio="none"
        role="slider"
        tabIndex={0}
        aria-label="Price change"
        aria-valuemin={-5}
        aria-valuemax={5}
        aria-valuenow={step / 10}
        aria-valuetext={shift + ' at ' + price(level, m) + ', estimated ' + makes(chosen[index])}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          position(e);
        }}
        onPointerMove={(e) => {
          if (e.pointerType === 'mouse' || e.buttons) position(e);
        }}
        onWheel={(e) => {
          if (e.currentTarget.matches(':focus') && !e.ctrlKey && !e.metaKey) select(step - Math.sign(e.deltaY) * (e.shiftKey ? 10 : 1));
        }}
        onKeyDown={(e) => {
          const by = e.shiftKey ? 10 : 1;
          const next = (
            { ArrowRight: step + by, ArrowUp: step + by, ArrowLeft: step - by, ArrowDown: step - by, Home: -50, End: 50 } as Record<
              string,
              number
            >
          )[e.key];
          if (next != null) {
            e.preventDefault();
            e.stopPropagation();
            select(next);
          }
        }}
      >
        <defs>
          <linearGradient id={gradient} x2="0" y2="100" gradientUnits="userSpaceOnUse">
            <stop stopColor="var(--up)" />
            <stop offset=".495" stopColor="var(--up)" />
            <stop offset=".5" stopColor="var(--down)" />
            <stop offset="1" stopColor="var(--down)" />
          </linearGradient>
        </defs>
        <path d="M0 50H260M130 0V100" stroke="var(--edge)" vectorEffect="non-scaling-stroke" />
        {current && draft && <path d={existing} fill="none" stroke="var(--text)" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />}
        <path d={line + 'V50H0Z'} fill={'url(#' + gradient + ')'} opacity=".14" />
        <path d={line} fill="none" stroke={'url(#' + gradient + ')'} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
        {Math.abs(step) !== 50 && (
          <path d={'M' + location + ' 0V100'} stroke="var(--control)" strokeDasharray="2 2" vectorEffect="non-scaling-stroke" />
        )}
        {chosen[index] != null && (
          <path
            d={`M${location} ${y(chosen[index])}h.001`}
            stroke="var(--fg)"
            strokeWidth="6"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
      <div className="spread">
        <button type="button" aria-pressed={step === -50} onClick={() => change(-50)}>
          −5%
        </button>
        <button type="button" onClick={() => change(0)} title="Return to mark">
          {Math.abs(step) === 50 ? 'Mark' : price(level, m)}
        </button>
        <button type="button" aria-pressed={step === 50} onClick={() => change(50)}>
          +5%
        </button>
      </div>
    </div>
  );
}
