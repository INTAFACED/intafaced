import { useEffect, useRef, useState } from 'react';
import { getWorld } from '../box/store';
import { liveOf, num } from './live';
import { price as fmtPrice } from './fmt';

type Candle = { t: number; o: number; h: number; l: number; c: number; v: number };
const cache = new Map<string, Promise<Candle[]>>();
function candlesOf(coin: string): Promise<Candle[]> {
  let got = cache.get(coin);
  if (!got) {
    const c = getWorld().coins.find((x) => x.coin === coin);
    const symbol = c?.perp ?? c?.spot ?? `${coin}-PERP`;
    got = fetch(`/api/v1/venue/candles?interval=1h&limit=240&symbol=${symbol}`)
      .then((r) => (r.ok ? r.json() : { value: [] }))
      .then(
        (j: {
          value?: { openAt: string; openPrice: string; highPrice: string; lowPrice: string; closePrice: string; baseVolume: string }[];
        }) =>
          (j.value ?? []).map((k) => ({
            t: Date.parse(k.openAt),
            o: num(k.openPrice),
            h: num(k.highPrice),
            l: num(k.lowPrice),
            c: num(k.closePrice),
            v: num(k.baseVolume),
          })),
      )
      .catch(() => []);
    cache.set(coin, got);
  }
  return got;
}

export type Level = { price: number; label: string; tone: 'entry' | 'liq' | 'order' | 'tp' | 'sl' };
export type Span = '1D' | '1W' | 'All';
const SPAN_HOURS: Record<Span, number> = { '1D': 24, '1W': 168, All: 240 };

function alpha(hex: string, a: number) {
  const h = hex.replace('#', '');
  if (h.length !== 6) return hex;
  return `#${h}${Math.round(a * 255)
    .toString(16)
    .padStart(2, '0')}`;
}
function css(name: string, el: Element) {
  return getComputedStyle(el).getPropertyValue(name).trim();
}

