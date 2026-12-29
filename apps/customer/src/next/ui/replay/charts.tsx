/**
 * Night liquid glass charts for ten-minute twin-future replays.
 * Uses Night tone CSS variables, Glass typography, dark-ringed beads (hero-ink style),
 * and respects the global hidden-amounts veil on every figure and axis label.
 */
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { cmp, toPixel } from '../../base/dec';
import { cover, veil } from '../../base/veil';
import type { Dec } from '../../plug';
import type { ReplayCandle, ReplayEvent, ReplayFrame, ReplayPosition } from '../../plug/replay';
import { coinOf, fixedDec, keptApart, px, signedUsd, usd, clock } from './format';
import { displayedChange } from './receipt';

const DOTS = '••••';

function useVeiled(): boolean {
  return useSyncExternalStore(veil.watch, veil.on);
}

function useContainerSize<E extends HTMLElement>(fallbackW: number, fallbackH: number, least = 100) {
  const ref = useRef<E>(null);
  const [size, setSize] = useState({ w: fallbackW, h: fallbackH });
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const w = Math.max(120, Math.round(r.width));
      const h = Math.max(least, Math.round(r.height));
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [least]);
  return [ref, size] as const;
}

/** Round nice Y-axis ticks without ugly fractions. */
function niceTicks(lo: number, hi: number, count: number): number[] {
  const span = Math.max(1e-6, hi - lo);
  const rough = span / Math.max(1, count - 1);
  const pow = 10 ** Math.floor(Math.log10(rough));
  const norm = rough / pow;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * pow;
  const first = Math.ceil(lo / step) * step;
  const out: number[] = [];
  for (let v = first; v <= hi + step * 0.001 && out.length < count + 2; v += step) out.push(v);
  return out.length >= 2 ? out : [lo, (lo + hi) / 2, hi];
}

function compactAxisUsd(v: number, compact: boolean): string {
  const sign = v < 0 ? '−' : '';
  const abs = Math.abs(v);
  if (compact) {
    if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
    if (abs >= 10_000) return `${sign}$${(abs / 1_000).toFixed(1)}K`;
    return `${sign}$${fixedDec(String(Math.round(abs)), 0)}`;
  }
  return `${sign}$${fixedDec(String(Math.round(abs)), 0)}`;
}

function compactPrice(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1000) return fixedDec(String(Math.round(v)), 0);
  if (abs >= 10) return v.toFixed(2);
  if (abs >= 1) return v.toFixed(3);
  return v.toFixed(5);
}

/** Words that stand on the two lines keep a dark edge around their letters, so that a line never runs through them. */
const OVER_LINES = { paintOrder: 'stroke', stroke: 'rgba(var(--g1), 0.92)', strokeWidth: 4, strokeLinejoin: 'round' } as const;

/**
 * Hero two-line equity chart on one shared 10-minute axis with translucent filled separation.
 * Respects `veil` on every dollar figure and Y-axis label.
 */
