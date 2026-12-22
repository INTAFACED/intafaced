import { useRef } from 'react';
import { appProductNow } from '@intafaced/ui/product';
import { useLocation } from '../../../../app/location';
import { useWhenSet } from '../../../../shared/outside';
import { isBuilt, isChartInterval, type ChartInterval } from '../../../../shared/chart-intervals';

export type DeskPlace = 'journal' | 'rules' | 'whos-trading' | 'positions' | 'scanner' | 'chart' | null;

export function placeOf(path: string): DeskPlace {
  const url = new URL(path, 'http://desk.invalid');
  const pathname = url.pathname.replace(/\/+$/, '');
  if (pathname === '/trade/journal') return 'journal';
  if (pathname === '/trade/risk/rules') return 'rules';
  if (pathname === '/trade/positions' || url.searchParams.get('open') === 'positions') return 'positions';
  if (url.searchParams.get('open') === 'whos-trading') return 'whos-trading';
  if (url.searchParams.get('open') === 'scanner') return 'scanner';
  if (url.searchParams.get('open') === 'chart') return 'chart';
  return null;
}

export function useDeskPlace(): DeskPlace {
  return placeOf(useLocation());
}

export const PLACE_PANEL = { journal: 'closed-trades', 'whos-trading': 'asset', scanner: 'scanner' } as const;

export function useScrolledTo<T extends HTMLElement>(on: boolean) {
  const ref = useRef<T | null>(null);
  useWhenSet(on ? true : null, () => {
    if (appProductNow() === 'desktop') return;
    ref.current?.scrollIntoView?.({ block: 'start' });
  });
  return ref;
}

export const whosTradingHref = (symbol: string, kind: 'perpetual' | 'spot' = 'perpetual') =>
  kind === 'spot'
    ? `/trade/spot/${encodeURIComponent(symbol)}?open=whos-trading`
    : `/trade/futures?symbol=${encodeURIComponent(symbol)}&open=whos-trading`;

export const chartFocusHref = (symbol: string, kind: 'perpetual' | 'spot', interval?: ChartInterval) =>
  (kind === 'spot'
    ? `/trade/spot/${encodeURIComponent(symbol)}?open=chart`
    : `/trade/futures?symbol=${encodeURIComponent(symbol)}&open=chart`) + (interval ? `&interval=${encodeURIComponent(interval)}` : '');

export function chartIntervalOf(path: string): ChartInterval | null {
  const url = new URL(path, 'http://desk.invalid');
  if (url.searchParams.get('open') !== 'chart') return null;
  const interval = url.searchParams.get('interval');
  return isChartInterval(interval) ? interval : null;
}

export function unofferedChartInterval(path: string, served: readonly string[]): string | undefined {
  const url = new URL(path, 'http://desk.invalid');
  if (url.searchParams.get('open') !== 'chart') return undefined;
  const value = url.searchParams.get('interval');
  if (value === null || value === '') return undefined;
  return isChartInterval(value) && (isBuilt(value) || served.includes(value)) ? undefined : value.slice(0, 16);
}

export function layoutOf(path: string): string | null {
  const id = new URL(path, 'http://desk.invalid').searchParams.get('layout');
  return id === null || id === '' ? null : id;
}

export function layoutHref(path: string, id: string): string {
  const url = new URL(path, 'http://desk.invalid');
  url.searchParams.set('layout', id);
  return url.pathname + url.search + url.hash;
}
