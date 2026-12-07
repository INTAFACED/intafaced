/**
 * The desk chart's older candles: the newest window is polled, and each time the person drags back near the oldest candle
 * the page before it is read from the venue, until the venue answers none. "Go to date" reads back the same way, page
 * after page, until a date is reached, the venue has no more, or the chart has read as far back as it goes in one ask.
 */
import { useMemo, useRef, useState } from 'react';
import type { VenueCandle } from '@intafaced/contracts/trade-venue-door';
import type { Candle } from '../../../data/types';
import { VENUE_POLL_MS } from '../../../features/trade/venue/VenueKit';
import type { ApiResult } from '../../../shared/api';
import type { LogicalRange } from '../../../shared/chart-stage';
import { useVisibleRange, type ViewChart } from '../../../shared/chart-view';
import { useEventListener } from '../../../shared/outside';
import type { ChartSeries } from '../../charts/chart-host';
import { olderBars, withHistory } from '../../charts/history';
import { venueRowsOf, type ChartInterval } from '../chart/candles';

/** The most candles one read of the venue answers. */
export const OLDER_PAGE = 720;
/** Older candles are read once fewer than this many are left before the view. */
const READ_AHEAD = 50;
/** The most pages one "go to date" reads before it says the date is further back than the chart reaches. */
const REACH_PAGES = 10;

/** Where a "go to date" read back ended. `oldest` is the oldest candle on the chart after it (epoch ms). */
export type Reach =
  | { kind: 'reached'; bars: readonly Candle[] }
  /** The venue has no candles before `oldest`. */
  | { kind: 'ended'; oldest: number }
  /** Read `REACH_PAGES` pages and still newer than the date. */
  | { kind: 'too-far'; oldest: number }
  | { kind: 'failed' }
  /** Nothing is drawn yet to read back from. */
  | { kind: 'none' };

/** The parts of the chart's host the older candles read. */
export interface DraggedChart {
  element: HTMLElement;
  chart: ViewChart;
  main: Pick<ChartSeries, 'dataByIndex'>;
}

interface Held {
  key: string;
  /** The polled window the older candles stand before. */
  recent: readonly Candle[] | null;
  bars: readonly Candle[];
  state: 'idle' | 'reading' | 'failed' | 'ended';
}

/**
 * The older candles once the polled window has moved on: a candle that left the window joins them, so none is missing
 * between the two. When the window moved past everything it held (a device that slept) they no longer meet: none is kept.
 */
function carryOver(older: readonly Candle[], before: readonly Candle[], now: readonly Candle[]): readonly Candle[] {
  const last = before[before.length - 1];
  const first = now[0];
  if (!last || !first || first.t > last.t) return [];
  return [...older, ...before.filter((bar) => bar.t < first.t)];
}

/** The candles of `page` older than every candle already held, so a page read twice never puts one time on the chart twice. */
function before(page: readonly Candle[], now: Held): readonly Candle[] {
  const first = now.bars[0]?.t ?? now.recent?.[0]?.t;
  return first === undefined ? page : page.filter((bar) => bar.t < first);
}

/**
 * The polled window with the older candles read so far in front. They are read only once the person has moved this chart,
 * never by its own fit on open. `behind`: the newest candle is out of view, so the library labels an older one's price.
 */
export function useOlderCandles({
  host,
  recent,
  chartKey,
  interval,
  read,
}: {
  host: DraggedChart | null;
  /** The polled window, oldest first. */
  recent: readonly Candle[] | null;
  /** The market and interval drawn: another one starts again with no older candles. */
  chartKey: string;
  interval: ChartInterval;
  /** The venue's candles that open before a time (ISO). */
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
  // A view key on the focused plot (the arrows, + and -, PriceChart's `keys`) moves it as a drag does.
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
  /**
   * Reads back page after page until the oldest candle is at or before `target` (epoch ms), the venue has no more, a read
   * fails, or `REACH_PAGES` pages are read; what was read is kept on the chart either way, as a drag back would keep it.
   */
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
    const atStart = left(Math.floor(range.from) - 1) === null;
    const inView = left(Math.ceil(range.to));
    const behind = inView === null || inView.time < Math.floor(newest.t / 1000);
    if (atStart !== view.atStart || behind !== view.behind) setView({ atStart, behind });
    if (moved.current === chartKey && left(Math.floor(range.from) - READ_AHEAD) === null) void load();
  });

  // `readBack`: older candles were read in front of the polled window, so the chart holds more than it opened on.
  return { bars, state: held.state, readBack: held.bars.length > 0, reach, ...view };
}
