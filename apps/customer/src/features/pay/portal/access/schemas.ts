import { z } from 'zod';
import { membershipSchema, myAccessSchema } from '@intafaced/contracts/customer-pay-portal-access-schemas';

// mirrors feat/pay-portal-be-profile-analytics:packages/contracts/src/merchant-portal.ts; import from @intafaced/contracts after merge
//
// Parsed tolerantly: unknown keys are ignored, and a capability key that is missing reads as false. The service
// is the authority; this only decides what to show and what to disable.
export type Membership = z.infer<typeof membershipSchema>;
export type MyAccess = z.infer<typeof myAccessSchema>;
