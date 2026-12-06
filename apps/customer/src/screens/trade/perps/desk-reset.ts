/**
 * Reset desk: what one Reset puts back and what it keeps, field by field of the desk settings record
 * (`trade.desk.settings`). It is written as what is kept: every field not marked `kept` goes back to its default, so a
 * field added later is reset unless someone decides to keep it. The plans below name every field of the record, so a
 * new field fails the typecheck and `desk-reset.test.ts` until it is given one.
 *
 * Kept: the drawings, the desk's and each chart's (the person's own work, which nothing could bring back). The layouts,
 * and each layout chart's interval and range with them, live in the layouts record and are never touched here.
 */
import type { DeskChartPanel, DeskChartSettings, DeskSettingsValue } from '@intafaced/contracts/desk-settings-preferences';
import { EMPTY_STORE } from '../../charts/studies/model';
import { DEFAULT_CHART_SETTINGS } from '../../charts/chart-settings';
import { withChartSwitches, withStudies } from './desk-chart-record';

/** `reset`: back to its default; `kept`: as it is; `inside`: an object some of whose fields are kept (its own plan says which). */
type Fate = 'reset' | 'kept' | 'inside';

export const DESK_RESET_PLAN = {
  orders: 'reset',
  sorts: 'reset',
  keys: 'reset',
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

/** One chart's own settings: its indicators and comparisons go back to the desk's; its drawings stay. */
export const PANEL_RESET_PLAN = {
  studies: 'reset',
  compare: 'reset',
  drawings: 'kept',
} as const satisfies Record<keyof DeskChartPanel, Exclude<Fate, 'inside'>>;

const keptOf = <T extends object>(value: T, plan: Record<string, Fate>): Partial<T> =>
  Object.fromEntries(Object.entries(value).filter(([key]) => plan[key] === 'kept')) as Partial<T>;

/**
 * The record after Reset desk: only the kept fields, and the chart's switches and indicators written at their shipped
 * defaults (none), since without a value of their own the chart would show this device's old ones again. A chart with no
 * drawings left keeps no entry.
 */
export function withDeskReset(value: DeskSettingsValue): DeskSettingsValue {
  const chart: DeskChartSettings = keptOf(value.chart ?? {}, CHART_RESET_PLAN);
  const panels = Object.entries(value.chart?.panels ?? {}).flatMap(([id, panel]) => {
    const kept = keptOf(panel, PANEL_RESET_PLAN);
    return Object.keys(kept).length > 0 ? [[id, kept] as const] : [];
  });
  if (panels.length > 0) chart.panels = Object.fromEntries(panels);
  return withStudies(withChartSwitches({ ...keptOf(value, DESK_RESET_PLAN), chart }, DEFAULT_CHART_SETTINGS), EMPTY_STORE);
}