export function DualRaceChart({
  baselineFrames,
  changedFrames,
  stepIndex,
  startMs,
  endMs,
  baselineLabel,
  changedLabel,
  identical,
  compact = false,
  head = null,
}: {
  readonly baselineFrames: readonly ReplayFrame[];
  readonly changedFrames: readonly ReplayFrame[];
  readonly stepIndex: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly baselineLabel: string;
  readonly changedLabel: string;
  readonly identical: boolean;
  readonly compact?: boolean;
  /** How far both lines are on their way to the next moment. */ readonly head?: {
    readonly atMs: number;
    readonly a: Dec;
    readonly b: Dec;
  } | null;
}) {
  const gradId = useId();
  const veiled = useVeiled();
  const [boxRef, { w, h }] = useContainerSize<HTMLDivElement>(compact ? 344 : 880, compact ? 196 : 320, compact ? 56 : 100);
  /** Hardly any height: the times stand under the candles above it. */
  const tight = compact && h < 116;

  const count = Math.min(baselineFrames.length, changedFrames.length);
  const clamped = Math.max(0, Math.min(stepIndex, Math.max(0, count - 1)));
  const finished = clamped >= count - 1;
  const drawn = (frames: readonly ReplayFrame[], at: Dec | undefined): readonly ReplayFrame[] => {
    const all = frames.slice(0, clamped + 1),
      last = all.at(-1);
    return head && at !== undefined && last ? [...all, { ...last, atMs: head.atMs, equity: at, events: [] }] : all;
  };
  const visA = drawn(baselineFrames, head?.a);
  const visB = drawn(changedFrames, head?.b);
  const lastA = visA.at(-1);
  const lastB = visB.at(-1);
  const startEq = toPixel(baselineFrames[0]?.equity ?? '0');

  const diff = lastA && lastB ? displayedChange(lastB.equity, lastA.equity) : '0';
  const diffCmp = cmp(diff, '0');
  const ahead = diffCmp > 0;
  const behind = diffCmp < 0;
  const fillColor = identical || diffCmp === 0 ? 'var(--t3)' : ahead ? 'var(--u)' : 'var(--d)';
  const strokeB = identical || diffCmp === 0 ? 'rgba(var(--t2), 0.9)' : ahead ? 'var(--up)' : 'var(--down)';
  const strokeA = identical || diffCmp === 0 ? 'rgba(var(--t3), 0.65)' : ahead ? 'var(--down)' : 'rgba(var(--t2), 0.72)';

  const allVals = useMemo(() => {
    const out: number[] = [startEq];
    for (const f of baselineFrames) out.push(toPixel(f.equity));
    for (const f of changedFrames) out.push(toPixel(f.equity));
    return out;
  }, [baselineFrames, changedFrames, startEq]);

  const padL = compact ? 54 : 82;
  const padR = compact ? 14 : finished ? 178 : 24;
  const padT = compact ? 18 : 22;
  const padB = tight ? 4 : compact ? 26 : 30;
  const pw = Math.max(60, w - padL - padR);
  const ph = Math.max(compact ? 30 : 60, h - padT - padB);

  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals);
  const padVal = Math.max((rawMax - rawMin) * 0.14, Math.max(Math.abs(startEq) * 0.0005, 5));
  // On the phone a name of its own height finds room under the lower line.
  const lo = rawMin - (compact ? Math.max(padVal, ((rawMax - rawMin) * 17) / Math.max(12, ph - 22)) : padVal);
  const hi = rawMax + (tight ? padVal / 2 : padVal);

  const spanMs = Math.max(1, endMs - startMs);
  const xOf = (t: number) => padL + Math.max(0, Math.min(1, (t - startMs) / spanMs)) * pw;
  const yOf = (v: number) => padT + (1 - (v - lo) / (hi - lo)) * ph;

  const yTicks = niceTicks(lo, hi, compact ? 3 : 5);
  const xTicks = [0, 2, 4, 6, 8, 10];

  const pathA = visA.map((f, i) => `${i ? 'L' : 'M'}${xOf(f.atMs).toFixed(1)},${yOf(toPixel(f.equity)).toFixed(1)}`).join(' ');
  const pathB = visB.map((f, i) => `${i ? 'L' : 'M'}${xOf(f.atMs).toFixed(1)},${yOf(toPixel(f.equity)).toFixed(1)}`).join(' ');
  const areaD =
    visA.length >= 2 && visB.length >= 2
      ? [
          ...visB.map((f, i) => `${i ? 'L' : 'M'}${xOf(f.atMs).toFixed(1)},${yOf(toPixel(f.equity)).toFixed(1)}`),
          ...[...visA].reverse().map((f) => `L${xOf(f.atMs).toFixed(1)},${yOf(toPixel(f.equity)).toFixed(1)}`),
          'Z',
        ].join(' ')
      : '';

  const xNow = lastB ? xOf(lastB.atMs) : padL;
  const yStart = yOf(startEq);
  const yB = lastB ? yOf(toPixel(lastB.equity)) : yStart;
  const yA = lastA ? yOf(toPixel(lastA.equity)) : yStart;

  const placeRightOfPlayhead = !compact && (finished || xNow + 168 < w - padR);
  const flippedLeft = !compact && !finished && !placeRightOfPlayhead;
  const bAbove = yB <= yA;

  // Avoid overlapping end labels when the two lines sit close together, and when labels
  // flip left of the playhead near the end of the race keep them above/below their lines.
  const sep = Math.abs(yA - yB);
  const minSep = compact ? 22 : 40;
  let labelYB = flippedLeft ? yB + (bAbove ? -22 : 20) : yB;
  let labelYA = flippedLeft ? yA + (bAbove ? 20 : -22) : yA;
  if (sep < minSep && !flippedLeft) {
    const mid = (yA + yB) / 2;
    labelYB = bAbove ? mid - minSep / 2 : mid + minSep / 2;
    labelYA = bAbove ? mid + minSep / 2 : mid - minSep / 2;
  } else if (Math.abs(labelYA - labelYB) < minSep) {
    const mid = (labelYA + labelYB) / 2;
    labelYB = bAbove ? mid - minSep / 2 : mid + minSep / 2;
    labelYA = bAbove ? mid + minSep / 2 : mid - minSep / 2;
  }
  const maxLabelY = h - padB - (compact ? 16 : 18);
  const minLabelY = padT + (compact ? 12 : 14);
  if (compact || identical) {
    labelYB = Math.max(minLabelY, Math.min(maxLabelY, labelYB));
    labelYA = Math.max(minLabelY, Math.min(maxLabelY, labelYA));
  } else {
    // A low chart has no room for two names between its usual edges: there they may use the space above the plot and down to the times.
    const [top, bottom] = maxLabelY - minLabelY >= minSep ? [minLabelY, maxLabelY] : [14, h - padB - 2];
    const [upper, lower] = keptApart(Math.min(labelYA, labelYB), Math.max(labelYA, labelYB), minSep, top, bottom);
    [labelYB, labelYA] = bAbove ? [upper, lower] : [lower, upper];
  }

  // Event beads along Future B (stop / target / liquidation)
  const triggerDots: { x: number; y: number; kind: ReplayEvent['what'] }[] = [];
  for (const f of visB) {
    for (const e of f.events) {
      if (e.what === 'stop' || e.what === 'target' || e.what === 'liquidation') {
        triggerDots.push({ x: xOf(f.atMs), y: yOf(toPixel(f.equity)), kind: e.what });
      }
    }
  }

  const inlineX = placeRightOfPlayhead ? xNow + 14 : xNow - 14;
  const inlineAnchor = placeRightOfPlayhead ? 'start' : 'end';

  const phoneRightSide = compact && !finished && xNow + 96 < w - padR;
  const phoneLabelX = phoneRightSide ? xNow + 10 : xNow - 10;
  const phoneAnchor = phoneRightSide ? 'start' : 'end';

  // Left of the playhead both lines run where the names stand: each name goes clear above or below what runs there.
  const clearOf = (above: boolean, name: string): number => {
    const from = phoneLabelX - name.length * 5.8;
    const there = [...visA, ...visB].filter((f) => xOf(f.atMs) >= from).map((f) => yOf(toPixel(f.equity)));
    return above ? Math.max(9, Math.min(...there) - 7) : Math.min(h - padB - 2, Math.max(...there) + 13);
  };

  const shortChanged = changedLabel.length > 22 ? `${changedLabel.slice(0, 21)}…` : changedLabel;
  const diffWord = veiled ? DOTS : identical ? 'Identical' : diffCmp === 0 ? '$0.00' : `${signedUsd(diff)} ${ahead ? 'ahead' : 'behind'}`;

  return (
    <div ref={boxRef} className="rp-chart-box" aria-label="Equity comparison across ten minutes">
      <svg viewBox={`0 0 ${w} ${h}`} width="100%" height="100%" style={{ display: 'block', overflow: 'visible' }}>
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={`rgb(${fillColor})`} stopOpacity={ahead ? 0.2 : behind ? 0.18 : 0.08} />
            <stop offset="68%" stopColor={`rgb(${fillColor})`} stopOpacity={0.06} />
            <stop offset="100%" stopColor={`rgb(${fillColor})`} stopOpacity={0.015} />
          </linearGradient>
        </defs>

        {yTicks.map((v, i) => {
          const y = Math.round(yOf(v)) + 0.5;
          return (
            <g key={i}>
              <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="rgba(var(--t3), 0.075)" strokeWidth="1" />
              <text
                x={padL - 10}
                y={y + 3.5}
                textAnchor="end"
                fill="rgba(var(--t3), 0.44)"
                fontSize={compact ? 10 : 10.5}
                fontFamily="Glass, system-ui, sans-serif"
              >
                {veiled ? DOTS : compactAxisUsd(v, compact)}
              </text>
            </g>
          );
        })}

        {(tight ? [] : xTicks).map((m) => {
          const t = startMs + m * 60_000;
          const x = Math.round(xOf(t)) + 0.5;
          const revealed = !lastB || finished || t <= lastB.atMs;
          return (
            <g key={m}>
              <line x1={x} y1={padT - 4} x2={x} y2={h - padB} stroke="rgba(var(--t3), 0.055)" strokeWidth="1" />
              <line x1={x} y1={h - padB} x2={x} y2={h - padB + 4} stroke="rgba(var(--t3), 0.28)" strokeWidth="1" />
              <text
                x={x}
                y={h - 6}
                textAnchor="middle"
                fill={revealed ? 'rgba(var(--t3), 0.52)' : 'rgba(var(--t3), 0.26)'}
                fontSize={compact ? 10 : 11}
                fontFamily="Glass, system-ui, sans-serif"
              >
                {clock(t)}
              </text>
            </g>
          );
        })}

        {/* Dotted opening equity reference */}
        <line x1={padL} y1={yStart} x2={w - padR} y2={yStart} stroke="rgba(var(--t3), 0.34)" strokeWidth="1" strokeDasharray="2 4" />

        {/* Quiet unrevealed region to the right while racing */}
        {!finished ? (
          <>
            <rect x={xNow} y={padT} width={Math.max(0, w - padR - xNow)} height={ph} fill="rgba(var(--g0), 0.24)" />
            <line x1={xNow} y1={padT} x2={xNow} y2={h - padB} stroke="rgba(var(--t2), 0.22)" strokeWidth="1" strokeDasharray="3 3" />
          </>
        ) : null}

        {/* Translucent filled gap between the two curves */}
        {areaD ? <path d={areaD} fill={`url(#${gradId})`} /> : null}

        {/* Vertical gap line at current moment */}
        {Math.abs(yA - yB) > 10 ? (
          <line
            x1={xNow}
            y1={Math.min(yA, yB) + 5}
            x2={xNow}
            y2={Math.max(yA, yB) - 5}
            stroke={`rgba(${fillColor}, 0.45)`}
            strokeWidth="1.2"
            strokeDasharray="2 3"
          />
        ) : null}

        {/* Two curves on the shared axis */}
        {pathA ? (
          <path d={pathA} fill="none" stroke={strokeA} strokeWidth={compact ? 1.65 : 1.9} strokeLinejoin="round" strokeLinecap="round" />
        ) : null}
        {pathB ? (
          <path
            d={pathB}
            fill="none"
            stroke={strokeB}
            strokeWidth={compact ? 1.85 : 2.1}
            strokeLinejoin="round"
            strokeLinecap="round"
            strokeDasharray={identical ? '4 4' : undefined}
          />
        ) : null}

        {/* Opening bead */}
        <circle cx={padL} cy={yStart} r="4" fill="rgb(var(--g1))" />
        <circle cx={padL} cy={yStart} r="2.2" fill="rgba(var(--t2), 0.82)" />

        {/* Trigger markers on changed curve */}
        {triggerDots.map((d, i) => (
          <g key={i}>
            <circle cx={d.x} cy={d.y} r="4.5" fill="rgb(var(--g1))" />
            <circle cx={d.x} cy={d.y} r="2.6" fill={d.kind === 'liquidation' ? 'var(--down)' : 'var(--up)'} />
          </g>
        ))}

        {/* Leading beads with dark halo (hero-ink style) */}
        {lastA ? (
          <>
            <circle cx={xNow} cy={yA} r={compact ? 5.2 : 6} fill="rgb(var(--g1))" />
            <circle cx={xNow} cy={yA} r={compact ? 3.2 : 3.6} fill={strokeA} />
          </>
        ) : null}
        {lastB ? (
          <>
            <circle cx={xNow} cy={yB} r={compact ? 5.2 : 6} fill="rgb(var(--g1))" />
            <circle cx={xNow} cy={yB} r={compact ? 3.2 : 3.6} fill={strokeB} />
          </>
        ) : null}

        {/* Desktop inline labels beside the leading beads */}
        {!compact && lastA && lastB ? (
          <>
            <g transform={`translate(${inlineX.toFixed(1)}, ${labelYB.toFixed(1)})`} style={flippedLeft ? OVER_LINES : undefined}>
              <text
                x="0"
                y="-4"
                textAnchor={inlineAnchor}
                fill={strokeB}
                fontSize="11.5"
                fontWeight="580"
                fontFamily="Glass, system-ui, sans-serif"
              >
                {shortChanged}
              </text>
              <text
                x="0"
                y="12"
                textAnchor={inlineAnchor}
                fill="rgba(var(--t1), 0.94)"
                fontSize="12"
                fontWeight="560"
                fontFamily="Glass, system-ui, sans-serif"
              >
                {veiled ? DOTS : usd(lastB.equity)}
              </text>
            </g>
            {!identical ? (
              <g transform={`translate(${inlineX.toFixed(1)}, ${labelYA.toFixed(1)})`} style={flippedLeft ? OVER_LINES : undefined}>
                <text
                  x="0"
                  y="-4"
                  textAnchor={inlineAnchor}
                  fill={strokeA}
                  fontSize="11.5"
                  fontWeight="580"
                  fontFamily="Glass, system-ui, sans-serif"
                >
                  {baselineLabel}
                </text>
                <text
                  x="0"
                  y="12"
                  textAnchor={inlineAnchor}
                  fill="rgba(var(--t2), 0.82)"
                  fontSize="12"
                  fontWeight="520"
                  fontFamily="Glass, system-ui, sans-serif"
                >
                  {veiled ? DOTS : usd(lastA.equity)}
                </text>
              </g>
            ) : null}
            {Math.abs(labelYA - labelYB) >= 72 ? (
              <text
                x={inlineX}
                y={(labelYA + labelYB) / 2 + 4}
                textAnchor={inlineAnchor}
                fill={`rgba(${fillColor}, 0.88)`}
                fontSize="12"
                fontWeight="600"
                fontFamily="Glass, system-ui, sans-serif"
                style={flippedLeft ? OVER_LINES : undefined}
              >
                {diffWord}
              </text>
            ) : null}
          </>
        ) : null}

        {/* Compact phone labels tucked cleanly inside plot, never overlapping X-axis */}
        {compact && lastA && lastB ? (
          <g style={OVER_LINES}>
            <text
              x={phoneLabelX}
              y={
                !phoneRightSide
                  ? clearOf(bAbove, shortChanged)
                  : bAbove
                    ? Math.max(padT + 10, labelYB - 8)
                    : Math.min(h - padB - 6, labelYB + 14)
              }
              textAnchor={phoneAnchor}
              fill={strokeB}
              fontSize="10.5"
              fontWeight="580"
              fontFamily="Glass, system-ui, sans-serif"
            >
              {shortChanged}
            </text>
            {!identical ? (
              <text
                x={phoneLabelX}
                y={
                  !phoneRightSide
                    ? clearOf(!bAbove, baselineLabel)
                    : bAbove
                      ? Math.min(h - padB - 6, Math.max(padT + 22, labelYA + 14))
                      : Math.max(padT + 10, labelYA - 8)
                }
                textAnchor={phoneAnchor}
                fill={strokeA}
                fontSize="10.5"
                fontWeight="560"
                fontFamily="Glass, system-ui, sans-serif"
              >
                {baselineLabel}
              </text>
            ) : null}
          </g>
        ) : null}
      </svg>
    </div>
  );
}

