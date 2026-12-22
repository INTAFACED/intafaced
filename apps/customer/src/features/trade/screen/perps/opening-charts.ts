import type { DeskOpening } from '../../../../app/desk-opening';
import { CANDLE_LIMIT } from '../desk/VenueMarketData';
import { rangeRead } from './chart-ranges';
import { activeLayout, leftOn, marketOf, type PerpLayouts } from './layouts';
import { deviceChartSettings, viewOfSettings } from './PerpsChart';

export function openingOf(layouts: PerpLayouts, requested: string | null, now: number): DeskOpening | null {
  const symbol = requested ?? leftOn(layouts);
  if (symbol === null) return null;
  const { desk } = activeLayout(layouts);
  const deskMarket = { symbol, venue: '', kind: 'perpetual' } as const;
  const charts = desk.panels
    .filter((panel) => panel.type === 'chart')
    .map((panel) => {
      const { range, picked } = viewOfSettings(panel.settings) ?? viewOfSettings(deviceChartSettings(panel.id)) ?? FIRST;
      return {
        symbol: marketOf(desk, panel, deskMarket).symbol,
        ...(range ? rangeRead(range, now) : { interval: picked, limit: CANDLE_LIMIT }),
      };
    });
  return { symbol, charts };
}

const FIRST = { range: null, picked: '5m' } as const;
