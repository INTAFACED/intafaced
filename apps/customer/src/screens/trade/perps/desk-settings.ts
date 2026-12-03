/**
 * The desk settings the account keeps (`trade.desk.settings`): here, each market kind's order defaults, which the new
 * perp desk's Orders page sets and its tickets read, and how the desk's tables are sorted. A missing field means the person has not chosen, and the ticket
 * keeps its shipped default (the market's first time in force, the size typed in the base asset).
 */
import {
  DESK_SETTINGS_NAMESPACE,
  deskSettingsPreferenceSchema,
  deskSettingsRequestId,
  deskSettingsValueSchema,
  DESK_TABLE_SORTS_MAX,
  type DeskMarketKind,
  type DeskOrderDefaults,
  type DeskSettingsValue,
  type DeskTableSort,
} from '@intafaced/contracts/desk-settings-preferences';
import { createContext, useCallback, useContext, useRef } from 'react';
import { z } from 'zod';
import { useAccountRecord, type AccountRecord, type RecordWrite } from '../../../features/preferences/account-record';
import { useSession } from '../../../features/session';
import { useDeviceSetting } from '../../../features/trade/hooks';
import type { TableSorts } from '../../../features/trade/venue/table-sort';

export type { DeskMarketKind, DeskOrderDefaults, DeskSettingsValue };

const storedSchema = deskSettingsPreferenceSchema.extend({ outcome: z.literal('stored') });
const EMPTY: DeskSettingsValue = {};
const DEVICE_KEY = 'trade-desk-settings:guest';
const isDeskSettings = (value: unknown): value is DeskSettingsValue => deskSettingsValueSchema.safeParse(value).success;

/** The account's record; signed out, what this device keeps (`value`) stands in for the order defaults and the table sorting. */
export type DeskRecord =
  Exclude<AccountRecord<DeskSettingsValue>, { status: 'signed-out' }> | { status: 'signed-out'; value?: DeskSettingsValue };

/** What is kept now, with the account or (signed out) on this device; nothing while the account's record is unread. */
export const keptSettings = (record: DeskRecord): DeskSettingsValue => ('value' in record ? record.value : undefined) ?? EMPTY;

/**
 * The desk settings, and the writes on them: the signed-in account's record, or this device's when signed out. The
 * account's writes go one after another, so quick changes never refuse each other on the record's
 * version; one still waiting when someone else signs in is dropped.
 */
export function useDeskSettings(): {
  record: DeskRecord;
  change: (update: (value: DeskSettingsValue) => DeskSettingsValue) => Promise<RecordWrite>;
} {
  const { userId } = useSession();
  const [device, setDevice] = useDeviceSetting<DeskSettingsValue>(DEVICE_KEY, EMPTY, isDeskSettings);
  const account = useAccountRecord<DeskSettingsValue>({
    namespace: DESK_SETTINGS_NAMESPACE,
    schema: deskSettingsPreferenceSchema,
    stored: storedSchema,
    empty: EMPTY,
    requestId: deskSettingsRequestId,
  });
  const person = useRef(userId);
  person.current = userId;
  const last = useRef<Promise<unknown>>(Promise.resolve());
  const write = account.change;
  const change = useCallback(
    (update: (value: DeskSettingsValue) => DeskSettingsValue): Promise<RecordWrite> => {
      if (!userId) {
        setDevice(update);
        return Promise.resolve({ ok: true });
      }
      const written = last.current.then(() => (person.current === userId ? write(update) : { ok: false as const, code: 'auth.required' }));
      last.current = written.catch(() => undefined);
      return written;
    },
    [userId, write, setDevice],
  );
  return { record: account.record.status === 'signed-out' ? { status: 'signed-out', value: device } : account.record, change };
}

/** What an order default is kept for: the venue's market kinds, and options. */
export type DeskOrderKind = DeskMarketKind | 'option';

/**
 * The settings with one market kind's order defaults changed; every other field kept as read. A field set to undefined
 * is forgotten (the person went back to the market's own), and a kind left with no field is dropped.
 */
export function withOrderDefault<K extends DeskOrderKind>(
  value: DeskSettingsValue,
  kind: K,
  patch: NonNullable<NonNullable<DeskSettingsValue['orders']>[K]>,
): DeskSettingsValue {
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

/** The settings with one table's sorting kept (null: forgotten); past the most tables a record holds, the one sorted longest ago is forgotten. */
function withTableSort(value: DeskSettingsValue, table: string, sort: DeskTableSort | null): DeskSettingsValue {
  const { [table]: _old, ...others } = value.sorts ?? {};
  const sorts = sort ? [...Object.entries(others), [table, sort] as const] : Object.entries(others);
  return { ...value, sorts: Object.fromEntries(sorts.slice(-DESK_TABLE_SORTS_MAX)) };
}

export type DeskSettingsRecord = ReturnType<typeof useDeskSettings>;

/** The desk's tables' sorting, read from and kept in the desk settings. */
export const tableSortsOf = ({ record, change }: DeskSettingsRecord): TableSorts => ({
  of: (table) => keptSettings(record).sorts?.[table] ?? null,
  keep: (table, sort) => void change((value) => withTableSort(value, table, sort)),
});

/** The record, read once by the desk's screen and handed to its settings key below the venue widgets. */
const RecordContext = createContext<DeskSettingsRecord | null>(null);
export const DeskSettingsProvider = RecordContext.Provider;
export function useDeskSettingsRecord(): DeskSettingsRecord {
  const record = useContext(RecordContext);
  if (!record) throw new Error('useDeskSettingsRecord outside DeskSettingsProvider');
  return record;
}
