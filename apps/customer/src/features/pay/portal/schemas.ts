import { z } from 'zod';
import { memberRoleSchema } from '@intafaced/contracts/pay-merchant-ops-procedures';
import { merchantRecordSchema } from '@intafaced/contracts/customer-pay-portal-schemas';
export type MemberRole = z.infer<typeof memberRoleSchema>;

export type MerchantRecord = NonNullable<z.infer<typeof merchantRecordSchema>>;
