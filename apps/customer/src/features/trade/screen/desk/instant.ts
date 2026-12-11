import { useRef, useState } from 'react';
import { z } from 'zod';
import {
  TRADE_INSTANT_AGREEMENT,
  TRADE_INSTANT_NAMESPACE,
  TRADE_INSTANT_OFF,
  tradeInstantPreferenceSchema,
  tradeInstantRequestId,
  type TradeInstantPreference,
  type TradeInstantValue,
} from '@intafaced/contracts/trade-instant-preferences';
import { useSession } from '../../../session';
import { callAs } from '../../../../shared/api';
import { held, useResource, type Resource } from '../../../../shared/resource';
import { IDENTITY_PREFERENCES_GET, IDENTITY_PREFERENCES_SET } from '@intafaced/contracts/identity-preferences-procedures';

export type InstantState =
  { status: 'signed-out' } | { status: 'loading' } | { status: 'failed' } | { status: 'ready'; value: TradeInstantValue };

export type InstantWrite = 'saved' | 'not-saved' | 'unknown';

const storedSchema = tradeInstantPreferenceSchema.extend({ outcome: z.literal('stored') });

const instantOn = (state: InstantState): boolean =>
  state.status === 'ready' && state.value.on && state.value.agreement === TRADE_INSTANT_AGREEMENT;

export function useInstantPlacement() {
  const { api, userId } = useSession();
  const get = (signal?: AbortSignal) =>
    callAs(api, IDENTITY_PREFERENCES_GET, { namespace: TRADE_INSTANT_NAMESPACE }, tradeInstantPreferenceSchema, { signal });
  const { resource: arrived } = useResource((signal) => (userId ? get(signal) : held<TradeInstantPreference>()), `trade-instant:${userId}`);
  const [since, setSince] = useState<{ after: typeof arrived; record: Resource<TradeInstantPreference> } | null>(null);
  const record = since?.after === arrived ? since.record : arrived;
  const version = useRef<number | null>(null);
  version.current = userId && record.status === 'ready' ? record.data.version : null;
  const state: InstantState = !userId
    ? { status: 'signed-out' }
    : record.status === 'ready'
      ? { status: 'ready', value: record.data.value ?? TRADE_INSTANT_OFF }
      : { status: record.status };
  const busy = useRef(false);

  const write = async (value: TradeInstantValue): Promise<InstantWrite> => {
    const ifVersion = version.current;
    if (!userId || ifVersion === null || busy.current) return 'not-saved';
    busy.current = true;
    const show = (record: Resource<TradeInstantPreference>) => {
      version.current = record.status === 'ready' ? record.data.version : null;
      setSince({ after: arrived, record });
    };
    try {
      const result = await callAs(
        api,
        IDENTITY_PREFERENCES_SET,
        { namespace: TRADE_INSTANT_NAMESPACE, value, ifVersion, clientRequestId: tradeInstantRequestId(userId, ifVersion, value) },
        storedSchema,
      );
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

  return {
    state,
    on: instantOn(state),
    turnOn: (agreedAt: Date) => write({ on: true, agreement: TRADE_INSTANT_AGREEMENT, agreedAt: agreedAt.toISOString() }),
    turnOff: () => write(TRADE_INSTANT_OFF),
  };
}
