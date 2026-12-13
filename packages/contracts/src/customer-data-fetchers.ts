import { z } from 'zod';
import { unsignedAmountSchema } from './wire-amount.js';

export const marketLifecycleSchema = z.object({ state: z.string() }).passthrough();
export const balanceEntrySchema = z.object({ free: unsignedAmountSchema, used: unsignedAmountSchema, total: unsignedAmountSchema });
