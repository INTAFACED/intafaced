import { useContext, useRef, useState } from 'react';
import { clearTopOf } from '../../../../shared/chart-overlay';
import { useSeriesPrimitive } from '../../../../shared/chart-drawing';
import { ChartLookContext, latestPlace, PRICE_AXIS_TYPE, pricePane, showsCountdown, stackedPriceRows, tagHeight } from '../../../charts';
import { axisMarks } from './axis-marks';
import type { DrawnLine, OffRangeHost } from './OffRangeLines';

type Shown = { lineVisible: boolean; axisLabelVisible: boolean };
type LineOptions = ReturnType<DrawnLine['options']>;

export function AxisMarks({
  host,
  on,
  last,
  countsDown,
}: {
  host: OffRangeHost | null;
  on: boolean;
  last: string | undefined;
  countsDown: boolean;
}) {
  const countdown = showsCountdown(useContext(ChartLookContext)) && countsDown;
  const asked = useRef(new WeakMap<LineOptions, Shown>());
  const show = (line: DrawnLine, next: Shown) => {
    const { lineVisible = true, axisLabelVisible } = line.options();
    if (lineVisible !== next.lineVisible || axisLabelVisible !== next.axisLabelVisible) line.applyOptions?.(next);
  };
  const giveBack = (lines: readonly DrawnLine[]) => {
    for (const line of lines) {
      const was = asked.current.get(line.options());
      if (!was) continue;
      asked.current.delete(line.options());
      show(line, was);
    }
  };
  const askedOf = (options: LineOptions): Shown => {
    const { lineVisible = true, axisLabelVisible } = options;
    const was = asked.current.get(options) ?? { lineVisible, axisLabelVisible };
    asked.current.set(options, was);
    return was;
  };
  const place = () => {
    if (!host) return;
    const lines = host.main.priceLines();
    if (!on) return giveBack(lines);
    const { height } = pricePane(host);
    if (height <= 0) return;
    const at = last === undefined ? null : (latestPlace(host, last)?.y ?? null);
    const priceOnly = { priceToCoordinate: (price: number) => host.main.priceToCoordinate(price), priceLines: () => [] };
    const marks = axisMarks(
      lines.map((line) => host.main.priceToCoordinate(line.options().price)),
      { height, clearTop: clearTopOf(host.element), labelHeight: tagHeight(PRICE_AXIS_TYPE) },
      stackedPriceRows(priceOnly, at, height, PRICE_AXIS_TYPE, countdown),
    );
    lines.forEach((line, n) => {
      const was = askedOf(line.options());
      show(line, {
        lineVisible: was.lineVisible && marks[n] !== 'out of view',
        axisLabelVisible: was.axisLabelVisible && marks[n] === 'labelled',
      });
    });
  };
  const latest = useRef(place);
  latest.current = place;
  const [primitive] = useState(() => {
    const views = [{ zOrder: () => 'top', renderer: () => ({ draw: () => latest.current() }) }];
    return { bind: () => undefined, updateAllViews: () => undefined, paneViews: () => views, priceAxisViews: () => [] };
  });
  useSeriesPrimitive(host?.main, null, primitive, { paint: place, scene: `${on}` });
  return null;
}
