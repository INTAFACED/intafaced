/**
 * Zero-dependency SVG charts tuned to OPERATOR's Summit dark palette:
 * - T0CandleChart: pre-T0 candles with Entry, Mark, Liquidation levels and masked right zone ("Next 10 min hidden").
 * - LiveTapeChart: synchronized 10-minute candle reveal with live price tick and event markers.
 * - DualEquityChart: synchronized Baseline vs Your Decision equity curves on one shared Y-axis with delta shading.
 */
import { cmp, toPixel } from '../../base/dec';
import { displayedChange } from './receipt';
import type { ReplayCandle, ReplayEvent, ReplayFrame, ReplayPosition } from '../../plug/replay';
import { coinOf, fixedDec, px, signedUsd, utcClock } from './format';

const UP = '#7aff90';
const DOWN = '#f38877';
const ACCENT = '#b0d7c2';
const WARN = '#f9d593';
const RISK = '#ff8285';
const MUTED = 'rgba(220,226,225,0.45)';
const GRID = 'rgba(221,236,233,0.08)';
const AXIS = 'rgba(174,177,180,0.75)';

function niceRange(minVal: number, maxVal: number, padRatio = 0.08): { readonly lo: number; readonly hi: number } {
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) return { lo: 0, hi: 1 };
  const span = maxVal - minVal;
  if (span <= 0) {
    const pad = Math.max(Math.abs(minVal) * 0.005, 1);
    return { lo: minVal - pad, hi: maxVal + pad };
  }
  const pad = span * padRatio;
  return { lo: minVal - pad, hi: maxVal + pad };
}

