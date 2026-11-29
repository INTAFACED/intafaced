// hand-declared-ok: moved unchanged from features/money/contracts.ts; svc-bank has no browser-safe business schema in packages/contracts yet
import { z } from 'zod';
import { businessSchema } from '@intafaced/contracts/customer-session-business-schema';
export { businessSchema } from '@intafaced/contracts/customer-session-business-schema';

/** `bank.business.list`: the person's business accounts. */
export const businessListSchema = z.array(businessSchema);
