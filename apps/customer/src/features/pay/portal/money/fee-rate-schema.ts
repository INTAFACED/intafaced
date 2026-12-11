import { z } from 'zod';
import { effectiveRateSchema } from '@intafaced/contracts/customer-pay-portal-money-fee-rate-schema';
export { effectiveRateSchema } from '@intafaced/contracts/customer-pay-portal-money-fee-rate-schema';

export type EffectiveRate = z.infer<typeof effectiveRateSchema>;
