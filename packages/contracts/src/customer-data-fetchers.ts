/**
 * What the customer app's `data/fetchers.ts` reads from the services beside the engine's own market and balance schemas
 * (`@intafaced/exchange-contract`, which contracts does not import), held once here.
 * Browser-safe: zod and contracts only.
 */
import { z } from 'zod';
import { unsignedAmountSchema } from './wire-amount.js';

/** A market's lifecycle as the market list carries it. */
export const marketLifecycleSchema = z.object({ state: z.string() }).passthrough();
/** One asset's balance: exact decimal strings, never numbers. */
export const balanceEntrySchema = z.object({ free: unsignedAmountSchema, used: unsignedAmountSchema, total: unsignedAmountSchema });