/** A precision price chart drawn on one canvas: no blur over it, redrawn at most once a frame. */
export function Chart({
  coin,
  mode = 'line',
  span = '1W',
  levels = [],
  axis = true,
  quiet = false,
}: {
  coin: string;
  mode?: 'line' | 'candles';
  span?: Span;
  levels?: Level[];
  axis?: boolean;
  quiet?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [data, setData] = useState<Candle[] | null>(null);
  const hover = useRef<number | null>(null);
  const props = useRef({ mode, span, levels, axis, quiet });
  props.current = { mode, span, levels, axis, quiet };

  useEffect(() => {
    let on = true;
    setData(null);
    void candlesOf(coin).then((d) => on && setData(d));
    return () => void (on = false);
  }, [coin]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !data) return;
    let raf = 0;
    let lastDrawn = NaN;
    let dirty = true;
    let lastKey = '';
    const ro = new ResizeObserver(() => {
      dirty = true;
    });
    ro.observe(canvas);
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const live = liveOf(coin)?.last ?? NaN;
      const p = props.current;
      const key = `${p.mode}|${p.span}|${p.levels.map((l) => l.price + l.label).join()}`;
      if (key !== lastKey) dirty = true;
      lastKey = key;
      if (!dirty && live === lastDrawn) return;
      dirty = false;
      lastDrawn = live;
      const { mode, span, levels, axis, quiet } = props.current;
      const dpr = window.devicePixelRatio || 1;
      const W = canvas.clientWidth;
      const H = canvas.clientHeight;
      if (!W || !H) return;
      if (canvas.width !== Math.round(W * dpr)) canvas.width = Math.round(W * dpr);
      if (canvas.height !== Math.round(H * dpr)) canvas.height = Math.round(H * dpr);
      const ctx = canvas.getContext('2d')!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const rows = data.slice(-SPAN_HOURS[span]).map((k) => ({ ...k }));
      if (!rows.length) return;
      if (Number.isFinite(live)) {
        const k = rows[rows.length - 1]!;
        k.c = live;
        k.h = Math.max(k.h, live);
        k.l = Math.min(k.l, live);
      }
      const right = axis ? 64 : 0;
      const bottom = axis ? 18 : 0;
      const top = 8;
      const pw = W - right;
      const ph = H - bottom - top;
      let lo = Infinity;
      let hi = -Infinity;
      for (const k of rows) {
        lo = Math.min(lo, mode === 'line' ? k.c : k.l);
        hi = Math.max(hi, mode === 'line' ? k.c : k.h);
      }
      for (const l of levels) {
        if (l.price > lo - (hi - lo) * 0.6 && l.price < hi + (hi - lo) * 0.6) {
          lo = Math.min(lo, l.price);
          hi = Math.max(hi, l.price);
        }
      }
      const pad = (hi - lo) * 0.08 || hi * 0.01;
      lo -= pad;
      hi += pad;
      const y = (p: number) => top + ((hi - p) / (hi - lo)) * ph;
      const x = (i: number) => (i + 0.5) * (pw / rows.length);
      const text2 = css('--wb-text-3', canvas) || '#7d838c';
      const hair = css('--wb-hair', canvas) || 'rgba(255,255,255,0.06)';
      const up = css('--wb-up', canvas) || '#3ce0a0';
      const down = css('--wb-down', canvas) || '#ff5d73';
      ctx.font = '500 10.5px "Geist Mono Variable", "Geist Mono", ui-monospace, monospace';
      ctx.textBaseline = 'middle';
      if (axis) {
        const ticks = 6;
        ctx.strokeStyle = hair;
        ctx.lineWidth = 1;
        ctx.fillStyle = text2;
        for (let i = 0; i <= ticks; i++) {
          const p = lo + ((hi - lo) * i) / ticks;
          const yy = Math.round(y(p)) + 0.5;
          ctx.beginPath();
          ctx.moveTo(0, yy);
          ctx.lineTo(pw, yy);
          ctx.stroke();
          ctx.fillText(fmtPrice(p), pw + 8, yy);
        }
        const every = Math.max(1, Math.round(rows.length / 7));
        ctx.textAlign = 'center';
        for (let i = 0; i < rows.length; i += every) {
          const d = new Date(rows[i]!.t);
          const lab =
            span === '1D'
              ? `${String(d.getUTCHours()).padStart(2, '0')}:00`
              : `${d.getUTCDate()} ${d.toLocaleString('en', { month: 'short', timeZone: 'UTC' })}`;
          ctx.fillText(lab, x(i), H - 9);
        }
        ctx.textAlign = 'start';
      }
      const lastC = rows[rows.length - 1]!.c;
      const firstC = rows[0]!.o;
      const tone = lastC >= firstC ? up : down;
      if (mode === 'line') {
        const g = ctx.createLinearGradient(0, top, 0, top + ph);
        g.addColorStop(0, alpha(tone, 0.2));
        g.addColorStop(1, 'transparent');
        ctx.beginPath();
        rows.forEach((k, i) => (i ? ctx.lineTo(x(i), y(k.c)) : ctx.moveTo(x(i), y(k.c))));
        ctx.lineTo(x(rows.length - 1), top + ph);
        ctx.lineTo(x(0), top + ph);
        ctx.closePath();
        ctx.fillStyle = g;
        try {
          ctx.fill();
        } catch {}
        ctx.beginPath();
        rows.forEach((k, i) => (i ? ctx.lineTo(x(i), y(k.c)) : ctx.moveTo(x(i), y(k.c))));
        ctx.strokeStyle = tone;
        ctx.lineWidth = quiet ? 1.25 : 1.5;
        ctx.lineJoin = 'round';
        if (!quiet) {
          ctx.shadowColor = alpha(tone, 0.5);
          ctx.shadowBlur = 6;
        }
        ctx.stroke();
        ctx.shadowBlur = 0;
      } else {
        const bw = Math.max(1, (pw / rows.length) * 0.62);
        rows.forEach((k, i) => {
          const c = k.c >= k.o ? up : down;
          ctx.strokeStyle = c;
          ctx.fillStyle = c;
          const xx = Math.round(x(i)) + 0.5;
          ctx.beginPath();
          ctx.moveTo(xx, y(k.h));
          ctx.lineTo(xx, y(k.l));
          ctx.stroke();
          const a = y(Math.max(k.o, k.c));
          const b = y(Math.min(k.o, k.c));
          ctx.fillRect(xx - bw / 2, a, bw, Math.max(1, b - a));
        });
      }
      if (axis) {
        const toneOf: Record<Level['tone'], string> = {
          entry: css('--wb-text-2', canvas) || '#b9bec6',
          liq: down,
          order: css('--wb-warn', canvas) || '#f2c14e',
          tp: up,
          sl: down,
        };
        for (const l of levels) {
          const yy = Math.round(y(l.price)) + 0.5;
          if (yy < top || yy > top + ph) continue;
          ctx.strokeStyle = toneOf[l.tone];
          ctx.globalAlpha = 0.8;
          ctx.setLineDash(l.tone === 'entry' ? [] : [4, 4]);
          ctx.beginPath();
          ctx.moveTo(0, yy);
          ctx.lineTo(pw, yy);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
          const w = ctx.measureText(l.label).width + 10;
          ctx.fillStyle = css('--wb-solid', canvas) || '#0c0e11';
          ctx.fillRect(6, yy - 8, w, 16);
          ctx.strokeRect(6.5, yy - 7.5, w - 1, 15);
          ctx.fillStyle = toneOf[l.tone];
          ctx.fillText(l.label, 11, yy);
        }
        const yy = Math.round(y(lastC)) + 0.5;
        ctx.setLineDash([2, 3]);
        ctx.strokeStyle = tone;
        ctx.globalAlpha = 0.6;
        ctx.beginPath();
        ctx.moveTo(0, yy);
        ctx.lineTo(pw, yy);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
        ctx.fillStyle = tone;
        ctx.fillRect(pw + 2, yy - 9, right - 4, 18);
        ctx.fillStyle = '#05070a';
        ctx.font = '600 10.5px "Geist Mono Variable", "Geist Mono", ui-monospace, monospace';
        ctx.fillText(fmtPrice(lastC), pw + 7, yy);
        const h = hover.current;
        if (h !== null && h < pw) {
          const i = Math.max(0, Math.min(rows.length - 1, Math.floor(h / (pw / rows.length))));
          const k = rows[i]!;
          ctx.strokeStyle = css('--wb-text-3', canvas) || '#888';
          ctx.globalAlpha = 0.5;
          ctx.beginPath();
          ctx.moveTo(Math.round(x(i)) + 0.5, top);
          ctx.lineTo(Math.round(x(i)) + 0.5, top + ph);
          ctx.stroke();
          ctx.globalAlpha = 1;
          ctx.fillStyle = css('--wb-text-1', canvas) || '#eee';
          ctx.font = '500 10.5px "Geist Mono Variable", "Geist Mono", ui-monospace, monospace';
          const d = new Date(k.t);
          ctx.fillText(
            `${d.getUTCDate()} ${d.toLocaleString('en', { month: 'short', timeZone: 'UTC' })} ${String(d.getUTCHours()).padStart(2, '0')}:00  O ${fmtPrice(k.o)}  H ${fmtPrice(k.h)}  L ${fmtPrice(k.l)}  C ${fmtPrice(k.c)}`,
            10,
            top + 8,
          );
        }
      }
    };
    raf = requestAnimationFrame(draw);
    const move = (e: PointerEvent) => {
      hover.current = e.offsetX;
      dirty = true;
    };
    const leave = () => {
      hover.current = null;
      dirty = true;
    };
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerleave', leave);
    const kick = () => (dirty = true);
    const id = setInterval(kick, 1000);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(id);
      ro.disconnect();
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerleave', leave);
    };
  }, [data, coin]);

  return <canvas ref={ref} className="wb-canvas" aria-label={`${coin} price chart`} role="img" />;
}
