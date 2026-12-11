/**
 * What the customer app's `features/account/promotions-guards.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const uuid = z.string().guid();
export const counter = z.number().int().nonnegative().max(2147483647);
export const link = z.object({ token: uuid, referrerId: uuid, hits: counter });
