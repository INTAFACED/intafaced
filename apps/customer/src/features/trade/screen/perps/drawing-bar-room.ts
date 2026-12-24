import { useMemo, useRef, useState } from 'react';
import { observeResize } from '../../../../shared/outside';
import { useRunning } from '../../../../shared/running';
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
  const watcher = useMemo(() => {
    let stopAll: (() => void) | null = null;
    return {
      start() {
        const read = () => {
          const now = host ? openBarOver(host.element) : null;
          const key = JSON.stringify(now);
          if (key === seen.current) return;
          seen.current = key;
          setBar(now);
        };
        read();
        if (!host) return;
        const stopPlotResize = observeResize(host.element, read);
        let watchedBar: Element | null = null;
        let stopBarResize: (() => void) | null = null;
        const syncBarResize = () => {
          const current = host.element.parentElement?.querySelector('.db-bar') ?? null;
          if (current === watchedBar) return;
          stopBarResize?.();
          watchedBar = current;
          stopBarResize = current ? observeResize(current, read) : null;
        };
        syncBarResize();
        const stage = host.element.parentElement;
        let observer: MutationObserver | null = null;
        const touchesBar = (nodes: NodeList): boolean => {
          for (const node of nodes) {
            if (node instanceof Element && (node.classList.contains('db-bar') || node.querySelector('.db-bar') !== null)) return true;
          }
          return false;
        };
        if (stage && typeof MutationObserver !== 'undefined') {
          observer = new MutationObserver((changes) => {
            for (const change of changes) {
              if (change.type === 'childList') {
                if (touchesBar(change.addedNodes) || touchesBar(change.removedNodes)) {
                  syncBarResize();
                  read();
                  return;
                }
                continue;
              }
              if (change.target instanceof Element && change.target.classList.contains('db-bar')) {
                read();
                return;
              }
            }
          });
          observer.observe(stage, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
        }
        stopAll = () => {
          stopPlotResize();
          stopBarResize?.();
          observer?.disconnect();
        };
      },
      stop() {
        stopAll?.();
        stopAll = null;
      },
    };
  }, [host]);
  useRunning(watcher);
  return bar;
}
