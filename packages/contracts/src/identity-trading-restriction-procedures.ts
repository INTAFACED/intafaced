import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

/**
 * Whether identity holds a trading restriction on one person now (J-support-public-20 #7): a support agent's account
 * freeze from the customer's request (`trading_restrictions`), or a staff close with a grace date, which ends trading
 * first. Also whether the customer holds their own open self-freeze (`account_self_freezes.state = 'frozen'`), returned
 * as its own `selfFrozen` flag so callers refuse `trade.account_frozen_self` rather than folding it into `restricted`
 * (which tells the customer to contact support). Read by a door that places an order without an operation decision:
 * svc-trade's user-venue door, which relays the person's own signed venue order and holds none of their money. Read per
 * order; the caller keeps no copy, and refuses when it can't be read.
 *
 * The same answer carries whether the person's current email is proved (RC-identity-01, J-identity-01 #8) and their live
 * rank fee discount (J-campaigns-09 #2), read from the same account query, so the door makes its per-order checks with
 * one read of identity.
 *
 * Its refusals are the door's own `{ error, code }` bodies, by status.
 */
export const IDENTITY_TRADING_RESTRICTION = defineProcedure({
  name: 'identity.tradingRestriction',
  service: 'svc-identity',
  transport: 'http',
  method: 'GET',
  path: '/internal/trading-restriction/:userId',
  params: z.object({ userId: z.string().uuid() }),
  access: { caller: 'service', callers: ['svc-trade'] },
  refusals: {
    'identity.unauthenticated': 'UNAUTHORIZED',
    'identity.forbidden': 'FORBIDDEN',
    'identity.account_not_found': 'NOT_FOUND',
    'identity.trading_restriction_unavailable': 'SERVICE_UNAVAILABLE',
  },
  input: NO_INPUT,
  output: z.object({
    userId: z.string().uuid(),
    /** True while a new order is refused for this person by identity (`trade.account_restricted`). */
    restricted: z.boolean(),
    /** True while the person has an open self-freeze (`account_self_freezes.state = 'frozen'`); refuses `trade.account_frozen_self`. */
    selfFrozen: z.boolean(),
    /** Whether the account's current email is proved (`users.email_verified_at`); `missing` refuses a new order. */
    emailProof: z.enum(['accepted', 'missing']),
    /** The person's live rank fee discount in basis points (`rank_state`), when answered by identity. */
    rankFeeDiscountBps: z.number().int().min(0).optional(),
  }),
  samples: [{ verdict: 'accept' }],
});
