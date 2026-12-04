/**
 * The perp desk chart's switches, its indicators and drawing snap, and per market its comparisons and drawings, kept in the account's desk settings
 * record (`trade.desk.settings`, beside the order defaults) so they follow the person to every device. The desk reads
 * the record once (`useDeskSettingsRecord`); these give and set one part of it, every other field kept as read.
 */
import type { DeskDrawingDoc, DeskSettingsValue, DeskStudies } from '@intafaced/contracts/desk-settings-preferences';
import { EMPTY_DOC, parseDoc, type DrawingDoc } from '../../charts/drawings/model';
import { defaultInputs, isStudyStore, removeStudy, type StudyStore } from '../../charts/studies/model';
import { CHART_SETTING_KEYS, DEFAULT_CHART_SETTINGS, type ChartSettings } from '../../charts/chart-settings';

/** The markets compared on this market's desk chart, in the order they were added. */
export const comparisonsOf = (value: DeskSettingsValue, symbol: string): string[] => [...(value.chart?.compare?.[symbol] ?? [])];

/** The record with this market's comparisons set; an empty list drops the market's entry. */
export function withComparisons(value: DeskSettingsValue, symbol: string, compared: readonly string[]): DeskSettingsValue {
  const { [symbol]: _old, ...others } = value.chart?.compare ?? {};
  const list = [...new Set(compared)].filter((one) => one !== symbol);
  const compare = list.length > 0 ? { ...others, [symbol]: list } : others;
  return { ...value, chart: { ...value.chart, compare } };
}

/** The drawings on this market's desk chart, as the drawing tools read them (an empty set when none are kept). */
export const drawingsOf = (value: DeskSettingsValue, symbol: string): DrawingDoc =>
  parseDoc(value.chart?.drawings?.[symbol] ?? null) ?? EMPTY_DOC;

/** The record with this market's drawings set; a chart with none drops the market's entry. */
export function withDrawings(value: DeskSettingsValue, symbol: string, doc: DrawingDoc): DeskSettingsValue {
  const { [symbol]: _old, ...others } = value.chart?.drawings ?? {};
  const empty = doc.drawings.length === 0 && doc.groups.length === 0 && !doc.hiddenAll;
  const drawings = empty ? others : { ...others, [symbol]: doc as DeskDrawingDoc };
  return { ...value, chart: { ...value.chart, drawings } };
}

/**
 * The desk's indicators without the Volume the desk put on every chart before its chart drew the volume itself (#13378).
 * A store read here remembers Volume's settings from then on, so a Volume the person adds afterwards stays.
 */
export function deskStudies(store: StudyStore): StudyStore {
  if (store.remembered.volume) return store;
  const without = removeStudy(store, 'volume-1');
  return { ...without, remembered: { volume: { inputs: defaultInputs('volume'), color: 'ma-1' }, ...without.remembered } };
}

/** The indicators on the desk's charts: the account's, else this device's (carried over until the account keeps some). */
export function studiesOf(value: DeskSettingsValue, device: StudyStore): StudyStore {
  const kept: unknown = value.chart?.studies;
  return deskStudies(isStudyStore(kept) ? kept : device);
}

/** The record with the desk's indicators set; the chart's other fields kept. */
export const withStudies = (value: DeskSettingsValue, studies: StudyStore): DeskSettingsValue => ({
  ...value,
  chart: { ...value.chart, studies: studies as DeskStudies },
});

/** The record with the drawing tools' "Snap to data" set. */
export const withDrawingSnap = (value: DeskSettingsValue, drawingSnap: boolean): DeskSettingsValue => ({
  ...value,
  chart: { ...value.chart, drawingSnap },
});

/**
 * The chart's nine switches as the desk draws them: the account's choice for each, else this device's (carried over on
 * the first read, so a person who set them on this device finds them on the desk), else the chart's default.
 */
export function chartSwitchesOf(value: DeskSettingsValue, device: Partial<ChartSettings>): ChartSettings {
  const out = { ...DEFAULT_CHART_SETTINGS };
  for (const key of CHART_SETTING_KEYS) out[key] = value.chart?.[key] ?? device[key] ?? DEFAULT_CHART_SETTINGS[key];
  return out;
}

/** The record with all nine switches set as given, so what the desk drew is what the account keeps; the chart's other fields kept. */
export function withChartSwitches(value: DeskSettingsValue, switches: ChartSettings): DeskSettingsValue {
  const picked: Partial<ChartSettings> = {};
  for (const key of CHART_SETTING_KEYS) picked[key] = switches[key];
  return { ...value, chart: { ...value.chart, ...picked } };
}
