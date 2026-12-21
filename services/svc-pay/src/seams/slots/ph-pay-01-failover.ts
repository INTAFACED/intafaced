import type { Sql } from 'postgres';
import { createPayoutFailoverGuards, type PayoutStatusRails } from '../../payout-failover/prior-attempts.js';
import type { PartialPayGuards } from '../guards.js';

export function createPhPay01FailoverGuards(deps: { sql: Sql; rails?: PayoutStatusRails }): PartialPayGuards {
  return createPayoutFailoverGuards(deps);
}
