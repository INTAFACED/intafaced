import { useMemo, useRef, useState } from 'react';
import type { VenueCandle } from '@intafaced/contracts/trade-venue-door';
import type { Candle } from '../../../../data/types';
import { VENUE_POLL_MS } from '../../venue/VenueKit';
import type { ApiResult } from '../../../../shared/api';
import type { LogicalRange } from '../../../../shared/chart-stage';
import { useVisibleRange, type ViewChart } from '../../../../shared/chart-view';
import { useEventListener } from '../../../../shared/outside';
import type { ChartSeries } from '../../../charts';
import { olderBars, withHistory } from '../../../charts';
import { venueRowsOf, type ChartInterval } from '../chart/candles';

export const OLDER_PAGE = 720;
const READ_AHEAD = 50;
const BLANK_BARS = 1;
const REACH_PAGES = 10;

export type Reach =
  | { kind: 'reached'; bars: readonly Candle[] }
  | { kind: 'ended'; oldest: number }
  | { kind: 'too-far'; oldest: number }
  | { kind: 'failed' }
  | { kind: 'none' };

export interface DraggedChart {
  element: HTMLElement;
  chart: ViewChart;
  main: Pick<ChartSeries, 'dataByIndex'>;
}

interface Held {
  key: string;
  recent: readonly Candle[] | null;
  bars: readonly Candle[];
  state: 'idle' | 'reading' | 'failed' | 'ended';
}

function carryOver(older: readonly Candle[], before: readonly Candle[], now: readonly Candle[]): readonly Candle[] {
  const last = before[before.length - 1];
  const first = now[0];
  if (!last || !first || first.t > last.t) return [];
  return [...older, ...before.filter((bar) => bar.t < first.t)];
}

function before(page: readonly Candle[], now: Held): readonly Candle[] {
  const first = now.bars[0]?.t ?? now.recent?.[0]?.t;
  return first === undefined ? page : page.filter((bar) => bar.t < first);
}

export function useOlderCandles({
  host,
  recent,
  chartKey,
  interval,
  fillsView,
  read,
}: {
  host: DraggedChart | null;
  recent: readonly Candle[] | null;
  chartKey: string;
  interval: ChartInterval;
  fillsView: boolean;
  read: (before: string) => Promise<ApiResult<{ value: readonly VenueCandle[] }>>;
}) {
  const [stored, setHeld] = useState<Held>({ key: chartKey, recent, bars: [], state: 'idle' });
  let held = stored;
  if (held.key !== chartKey) held = { key: chartKey, recent, bars: [], state: 'idle' };
  else if (recent && recent[0]?.t !== held.recent?.[0]?.t) {
    const joined = held.bars.length > 0 || held.state === 'reading' ? carryOver(held.bars, held.recent ?? [], recent) : [];
    held = { ...held, recent, bars: joined };
  }
  if (held !== stored) setHeld(held);

  const older = held.bars;
  const bars = useMemo(() => (recent ? withHistory(recent, older) : null), [recent, older]);

  const moved = useRef<string | null>(null);
  const move = () => void (moved.current = chartKey);
  useEventListener(host?.element ?? null, 'pointerdown', move);
  useEventListener(host?.element ?? null, 'wheel', move, { passive: true });
  useEventListener(host?.element ?? null, 'keydown', move);
  const asked = useRef<{ key: string; from: number; again: number } | null>(null);
  const reaching = useRef(false);
  const load = async () => {
    const oldest = bars?.[0]?.t;
    if (oldest === undefined || held.state === 'ended' || reaching.current) return;
    if (asked.current?.key === chartKey && asked.current.from === oldest && Date.now() < asked.current.again) return;
    const mine = { key: chartKey, from: oldest, again: Infinity };
    asked.current = mine;
    const update = (next: (now: Held) => Partial<Held>) =>
      setHeld((now) => (now.key === chartKey && asked.current === mine ? { ...now, ...next(now) } : now));
    update(() => ({ state: 'reading' }));
    const result = await read(new Date(oldest).toISOString());
    if (!result.ok) {
      mine.again = Date.now() + VENUE_POLL_MS;
      return update(() => ({ state: 'failed' }));
    }
    const page = olderBars(venueRowsOf(result.data.value), interval, oldest);
    update((now) => (page.length === 0 ? { state: 'ended' } : { state: 'idle', bars: [...before(page, now), ...now.bars] }));
  };

  const latest = useRef({ bars, held, chartKey });
  latest.current = { bars, held, chartKey };
  const reach = async (target: number): Promise<Reach> => {
    const start = latest.current;
    let oldest = start.bars?.[0]?.t;
    if (oldest === undefined || reaching.current) return { kind: 'none' };
    if (oldest <= target) return { kind: 'reached', bars: start.bars ?? [] };
    if (start.held.state === 'ended') return { kind: 'ended', oldest };
    const key = start.chartKey;
    reaching.current = true;
    let gathered: readonly Candle[] = [];
    let state: Held['state'] = 'idle';
    try {
      setHeld((now) => (now.key === key ? { ...now, state: 'reading' } : now));
      for (let page = 0; page < REACH_PAGES && oldest > target; page += 1) {
        const result = await read(new Date(oldest).toISOString());
        if (!result.ok) {
          state = 'failed';
          break;
        }
        const older = olderBars(venueRowsOf(result.data.value), interval, oldest);
        if (older.length === 0) {
          state = 'ended';
          break;
        }
        gathered = [...older, ...gathered];
        oldest = older[0]!.t;
      }
    } catch {
      state = 'failed';
    } finally {
      reaching.current = false;
    }
    const kept = gathered;
    setHeld((now) => (now.key === key ? { ...now, state, bars: [...before(kept, now), ...now.bars] } : now));
    if (latest.current.chartKey !== key) return { kind: 'none' };
    if (state === 'failed') return { kind: 'failed' };
    if (oldest <= target) return { kind: 'reached', bars: [...kept, ...(start.bars ?? [])] };
    return state === 'ended' ? { kind: 'ended', oldest } : { kind: 'too-far', oldest };
  };

  const [view, setView] = useState({ atStart: false, behind: false });
  useVisibleRange(host?.chart ?? null, bars, (range: LogicalRange) => {
    const newest = bars?.[bars.length - 1];
    if (!host || !newest) return;
    const left = (index: number) => host.main.dataByIndex(index, -1) as { time: number } | null;
    const touched = moved.current === chartKey;
    const atStart = touched && left(Math.floor(range.from) - 1) === null;
    const inView = left(Math.ceil(range.to));
    const behind = inView === null || inView.time < Math.floor(newest.t / 1000);
    if (atStart !== view.atStart || behind !== view.behind) setView({ atStart, behind });
    const blankAhead = fillsView && range.from < -BLANK_BARS;
    if ((touched || blankAhead) && left(Math.floor(range.from) - READ_AHEAD) === null) void load();
  });

  return { bars, state: held.state, readBack: held.bars.length > 0, reach, ...view };
}
