/** The picture of a closed trade, for whoever shows it: finds its candles, waits for them, and draws. */
import { utcDay } from '../shared.ts';
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import type { Plug, Step, Trade } from '../../plug.ts';
import { useLive } from '../use-live.ts';
import type { Inks } from './draw.ts';
import { covers, span, stepFor, STEPS, stepTime } from './facts.ts';
import type { Shape } from './sizes.ts';

export type Card = { is: 'drawing' } | { is: 'none'; why: string } | { is: 'ready'; canvas: HTMLCanvasElement; url: string; name: string };
let letters: Promise<unknown> | null = null;
/** A canvas doesn't wait for our letters by itself. */
const ready = () =>
  (letters ??= Promise.all([450, 480, 520, 560, 640].map((w) => document.fonts.load(`${w} 40px 'Inter Large', Inter`))).catch(() => {}));

const next = (t: Trade, step: Step): Step | null => {
  const [to, ms] = STEPS[STEPS.findIndex(([s]) => s === step) - 1] ?? [];
  return to && ms && (t.closedAt - t.openedAt) / ms >= 8 ? to : null;
};

export function useCard(plug: Plug, trade: Trade, ink: Inks, shape: Shape, dollars: boolean): Card {
  const markets = useLive(plug.markets),
    market = 'value' in markets ? markets.value.find((m) => m.id === trade.market) : undefined;
  const [step, coarser] = useState<Step | null>(() => stepFor(trade)),
    [card, set] = useState<Card>({ is: 'drawing' });
  const live = useMemo(() => plug.candles(trade.market, step ?? '1d'), [plug, trade.market, step]),
    feed = useLive(live);
  const all = 'value' in feed ? feed.value : null,
    asked = useRef<{ live: unknown; times: number }>({ live: null, times: 0 });
  const reach = span(trade, step ?? '1d');
  // Only candles that are over: the one still running has no end to draw.
  const seen = useMemo(() => all?.filter((c) => c.t + stepTime(step ?? '1d') <= Date.now()) ?? [], [all, step]);
  const enough = !!step && covers(trade, seen, step),
    first = seen[0]?.t ?? null,
    before = first !== null && first <= reach.from;
  const last = Math.min(seen.at(-1)?.t ?? 0, reach.to),
    known = feed.is === 'known';
  useEffect(() => {
    if (!step || (enough && before)) return;
    if (asked.current.live !== live) asked.current = { live, times: 0 };
    const now = asked.current;
    let alive = true;
    // Where these candles don't reach, coarser ones may. A handful of points isn't a price any more, so there it ends.
    const further = () => {
      if (alive && !enough) coarser(next(trade, step));
    };
    // Nothing yet, or an old recording: the real ones may still come.
    if (first === null || before || now.times > 6) {
      const timer = setTimeout(further, known ? 300 : 3000);
      return () => clearTimeout(timer);
    }
    now.times++;
    void live
      .older()
      .catch(() => false)
      .then((more) => {
        if (more) return;
        now.times = 9;
        further();
      });
    return () => {
      alive = false;
    };
  }, [live, step, first, before, enough, known, trade]);
  const paint = useEffectEvent(() => {
    // Nobody has prices from then: the picture says so and shows the rest.
    if (!market || (step && !enough)) {
      if (feed.is === 'unknown') set({ is: 'none', why: feed.why });
      return;
    }
    let alive = true;
    // How it is drawn is a file of its own: nobody waits for it before they ask for a picture.
    void Promise.all([import('./draw.ts'), ready()])
      .then(([{ draw }]) => {
        if (!alive) return;
        const canvas = document.createElement('canvas');
        draw(canvas, {
          trade,
          market,
          candles: step ? seen : [],
          step: step ?? '1h',
          ink,
          shape,
          dollars,
          note: plug.mode === 'watching' ? null : 'Not real money',
        });
        set({
          is: 'ready',
          canvas,
          url: canvas.toDataURL('image/png'),
          name: `${market.base.replace(/[^\w-]/g, '')}-${trade.side}-${utcDay(trade.closedAt)}.png`,
        });
      })
      .catch(() => {
        if (alive) set({ is: 'none', why: 'Could not draw it' });
      });
    return () => {
      alive = false;
    };
  });
  // A tick of the running price changes nothing in it: only a new candle does.
  useEffect(() => paint(), [trade.id, trade.result, market, step, enough, first, last, shape, dollars, ink, plug]);
  return card;
}

/** May this page put a picture on the clipboard, and may it save a file? A page inside another one is often allowed neither. */
export const canCopy = (): boolean =>
  isSecureContext && typeof ClipboardItem !== 'undefined' && !!navigator.clipboard?.write && window.self === window.top;
export const canSave = (): boolean => window.self === window.top;
export const copy = (canvas: HTMLCanvasElement): Promise<void> =>
  navigator.clipboard.write([
    new ClipboardItem({
      'image/png': new Promise<Blob>((done, no) => canvas.toBlob((b) => (b ? done(b) : no(new Error('No picture'))), 'image/png')),
    }),
  ]);
