/**
 * The desk settings the account keeps (`trade.desk.settings`): here, each market kind's order defaults, which the new
 * perp desk's Orders page sets and its ticket reads. A missing field means the person has not chosen, and the ticket
 * keeps its shipped default (the market's first time in force, the size typed in the base asset).
 */
import {
  DESK_SETTINGS_NAMESPACE,
  deskSettingsPreferenceSchema,
  deskSettingsRequestId,
  type DeskMarketKind,
  type DeskOrderDefaults,
  type DeskSettingsValue,
} from '@intafaced/contracts/desk-settings-preferences';
import { createContext, useContext } from 'react';
import { z } from 'zod';
import { useAccountRecord } from '../../../features/preferences/account-record';

export type { DeskMarketKind, DeskOrderDefaults, DeskSettingsValue };

const storedSchema = deskSettingsPreferenceSchema.extend({ outcome: z.literal('stored') });
const EMPTY: DeskSettingsValue = {};

/** The signed-in account's desk settings, and the writes on them. */
export function useDeskSettings() {
  return useAccountRecord<DeskSettingsValue>({
    namespace: DESK_SETTINGS_NAMESPACE,
    schema: deskSettingsPreferenceSchema,
    stored: storedSchema,
    empty: EMPTY,
    requestId: deskSettingsRequestId,
  });
}

/**
 * The settings with one market kind's order defaults changed; every other field kept as read. A field set to undefined
 * is forgotten (the person went back to the market's own), and a kind left with no field is dropped.
 */
export function withOrderDefault(value: DeskSettingsValue, kind: DeskMarketKind, patch: DeskOrderDefaults): DeskSettingsValue {
  const merged: Record<string, unknown> = { ...value.orders?.[kind], ...patch };
  for (const key of Object.keys(merged)) if (merged[key] === undefined) delete merged[key];
  const orders: Record<string, unknown> = { ...value.orders };
  if (Object.keys(merged).length > 0) orders[kind] = merged;
  else delete orders[kind];
  const { orders: _old, ...rest } = value;
  return Object.keys(orders).length > 0 ? { ...rest, orders: orders as DeskSettingsValue['orders'] } : rest;
}

/** The settings with every order default forgotten (Reset on the Orders page); the chart's settings kept. */
export function withoutOrderDefaults(value: DeskSettingsValue): DeskSettingsValue {
  const { orders: _orders, ...rest } = value;
  return rest;
}

export type DeskSettingsRecord = ReturnType<typeof useDeskSettings>;

/** The record, read once by the desk's screen and handed to its settings key below the venue widgets. */
const RecordContext = createContext<DeskSettingsRecord | null>(null);
export const DeskSettingsProvider = RecordContext.Provider;
export function useDeskSettingsRecord(): DeskSettingsRecord {
  const record = useContext(RecordContext);
  if (!record) throw new Error('useDeskSettingsRecord outside DeskSettingsProvider');
  return record;
}
