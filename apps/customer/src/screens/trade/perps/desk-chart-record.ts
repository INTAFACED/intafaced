/**
 * The perp desk chart's switches, its indicators and drawing snap, and per market its comparisons and drawings, kept in the account's desk settings
 * record (`trade.desk.settings`, beside the order defaults) so they follow the person to every device. The desk reads
 * the record once (`useDeskSettingsRecord`); these give and set one part of it, every other field kept as read.
 */
import {
  DESK_CHART_INTERVALS,
  DESK_CHART_PANELS_MAX,
  type DeskChartPanel,
  type DeskDrawingDoc,
  type DeskSettingsValue,
  type DeskStudies,
} from '@intafaced/contracts/desk-settings-preferences';
import { EMPTY_DOC, parseDoc, type DrawingDoc } from '../../charts/drawings/model';
import { defaultInputs, isStudyStore, removeStudy, type StudyStore } from '../../charts/studies/model';
import { CHART_SETTING_KEYS, DEFAULT_CHART_SETTINGS, type ChartSettings } from '../../charts/chart-settings';

/**
 * One chart's own place in the record (`chart.panels[id]`), so two charts of one market can differ: its id, and the chart
 * ids a layout still uses (`live`), so a full record drops only the ones nobody uses.
 */
export interface ChartPlace {
  id: string;
  live?: ReadonlySet<string>;
}

/**
 * A layout chart's own settings: `id` is null while it has kept nothing of its own, and it shows the shared ones; `claim`
 * gives it its id (written into its layout panel's settings) the first time it keeps something.
 */
export interface ChartOwn {
  id: string | null;
  claim: () => ChartPlace;
}

/** A chart id for this panel, unique by the moment it was made, as the contract's `deskChartIdSchema` takes it. */
export function newChartId(panelId: string, now: number): string {
  const base =
    panelId
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '-')
      .replace(/^-+/, '') || 'chart';
  return `${base.slice(0, 50)}-${now.toString(36)}`.slice(0, 64);
}

const ownOf = (value: DeskSettingsValue, id: string | null): DeskChartPanel | undefined => (id ? value.chart?.panels?.[id] : undefined);
/** When a chart id was made: its last part, the moment in base 36. */
const madeAt = (id: string) => parseInt(id.slice(id.lastIndexOf('-') + 1), 36) || 0;

/**
 * The record with one chart's own settings changed. Over the record's cap, the ids no layout uses go first, then the
 * oldest; the chart written always stays.
 */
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

/** The markets compared on this market's desk chart, in the order they were added: the chart's own (`chart`), else the shared ones. */
export function comparisonsOf(value: DeskSettingsValue, symbol: string, chart: string | null = null): string[] {
  const own = ownOf(value, chart)?.compare;
  return [...((own && Object.hasOwn(own, symbol) ? own[symbol] : value.chart?.compare?.[symbol]) ?? [])];
}

/**
 * The record with this market's comparisons set: the chart's own (`chart`), where an empty list is kept, since it means
 * "none here"; else the shared ones, where an empty list drops the market's entry.
 */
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

/**
 * The drawings on this market's desk chart, as the drawing tools read them: the chart's own, else the shared ones, else the
 * ones this device keeps for the market from the Charts room (`room`, carried over until the account keeps a set for it, so
 * a person's room drawings show on the desk), else an empty set.
 */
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

/**
 * The record with this market's drawings set: the chart's own (`chart`), where an empty set is kept, since it means "none
 * here"; else the shared ones, where a chart with none drops the market's entry, unless the Charts room's drawings for the
 * market (`room`) would then show again: there the empty set is kept, so a set cleared on the desk stays cleared.
 */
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

/**
 * The desk's indicators without a Volume nobody asked for: the desk's chart draws the volume itself. Remembered settings
 * for Volume mean the person chose it, so a store read here remembers them and a Volume added to it stays.
 */
export function deskStudies(store: StudyStore): StudyStore {
  if (store.remembered.volume) return store;
  const without = removeStudy(store, 'volume-1');
  return { ...without, remembered: { volume: { inputs: defaultInputs('volume'), color: 'ma-1' }, ...without.remembered } };
}

/** The indicators on a desk chart: the chart's own (`chart`), else the account's, else this device's (carried over until the account keeps some). */
export function studiesOf(value: DeskSettingsValue, device: StudyStore, chart: string | null = null): StudyStore {
  const own: unknown = ownOf(value, chart)?.studies;
  const kept: unknown = value.chart?.studies;
  return deskStudies(isStudyStore(own) ? own : isStudyStore(kept) ? kept : device);
}

/** The record with the indicators set: the chart's own (`chart`), else the desk's shared ones; the chart's other fields kept. */
export const withStudies = (value: DeskSettingsValue, studies: StudyStore, chart?: ChartPlace): DeskSettingsValue =>
  chart
    ? withPanel(value, chart, { studies: studies as DeskStudies })
    : { ...value, chart: { ...value.chart, studies: studies as DeskStudies } };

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

/** One of the desk chart's intervals, as the record keeps them. */
export type DeskChartInterval = (typeof DESK_CHART_INTERVALS)[number];

/** The intervals kept as buttons under the desk's charts, in the order the person chose them (none until they choose). */
export const intervalFavouritesOf = (value: DeskSettingsValue): DeskChartInterval[] => [...(value.chart?.intervalFavourites ?? [])];

/**
 * The record with one interval made a favourite (added at the end) or no longer one; the others keep their order. With
 * none left the field is dropped, as a person who never chose any.
 */
export function withIntervalFavourite(value: DeskSettingsValue, interval: DeskChartInterval, on: boolean): DeskSettingsValue {
  const others = intervalFavouritesOf(value).filter((one) => one !== interval);
  const intervalFavourites = on ? [...others, interval] : others;
  const { intervalFavourites: _old, ...chart } = value.chart ?? {};
  return { ...value, chart: intervalFavourites.length > 0 ? { ...chart, intervalFavourites } : chart };
}
