import { useMemo, useState } from 'react';
import type { Candle } from '../../../data/types';
import { useInterval } from '../../../shared/outside';

export const REPLAY_SPEEDS = [1, 2, 4, 10] as const;
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];
const REPLAY_STEP_MS = 1000;

export interface Replay {
  readonly bars: readonly Candle[];
  position: number;
  playing: boolean;
  speed: ReplaySpeed;
}

export type ReplayRefusal = 'whole' | 'least' | 'deep' | 'few';

export function replayStart(
  total: number,
  barsBack: number,
): { ok: true; position: number } | { ok: false; reason: ReplayRefusal; most: number } {
  const most = Math.max(0, total - 1);
  if (!Number.isInteger(barsBack)) return { ok: false, reason: 'whole', most };
  if (most === 0) return { ok: false, reason: 'few', most };
  if (barsBack < 1) return { ok: false, reason: 'least', most };
  if (barsBack > most) return { ok: false, reason: 'deep', most };
  return { ok: true, position: total - 1 - barsBack };
}

export const replayBars = (bars: readonly Candle[], replay: Replay | null): readonly Candle[] =>
  replay ? replay.bars.slice(0, replay.position + 1) : bars;

function advance(now: Replay): Replay {
  const position = Math.min(now.bars.length - 1, now.position + 1);
  return { ...now, position, playing: position < now.bars.length - 1 };
}

export function useReplay() {
  const [replay, setReplay] = useState<Replay | null>(null);
  const playing = replay?.playing ?? false;
  const speed = replay?.speed ?? 1;
  useInterval(() => setReplay((now) => (now ? advance(now) : now)), playing ? REPLAY_STEP_MS / speed : null);
  return useMemo(
    () => ({
      replay,
      start: (bars: readonly Candle[], position: number, speed: ReplaySpeed) => setReplay({ bars, position, playing: false, speed }),
      play: () => setReplay((now) => (now ? { ...now, playing: now.position < now.bars.length - 1 } : now)),
      pause: () => setReplay((now) => (now ? { ...now, playing: false } : now)),
      step: () => setReplay((now) => (now ? { ...now, playing: false, position: Math.min(now.bars.length - 1, now.position + 1) } : now)),
      speed: (speed: ReplaySpeed) => setReplay((now) => (now ? { ...now, speed } : now)),
      exit: () => setReplay(null),
    }),
    [replay],
  );
}
