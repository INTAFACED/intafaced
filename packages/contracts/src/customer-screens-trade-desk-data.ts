/**
 * What the customer app's `features/trade/screen/desk/data.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';
import { unsignedAmountSchema as decimalSchema } from './wire-amount.js';

export const feesSchema = z.record(z.string(), z.object({ maker: decimalSchema, taker: decimalSchema }).passthrough());
