import { SPOT_TICKET_ORDER_TYPES } from '@intafaced/contracts/spot-order-types';
import type { DeskMarket } from './market';
import type { OrderType } from './order-math';

export type TypeReasonKey =
  | 'Type reason region'
  | 'Type reason opening window'
  | 'Type reason zone'
  | 'Type reason limit only'
  | 'Type reason lead'
  | 'Type reason trailing stop';

const LIMIT_ONLY_TYPES: readonly OrderType[] = ['market', 'stop_limit', 'stop_market'];

export function refusedTypes(
  market: Pick<DeskMarket, 'state' | 'openingWindowEndsAt' | 'zone'>,
  account: { readonly lead: boolean | undefined; readonly regionBlocked?: boolean },
  now: number,
): ReadonlyMap<OrderType, TypeReasonKey> {
  const refused = new Map<OrderType, TypeReasonKey>();
  const refuse = (types: readonly OrderType[], reason: TypeReasonKey) => {
    for (const type of types) if (!refused.has(type)) refused.set(type, reason);
  };
  if (account.regionBlocked === true) {
    refuse(SPOT_TICKET_ORDER_TYPES, 'Type reason region');
    return refused;
  }
  if (market.openingWindowEndsAt != null && now < market.openingWindowEndsAt) refuse(LIMIT_ONLY_TYPES, 'Type reason opening window');
  if (market.zone === 'higher_risk') refuse(LIMIT_ONLY_TYPES, 'Type reason zone');
  if (market.state === 'LIMIT_ONLY') refuse(['market'], 'Type reason limit only');
  if (account.lead === true) refuse(['market', 'stop_market'], 'Type reason lead');
  return refused;
}
