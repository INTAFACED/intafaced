import type { Blocker } from './outcome';

const b = (key: string, owner: string, text: string, need: string): Blocker => ({ key, owner, text, need });

export const BLOCKERS = {
  market_rules_no_operator_api: b(
    'market_rules_no_operator_api',
    'svc-trade',
    'Tick size, lot size, minimum and maximum quantity, minimum notional and the listing fee bps are the market record. svc-trade has no operator procedure to change them; the operator risk limits above are the ones it lets you set.',
    'TRD-0054, TRD-0117',
  ),
  orders_by_id_cross_user_missing: b(
    'orders_by_id_cross_user_missing',
    'svc-trade',
    'Order lookup by id works only for the order owner. Operators can list open orders but cannot open any order by id.',
    'TRD-0093, TRD-0203',
  ),
  audit_feed_missing: b(
    'audit_feed_missing',
    'svc-trade / svc-identity',
    'Audit exists per user (restriction history) and for kill switches, but there is no combined operator audit feed.',
    'TRD-0055, TRD-0205',
  ),
  restriction_no_four_eyes: b(
    'restriction_no_four_eyes',
    'svc-identity / svc-trade',
    'A trading restriction is applied by one operator. There is no two-person action type for it, so this desk will not apply it from a single click here.',
    'TRD-0036, TRD-0117',
  ),
} as const satisfies Record<string, Blocker>;
