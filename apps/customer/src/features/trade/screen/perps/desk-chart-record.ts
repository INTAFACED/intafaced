import {
  DESK_CHART_INTERVALS,
  DESK_CHART_PANELS_MAX,
  type DeskChartPanel,
  type DeskDrawingDoc,
  type DeskSettingsValue,
  type DeskStudies,
} from '@intafaced/contracts/desk-settings-preferences';
import { EMPTY_DOC, parseDoc, type DrawingDoc } from '../../../charts';
import { defaultInputs, isStudyStore, removeStudy, type StudyStore } from '../../../charts';
import { CHART_SETTING_KEYS, DEFAULT_CHART_SETTINGS, type ChartSettings } from '../../../charts';

export interface ChartPlace {
  id: string;
  live?: ReadonlySet<string>;
}

export interface ChartOwn {
  id: string | null;
  claim: () => ChartPlace;
  shares?: readonly string[];
}

export function newChartId(panelId: string, now: number): string {
  const base =
    panelId
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '-')
      .replace(/^-+/, '') || 'chart';
  return `${base.slice(0, 50)}-${now.toString(36)}`.slice(0, 64);
}

const ownOf = (value: DeskSettingsValue, id: string | null): DeskChartPanel | undefined => (id ? value.chart?.panels?.[id] : undefined);
const madeAt = (id: string) => parseInt(id.slice(id.lastIndexOf('-') + 1), 36) || 0;

function withPanel(value: DeskSettingsValue, { id, live = new Set() }: ChartPlace, patch: Partial<DeskChartPanel>): DeskSettingsValue {
  let panels: Record<string, DeskChartPanel> = { ...value.chart?.panels, [id]: { ...ownOf(value, id), ...patch } };
  if (Object.keys(panels).length > DESK_CHART_PANELS_MAX) {
    const held = panels;
    const others = Object.keys(held)
      .filter((one) => one !== id)
      .sort((a, b) => Number(live.has(b)) - Number(live.has(a)) || madeAt(b) - madeAt(a));
    panels = Object.fromEntries([id, ...others.slice(0, DESK_CHART_PANELS_MAX - 1)].map((one) => [one, held[one]!]));
  }
  return { ...value, chart: { ...value.chart, panels } };
}

export function comparisonsOf(value: DeskSettingsValue, symbol: string, chart: string | null = null): string[] {
  const own = ownOf(value, chart)?.compare;
  return [...((own && Object.hasOwn(own, symbol) ? own[symbol] : value.chart?.compare?.[symbol]) ?? [])];
}

export function withComparisons(
  value: DeskSettingsValue,
  symbol: string,
  compared: readonly string[],
  chart?: ChartPlace,
): DeskSettingsValue {
  const list = [...new Set(compared)].filter((one) => one !== symbol);
  if (chart) return withPanel(value, chart, { compare: { ...ownOf(value, chart.id)?.compare, [symbol]: list } });
  const { [symbol]: _old, ...others } = value.chart?.compare ?? {};
  const compare = list.length > 0 ? { ...others, [symbol]: list } : others;
  return { ...value, chart: { ...value.chart, compare } };
}

export function drawingsOf(
  value: DeskSettingsValue,
  symbol: string,
  chart: string | null = null,
  room: DrawingDoc = EMPTY_DOC,
): DrawingDoc {
  const own = ownOf(value, chart)?.drawings;
  const shared = value.chart?.drawings;
  const kept = own && Object.hasOwn(own, symbol) ? own[symbol] : shared && Object.hasOwn(shared, symbol) ? shared[symbol] : undefined;
  if (kept === undefined) return room;
  return parseDoc(kept) ?? EMPTY_DOC;
}

const isEmptyDoc = (doc: DrawingDoc): boolean => doc.drawings.length === 0 && doc.groups.length === 0 && !doc.hiddenAll;

export function withDrawings(
  value: DeskSettingsValue,
  symbol: string,
  doc: DrawingDoc,
  chart?: ChartPlace,
  room: DrawingDoc = EMPTY_DOC,
): DeskSettingsValue {
  if (chart) return withPanel(value, chart, { drawings: { ...ownOf(value, chart.id)?.drawings, [symbol]: doc as DeskDrawingDoc } });
  const { [symbol]: _old, ...others } = value.chart?.drawings ?? {};
  const drawings = isEmptyDoc(doc) && isEmptyDoc(room) ? others : { ...others, [symbol]: doc as DeskDrawingDoc };
  return { ...value, chart: { ...value.chart, drawings } };
}

export function deskStudies(store: StudyStore): StudyStore {
  if (store.remembered.volume) return store;
  const without = removeStudy(store, 'volume-1');
  return { ...without, remembered: { volume: { inputs: defaultInputs('volume'), color: 'ma-1' }, ...without.remembered } };
}

export function studiesOf(value: DeskSettingsValue, device: StudyStore, chart: string | null = null): StudyStore {
  const own: unknown = ownOf(value, chart)?.studies;
  const kept: unknown = value.chart?.studies;
  return deskStudies(isStudyStore(own) ? own : isStudyStore(kept) ? kept : device);
}

export const withStudies = (value: DeskSettingsValue, studies: StudyStore, chart?: ChartPlace): DeskSettingsValue =>
  chart
    ? withPanel(value, chart, { studies: studies as DeskStudies })
    : { ...value, chart: { ...value.chart, studies: studies as DeskStudies } };

export const withDrawingSnap = (value: DeskSettingsValue, drawingSnap: boolean): DeskSettingsValue => ({
  ...value,
  chart: { ...value.chart, drawingSnap },
});

export function chartSwitchesOf(value: DeskSettingsValue, device: Partial<ChartSettings>): ChartSettings {
  const out = { ...DEFAULT_CHART_SETTINGS };
  for (const key of CHART_SETTING_KEYS) out[key] = value.chart?.[key] ?? device[key] ?? DEFAULT_CHART_SETTINGS[key];
  return out;
}

export function withChartSwitches(value: DeskSettingsValue, switches: ChartSettings): DeskSettingsValue {
  const picked: Partial<ChartSettings> = {};
  for (const key of CHART_SETTING_KEYS) picked[key] = switches[key];
  return { ...value, chart: { ...value.chart, ...picked } };
}

export type DeskChartInterval = (typeof DESK_CHART_INTERVALS)[number];

export const intervalFavouritesOf = (value: DeskSettingsValue): DeskChartInterval[] => [...(value.chart?.intervalFavourites ?? [])];

export function withIntervalFavourite(value: DeskSettingsValue, interval: DeskChartInterval, on: boolean): DeskSettingsValue {
  const others = intervalFavouritesOf(value).filter((one) => one !== interval);
  const intervalFavourites = on ? [...others, interval] : others;
  const { intervalFavourites: _old, ...chart } = value.chart ?? {};
  return { ...value, chart: intervalFavourites.length > 0 ? { ...chart, intervalFavourites } : chart };
}
