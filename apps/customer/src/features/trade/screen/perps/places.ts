import { useRef } from 'react';
import { useLocation } from '../../../../app/location';
import { useWhenSet } from '../../../../shared/outside';
import type { ChartInterval } from '../chart/candles';
import { isChartInterval } from '../desk/chart-setting';

/**
 * The trading pages that are parts of the desk, one workspace, and the address that opens each: `/trade/journal` the P&L layout's Closed trades panel (`?trade=`, `?replay=` and `?view=equity` as before),
 * `/trade/risk/rules` the settings' Daily loss limit page, `?open=whos-trading` the market details panel's Who's
 * trading tab (where `/trade/analytics/:pair` sends a market), and `/trade/positions` (or `?open=positions`) the
 * Positions panel's All venues tab, `?open=scanner` (where `/trade/screener` forwards) the layout holding the Scanner,
 * with the person's saved screens, and `?open=chart` the Chart focus layout on the address's market (where
 * `/charts/:symbol` is to forward, issue 13043). Each opens again after a reload, from the address alone.
 */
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

/** The place the current address opens, followed as the address changes. */
export function useDeskPlace(): DeskPlace {
  return placeOf(useLocation());
}

/** The panel a place is drawn in, which the desk shows a layout holding. */
export const PLACE_PANEL = { journal: 'closed-trades', 'whos-trading': 'asset', scanner: 'scanner' } as const;

/**
 * On a phone, where the panels stack, the part a place opens is scrolled to once it is drawn, so the address lands on it;
 * on a computer every panel is on screen already.
 */
export function useScrolledTo<T extends HTMLElement>(on: boolean) {
  const ref = useRef<T | null>(null);
  useWhenSet(on ? true : null, () => {
    if (typeof matchMedia === 'function' && matchMedia('(min-width: 1024px)').matches) return;
    ref.current?.scrollIntoView?.({ block: 'start' });
  });
  return ref;
}

/**
 * A market's Who's trading tab on the desk, where `/trade/analytics/:pair` goes: a perpetual on the futures desk, a spot
 * pair on its own spot desk (issue 14329).
 */
export const whosTradingHref = (symbol: string, kind: 'perpetual' | 'spot' = 'perpetual') =>
  kind === 'spot'
    ? `/trade/spot/${encodeURIComponent(symbol)}?open=whos-trading`
    : `/trade/futures?symbol=${encodeURIComponent(symbol)}&open=whos-trading`;

/**
 * A market's Chart focus layout on the desk: a perpetual on the futures desk, a spot pair on its own spot desk. With an
 * interval, its chart opens at that interval (`&interval=`), as `/charts/:symbol?interval=` did.
 */
export const chartFocusHref = (symbol: string, kind: 'perpetual' | 'spot', interval?: ChartInterval) =>
  (kind === 'spot'
    ? `/trade/spot/${encodeURIComponent(symbol)}?open=chart`
    : `/trade/futures?symbol=${encodeURIComponent(symbol)}&open=chart`) + (interval ? `&interval=${encodeURIComponent(interval)}` : '');

/** The interval a Chart focus address names (`?open=chart&interval=1m`); null when it names none or one the chart has not. */
export function chartIntervalOf(path: string): ChartInterval | null {
  const url = new URL(path, 'http://desk.invalid');
  if (url.searchParams.get('open') !== 'chart') return null;
  const interval = url.searchParams.get('interval');
  return isChartInterval(interval) ? interval : null;
}

/**
 * The interval a Chart focus address names that this chart's feed does not offer (`?open=chart&interval=3d`), as the
 * address spells it (at most 16 characters), so the chart can say so by name, as `/charts/:symbol?interval=` did;
 * undefined when the address names none, or one the feed serves (`served`).
 */
export function unofferedChartInterval(path: string, served: readonly string[]): string | undefined {
  const url = new URL(path, 'http://desk.invalid');
  if (url.searchParams.get('open') !== 'chart') return undefined;
  const value = url.searchParams.get('interval');
  if (value === null || value === '') return undefined;
  return isChartInterval(value) && served.includes(value) ? undefined : value.slice(0, 16);
}

/**
 * The layout the address names (`?layout=<id>`), each layout's own address: switching layouts is a move in the
 * app that changes the address, so Back and Forward step through the layouts shown, and a link or a reload opens one.
 */
export function layoutOf(path: string): string | null {
  const id = new URL(path, 'http://desk.invalid').searchParams.get('layout');
  return id === null || id === '' ? null : id;
}

/** The same address naming another layout, everything else in it (the market, a place, the hash) kept. */
export function layoutHref(path: string, id: string): string {
  const url = new URL(path, 'http://desk.invalid');
  url.searchParams.set('layout', id);
  return url.pathname + url.search + url.hash;
}
