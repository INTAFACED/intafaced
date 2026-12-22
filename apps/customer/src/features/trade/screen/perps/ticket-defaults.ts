import {
  TICKET_DEFAULTS_NAMESPACE,
  ticketDefaultsPreferenceSchema,
  ticketDefaultsRequestId,
  ticketDefaultsValueSchema,
  type DeskMarketKind,
  type MarketTicketDefaults,
  type TicketDefaultsByKind,
  type TicketDefaultsValue,
} from '@intafaced/contracts/desk-settings-preferences';
import { createContext, useContext } from 'react';
import { z } from 'zod';
import { useKeptRecord, type Kept } from './desk-settings';

const NONE: TicketDefaultsValue = {};
const TICKET_DEFAULTS = {
  namespace: TICKET_DEFAULTS_NAMESPACE,
  schema: ticketDefaultsPreferenceSchema,
  stored: ticketDefaultsPreferenceSchema.extend({ outcome: z.literal('stored') }),
  value: ticketDefaultsValueSchema,
  empty: NONE,
  requestId: ticketDefaultsRequestId,
  deviceKey: 'trade-desk-tickets:guest',
};

export const useTicketDefaults = (): Kept<TicketDefaultsValue> => useKeptRecord<TicketDefaultsValue>(TICKET_DEFAULTS);

const TicketDefaultsContext = createContext<Kept<TicketDefaultsValue> | null>(null);
export const TicketDefaultsProvider = TicketDefaultsContext.Provider;
export const useTicketDefaultsRecord = () => useContext(TicketDefaultsContext);

export type TicketSizeKeys = NonNullable<MarketTicketDefaults['keys']>;
export const SHARE_SIZE_KEYS: TicketSizeKeys = { unit: 'share', amounts: ['10', '25', '50', '75', '100'] };

const pruned = <T extends object>(value: T): T | undefined => {
  const kept = Object.entries(value).filter(([, one]) => one !== undefined);
  return kept.length > 0 ? (Object.fromEntries(kept) as T) : undefined;
};

export const EVERY_MARKET = '';

export function ownTicketDefaults(value: TicketDefaultsValue, kind: DeskMarketKind, on: string): MarketTicketDefaults {
  return (on === EVERY_MARKET ? value[kind]?.every : value[kind]?.markets?.[on]) ?? {};
}

export function withTicketDefaults(
  value: TicketDefaultsValue,
  kind: DeskMarketKind,
  { on, ...patch }: MarketTicketDefaults & { on: string },
): TicketDefaultsValue {
  const held = value[kind];
  const own = pruned({ ...ownTicketDefaults(value, kind, on), ...patch });
  const next = on === EVERY_MARKET ? { ...held, every: own } : { ...held, markets: pruned({ ...held?.markets, [on]: own }) };
  return (pruned({ ...value, [kind]: pruned(next) }) ?? NONE) as TicketDefaultsValue;
}

export const WITHOUT_TICKET_DEFAULTS = (): TicketDefaultsValue => NONE;

export interface StandingOrder {
  readonly type: 'limit' | 'market' | null;
  readonly size: NonNullable<MarketTicketDefaults['size']> | null;
  readonly keys: TicketSizeKeys;
}
export const NO_STANDING: StandingOrder = { type: null, size: null, keys: SHARE_SIZE_KEYS };

export function standingOrder(kept: TicketDefaultsByKind | undefined, symbol: string, offered: readonly string[]): StandingOrder {
  const every = kept?.every;
  const own = kept?.markets?.[symbol];
  const type = own?.type ?? every?.type ?? null;
  return {
    type: type !== null && offered.includes(type) ? type : null,
    size: own?.size === undefined ? (every?.size ?? null) : own.size,
    keys: own?.keys ?? every?.keys ?? SHARE_SIZE_KEYS,
  };
}

export function useStandingOrder(kind: DeskMarketKind, symbol: string, offered: readonly string[]): StandingOrder {
  const kept = useTicketDefaultsRecord()?.record;
  return kept && 'value' in kept ? standingOrder(kept.value?.[kind], symbol, offered) : NO_STANDING;
}