/** Pre-T0 1-minute candle chart for Phone view: shows the lead-in minutes and masks the hidden 10 minutes on the right. */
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
  readonly markPrice: string;
  readonly startMs: number;
}) {
  const bars = leadCandles.slice(-30);
  const w = 360;
  const h = 190;
  const padL = 8;
  const padR = 62;
  const padT = 14;
  const padB = 22;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  // Reserve right 24% of plot for the masked hidden 10 minutes!
  const leadW = plotW * 0.74;
  const hiddenX = padL + leadW;
  const hiddenW = plotW - leadW;

  const markNum = toPixel(markPrice);
  const entryNum = position ? toPixel(position.entryPrice) : null;
  const liqNum = position?.liquidationPrice ? toPixel(position.liquidationPrice) : null;

  const candleVals: number[] = [markNum];
  for (const b of bars) candleVals.push(toPixel(b.highPrice), toPixel(b.lowPrice));
  const cLo = Math.min(...candleVals);
  const cHi = Math.max(...candleVals);
  const nearSpan = Math.max((cHi - cLo) * 2.5, Math.abs(markNum) * 0.03);
  const near = (v: number) => v >= cLo - nearSpan && v <= cHi + nearSpan;

  const vals: number[] = [...candleVals];
  const entryInScale = entryNum !== null && near(entryNum);
  const liqInScale = liqNum !== null && near(liqNum);
  if (entryInScale && entryNum !== null) vals.push(entryNum);
  if (liqInScale && liqNum !== null) vals.push(liqNum);

  const { lo, hi } = niceRange(Math.min(...vals), Math.max(...vals), 0.1);
  const yOf = (v: number) => padT + ((hi - v) / (hi - lo)) * plotH;
  const stepX = bars.length > 0 ? leadW / bars.length : leadW;
  const bodyW = Math.max(2, Math.min(6, stepX * 0.62));

  const ticks = [hi, (hi + lo) / 2, lo];

  return (
    <div className="rp-chart-box">
      <div className="rp-chart-head">
        <span>{coinOf(symbol)} · 1m lead-in</span>
        <span className="rp-dim">
          {liqNum !== null && !liqInScale ? <span className="risk">Liq {px(position?.liquidationPrice ?? '0')} · </span> : null}
          Ends at {utcClock(startMs)} UTC
        </span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="rp-svg" role="img" aria-label={`${coinOf(symbol)} price chart before start`}>
        <defs>
          <pattern id="rp-hidden-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="8" stroke="rgba(221,236,233,0.07)" strokeWidth="2" />
          </pattern>
        </defs>
        {ticks.map((t, i) => {
          const y = yOf(t);
          return (
            <g key={i}>
              <line x1={padL} y1={y} x2={padL + plotW} y2={y} stroke={GRID} strokeWidth="1" />
              <text x={w - 4} y={y + 3} textAnchor="end" fill={AXIS} fontSize="9.5">
                {fixedDec(t.toFixed(4), t >= 1000 ? 0 : 2)}
              </text>
            </g>
          );
        })}

        {/* Masked hidden 10-minute zone */}
        <rect x={hiddenX} y={padT} width={hiddenW} height={plotH} fill="url(#rp-hidden-hatch)" />
        <line x1={hiddenX} y1={padT} x2={hiddenX} y2={padT + plotH} stroke="rgba(176,215,194,0.45)" strokeDasharray="3 3" />
        <text x={hiddenX + hiddenW / 2} y={padT + plotH / 2 - 4} textAnchor="middle" fill={ACCENT} fontSize="9.5" fontWeight="600">
          Next 10m
        </text>
        <text x={hiddenX + hiddenW / 2} y={padT + plotH / 2 + 9} textAnchor="middle" fill={AXIS} fontSize="8.5">
          hidden
        </text>

        {/* Lead candles strictly < startMs */}
        {bars.map((b, idx) => {
          const o = toPixel(b.openPrice);
          const hVal = toPixel(b.highPrice);
          const lVal = toPixel(b.lowPrice);
          const c = toPixel(b.closePrice);
          const cx = padL + idx * stepX + stepX / 2;
          const color = c >= o ? UP : DOWN;
          const top = yOf(Math.max(o, c));
          const bot = yOf(Math.min(o, c));
          return (
            <g key={b.openMs}>
              <line x1={cx} y1={yOf(hVal)} x2={cx} y2={yOf(lVal)} stroke={color} strokeWidth="1" opacity="0.85" />
              <rect x={cx - bodyW / 2} y={top} width={bodyW} height={Math.max(1.5, bot - top)} fill={color} rx="0.5" />
            </g>
          );
        })}

        {/* Entry line */}
        {position && entryInScale && entryNum !== null ? (
          <g>
            <line x1={padL} y1={yOf(entryNum)} x2={hiddenX} y2={yOf(entryNum)} stroke={ACCENT} strokeWidth="1" strokeDasharray="3 2" />
            <text x={padL + 3} y={Math.max(padT + 9, yOf(entryNum) - 3)} fill={ACCENT} fontSize="8.5">
              Entry {px(position.entryPrice)}
            </text>
          </g>
        ) : null}

        {/* Liquidation line */}
        {liqInScale && liqNum !== null ? (
          <g>
            <line x1={padL} y1={yOf(liqNum)} x2={padL + plotW} y2={yOf(liqNum)} stroke={RISK} strokeWidth="1" strokeDasharray="4 2" />
            <text x={padL + 3} y={Math.min(padT + plotH - 3, yOf(liqNum) - 3)} fill={RISK} fontSize="8.5" fontWeight="600">
              Liq {px(position?.liquidationPrice ?? '0')}
            </text>
          </g>
        ) : null}

        {/* Mark dot at T0 */}
        <circle cx={hiddenX} cy={yOf(markNum)} r="3.2" fill="#f3f4f4" />

        {/* X axis labels */}
        {bars[0] ? (
          <text x={padL} y={h - 5} fill={AXIS} fontSize="9">
            {utcClock(bars[0].openMs)}
          </text>
        ) : null}
        <text x={hiddenX} y={h - 5} textAnchor="middle" fill={ACCENT} fontSize="9">
          T0 {utcClock(startMs)}
        </text>
      </svg>
    </div>
  );
}

