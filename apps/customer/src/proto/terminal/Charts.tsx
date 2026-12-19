import { useEffect, useRef, useState } from 'react';
import { num } from '../../data/figures';
import { n } from '../box/store';
import type { CandleBar, DailyPnlPoint } from './ticker';

export type PriceLineSpec = {
  price: string;
  label: string;
  color: string;
  dashed?: boolean;
};

function toFloat(s: string): number {
  const v = Number(s);
  return Number.isFinite(v) ? v : 0;
}

export function TerminalCandleChart({
  candles,
  markPrice,
  decimals,
  mode = 'candles',
  showEma = true,
  measure = false,
  lines = [],
  barAttr,
}: {
  candles: readonly CandleBar[];
  markPrice: string;
  decimals: number;
  mode?: 'candles' | 'line';
  showEma?: boolean;
  measure?: boolean;
  lines?: readonly PriceLineSpec[];
  barAttr?: string;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState({ w: 720, h: 380 });
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const [anchorIdx, setAnchorIdx] = useState<number | null>(null);

  useEffect(() => {
    const el = hostRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measureHost = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 10 && rect.height > 10) {
        setSize((prev) =>
          Math.abs(prev.w - rect.width) < 1 && Math.abs(prev.h - rect.height) < 1
            ? prev
            : { w: Math.floor(rect.width), h: Math.floor(rect.height) },
        );
      }
    };
    measureHost();
    const ro = new ResizeObserver(measureHost);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || candles.length < 2) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const { w, h } = size;
    canvas.width = Math.max(1, Math.floor(w * dpr));
    canvas.height = Math.max(1, Math.floor(h * dpr));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const padRight = 68;
    const padTop = 14;
    const padBot = 22;
    const plotW = Math.max(60, w - padRight);
    const plotH = Math.max(60, h - padTop - padBot);

    const parsed = candles.map((c) => ({
      t: c.t,
      o: toFloat(c.o),
      h: toFloat(c.h),
      l: toFloat(c.l),
      c: toFloat(c.c),
      v: toFloat(c.v),
    }));

    let hi = -Infinity;
    let lo = Infinity;
    let maxVol = 1;
    for (const bar of parsed) {
      if (bar.h > hi) hi = bar.h;
      if (bar.l < lo) lo = bar.l;
      if (bar.v > maxVol) maxVol = bar.v;
    }
    const markVal = toFloat(markPrice);
    if (markVal > 0) {
      if (markVal > hi) hi = markVal;
      if (markVal < lo) lo = markVal;
    }
    // Include nearby price lines in range if close enough (within 10%)
    for (const ln of lines) {
      const p = toFloat(ln.price);
      if (p > 0 && Math.abs(p - markVal) / Math.max(markVal, 1e-9) < 0.08) {
        if (p > hi) hi = p;
        if (p < lo) lo = p;
      }
    }
    const rawSpan = Math.max(hi - lo, Math.max(markVal * 0.004, 1e-6));
    const yHi = hi + rawSpan * 0.1;
    const yLo = lo - rawSpan * 0.14;
    const ySpan = Math.max(yHi - yLo, 1e-9);

    const yOf = (price: number) => padTop + ((yHi - price) / ySpan) * plotH;
    const stepX = plotW / parsed.length;
    const xOf = (idx: number) => idx * stepX + stepX * 0.5;

    // Subtle horizontal grid lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
    ctx.lineWidth = 1;
    ctx.font = '11px "Geist Mono Variable", ui-monospace, monospace';
    ctx.fillStyle = '#76808d';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    const gridRows = h > 340 ? 6 : 4;
    for (let i = 0; i <= gridRows; i++) {
      const frac = i / gridRows;
      const y = Math.round(padTop + frac * plotH) + 0.5;
      const price = yHi - frac * ySpan;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(plotW, y);
      ctx.stroke();
      ctx.fillText(price.toFixed(decimals), plotW + 6, y);
    }

    // Right price axis hairline
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.beginPath();
    ctx.moveTo(plotW + 0.5, 0);
    ctx.lineTo(plotW + 0.5, h);
    ctx.stroke();

    // Bottom time axis hairline + labels
    const axisY = padTop + plotH + 0.5;
    ctx.beginPath();
    ctx.moveTo(0, axisY);
    ctx.lineTo(w, axisY);
    ctx.stroke();

    const labelStep = Math.max(8, Math.floor(parsed.length / 7));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = labelStep; i < parsed.length - 3; i += labelStep) {
      const d = new Date(parsed[i]!.t * 1000);
      const txt = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
      ctx.fillText(txt, xOf(i), padTop + plotH + 5);
    }

    if (mode === 'candles') {
      // Subtle volume bars along bottom 16%
      const volMaxH = plotH * 0.16;
      for (let i = 0; i < parsed.length; i++) {
        const b = parsed[i]!;
        const x = xOf(i);
        const bw = Math.max(1.5, stepX * 0.62);
        const vh = (b.v / maxVol) * volMaxH;
        ctx.fillStyle = b.c >= b.o ? 'rgba(60, 224, 160, 0.14)' : 'rgba(255, 92, 119, 0.14)';
        ctx.fillRect(x - bw / 2, padTop + plotH - vh, bw, vh);
      }

      // Candlesticks
      for (let i = 0; i < parsed.length; i++) {
        const b = parsed[i]!;
        const up = b.c >= b.o;
        const x = Math.round(xOf(i)) + 0.5;
        const yH = yOf(b.h);
        const yL = yOf(b.l);
        const yO = yOf(b.o);
        const yC = yOf(b.c);
        const color = up ? '#3ce0a0' : '#ff5c77';

        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, yH);
        ctx.lineTo(x, yL);
        ctx.stroke();

        const bw = Math.max(2, Math.floor(stepX * 0.64));
        const topY = Math.min(yO, yC);
        const bodyH = Math.max(1.5, Math.abs(yC - yO));
        ctx.fillStyle = up ? 'rgba(60, 224, 160, 0.88)' : 'rgba(255, 92, 119, 0.88)';
        ctx.fillRect(Math.round(x - bw / 2), topY, bw, bodyH);
      }

      // Optional EMA(18) overlay
      if (showEma) {
        const k = 2 / (18 + 1);
        let ema = parsed[0]!.c;
        ctx.strokeStyle = 'rgba(138, 180, 248, 0.68)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        for (let i = 0; i < parsed.length; i++) {
          ema = parsed[i]!.c * k + ema * (1 - k);
          const x = xOf(i);
          const y = yOf(ema);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    } else {
      // Precision luminous emerald line chart (Coin page & Equity style)
      const firstC = parsed[0]!.c;
      const lastC = parsed[parsed.length - 1]!.c;
      const up = lastC >= firstC;
      const strokeColor = up ? '#4bdba2' : '#ff6b81';

      const grad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
      grad.addColorStop(0, up ? 'rgba(75, 219, 162, 0.22)' : 'rgba(255, 107, 129, 0.20)');
      grad.addColorStop(1, 'rgba(75, 219, 162, 0.0)');

      ctx.beginPath();
      for (let i = 0; i < parsed.length; i++) {
        const x = xOf(i);
        const y = yOf(parsed[i]!.c);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.lineTo(xOf(parsed.length - 1), padTop + plotH);
      ctx.lineTo(xOf(0), padTop + plotH);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.beginPath();
      for (let i = 0; i < parsed.length; i++) {
        const x = xOf(i);
        const y = yOf(parsed[i]!.c);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 1.75;
      ctx.stroke();

      // Subtle glow point at live tip
      const lx = xOf(parsed.length - 1);
      const ly = yOf(lastC);
      ctx.beginPath();
      ctx.arc(lx, ly, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = strokeColor;
      ctx.fill();
    }

    // Position / Order / Entry / Liq / TP-SL price lines
    for (const ln of lines) {
      const p = toFloat(ln.price);
      if (p < yLo || p > yHi) continue;
      const y = Math.round(yOf(p)) + 0.5;
      ctx.save();
      ctx.strokeStyle = ln.color;
      ctx.lineWidth = 1;
      if (ln.dashed) ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(plotW, y);
      ctx.stroke();
      ctx.restore();

      // Pill tag on left-center of line
      ctx.font = '500 10.5px "Geist Mono Variable", ui-monospace, monospace';
      const labelTxt = `${ln.label} ${p.toFixed(decimals)}`;
      const tw = ctx.measureText(labelTxt).width + 10;
      const tagX = plotW - tw - 6;
      ctx.fillStyle = 'rgba(9, 11, 14, 0.92)';
      ctx.fillRect(tagX, y - 8.5, tw, 17);
      ctx.strokeStyle = ln.color;
      ctx.lineWidth = 1;
      ctx.strokeRect(tagX + 0.5, y - 8, tw - 1, 16);
      ctx.fillStyle = ln.color;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(labelTxt, tagX + 5, y);
    }

    // Live Mark Price line + right-axis pill
    if (markVal >= yLo && markVal <= yHi) {
      const my = Math.round(yOf(markVal)) + 0.5;
      ctx.save();
      ctx.strokeStyle = 'rgba(60, 224, 160, 0.55)';
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(0, my);
      ctx.lineTo(plotW, my);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = '#3ce0a0';
      ctx.fillRect(plotW + 1, my - 9, padRight - 2, 18);
      ctx.fillStyle = '#06140e';
      ctx.font = '600 11px "Geist Mono Variable", ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(markVal.toFixed(decimals), plotW + 5, my);
    }

    // Crosshair & optional Measure range
    if (hover && hover.x >= 0 && hover.x <= plotW && hover.y >= padTop && hover.y <= padTop + plotH) {
      const idx = Math.max(0, Math.min(parsed.length - 1, Math.floor(hover.x / stepX)));
      const cx = Math.round(xOf(idx)) + 0.5;
      const cy = Math.round(hover.y) + 0.5;
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(cx, padTop);
      ctx.lineTo(cx, padTop + plotH);
      ctx.moveTo(0, cy);
      ctx.lineTo(plotW, cy);
      ctx.stroke();
      ctx.restore();

      const hoverPrice = yHi - ((hover.y - padTop) / plotH) * ySpan;
      ctx.fillStyle = '#1d222b';
      ctx.fillRect(plotW + 1, cy - 8.5, padRight - 2, 17);
      ctx.fillStyle = '#f2f4f7';
      ctx.font = '11px "Geist Mono Variable", ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(hoverPrice.toFixed(decimals), plotW + 5, cy);

      // Measure overlay if active and anchored
      if (measure && anchorIdx !== null) {
        const aBar = parsed[anchorIdx]!;
        const bBar = parsed[idx]!;
        const ax = xOf(anchorIdx);
        const bx = xOf(idx);
        const pct = ((bBar.c - aBar.c) / Math.max(aBar.c, 1e-9)) * 100;
        const left = Math.min(ax, bx);
        const width = Math.max(2, Math.abs(bx - ax));
        ctx.fillStyle = pct >= 0 ? 'rgba(60, 224, 160, 0.14)' : 'rgba(255, 92, 119, 0.14)';
        ctx.fillRect(left, padTop, width, plotH);
        const badge = `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}% (${Math.abs(idx - anchorIdx)} bars)`;
        ctx.fillStyle = 'rgba(9, 11, 14, 0.94)';
        ctx.fillRect(left + 4, padTop + 8, ctx.measureText(badge).width + 12, 20);
        ctx.fillStyle = pct >= 0 ? '#3ce0a0' : '#ff5c77';
        ctx.fillText(badge, left + 10, padTop + 18);
      }
    }
  }, [candles, markPrice, decimals, mode, showEma, measure, lines, size, hover, anchorIdx]);

  const activeBar =
    hover && candles.length
      ? candles[Math.max(0, Math.min(candles.length - 1, Math.floor((hover.x / Math.max(1, size.w - 68)) * candles.length)))]
      : candles[candles.length - 1];

  return (
    <div
      ref={hostRef}
      className="term-chart-host"
      data-bar={barAttr}
      onMouseMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        setHover({ x: e.clientX - r.left, y: e.clientY - r.top });
      }}
      onMouseLeave={() => setHover(null)}
      onClick={(e) => {
        if (!measure || !candles.length) return;
        const r = e.currentTarget.getBoundingClientRect();
        const idx = Math.max(
          0,
          Math.min(candles.length - 1, Math.floor(((e.clientX - r.left) / Math.max(1, size.w - 68)) * candles.length)),
        );
        setAnchorIdx((prev) => (prev === null ? idx : null));
      }}
    >
      <canvas ref={canvasRef} className="term-chart-canvas" />
      {activeBar ? (
        <div
          style={{
            position: 'absolute',
            top: 6,
            right: 76,
            display: 'flex',
            gap: 10,
            fontFamily: 'var(--t-font-mono)',
            fontSize: 11,
            color: 'var(--t-text-3)',
            pointerEvents: 'none',
            background: 'rgba(9,11,14,0.72)',
            padding: '2px 6px',
            borderRadius: 4,
          }}
        >
          <span>
            O <b style={{ color: 'var(--t-text-1)', fontWeight: 500 }}>{activeBar.o}</b>
          </span>
          <span>
            H <b style={{ color: 'var(--t-emerald)', fontWeight: 500 }}>{activeBar.h}</b>
          </span>
          <span>
            L <b style={{ color: 'var(--t-coral)', fontWeight: 500 }}>{activeBar.l}</b>
          </span>
          <span>
            C <b style={{ color: 'var(--t-text-1)', fontWeight: 500 }}>{activeBar.c}</b>
          </span>
        </div>
      ) : null}
    </div>
  );
}

