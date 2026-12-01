/**
 * The perp desk chart's comparisons and drawings, kept per market in the account's desk settings record
 * (`trade.desk.settings`, beside the order defaults and chart settings) so they follow the person to every device. Read
 * once per person through the identity preferences door and written with compare-and-set on its version: each change
 * runs on the record as read, and on a conflict once more on the newer one, so another device's settings are never lost.
 */
import { z } from 'zod';
import {
  DESK_SETTINGS_NAMESPACE,
  deskSettingsPreferenceSchema,
  deskSettingsRequestId,
  type DeskDrawingDoc,
  type DeskSettingsValue,
} from '@intafaced/contracts/desk-settings-preferences';
import { useAccountRecord } from '../../../features/preferences/account-record';
import { EMPTY_DOC, parseDoc, type DrawingDoc } from '../../charts/drawings/model';

const storedSchema = deskSettingsPreferenceSchema.extend({ outcome: z.literal('stored') });
const EMPTY_DESK_SETTINGS: DeskSettingsValue = {};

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

export function useDeskChartRecord() {
  return useAccountRecord<DeskSettingsValue>({
    namespace: DESK_SETTINGS_NAMESPACE,
    schema: deskSettingsPreferenceSchema,
    stored: storedSchema,
    empty: EMPTY_DESK_SETTINGS,
    requestId: deskSettingsRequestId,
  });
}