/** Shared real 10-minute market tape revealing candle-by-candle in sync with playback step. */
export function LiveTapeChart({
  symbol,
  leadCandles,
  revealedCandles,
  stepMarks,
  stepIndex,
  startMs,
  endMs,
  entryPrice,
  liquidationPrice,
  stopPrice,
  baselineEvents,
  changedEvents,
  actualEvents,
}: {
  readonly symbol: string;
  readonly leadCandles: readonly ReplayCandle[];
  readonly revealedCandles: readonly ReplayCandle[];
  readonly stepMarks: readonly { readonly atMs: number; readonly price: string }[];
  readonly stepIndex: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly entryPrice: string | null;
  readonly liquidationPrice: string | null;
  readonly stopPrice: string | null;
  readonly baselineEvents: readonly ReplayEvent[];
  readonly changedEvents: readonly ReplayEvent[];
  readonly actualEvents: readonly ReplayEvent[];
}) {
  const lead = leadCandles.slice(-10);
  const w = 520;
  const h = 216;
  const padL = 10;
  const padR = 64;
  const padT = 16;
  const padB = 24;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const leadCount = lead.length;
  const totalSlots = leadCount + Math.max(10, revealedCandles.length);
  const slotW = plotW / totalSlots;
  const bodyW = Math.max(4, Math.min(14, slotW * 0.58));
  const t0X = padL + leadCount * slotW;

  const currentMark = stepMarks[Math.min(stepIndex, stepMarks.length - 1)];
  const currentMs = currentMark?.atMs ?? startMs;
  const markText = currentMark?.price ?? revealedCandles[0]?.openPrice;
  const currentPrice = markText ? toPixel(markText) : 0;

  // Build progressive bars for the 10-minute window up to currentMs (never spoil future bars mid-animation!)
  const visibleTen: {
    readonly idx: number;
    readonly o: number;
    readonly h: number;
    readonly l: number;
    readonly c: number;
  }[] = [];
  for (let i = 0; i < revealedCandles.length; i += 1) {
    const bar = revealedCandles[i];
    if (!bar) continue;
    const barEnd = bar.openMs + 59_000;
    if (currentMs < bar.openMs) break;
    if (currentMs >= barEnd) {
      visibleTen.push({
        idx: i,
        o: toPixel(bar.openPrice),
        h: toPixel(bar.highPrice),
        l: toPixel(bar.lowPrice),
        c: toPixel(bar.closePrice),
      });
    } else {
      // Partial current minute built strictly from stepMarks seen so far in this minute
      const subMarks = stepMarks.slice(0, stepIndex + 1).filter((m) => m.atMs >= bar.openMs && m.atMs <= barEnd);
      const o = toPixel(bar.openPrice);
      const prices = [o, ...subMarks.map((m) => toPixel(m.price))];
      visibleTen.push({
        idx: i,
        o,
        h: Math.max(...prices),
        l: Math.min(...prices),
        c: prices.at(-1) ?? o,
      });
    }
  }

  // Scale Y-axis strictly from lead + candles revealed so far, and only include Entry/Liq when close to candle range (never squash candles flat!).
  const candleVals: number[] = [];
  for (const b of lead) candleVals.push(toPixel(b.highPrice), toPixel(b.lowPrice));
  for (const b of visibleTen) candleVals.push(b.h, b.l);
  if (candleVals.length === 0) candleVals.push(currentPrice || 1);
  const cLo = Math.min(...candleVals);
  const cHi = Math.max(...candleVals);
  const refMag = Math.max(Math.abs(currentPrice), Math.abs(cHi), 1);
  const nearSpan = Math.max((cHi - cLo) * 0.25, refMag * 0.001);
  const near = (v: number) => v >= cLo - nearSpan && v <= cHi + nearSpan;

  const entryNum = entryPrice ? toPixel(entryPrice) : null;
  const stop = stopPrice ? toPixel(stopPrice) : null;
  const liqNum = liquidationPrice ? toPixel(liquidationPrice) : null;
  const entryInScale = entryNum !== null && near(entryNum);
  const liqInScale = liqNum !== null && near(liqNum);

  const allVals: number[] = [...candleVals];
  if (stop !== null && near(stop)) allVals.push(stop);
  if (entryInScale && entryNum !== null) allVals.push(entryNum);
  if (liqInScale && liqNum !== null) allVals.push(liqNum);
  const { lo, hi } = niceRange(Math.min(...allVals), Math.max(...allVals), 0.12);
  const yOf = (v: number) => padT + ((hi - v) / (hi - lo)) * plotH;
  const xOfMs = (ms: number) => {
    const ratio = Math.max(0, Math.min(1, (ms - startMs) / Math.max(1, endMs - startMs)));
    return t0X + ratio * (revealedCandles.length * slotW);
  };

  const ticks = [hi, hi - (hi - lo) / 3, hi - ((hi - lo) * 2) / 3, lo];

  // Merge identical A+B events at the same timestamp/price and stagger nearby labels so text never overlaps!
  const rawPins = [
    ...baselineEvents
      .filter((e) => e.symbol === symbol && e.atMs <= currentMs && e.price !== null)
      .map((e) => ({ ...e, track: 'A' as const })),
    ...changedEvents
      .filter((e) => e.symbol === symbol && e.atMs <= currentMs && e.price !== null)
      .map((e) => ({ ...e, track: 'B' as const })),
  ];
  const mergedPins: {
    readonly atMs: number;
    readonly price: string;
    readonly what: ReplayEvent['what'];
    readonly tracks: Set<'A' | 'B'>;
  }[] = [];
  for (const p of rawPins) {
    if (p.price === null) continue;
    const hit = mergedPins.find((m) => m.what === p.what && Math.abs(m.atMs - p.atMs) <= 25_000 && m.tracks.has(p.track) === false);
    if (hit) {
      hit.tracks.add(p.track);
    } else {
      const sameTrack = mergedPins.find((m) => m.what === p.what && m.tracks.has(p.track) && Math.abs(m.atMs - p.atMs) <= 25_000);
      if (!sameTrack) mergedPins.push({ atMs: p.atMs, price: p.price, what: p.what, tracks: new Set([p.track]) });
    }
  }
  const placedPins = mergedPins.map((p, idx) => {
    const ex = xOfMs(p.atMs);
    const ey = yOf(toPixel(p.price));
    const who = p.tracks.has('A') && p.tracks.has('B') ? 'A+B' : p.tracks.has('B') ? 'B' : 'A';
    const isLiq = p.what === 'liquidation';
    const fill = isLiq ? RISK : p.tracks.has('B') ? UP : MUTED;
    const tag = isLiq ? `${who} LIQ` : p.what === 'stop' ? `${who} STOP` : p.what === 'target' ? `${who} TP` : who;
    // Offset vertically if an earlier pin is horizontally close
    let stack = 0;
    for (let j = 0; j < idx; j += 1) {
      const prev = mergedPins[j];
      if (prev && Math.abs(xOfMs(prev.atMs) - ex) < 36) stack += 1;
    }
    const labelY = Math.max(padT + 10, ey - 9 - stack * 11);
    const anchor: 'start' | 'middle' | 'end' = ex > padL + plotW - 28 ? 'end' : ex < t0X + 20 ? 'start' : 'middle';
    return { ex, ey, fill, tag, labelY, anchor };
  });
  const seenActual = actualEvents.filter((e) => e.symbol === symbol && e.atMs <= currentMs && e.price !== null);

  return (
    <div className="rp-chart-box">
      <div className="rp-chart-head">
        <span>
          <strong>{coinOf(symbol)}</strong> · Recorded minutes{stopPrice ? ` · Stop ${px(stopPrice)}` : null}
          {entryPrice && !entryInScale ? ` · Entry ${px(entryPrice)}` : null}
          {liquidationPrice && !liqInScale ? <span className="risk"> · Liq {px(liquidationPrice)}</span> : null}
        </span>
        <span className="rp-mono rp-fg">{markText ? px(markText) : 'Unknown'}</span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="rp-svg" role="img" aria-label={`${coinOf(symbol)} synchronized ten-minute market tape`}>
        {ticks.map((t, i) => {
          const y = yOf(t);
          return (
            <g key={i}>
              <line x1={padL} y1={y} x2={padL + plotW} y2={y} stroke={GRID} strokeWidth="1" />
              <text x={w - 4} y={y + 3} textAnchor="end" fill={AXIS} fontSize="10">
                {fixedDec(t.toFixed(4), t >= 1000 ? 0 : 2)}
              </text>
            </g>
          );
        })}

        {/* T0 divider */}
        <line x1={t0X} y1={padT} x2={t0X} y2={padT + plotH} stroke="rgba(176,215,194,0.38)" strokeDasharray="3 3" />
        <text x={t0X + 4} y={padT + 9} fill={ACCENT} fontSize="9">
          T0 {utcClock(startMs)}
        </text>

        {/* Dimmed lead context */}
        {lead.map((b, idx) => {
          const o = toPixel(b.openPrice);
          const c = toPixel(b.closePrice);
          const cx = padL + idx * slotW + slotW / 2;
          const color = c >= o ? UP : DOWN;
          const top = yOf(Math.max(o, c));
          const bot = yOf(Math.min(o, c));
          return (
            <g key={b.openMs} opacity="0.28">
              <line x1={cx} y1={yOf(toPixel(b.highPrice))} x2={cx} y2={yOf(toPixel(b.lowPrice))} stroke={color} strokeWidth="1" />
              <rect x={cx - bodyW / 2} y={top} width={bodyW} height={Math.max(1.5, bot - top)} fill={color} rx="0.5" />
            </g>
          );
        })}

        {/* Entry and liquidation reference lines (only when within candle scale) */}
        {stop !== null && stop >= lo && stop <= hi ? (
          <line x1={t0X} x2={padL + plotW} y1={yOf(stop)} y2={yOf(stop)} stroke={RISK} strokeWidth="1.5" strokeDasharray="5 3" />
        ) : null}
        {entryInScale && entryNum !== null ? (
          <line
            x1={t0X}
            y1={yOf(entryNum)}
            x2={padL + plotW}
            y2={yOf(entryNum)}
            stroke={ACCENT}
            strokeWidth="1"
            strokeDasharray="3 3"
            opacity="0.6"
          />
        ) : null}
        {liqInScale && liqNum !== null && liquidationPrice ? (
          <g>
            <line
              x1={t0X}
              y1={yOf(liqNum)}
              x2={padL + plotW}
              y2={yOf(liqNum)}
              stroke={RISK}
              strokeWidth="1"
              strokeDasharray="4 2"
              opacity="0.7"
            />
            <text x={t0X + 4} y={Math.max(padT + 10, yOf(liqNum) - 4)} textAnchor="start" fill={RISK} fontSize="9">
              Liq {px(liquidationPrice)}
            </text>
          </g>
        ) : null}

        {/* Progressive 10-minute candles */}
        {visibleTen.map((b) => {
          const cx = t0X + b.idx * slotW + slotW / 2;
          const color = b.c >= b.o ? UP : DOWN;
          const top = yOf(Math.max(b.o, b.c));
          const bot = yOf(Math.min(b.o, b.c));
          return (
            <g key={b.idx}>
              <line x1={cx} y1={yOf(b.h)} x2={cx} y2={yOf(b.l)} stroke={color} strokeWidth="1.2" />
              <rect x={cx - bodyW / 2} y={top} width={bodyW} height={Math.max(2, bot - top)} fill={color} rx="1" />
            </g>
          );
        })}

        {/* Live cursor line */}
        <line x1={xOfMs(currentMs)} y1={padT} x2={xOfMs(currentMs)} y2={padT + plotH} stroke="rgba(243,244,244,0.28)" strokeWidth="1" />

        {/* Real trader's actual Hyperliquid fills (hollow rings) */}
        {seenActual.map((e, i) => {
          const ex = xOfMs(e.atMs);
          const ey = yOf(toPixel(e.price ?? '0'));
          return (
            <g key={`act-${i}`}>
              <circle cx={ex} cy={ey} r="4.5" fill="none" stroke={WARN} strokeWidth="1.5" />
            </g>
          );
        })}

        {/* Simulated event pins (A = baseline liq, B = stop/target/fill) — merged and staggered so labels never collide */}
        {placedPins.map((p, i) => (
          <g key={`ev-${i}`}>
            <circle cx={p.ex} cy={p.ey} r="4.2" fill={p.fill} stroke="#0c0d0e" strokeWidth="1.4" />
            <text x={p.ex} y={p.labelY} textAnchor={p.anchor} fill={p.fill} fontSize="8.5" fontWeight="700">
              {p.tag}
            </text>
          </g>
        ))}

        {/* Time labels */}
        <text x={t0X} y={h - 6} fill={AXIS} fontSize="9.5">
          {utcClock(startMs)}
        </text>
        <text x={padL + plotW / 2 + (t0X - padL) / 2} y={h - 6} textAnchor="middle" fill={AXIS} fontSize="9.5">
          {utcClock(startMs + 300_000)}
        </text>
        <text x={padL + plotW} y={h - 6} textAnchor="end" fill={AXIS} fontSize="9.5">
          {utcClock(endMs)} UTC
        </text>
      </svg>
      {seenActual.length > 0 && <small className="rp-dim">○ Public fills · ● Simulated fills</small>}
    </div>
  );
}

