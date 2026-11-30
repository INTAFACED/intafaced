import { z } from 'zod';
import { cycleSchema } from '@intafaced/contracts/customer-pay-portal-payments-billing-schemas';
export type Cycle = z.infer<typeof cycleSchema>;
