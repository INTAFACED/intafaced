import { z } from 'zod';
import { keySchema } from '@intafaced/contracts/customer-pay-portal-settings-developers-schemas';

export type ApiKey = z.infer<typeof keySchema>;