/** Synchronized dual equity curve chart (Baseline dashed vs Your Decision solid) on one exact Y-axis. */
export function DualEquityChart({
  baselineFrames,
  changedFrames,
  stepIndex,
  startMs,
  endMs,
  identical,
  baselineLabel,
  changedLabel,
}: {
  readonly baselineFrames: readonly ReplayFrame[];
  readonly changedFrames: readonly ReplayFrame[];
  readonly stepIndex: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly identical: boolean;
  readonly baselineLabel: string;
  readonly changedLabel: string;
}) {
  const w = 520;
  const h = 216;
  const padL = 10;
  const padR = 70;
  const padT = 16;
  const padB = 24;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const count = Math.min(baselineFrames.length, changedFrames.length);
  const shown = Math.max(1, Math.min(count, stepIndex + 1));

  // Scale strictly over frames revealed so far (with a small floor band around startEquity) so the ending is never spoiled!
  const startEq = baselineFrames[0] ? toPixel(baselineFrames[0].equity) : 0;
  const floorBand = Math.max(Math.abs(startEq) * 0.00001, 1);
  const allEq: number[] = [startEq - floorBand, startEq + floorBand];
  for (let i = 0; i < shown; i += 1) {
    const a = baselineFrames[i];
    const b = changedFrames[i];
    if (a) allEq.push(toPixel(a.equity));
    if (b) allEq.push(toPixel(b.equity));
  }
  const { lo, hi } = niceRange(Math.min(...allEq), Math.max(...allEq), 0.14);
  const xOf = (idx: number) => padL + (count > 1 ? (idx / (count - 1)) * plotW : 0);
  const yOf = (v: number) => padT + ((hi - v) / (hi - lo)) * plotH;

  const ptsA: string[] = [];
  const ptsB: string[] = [];
  for (let i = 0; i < shown; i += 1) {
    const a = baselineFrames[i];
    const b = changedFrames[i];
    if (!a || !b) continue;
    ptsA.push(`${xOf(i).toFixed(1)},${yOf(toPixel(a.equity)).toFixed(1)}`);
    ptsB.push(`${xOf(i).toFixed(1)},${yOf(toPixel(b.equity)).toFixed(1)}`);
  }

  const lastA = baselineFrames[shown - 1];
  const lastB = changedFrames[shown - 1];
  const diffSign = lastA && lastB ? cmp(lastB.equity, lastA.equity) : 0;
  const lineBColor = identical || diffSign === 0 ? ACCENT : diffSign > 0 ? UP : DOWN;
  const areaFill =
    identical || diffSign === 0 ? 'rgba(176,215,194,0.10)' : diffSign > 0 ? 'rgba(122,255,144,0.14)' : 'rgba(243,136,119,0.14)';

  const polygonPts = shown > 1 ? [...ptsB, ...[...ptsA].reverse()].join(' ') : '';
  const ticks = [hi, (hi + lo) / 2, lo];

  return (
    <div className="rp-chart-box">
      <div className="rp-chart-head">
        <span>
          <strong>Both accounts</strong> · Same axis
        </span>
        <span className="rp-legend">
          <span className="rp-leg-a">── {baselineLabel}</span>
          <span className="rp-leg-b" style={{ color: lineBColor }}>
            ━ {changedLabel}
          </span>
        </span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="rp-svg" role="img" aria-label="Twin account equity comparison over ten minutes">
        {ticks.map((t, i) => {
          const y = yOf(t);
          return (
            <g key={i}>
              <line x1={padL} y1={y} x2={padL + plotW} y2={y} stroke={GRID} strokeWidth="1" />
              <text x={w - 4} y={y + 3} textAnchor="end" fill={AXIS} fontSize="10">
                ${fixedDec(t.toFixed(2), 0)}
              </text>
            </g>
          );
        })}

        {/* Starting equity baseline */}
        <line x1={padL} y1={yOf(startEq)} x2={padL + plotW} y2={yOf(startEq)} stroke="rgba(220,226,225,0.18)" strokeDasharray="2 3" />

        {/* Shaded delta ribbon between the two futures */}
        {polygonPts ? <polygon points={polygonPts} fill={areaFill} /> : null}

        {/* Future A: Do nothing (dashed muted) */}
        {ptsA.length > 1 ? <polyline fill="none" stroke={MUTED} strokeWidth="1.8" strokeDasharray="5 3" points={ptsA.join(' ')} /> : null}

        {/* Future B: Your decision (solid bright) */}
        {ptsB.length > 1 ? <polyline fill="none" stroke={lineBColor} strokeWidth="2.3" points={ptsB.join(' ')} /> : null}

        {/* Live dots */}
        {lastA && lastB ? (
          <g>
            <circle cx={xOf(shown - 1)} cy={yOf(toPixel(lastA.equity))} r="3.5" fill="#9ea4a7" stroke="#0c0d0e" strokeWidth="1.2" />
            <circle cx={xOf(shown - 1)} cy={yOf(toPixel(lastB.equity))} r="4.2" fill={lineBColor} stroke="#0c0d0e" strokeWidth="1.4" />
            {shown > 1 ? (
              <text
                x={Math.min(padL + plotW - 4, xOf(shown - 1) + 6)}
                y={Math.max(padT + 12, yOf(toPixel(lastB.equity)) - 8)}
                textAnchor={shown > count * 0.72 ? 'end' : 'start'}
                fill={lineBColor}
                fontSize="10"
                fontWeight="700"
              >
                {signedUsd(displayedChange(lastB.equity, lastA.equity))}
              </text>
            ) : null}
          </g>
        ) : null}

        {/* Time labels */}
        <text x={padL} y={h - 6} fill={AXIS} fontSize="9.5">
          {utcClock(startMs)}
        </text>
        <text x={padL + plotW / 2} y={h - 6} textAnchor="middle" fill={AXIS} fontSize="9.5">
          +5m
        </text>
        <text x={padL + plotW} y={h - 6} textAnchor="end" fill={AXIS} fontSize="9.5">
          {utcClock(endMs)} UTC
        </text>
      </svg>
    </div>
  );
}
