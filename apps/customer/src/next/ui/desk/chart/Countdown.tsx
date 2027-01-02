import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { Stage } from './stage';

function formatCountdown(leftMs: number): string {
  const s = Math.ceil(leftMs / 1000),
    d = Math.floor(s / 86400),
    two = (v: number) => String(v).padStart(2, '0');
  return d
    ? `${d}d ${two(Math.floor(s / 3600) % 24)}h`
    : `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ''}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

/** The candle countdown in its own contained DOM layer so 1 s ticks never repaint the full live canvas or tick in hidden windows. */
export function Countdown({ stage }: { stage: Pick<Stage, 'clock'> }) {
  const until = useSyncExternalStore(stage.clock.watch, stage.clock.read);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || until === null) return;
    const doc = el.ownerDocument,
      win = doc.defaultView ?? window;
    let timer = 0;
    const paint = () => {
      const left = until - Date.now();
      if (left <= 0) {
        el.textContent = '';
        return;
      }
      el.textContent = formatCountdown(left);
      if (!doc.hidden) timer = win.setTimeout(paint, 1000 - (Date.now() % 1000) + 5);
    };
    const onVis = () => {
      win.clearTimeout(timer);
      timer = 0;
      if (!doc.hidden) paint();
    };
    paint();
    doc.addEventListener('visibilitychange', onVis);
    return () => {
      win.clearTimeout(timer);
      doc.removeEventListener('visibilitychange', onVis);
    };
  }, [until]);
  if (until === null) return null;
  return <span ref={ref} className="chartClock" aria-hidden />;
}
