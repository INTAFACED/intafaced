import type { DeskChartPanel, DeskChartSettings, DeskSettingsValue } from '@intafaced/contracts/desk-settings-preferences';
import { EMPTY_STORE } from '../../../charts';
import { DEFAULT_CHART_SETTINGS } from '../../../charts';
import { withChartSwitches, withStudies } from './desk-chart-record';

type Fate = 'reset' | 'kept' | 'inside';

export const DESK_RESET_PLAN = {
  orders: 'reset',
  sorts: 'reset',
  keys: 'reset',
  words: 'kept',
  chart: 'inside',
} as const satisfies Record<keyof DeskSettingsValue, Fate>;

export const CHART_RESET_PLAN = {
  showName: 'reset',
  showTime: 'reset',
  showChange: 'reset',
  priceScale: 'reset',
  timeScale: 'reset',
  logScale: 'reset',
  gridLines: 'reset',
  orderButton: 'reset',
  alertLevels: 'reset',
  mode: 'reset',
  lineColour: 'reset',
  areaColour: 'reset',
  barColour: 'reset',
  zoom: 'reset',
  snap: 'reset',
  snapTo: 'reset',
  gridMode: 'reset',
  highLow: 'reset',
  mainMarkers: 'reset',
  mainPriceLine: 'reset',
  mainPriceLabel: 'reset',
  mainName: 'reset',
  countdown: 'reset',
  compareMarkers: 'reset',
  comparePriceLine: 'reset',
  comparePriceLabel: 'reset',
  compareName: 'reset',
  studyMarkers: 'reset',
  studyLastLine: 'reset',
  studyLastLabel: 'reset',
  openOrders: 'reset',
  orderKinds: 'reset',
  openPositions: 'reset',
  optionOrders: 'reset',
  optionPositions: 'reset',
  pnlUnit: 'reset',
  stackLabels: 'reset',
  candleBody: 'reset',
  candleBorder: 'reset',
  candleWick: 'reset',
  candleColours: 'reset',
  interval: 'reset',
  studies: 'reset',
  drawingSnap: 'reset',
  compare: 'reset',
  drawings: 'kept',
  intervalFavourites: 'reset',
  panels: 'inside',
} as const satisfies Record<keyof DeskChartSettings, Fate>;

export const PANEL_RESET_PLAN = {
  studies: 'reset',
  compare: 'reset',
  drawings: 'kept',
} as const satisfies Record<keyof DeskChartPanel, Exclude<Fate, 'inside'>>;

const keptOf = <T extends object>(value: T, plan: Record<string, Fate>): Partial<T> =>
  Object.fromEntries(Object.entries(value).filter(([key]) => plan[key] === 'kept')) as Partial<T>;

export function withDeskReset(value: DeskSettingsValue, defaults = DEFAULT_CHART_SETTINGS): DeskSettingsValue {
  const chart: DeskChartSettings = keptOf(value.chart ?? {}, CHART_RESET_PLAN);
  const panels = Object.entries(value.chart?.panels ?? {}).flatMap(([id, panel]) => {
    const kept = keptOf(panel, PANEL_RESET_PLAN);
    return Object.keys(kept).length > 0 ? [[id, kept] as const] : [];
  });
  if (panels.length > 0) chart.panels = Object.fromEntries(panels);
  return withStudies(withChartSwitches({ ...keptOf(value, DESK_RESET_PLAN), chart }, defaults), EMPTY_STORE);
}