/**
 * Compact 1m candlestick chart for the active market during the race (beside hero on Mac, below swipeable strip on phone).
 */
export function MiniCandleChart({
  leadCandles,
  revealedCandles,
  currentMs,
  startMs,
  endMs,
  liveMark,
  referencePrice,
  referenceLabel,
  endsPrice,
  endsLabel,
}: {
  readonly leadCandles: readonly ReplayCandle[];
  readonly revealedCandles: readonly ReplayCandle[];
  readonly currentMs: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly liveMark: Dec | null;
  readonly referencePrice?: Dec | null;
  readonly referenceLabel?: string | null;
  /** Where the position is taken away. */
  readonly endsPrice?: Dec | null;
  readonly endsLabel?: string | null;
}) {
  const veiled = useVeiled();
  const [boxRef, { w, h }] = useContainerSize<HTMLDivElement>(340, 220);

  const lead = useMemo(() => leadCandles.filter((c) => c.openMs < startMs).slice(-9), [leadCandles, startMs]);
  const visRevealed = useMemo(
    () =>
      revealedCandles
        .filter((c) => c.openMs >= startMs && c.openMs <= currentMs)
        .map((c) => {
          const isCurrent = currentMs >= c.openMs && currentMs < c.openMs + 60_000;
          if (!isCurrent || !liveMark) return c;
          const hi = cmp(liveMark, c.openPrice) > 0 ? liveMark : c.openPrice;
          const lo = cmp(liveMark, c.openPrice) < 0 ? liveMark : c.openPrice;
          return { ...c, closePrice: liveMark, highPrice: hi, lowPrice: lo };
        }),
    [revealedCandles, startMs, currentMs, liveMark],
  );
  const allShown = [...lead, ...visRevealed];
  const totalSlots = lead.length + Math.max(10, revealedCandles.length);

  const padL = 8;
  const padR = 58;
  const padT = 10;
  const padB = 22;
  const pw = Math.max(60, w - padL - padR);
  const ph = Math.max(50, h - padT - padB);
  const slotW = pw / Math.max(1, totalSlots);

  const prices: number[] = [];
  for (const c of allShown) prices.push(toPixel(c.highPrice), toPixel(c.lowPrice));
  if (liveMark) prices.push(toPixel(liveMark));
  if (referencePrice) prices.push(toPixel(referencePrice));
  if (endsPrice) prices.push(toPixel(endsPrice));
  const rawMin = prices.length ? Math.min(...prices) : 0;
  const rawMax = prices.length ? Math.max(...prices) : 1;
  const padP = Math.max((rawMax - rawMin) * 0.14, Math.max(rawMax * 0.0005, 0.0001));
  const lo = rawMin - padP;
  const hi = rawMax + padP;
  const yOf = (p: number) => padT + (1 - (p - lo) / (hi - lo)) * ph;

  const yTicks = niceTicks(lo, hi, 3);
  const xStart = padL + lead.length * slotW;
  const xNow = padL + allShown.length * slotW;
  const markNum = liveMark ? toPixel(liveMark) : allShown.length ? toPixel(allShown.at(-1)!.closePrice) : null;
  const refNum = referencePrice ? toPixel(referencePrice) : null;
  const endNum = endsPrice ? toPixel(endsPrice) : null;

  return (
    <div ref={boxRef} className="rp-chart-box" aria-label="One-minute market candles">
      <svg viewBox={`0 0 ${w} ${h}`} width="100%" height="100%" style={{ display: 'block' }}>
        {yTicks.map((p, i) => {
          const y = Math.round(yOf(p)) + 0.5;
          return (
            <g key={i}>
              <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="rgba(var(--t3), 0.065)" strokeWidth="1" />
              {/* The price of now stands on the same axis, and one of two on each other can't be read. */}
              {markNum !== null && Math.abs(yOf(markNum) - y) < 14 ? null : (
                <text x={w - padR + 6} y={y + 3.5} fill="rgba(var(--t3), 0.42)" fontSize="9.5" fontFamily="Glass, system-ui, sans-serif">
                  {veiled ? DOTS : compactPrice(p)}
                </text>
              )}
            </g>
          );
        })}

        {/* Quiet unrevealed region */}
        {xNow < w - padR ? <rect x={xNow} y={padT} width={w - padR - xNow} height={ph} fill="rgba(var(--g0), 0.28)" /> : null}

        {/* Start of ten-minute window */}
        <line x1={xStart} y1={padT} x2={xStart} y2={h - padB} stroke="rgba(var(--t3), 0.20)" strokeWidth="1" strokeDasharray="2 3" />

        {endNum !== null && endsLabel ? (
          <>
            <line
              x1={padL}
              y1={yOf(endNum)}
              x2={w - padR}
              y2={yOf(endNum)}
              stroke="rgba(var(--d), 0.5)"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
          </>
        ) : null}

        {/* Reference level (closed price or stop trigger) placed cleanly on right side so it never overlaps lead-in candles */}
        {refNum !== null && referenceLabel ? (
          <>
            <line
              x1={padL}
              y1={yOf(refNum)}
              x2={w - padR}
              y2={yOf(refNum)}
              stroke="rgba(var(--u), 0.45)"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
          </>
        ) : null}

        {allShown.map((c, idx) => {
          const cx = padL + (idx + 0.5) * slotW;
          const o = toPixel(c.openPrice);
          const cl = toPixel(c.closePrice);
          const hiP = toPixel(c.highPrice);
          const loP = toPixel(c.lowPrice);
          const up = cl >= o;
          const col = up ? 'var(--up)' : 'var(--down)';
          const op = idx < lead.length ? 0.42 : 0.92;
          const top = yOf(Math.max(o, cl));
          const bot = yOf(Math.min(o, cl));
          const bw = Math.max(3.5, slotW * 0.56);
          return (
            <g key={c.openMs}>
              <line x1={cx} y1={yOf(hiP)} x2={cx} y2={yOf(loP)} stroke={col} strokeOpacity={op} strokeWidth="1.2" />
              <rect x={cx - bw / 2} y={top} width={bw} height={Math.max(2, bot - top)} rx="1" fill={col} fillOpacity={op} />
            </g>
          );
        })}

        {/* The names of the two lines stand in front of the candles. */}
        {endNum !== null && endsLabel ? (
          <text
            x={padL + 2}
            y={yOf(endNum) + 12}
            fill="rgba(var(--d), 0.9)"
            fontSize="9.5"
            fontFamily="Glass, system-ui, sans-serif"
            style={{ paintOrder: 'stroke', stroke: 'rgb(var(--g1))', strokeWidth: 4, strokeLinejoin: 'round' }}
          >
            {veiled ? cover(endsLabel) : endsLabel}
          </text>
        ) : null}
        {refNum !== null && referenceLabel ? (
          <text
            x={w - padR - 4}
            y={Math.max(padT + 10, yOf(refNum) - 5)}
            textAnchor="end"
            fill="rgba(var(--u), 0.82)"
            fontSize="9.5"
            fontFamily="Glass, system-ui, sans-serif"
            style={{ paintOrder: 'stroke', stroke: 'rgb(var(--g1))', strokeWidth: 4, strokeLinejoin: 'round' }}
          >
            {veiled ? cover(referenceLabel) : referenceLabel}
          </text>
        ) : null}

        {/* Current price plate on right axis */}
        {markNum !== null ? (
          <g>
            <line
              x1={padL}
              y1={yOf(markNum)}
              x2={w - padR}
              y2={yOf(markNum)}
              stroke="rgba(var(--t1), 0.25)"
              strokeWidth="0.8"
              strokeDasharray="2 3"
            />
            <rect
              x={w - padR + 2}
              y={yOf(markNum) - 8}
              width={padR - 4}
              height="16"
              rx="3"
              fill="rgb(var(--g2))"
              stroke="rgba(var(--t1), 0.34)"
              strokeWidth="0.8"
            />
            <text
              x={w - padR + (padR - 4) / 2 + 2}
              y={yOf(markNum) + 3.2}
              textAnchor="middle"
              fill="rgba(var(--t1), 0.96)"
              fontSize="9.5"
              fontWeight="580"
              fontFamily="Glass, system-ui, sans-serif"
            >
              {veiled ? DOTS : compactPrice(markNum)}
            </text>
          </g>
        ) : null}

        {lead[0] ? (
          <text x={padL + 2} y={h - 5} fill="rgba(var(--t3), 0.34)" fontSize="9.5" fontFamily="Glass, system-ui, sans-serif">
            {clock(lead[0].openMs)}
          </text>
        ) : null}
        <text
          x={xStart}
          y={h - 5}
          textAnchor="middle"
          fill="rgba(var(--t3), 0.48)"
          fontSize="9.5"
          fontFamily="Glass, system-ui, sans-serif"
        >
          {clock(startMs)}
        </text>
        {xNow - xStart > 28 && w - padR - xNow > 28 ? (
          <text
            x={xNow}
            y={h - 5}
            textAnchor="middle"
            fill="rgba(var(--t2), 0.78)"
            fontSize="9.5"
            fontFamily="Glass, system-ui, sans-serif"
          >
            {clock(currentMs)}
          </text>
        ) : null}
        <text x={w - padR} y={h - 5} textAnchor="end" fill="rgba(var(--t3), 0.34)" fontSize="9.5" fontFamily="Glass, system-ui, sans-serif">
          {clock(endMs)}
        </text>
      </svg>
    </div>
  );
}

