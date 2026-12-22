import type { DeskPanel } from '@intafaced/contracts/desk-layouts-preferences';
import type { DeskOpening, OpeningChart } from '../../../../app/desk-opening';
import { baseDepth, baseOf } from '../../../../shared/chart-intervals';
import { CANDLE_LIMIT } from '../desk/VenueMarketData';
import { rangeRead } from './chart-ranges';
import { activeLayout, marketOf, type PerpLayouts } from './layouts';
import { deviceChartSettings, viewOfSettings } from './PerpsChart';

type Settings = DeskPanel['settings'];
const UNTOUCHED = { range: null, picked: '5m' } as const;

function readOf(settings: Settings, now: number): Omit<OpeningChart, 'symbol'> {
  const { range, picked } = viewOfSettings(settings) ?? UNTOUCHED;
  return range ? rangeRead(range, now) : { interval: baseOf(picked), limit: baseDepth(picked, CANDLE_LIMIT) };
}

export function openingOf(layouts: PerpLayouts | null, symbol: string, now: number): DeskOpening {
  if (!layouts) return { symbol, charts: [{ symbol, ...readOf(deviceChartSettings('chart'), now) }] };
  const { desk } = activeLayout(layouts);
  const deskMarket = { symbol, venue: '', kind: 'perpetual' } as const;
  const charts = desk.panels
    .filter((panel) => panel.type === 'chart')
    .map((panel) => ({
      symbol: marketOf(desk, panel, deskMarket).symbol,
      ...readOf(viewOfSettings(panel.settings) ? panel.settings : deviceChartSettings(panel.id), now),
    }));
  return { symbol, charts };
}
