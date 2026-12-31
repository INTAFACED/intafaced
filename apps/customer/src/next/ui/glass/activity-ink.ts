/** What the drawn days of the calendar share: a canvas as sharp as the screen, and the coins on it. */
import { useEffect, useEffectEvent, type RefObject } from 'react';
import { logo } from '../app/logos.ts';

/** The browser's own count of the dots, unless it plainly forgot how sharp the screen is. */
const dots = (said: number | undefined, px: number): number => {
  const n = px * devicePixelRatio;
  return said !== undefined && Math.abs(said - n) < 2 ? said : Math.round(n);
};
/** `w`, `h`: px on the page. `W`, `H`: dots of the screen. */
export interface Dots {
  w: number;
  h: number;
  W: number;
  H: number;
}
/** Gives the canvas as many dots as the screen has there, and says so each time that changes. It is empty then. */
export function useDots(ink: RefObject<HTMLCanvasElement | null>, sized: (is: Dots) => void): void {
  const measured = useEffectEvent((e: ResizeObserverEntry) => {
    const el = ink.current,
      box = e.devicePixelContentBoxSize?.[0],
      { width: w, height: h } = e.contentRect;
    if (!el) return;
    const is = { w, h, W: dots(box?.inlineSize, w), H: dots(box?.blockSize, h) };
    el.width = is.W;
    el.height = is.H;
    sized(is);
  });
  useEffect(() => {
    const o = new ResizeObserver(([e]) => measured(e!));
    try {
      o.observe(ink.current!, { box: 'device-pixel-content-box' });
    } catch {
      o.observe(ink.current!);
    }
    return () => o.disconnect();
  }, [ink]);
}

/** The logos that were asked for, and whether each one came. */
const pictures = new Map<string, HTMLImageElement>(),
  waiting = new Set<() => void>();
/** Calls whenever another logo came. What it returns ends that. */
export function whenCoinsCome(f: () => void): () => void {
  waiting.add(f);
  return () => void waiting.delete(f);
}
const pictureOf = (url: string): HTMLImageElement | null => {
  let is = pictures.get(url);
  if (!is) {
    is = new Image();
    is.onload = () => waiting.forEach((f) => f());
    // Asked for again the next time a day is drawn.
    is.onerror = () => pictures.delete(url);
    pictures.set(url, is);
    is.src = url;
  }
  return is.complete && is.naturalWidth > 0 ? is : null;
};
/** Each coin once, as large as it stands on the page: five hundred of them are five hundred copies of ten. */
const stamps = new Map<string, HTMLCanvasElement>();
const MOST = 300;
/** A coin as `Coin` shows it: its logo, a quiet letter until that came, or two letters where there is none. `side`: in dots of the screen. */
export function stampOf(symbol: string, share: boolean, side: number, { color, fontFamily }: CSSStyleDeclaration): HTMLCanvasElement {
  const url = logo(symbol, share),
    picture = url ? pictureOf(url) : null,
    key = [picture ? url : `${symbol} ${!!url} ${color}`, side].join();
  const had = stamps.get(key);
  if (had) return had;
  const el = document.createElement('canvas'),
    g = el.getContext('2d'),
    /** Dots for one px of a coin that is 15 px large. */ px = side / 15;
  el.width = el.height = side;
  if (g) {
    if (picture) {
      const { naturalWidth: w, naturalHeight: h } = picture,
        by = side / Math.max(w, h);
      g.beginPath();
      g.arc(side / 2, side / 2, side / 2, 0, 7);
      g.clip();
      g.drawImage(picture, (side - w * by) / 2, (side - h * by) / 2, w * by, h * by);
    } else {
      const strength = url ? 0.55 : 1;
      g.fillStyle = g.strokeStyle = color;
      g.lineWidth = px;
      g.globalAlpha = 0.34 * strength;
      g.beginPath();
      g.arc(side / 2, side / 2, (side - px) / 2, 0, 7);
      g.stroke();
      g.globalAlpha = strength;
      g.font = `560 ${8 * px}px ${fontFamily}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(symbol.slice(0, url ? 1 : 2), side / 2, side / 2 + px / 2);
    }
  }
  if (stamps.size >= MOST) stamps.clear();
  stamps.set(key, el);
  return el;
}