/** Pre-run phone 1m lead-in candlestick chart (Night liquid glass — zero yellow, ending hidden). */
export function T0CandleChart({
  symbol,
  leadCandles,
  position,
  markPrice,
  startMs,
}: {
  readonly symbol: string;
  readonly leadCandles: readonly ReplayCandle[];
  readonly position: ReplayPosition | null;
  readonly markPrice: Dec;
  readonly startMs: number;
}) {
  const veiled = useVeiled();
  const [boxRef, { w, h }] = useContainerSize<HTMLDivElement>(344, 176);
  const candles = useMemo(() => leadCandles.filter((c) => c.openMs < startMs).slice(-24), [leadCandles, startMs]);

  const padL = 8;
  const padR = 56;
  const padT = 10;
  const padB = 22;
  const pw = Math.max(60, w - padL - padR);
  const ph = Math.max(50, h - padT - padB);
  const hiddenFrac = 0.24;
  const liveW = pw * (1 - hiddenFrac);
  const slotW = liveW / Math.max(1, candles.length);

  const prices: number[] = [toPixel(markPrice)];
  for (const c of candles) prices.push(toPixel(c.highPrice), toPixel(c.lowPrice));
  const rawMin = Math.min(...prices);
  const rawMax = Math.max(...prices);
  const padP = Math.max((rawMax - rawMin) * 0.14, Math.max(rawMax * 0.0005, 0.0001));
  const lo = rawMin - padP;
  const hi = rawMax + padP;
  const yOf = (p: number) => padT + (1 - (p - lo) / (hi - lo)) * ph;
  const yTicks = niceTicks(lo, hi, 3);
  const xEdge = padL + liveW;
  const markNum = toPixel(markPrice);

  return (
    <div className="rp-t0-chart">
      <div className="rp-t0-head">
        <strong>{coinOf(symbol)} · 1m</strong>
        <span className="dim">
          {position?.liquidationPrice ? `Est. liq ${px(position.liquidationPrice)} · ` : ''}
          {clock(startMs)}
        </span>
      </div>
      <div ref={boxRef} className="rp-chart-box rp-t0-box">
        <svg viewBox={`0 0 ${w} ${h}`} width="100%" height="100%" style={{ display: 'block' }}>
          {yTicks.map((p, i) => {
            const y = Math.round(yOf(p)) + 0.5;
            return (
              <g key={i}>
                <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="rgba(var(--t3), 0.065)" strokeWidth="1" />
                <text x={w - padR + 6} y={y + 3.5} fill="rgba(var(--t3), 0.42)" fontSize="9.5" fontFamily="Glass, system-ui, sans-serif">
                  {veiled ? DOTS : compactPrice(p)}
                </text>
              </g>
            );
          })}

          {/* Hidden 10 minutes region — calm dark smoked glass, zero yellow */}
          <rect x={xEdge} y={padT} width={w - padR - xEdge} height={ph} fill="rgba(var(--g0), 0.34)" />
          <line x1={xEdge} y1={padT} x2={xEdge} y2={h - padB} stroke="rgba(var(--t3), 0.24)" strokeWidth="1" strokeDasharray="3 3" />
          <text
            x={xEdge + (w - padR - xEdge) / 2}
            y={padT + ph / 2 - 4}
            textAnchor="middle"
            fill="rgba(var(--t3), 0.56)"
            fontSize="10"
            fontFamily="Glass, system-ui, sans-serif"
          >
            Next 10m
          </text>
          <text
            x={xEdge + (w - padR - xEdge) / 2}
            y={padT + ph / 2 + 10}
            textAnchor="middle"
            fill="rgba(var(--t3), 0.44)"
            fontSize="10"
            fontFamily="Glass, system-ui, sans-serif"
          >
            hidden
          </text>

          {candles.map((c, idx) => {
            const cx = padL + (idx + 0.5) * slotW;
            const o = toPixel(c.openPrice);
            const cl = toPixel(c.closePrice);
            const up = cl >= o;
            const col = up ? 'var(--up)' : 'var(--down)';
            const top = yOf(Math.max(o, cl));
            const bot = yOf(Math.min(o, cl));
            const bw = Math.max(3, slotW * 0.58);
            return (
              <g key={c.openMs}>
                <line x1={cx} y1={yOf(toPixel(c.highPrice))} x2={cx} y2={yOf(toPixel(c.lowPrice))} stroke={col} strokeWidth="1.1" />
                <rect x={cx - bw / 2} y={top} width={bw} height={Math.max(2, bot - top)} rx="1" fill={col} />
              </g>
            );
          })}

          <circle cx={xEdge} cy={yOf(markNum)} r="4" fill="rgb(var(--g1))" />
          <circle cx={xEdge} cy={yOf(markNum)} r="2.4" fill="rgba(var(--t1), 0.94)" />

          {candles[0] ? (
            <text x={padL + 2} y={h - 5} fill="rgba(var(--t3), 0.42)" fontSize="9.5" fontFamily="Glass, system-ui, sans-serif">
              {clock(candles[0].openMs)}
            </text>
          ) : null}
          <text
            x={xEdge}
            y={h - 5}
            textAnchor="middle"
            fill="rgba(var(--t2), 0.72)"
            fontSize="9.5"
            fontFamily="Glass, system-ui, sans-serif"
          >
            {clock(startMs)}
          </text>
        </svg>
      </div>
    </div>
  );
}
