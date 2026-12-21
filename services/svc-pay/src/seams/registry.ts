import type { LedgerClient } from '@intafaced/ledger-client';
import type { Sql } from 'postgres';
import { createConversionInventory } from '../conversion/inventory.js';
import type { MerchantControlsMode } from '../control/mode.js';
import { composeGuards, type PayGuards } from './guards.js';
import { createCustodyPolicyGuards, type CustodyPolicyMode } from '../custody/policy/guards.js';
import { createWithdrawalLimitGuards, type KycTierOf } from '../limits/guards.js';
import type { KycGatesOf } from '../limits/identity-kyc-gates.js';
import { createKycCapabilityGuards, type KycGatesMode } from '../limits/kyc-capability-guard.js';
import type { LimitOverrideOf } from '../limits/identity-override.js';
import type { LimitSource } from '../limits/source.js';
import { createW1ControlGuards } from './slots/w1-control.js';
import { createW5HaltsGuards } from './slots/w5-halts.js';
import { createW6ConversionGuards } from './slots/w6-conversion.js';
import { createW9ScreeningGuards } from './slots/w9-screening.js';
import type { ScreeningGuardDeps } from '../screening/guard.js';
import { createW10B2bRampGuards } from './slots/w10-b2b-ramp.js';
import { createRcMerchant08CategoryGuards } from './slots/rc-merchant-08-category.js';
import { createPhPay01FailoverGuards } from './slots/ph-pay-01-failover.js';
import type { PayoutStatusRails } from '../payout-failover/prior-attempts.js';

export function buildPayGuards(deps: {
  sql: Sql;
  ledger?: Omit<LedgerClient, 'post'>;
  merchantControls?: MerchantControlsMode;
  kycTierOf?: KycTierOf;
  kycGatesOf?: KycGatesOf;
  kycGatesMode?: KycGatesMode;
  limitOverrideOf?: LimitOverrideOf;
  limitSource?: LimitSource;
  custodyPolicyMode?: CustodyPolicyMode;
  screening?: Partial<Omit<ScreeningGuardDeps, 'sql'>>;
  rails?: PayoutStatusRails;
}): PayGuards {
  return composeGuards(
    createW5HaltsGuards({
      sql: deps.sql,
      ledger: deps.ledger,
      conversionInventory: createConversionInventory(deps.sql, deps.ledger),
    }),
    createRcMerchant08CategoryGuards(deps),
    createKycCapabilityGuards({ kycGatesOf: deps.kycGatesOf, mode: deps.kycGatesMode ?? 'off' }),
    createW9ScreeningGuards({ ...deps, ...deps.screening }),
    createWithdrawalLimitGuards({ sql: deps.sql, tierOf: deps.kycTierOf, overrideOf: deps.limitOverrideOf, source: deps.limitSource }),
    createCustodyPolicyGuards({ sql: deps.sql, mode: deps.custodyPolicyMode ?? 'off' }),
    createW1ControlGuards(deps),
    createW6ConversionGuards(deps),
    createW10B2bRampGuards(deps),
    createPhPay01FailoverGuards({ sql: deps.sql, rails: deps.rails }),
  );
}
