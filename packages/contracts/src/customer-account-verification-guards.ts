/**
 * What the customer app's `features/account/verification-guards.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const uuid = z.string().guid();
export const verificationInstant = z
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
export const verificationTier = z.enum(['none', 'basic', 'full', 'institutional']);
export const verificationRecord = z.object({
  id: uuid,
  userId: uuid,
  tier: verificationTier,
  jurisdiction: z.string().regex(/^[A-Z]{2}$/),
  status: z.enum(['pending', 'approved', 'rejected', 'expired']),
  reviewedAt: verificationInstant.nullable(),
  expiresAt: verificationInstant.nullable(),
  createdAt: verificationInstant,
});
export const verificationStatusSchema = z.object({
  tier: verificationTier,
  // `tradingOnly`: the level was cleared by the trading checks alone (J-cex-spot-01 #3), so it is for trading.
  tradingOnly: z.boolean().optional(),
  records: z.array(verificationRecord),
});
