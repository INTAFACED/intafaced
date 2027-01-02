/** How far the market beside a stop normally goes: what of its candles counts, and the band in the chart while a stop is dragged. */
import { useEffect, useMemo } from 'react';
import type { Market } from '../../../plug';
import { toPixel } from '../../../base/dec';
import { useFeed, usePlug, useStored, val } from '../core';
import { normal, WITHIN, type Within } from './noise';
import type { Stage } from './stage';

export const useHorizon = () => useStored<Within>('chart-within', '1d');
export function useDaily(m: Market, within: Within) {
  const plug = usePlug();
  return val(useFeed(useMemo(() => plug.candles(m.id, WITHIN[within].step), [plug, m.id, within])));
}
/** Draws the band for as long as it stands here. */
export function Band({ stage, m }: { stage: Stage; m: Market }) {
  const [within] = useHorizon(),
    daily = useDaily(m, within),
    plug = usePlug(),
    mark = val(plug.quote(m.id).read())?.mark;
  useEffect(() => {
    const n = daily && normal(daily, within, Date.now()),
      p = mark == null ? NaN : toPixel(mark);
    stage.band = n && p ? { hi: p * (1 + n.up), lo: p * (1 - n.down) } : null;
    return () => {
      stage.band = null;
    };
  }, [stage, daily, within, mark]);
  return null;
}
