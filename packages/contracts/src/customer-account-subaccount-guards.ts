/**
 * What the customer app's `features/account/subaccount-guards.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const uuid = z.string().guid();
export const subaccountInstant = z
  .string()
  .datetime({ offset: true })
  .refine((value) => {
    const parts = /^([0-9]{4})-([0-9]{2})-([0-9]{2})/.exec(value);
    if (!parts || !Number.isFinite(Date.parse(value))) return false;
    const date = new Date(0);
    date.setUTCFullYear(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
    return (
      date.getUTCFullYear() === Number(parts[1]) && date.getUTCMonth() === Number(parts[2]) - 1 && date.getUTCDate() === Number(parts[3])
    );
  });
export const subaccount = z.object({
  id: uuid,
  label: z.string().min(1).max(64),
  purpose: z.string().max(200).nullable(),
  revoked: z.boolean(),
  frozen: z.boolean(),
  kind: z.enum(['standard', 'managed', 'derivatives', 'spot']),
  nickname: z.string().nullable(),
  createdAt: subaccountInstant,
});
