import { z } from 'zod';
import { businessSchema } from '@intafaced/contracts/customer-session-business-schema';
export { businessSchema } from '@intafaced/contracts/customer-session-business-schema';

export const businessListSchema = z.array(businessSchema);
