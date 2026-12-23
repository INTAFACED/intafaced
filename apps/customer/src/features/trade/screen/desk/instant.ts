import { useRef, useState } from 'react';
import { z } from 'zod';
import {
  PERP_ONE_CLICK_AGREEMENT,
  PERP_ONE_CLICK_NAMESPACE,
  TRADE_INSTANT_AGREEMENT,
  TRADE_INSTANT_NAMESPACE,
  TRADE_INSTANT_OFF,
  perpOneClickPreferenceSchema,
  perpOneClickRequestId,
  tradeInstantPreferenceSchema,
  tradeInstantRequestId,
  type PerpOneClickPreference,
  type PerpOneClickValue,
  type TradeInstantPreference,
  type TradeInstantValue,
} from '@intafaced/contracts/trade-instant-preferences';
import { useSession } from '../../../session';
import { callAs } from '../../../../shared/api';
import { held, useResource, type Resource } from '../../../../shared/resource';
import { IDENTITY_PREFERENCES_GET, IDENTITY_PREFERENCES_SET } from '@intafaced/contracts/identity-preferences-procedures';

type Value = TradeInstantValue | PerpOneClickValue;
type Preference = TradeInstantPreference | PerpOneClickPreference;

export type InstantState = { status: 'signed-out' } | { status: 'loading' } | { status: 'failed' } | { status: 'ready'; value: Value };

export type InstantWrite = 'saved' | 'not-saved' | 'unknown';

interface DeskSwitch {
  readonly namespace: Preference['namespace'];
  readonly agreement: typeof TRADE_INSTANT_AGREEMENT | typeof PERP_ONE_CLICK_AGREEMENT;
  readonly agree: (agreedAt: string) => Value;
  readonly nameOf: (userId: string, ifVersion: number, value: Value) => string;
  readonly read: z.ZodType<Preference>;
  readonly written: z.ZodType<Preference>;
}

const stored = z.literal('stored');
/** Each desk has a switch of its own, with its own words agreed to: one never turns the other on. */
const SWITCHES: Record<'spot' | 'perpetual', DeskSwitch> = {
  spot: {
    namespace: TRADE_INSTANT_NAMESPACE,
    agreement: TRADE_INSTANT_AGREEMENT,
    agree: (agreedAt) => ({ on: true, agreement: TRADE_INSTANT_AGREEMENT, agreedAt }),
    nameOf: tradeInstantRequestId,
    read: tradeInstantPreferenceSchema,
    written: tradeInstantPreferenceSchema.extend({ outcome: stored }),
  },
  perpetual: {
    namespace: PERP_ONE_CLICK_NAMESPACE,
    agreement: PERP_ONE_CLICK_AGREEMENT,
    agree: (agreedAt) => ({ on: true, agreement: PERP_ONE_CLICK_AGREEMENT, agreedAt }),
    nameOf: perpOneClickRequestId,
    read: perpOneClickPreferenceSchema,
    written: perpOneClickPreferenceSchema.extend({ outcome: stored }),
  },
};

const valueOn = (value: Value | null, agreement: string): boolean => value !== null && value.on && value.agreement === agreement;

export function useInstantPlacement(desk: keyof typeof SWITCHES = 'spot', offered = true) {
  const { api, userId: signedIn } = useSession();
  const userId = offered ? signedIn : null;
  const { namespace, agreement, agree, nameOf, read, written } = SWITCHES[desk];
  const get = (signal?: AbortSignal) => callAs(api, IDENTITY_PREFERENCES_GET, { namespace }, read, { signal });
  const { resource: arrived } = useResource((signal) => (userId ? get(signal) : held<Preference>()), `${namespace}:${userId}`);
  const [since, setSince] = useState<{ after: typeof arrived; record: Resource<Preference> } | null>(null);
  const record = since?.after === arrived ? since.record : arrived;
  const version = useRef<number | null>(null);
  version.current = userId && record.status === 'ready' ? record.data.version : null;
  const state: InstantState = !userId
    ? { status: 'signed-out' }
    : record.status === 'ready'
      ? { status: 'ready', value: record.data.value ?? TRADE_INSTANT_OFF }
      : { status: record.status };
  const on = state.status === 'ready' && valueOn(state.value, agreement);
  const onNow = useRef(on);
  onNow.current = on;
  const busy = useRef(false);
  const leaving = useRef(false);

  const write = async (value: Value): Promise<InstantWrite> => {
    const ifVersion = version.current;
    if (!userId || ifVersion === null || busy.current) return 'not-saved';
    busy.current = true;
    const show = (record: Resource<Preference>) => {
      version.current = record.status === 'ready' ? record.data.version : null;
      setSince({ after: arrived, record });
    };
    try {
      const clientRequestId = nameOf(userId, ifVersion, value);
      const result = await callAs(api, IDENTITY_PREFERENCES_SET, { namespace, value, ifVersion, clientRequestId }, written);
      if (result.ok) {
        show({ status: 'ready', data: result.data });
        return 'saved';
      }
      const now = await get();
      show(now.ok ? { status: 'ready', data: now.data } : { status: 'failed', failure: now });
      return result.reason === 'uncertain' || result.reason === 'unreachable' ? 'unknown' : 'not-saved';
    } finally {
      busy.current = false;
    }
  };

  /** Asked at a press: it may have been switched off on another device, or in another tab, since this page read it. */
  const stillOn = async (): Promise<boolean> => {
    const here = () => onNow.current && !leaving.current;
    if (!here()) return false;
    const now = await get().catch(() => null);
    return here() && now?.ok === true && valueOn(now.data.value, agreement);
  };

  return {
    state,
    on,
    stillOn,
    turnOn: (agreedAt: Date) => write(agree(agreedAt.toISOString())),
    turnOff: async () => {
      leaving.current = true;
      try {
        return await write(TRADE_INSTANT_OFF);
      } finally {
        leaving.current = false;
      }
    },
  };
}
