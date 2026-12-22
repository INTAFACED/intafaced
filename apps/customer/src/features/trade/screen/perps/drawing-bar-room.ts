import { useRef, useState } from 'react';
import { useSeriesPrimitive } from '../../../../shared/chart-drawing';
import type { ChartOrderHost } from '../../../charts';

const GAP_PX = 4;

export interface OpenBar {
  top: number;
  bottom: number;
  start: number;
  end: number;
}

export function openBarOver(plot: HTMLElement): OpenBar | null {
  const bar = plot.parentElement?.querySelector('.db-bar')?.getBoundingClientRect();
  if (!bar) return null;
  const from = plot.getBoundingClientRect();
  return { top: bar.top - from.top, bottom: bar.bottom - from.top, start: bar.left - from.left, end: bar.right - from.left };
}

export function clearOfBar(bar: OpenBar | null, y: number, start: number, label: { w: number; h: number }): number {
  if (!bar) return y;
  const half = label.h / 2;
  const across = start < bar.end && start + label.w > bar.start;
  return across && y + half > bar.top && y - half < bar.bottom ? bar.bottom + GAP_PX + half : y;
}

export function useOpenBar(host: ChartOrderHost | null): OpenBar | null {
  const [bar, setBar] = useState<OpenBar | null>(null);
  const seen = useRef('null');
  const read = () => {
    const now = host ? openBarOver(host.element) : null;
    const key = JSON.stringify(now);
    if (key === seen.current) return;
    seen.current = key;
    setBar(now);
  };
  const latest = useRef(read);
  latest.current = read;
  const [primitive] = useState(() => {
    const views = [{ zOrder: () => 'top', renderer: () => ({ draw: () => latest.current() }) }];
    return { bind: () => undefined, updateAllViews: () => undefined, paneViews: () => views, priceAxisViews: () => [] };
  });
  useSeriesPrimitive(host?.main, null, primitive, { paint: read, scene: host });
  return bar;
}