export function EquityLineChart({ points, label }: { points: readonly string[]; label: string }) {
  const vals = points.map(toFloat);
  const w = 600;
  const h = 156;
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = Math.max(max - min, 1);
  const padY = 14;
  const coords = vals.map((v, i) => {
    const x = (i / Math.max(1, vals.length - 1)) * w;
    const y = padY + ((max - v) / span) * (h - padY * 2);
    return [x, y] as const;
  });
  const path = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const area = `${path} L${w} ${h} L0 ${h} Z`;
  const up = vals[vals.length - 1]! >= vals[0]!;
  const stroke = up ? '#4bdba2' : '#ff6b81';

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
      style={{ width: '100%', height: '100%', display: 'block' }}
    >
      <defs>
        <linearGradient id="term-eq-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.22" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      <line x1="0" y1={h * 0.25} x2={w} y2={h * 0.25} stroke="rgba(255,255,255,0.045)" strokeWidth="1" />
      <line x1="0" y1={h * 0.5} x2={w} y2={h * 0.5} stroke="rgba(255,255,255,0.045)" strokeWidth="1" />
      <line x1="0" y1={h * 0.75} x2={w} y2={h * 0.75} stroke="rgba(255,255,255,0.045)" strokeWidth="1" />
      <path d={area} fill="url(#term-eq-grad)" />
      <path d={path} fill="none" stroke={stroke} strokeWidth="1.8" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function DailyPnlChart({ days }: { days: readonly DailyPnlPoint[] }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const vals = days.map((d) => toFloat(d.pnl));
  const maxAbs = Math.max(100, ...vals.map((v) => Math.abs(v)));

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: '8px 10px 6px' }}>
      <div style={{ flex: 1, minHeight: 0, position: 'relative', display: 'flex', alignItems: 'center', gap: 4 }}>
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: '50%',
            height: 1,
            background: 'rgba(255,255,255,0.12)',
            pointerEvents: 'none',
          }}
        />
        {days.map((d, idx) => {
          const val = vals[idx]!;
          const pct = Math.min(46, Math.max(4, (Math.abs(val) / maxAbs) * 46));
          const up = val >= 0;
          return (
            <div
              key={d.day}
              onMouseEnter={() => setHovered(idx)}
              onMouseLeave={() => setHovered(null)}
              style={{
                flex: 1,
                height: '100%',
                position: 'relative',
                cursor: 'default',
                background: hovered === idx ? 'rgba(255,255,255,0.04)' : 'transparent',
                borderRadius: 3,
              }}
              title={`${d.day}: ${num.moneyChange(d.pnl)}`}
            >
              <div
                style={{
                  position: 'absolute',
                  left: '16%',
                  right: '16%',
                  height: `${pct}%`,
                  bottom: up ? '50%' : undefined,
                  top: up ? undefined : '50%',
                  background: up ? 'rgba(60, 224, 160, 0.82)' : 'rgba(255, 92, 119, 0.82)',
                  borderRadius: up ? '2px 2px 0 0' : '0 0 2px 2px',
                }}
              />
            </div>
          );
        })}
      </div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          paddingTop: 5,
          fontSize: 11,
          color: 'var(--t-text-3)',
          fontFamily: 'var(--t-font-mono)',
        }}
      >
        <span>{days[0]?.day}</span>
        {hovered !== null && days[hovered] ? (
          <span className={n(days[hovered]!.pnl) >= 0n ? 't-up' : 't-down'}>
            {days[hovered]!.day}: {num.moneyChange(days[hovered]!.pnl)}
          </span>
        ) : (
          <span>14D Daily P&amp;L</span>
        )}
        <span>{days[days.length - 1]?.day}</span>
      </div>
    </div>
  );
}

export function Sparkline({ points, up }: { points: readonly string[]; up: boolean }) {
  if (points.length < 2) return null;
  const vals = points.map(toFloat);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const span = Math.max(hi - lo, 1e-9);
  const w = 58;
  const h = 16;
  const d = vals
    .map((v, i) => {
      const x = (i / (vals.length - 1)) * w;
      const y = h - 1.5 - ((v - lo) / span) * (h - 3);
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" style={{ display: 'block', marginLeft: 'auto' }}>
      <path d={d} fill="none" stroke={up ? '#4bdba2' : '#ff6b81'} strokeWidth="1.25" />
    </svg>
  );
}
