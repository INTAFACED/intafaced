import { z } from 'zod';
import { membershipSchema, myAccessSchema } from '@intafaced/contracts/customer-pay-portal-access-schemas';

export type Membership = z.infer<typeof membershipSchema>;
export type MyAccess = z.infer<typeof myAccessSchema>;
