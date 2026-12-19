import { useEffect, useRef } from 'react';
import { candlesOf, grouped, subscribeLive, type Candle } from './live';

export type ChartLine = { price: number; label: string; kind: 'entry' | 'liq' | 'order' | 'tp' | 'sl' };
type Props = {
  coin: string;
  mode: 'candles' | 'line';
  group?: number;
  lines?: ChartLine[];
  /** Line charts: how many of the newest candles to show. */
  last?: number;
  className?: string;
  axis?: boolean;
  /** A ready series instead of the coin's candles (Home's balance). */
  series?: Candle[] | null;
  /** What the chart shows, for screen readers; defaults to the coin's price. */
  name?: string;
  bar?: string;
};

const C = {
  up: '#3CE0A0',
  down: '#FF5C74',
  grid: 'rgba(255,255,255,0.045)',
  axis: 'rgba(214,218,226,0.56)',
  line: '#4BDBA2',
};

function css(name: string, el: Element, fallback: string) {
  return getComputedStyle(el).getPropertyValue(name).trim() || fallback;
}

/**
 * One canvas, drawn once per animation frame at most, and only when its market moved. Solid surface underneath
 * (Tier 2): nothing here sits under live blur.
 */
export function Chart({ coin, mode, group = 1, lines = [], last = 96, className, axis = true, series = null, name, bar }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const hover = useRef<{ x: number; y: number } | null>(null);
  const props = useRef({ coin, mode, group, lines, last, axis, series });
  props.current = { coin, mode, group, lines, last, axis, series };

  useEffect(() => {
    const canvas = ref.current!;
    let raf = 0;
    let lastSig = '';
    const draw = () => {
      raf = 0;
      const p = props.current;
      const raw = p.series ?? candlesOf(p.coin);
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      const sig = `${w}x${h}@${dpr}:${p.coin}:${p.mode}:${p.group}:${raw?.at(-1)?.c}:${raw?.length}:${JSON.stringify(p.lines)}:${hover.current?.x},${hover.current?.y}`;
      if (sig === lastSig) return;
      lastSig = sig;
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }
      const ctx = canvas.getContext('2d')!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (!raw || raw.length === 0) return;
      const font = css('--evo-num', canvas, 'Geist Variable, system-ui');
      const list: Candle[] = p.mode === 'line' ? raw.slice(-p.last) : grouped(raw, p.group).slice(-Math.max(30, Math.floor(w / 7.5)));
      const axisW = p.axis ? 64 : 0;
      const bottom = p.axis ? 20 : 0;
      const plotW = w - axisW;
      const plotH = h - bottom - 8;
      const top = 8;
      let hi = Math.max(...list.map((c) => (p.mode === 'line' ? c.c : c.h)));
      let lo = Math.min(...list.map((c) => (p.mode === 'line' ? c.c : c.l)));
      if (p.mode === 'candles') {
        for (const l of p.lines)
          if (l.kind !== 'liq' || (l.price > lo * 0.97 && l.price < hi * 1.03)) {
            hi = Math.max(hi, l.price);
            lo = Math.min(lo, l.price);
          }
      }
      const pad = (hi - lo) * 0.08 || hi * 0.01;
      hi += pad;
      lo -= pad;
      const y = (v: number) => top + ((hi - v) / (hi - lo)) * plotH;
      const step = plotW / list.length;
      const x = (i: number) => i * step + step / 2;

      // grid and axis
      ctx.font = `500 11px ${font}`;
      ctx.textBaseline = 'middle';
      const ticks = 5;
      for (let i = 0; i <= ticks; i += 1) {
        const v = lo + ((hi - lo) * i) / ticks;
        const yy = Math.round(y(v)) + 0.5;
        ctx.strokeStyle = C.grid;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, yy);
        ctx.lineTo(plotW, yy);
        ctx.stroke();
        // the last-price tag owns its spot on the axis
        if (p.axis && Math.abs(yy - y(list.at(-1)!.c)) > 13) {
          ctx.fillStyle = C.axis;
          ctx.fillText(fmt(v), plotW + 8, yy);
        }
      }
      if (p.axis) {
        ctx.fillStyle = C.axis;
        const every = Math.ceil(list.length / Math.max(2, Math.floor(plotW / 110)));
        const span = list.at(-1)!.t - list[0]!.t;
        let prev = '';
        for (let i = every; i < list.length; i += every) {
          // Bali time (UTC+8); a span over a day and a half is labelled by day, each day once.
          const d = new Date(list[i]!.t + 8 * 3600_000);
          const text =
            span > 36 * 3600_000
              ? `${d.getUTCDate()} ${d.toLocaleString('en', { month: 'short', timeZone: 'UTC' })}`
              : `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
          if (text === prev) continue;
          prev = text;
          ctx.fillText(text, x(i) - 14, h - 9);
        }
      }

      if (p.mode === 'candles') {
        const bw = Math.max(1, Math.min(9, step * 0.62));
        for (let i = 0; i < list.length; i += 1) {
          const c = list[i]!;
          const up = c.c >= c.o;
          ctx.strokeStyle = ctx.fillStyle = up ? C.up : C.down;
          const cx = Math.round(x(i)) + 0.5;
          ctx.globalAlpha = 0.9;
          ctx.beginPath();
          ctx.moveTo(cx, y(c.h));
          ctx.lineTo(cx, y(c.l));
          ctx.stroke();
          const yo = y(c.o);
          const yc = y(c.c);
          ctx.globalAlpha = up ? 0.92 : 0.88;
          ctx.fillRect(Math.round(cx - bw / 2), Math.min(yo, yc), Math.round(bw), Math.max(1, Math.abs(yc - yo)));
        }
        ctx.globalAlpha = 1;
        // volume, quiet, along the bottom
        const vmax = Math.max(...list.map((c) => c.v)) || 1;
        for (let i = 0; i < list.length; i += 1) {
          const c = list[i]!;
          const vh = (c.v / vmax) * plotH * 0.14;
          ctx.fillStyle = c.c >= c.o ? 'rgba(60,224,160,0.16)' : 'rgba(255,92,116,0.14)';
          ctx.fillRect(Math.round(x(i) - step * 0.31), top + plotH - vh, Math.max(1, Math.round(step * 0.62)), vh);
        }
      } else {
        // the precision line: thin, luminous, with a quiet fall-off below
        const grad = ctx.createLinearGradient(0, top, 0, top + plotH);
        grad.addColorStop(0, 'rgba(75,219,162,0.20)');
        grad.addColorStop(1, 'rgba(75,219,162,0)');
        ctx.beginPath();
        list.forEach((c, i) => (i ? ctx.lineTo(x(i), y(c.c)) : ctx.moveTo(x(i), y(c.c))));
        ctx.lineTo(x(list.length - 1), top + plotH);
        ctx.lineTo(x(0), top + plotH);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.beginPath();
        list.forEach((c, i) => (i ? ctx.lineTo(x(i), y(c.c)) : ctx.moveTo(x(i), y(c.c))));
        ctx.strokeStyle = C.line;
        ctx.lineWidth = 1.5;
        ctx.shadowColor = 'rgba(75,219,162,0.55)';
        ctx.shadowBlur = 8;
        ctx.stroke();
        ctx.shadowBlur = 0;
        const end = list.at(-1)!;
        ctx.fillStyle = C.line;
        ctx.beginPath();
        ctx.arc(x(list.length - 1), y(end.c), 2.6, 0, Math.PI * 2);
        ctx.fill();
      }

      // levels: entry, liquidation, orders, TP/SL
      for (const l of p.lines) {
        if (l.price < lo || l.price > hi) continue;
        const yy = Math.round(y(l.price)) + 0.5;
        const color =
          l.kind === 'liq'
            ? C.down
            : l.kind === 'entry'
              ? 'rgba(226,230,238,0.75)'
              : l.kind === 'tp'
                ? C.up
                : l.kind === 'sl'
                  ? '#F2C14E'
                  : 'rgba(200,208,224,0.55)';
        ctx.strokeStyle = color;
        ctx.setLineDash(l.kind === 'entry' ? [] : [4, 4]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, yy);
        ctx.lineTo(plotW, yy);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = `600 10.5px ${font}`;
        const text = `${l.label}  ${fmt(l.price)}`;
        const tw = ctx.measureText(text).width + 12;
        ctx.fillStyle = 'rgba(12,13,16,0.92)';
        ctx.fillRect(8, yy - 9, tw, 18);
        ctx.strokeStyle = color;
        ctx.strokeRect(8.5, yy - 8.5, tw - 1, 17);
        ctx.fillStyle = color;
        ctx.fillText(text, 14, yy + 0.5);
      }

      // the last price tag on the axis
      const lastC = list.at(-1)!;
      const ly = Math.round(y(lastC.c)) + 0.5;
      const upLast = p.mode === 'line' || lastC.c >= lastC.o;
      ctx.strokeStyle = upLast ? 'rgba(60,224,160,0.5)' : 'rgba(255,92,116,0.5)';
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(0, ly);
      ctx.lineTo(plotW, ly);
      ctx.stroke();
      ctx.setLineDash([]);
      if (p.axis) {
        ctx.fillStyle = upLast ? C.up : C.down;
        roundRect(ctx, plotW + 2, ly - 9, axisW - 4, 18, 4);
        ctx.fill();
        ctx.fillStyle = '#06110C';
        ctx.font = `650 11px ${font}`;
        ctx.fillText(fmt(lastC.c), plotW + 8, ly + 0.5);
      }

      // crosshair
      const hv = hover.current;
      if (hv && hv.x < plotW && hv.y > top && hv.y < top + plotH) {
        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(hv.x + 0.5, top);
        ctx.lineTo(hv.x + 0.5, top + plotH);
        ctx.moveTo(0, hv.y + 0.5);
        ctx.lineTo(plotW, hv.y + 0.5);
        ctx.stroke();
        ctx.setLineDash([]);
        if (p.axis) {
          const v = hi - ((hv.y - top) / plotH) * (hi - lo);
          ctx.fillStyle = '#2A2D34';
          roundRect(ctx, plotW + 2, hv.y - 9, axisW - 4, 18, 4);
          ctx.fill();
          ctx.fillStyle = '#E8EAEE';
          ctx.font = `600 11px ${font}`;
          ctx.fillText(fmt(v), plotW + 8, hv.y + 0.5);
        }
      }
    };
    const ask = () => {
      if (!raf) raf = requestAnimationFrame(draw);
    };
    const off = subscribeLive(ask);
    const ro = new ResizeObserver(ask);
    ro.observe(canvas);
    const move = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      hover.current = { x: Math.round(e.clientX - r.left), y: Math.round(e.clientY - r.top) };
      ask();
    };
    const leave = () => {
      hover.current = null;
      ask();
    };
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerleave', leave);
    ask();
    return () => {
      off();
      ro.disconnect();
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerleave', leave);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  useEffect(() => {
    // a prop changed: draw again on the next frame
    ref.current?.dispatchEvent(new PointerEvent('pointerleave'));
  }, [coin, mode, group, JSON.stringify(lines), last, axis, series?.length, series?.at(-1)?.c]);

  return <canvas ref={ref} className={className ?? 'evo-canvas'} data-bar={bar} aria-label={name ?? `${coin} price chart`} role="img" />;
}

function fmt(v: number) {
  const places = v >= 1000 ? 1 : v >= 100 ? 2 : v >= 1 ? 3 : 5;
  return v.toLocaleString('en-US', { minimumFractionDigits: v >= 1000 ? 0 : places, maximumFractionDigits: places });
}
function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
