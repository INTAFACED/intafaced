import {
  DESK_SETTINGS_NAMESPACE,
  deskSettingsPreferenceSchema,
  deskSettingsRequestId,
  deskSettingsValueSchema,
  type DeskMarketKind,
  type DeskSettingsValue,
} from '@intafaced/contracts/desk-settings-preferences';
import { createContext, useCallback, useContext, useRef } from 'react';
import { z } from 'zod';
import { REPLY_UNKNOWN, useAccountRecord, type AccountRecord, type RecordWrite } from '../../../preferences';
import { useSession } from '../../../session';
import type { ChartSettings } from '../../../charts';
import { useDeviceSetting } from '../../hooks';

export type { DeskSettingsValue };

const storedSchema = deskSettingsPreferenceSchema.extend({ outcome: z.literal('stored') });
const EMPTY: DeskSettingsValue = {};
const DEVICE_KEY = 'trade-desk-settings:guest';
const isDeskSettings = (value: unknown): value is DeskSettingsValue => deskSettingsValueSchema.safeParse(value).success;

export type DeskRecord =
  Exclude<AccountRecord<DeskSettingsValue>, { status: 'signed-out' }> | { status: 'signed-out'; value?: DeskSettingsValue };

export const keptSettings = (record: DeskRecord): DeskSettingsValue => ('value' in record ? record.value : undefined) ?? EMPTY;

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

export type NotSavedKey = 'Not saved' | 'Not saved elsewhere' | 'Not saved unheard' | 'Not saved signed out' | 'Not saved full';

export function notSavedKey(code: string): NotSavedKey {
  if (code === REPLY_UNKNOWN) return 'Not saved unheard';
  if (/conflict/i.test(code)) return 'Not saved elsewhere';
  if (/^auth\.|unauthori[sz]ed/i.test(code)) return 'Not saved signed out';
  if (code.endsWith('too_large')) return 'Not saved full';
  return 'Not saved';
}

export type DeskOrderKind = DeskMarketKind | 'option';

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

export function withoutOrderDefaults(value: DeskSettingsValue): DeskSettingsValue {
  const { orders: _orders, ...rest } = value;
  return rest;
}

export type DeskSettingsRecord = ReturnType<typeof useDeskSettings> & { chartDefaults?: ChartSettings };

export const DeskSettingsContext = createContext<DeskSettingsRecord | null>(null);
export const DeskSettingsProvider = DeskSettingsContext.Provider;
export function useDeskSettingsRecord(): DeskSettingsRecord {
  const record = useContext(DeskSettingsContext);
  if (!record) throw new Error('useDeskSettingsRecord outside DeskSettingsProvider');
  return record;
}

export const DISPLAY_DEFAULTS = {
  accessibleColours: false,
  hideBalances: false,
  soundLoading: true,
  soundTrading: false,
  deskKeys: true,
} as const;
