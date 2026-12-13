import { z } from 'zod';
import { endpointSchema, deliveryStatuses, deliverySchema } from '@intafaced/contracts/pay-merchant-ops-procedures';
import { healthSchema, attemptsSchema, policySchema, guideSchema } from '@intafaced/contracts/pay-merchant-ops-procedures';
import { keySchema } from '@intafaced/contracts/customer-pay-portal-settings-developers-schemas';

export type ApiKey = z.infer<typeof keySchema>;
export type Endpoint = z.infer<typeof endpointSchema>;

export type Delivery = z.infer<typeof deliverySchema>;

export type Attempts = z.infer<typeof attemptsSchema>;

export type Policy = z.infer<typeof policySchema>;

export type Guide = z.infer<typeof guideSchema>;

export type Health = z.infer<typeof healthSchema>;
export { deliveryStatuses };
