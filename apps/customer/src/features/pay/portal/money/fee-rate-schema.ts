import { z } from 'zod';
import { effectiveRateSchema } from '@intafaced/contracts/customer-pay-portal-money-fee-rate-schema';
export { effectiveRateSchema } from '@intafaced/contracts/customer-pay-portal-money-fee-rate-schema';

// Mirrors packages/contracts/src/merchant-portal.ts `merchantEffectiveRateSchema` (#4919): fees ÷ gross for one asset over
// the requested window, rounded down to 6 decimal places by the service. Parsed tolerantly: unknown keys are ignored.

export type EffectiveRate = z.infer<typeof effectiveRateSchema>;
