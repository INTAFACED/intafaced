/**
 * What the customer app's `features/public/fee-tier.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const decimal = z.string().regex(/^[0-9]+(\.[0-9]+)?$/);
export const snapshotSchema = z.object({
  key: z.string().min(1),
  instant: z.string().min(1),
  tierId: z.string().min(1),
  volume30d: decimal,
  countedFills: z.number().int().min(0),
  scheduleVersion: z.string().min(1),
});
export const benefitsSchema = z.object({
  tierId: z.string().min(1),
  prioritySupport: z.boolean().nullable(),
  vipPortal: z.boolean().nullable(),
  ambassador: z.boolean().nullable(),
  subAccountCap: z.number().int().min(0).nullable(),
  withdrawalLimit24h: z.object({ asset: z.string().min(1), amount: decimal }).nullable(),
});
export const passSchema = z.object({
  passKey: z.string().min(1),
  campaignId: z.string().min(1),
  tierId: z.string().min(1),
  startsAt: z.string().min(1),
  endsAt: z.string().min(1),
  grantedAt: z.string().min(1),
  endedAt: z.string().nullable(),
  endReason: z.enum(['expired', 'replaced']).nullable(),
  replacedBy: z.string().nullable(),
});
export const EXCLUSIONS = ['other_quotes', 'futures_and_options', 'bots_and_copy', 'sub_accounts', 'assets'] as const;
export const feeTierSchema = z.object({
  tier: z.string().min(1),
  scheduleVersion: z.string().min(1),
  program: z
    .object({
      thresholds: z.array(z.object({ tierId: z.string().min(1), minVolume30d: decimal })).min(1),
      volumeQuotes: z.array(z.string().min(1)).min(1),
      snapshotTimeUtc: z.string().nullable(),
      /** The owner's benefits table, one row per tier; null: not published. */
      benefits: z.array(benefitsSchema).nullable(),
      downgradeGraceDays: z.null(),
      subAccounts: z.null(),
      botsAndCopy: z.null(),
      assets: z.null(),
    })
    .nullable(),
  volume: z
    .object({ amount: decimal, fills: z.number().int().min(0), from: z.string(), to: z.string(), reaches: z.string().min(1) })
    .nullable(),
  next: z.object({ tierId: z.string().min(1), minVolume30d: decimal, remaining: decimal }).nullable(),
  snapshotsRunning: z.boolean(),
  nextSnapshotAt: z.string().nullable(),
  lastSnapshot: snapshotSchema.nullable(),
  /** The VIP trial the tier comes from (an approved application), or none. */
  trial: z
    .object({ applicationId: z.string().min(1), tierId: z.string().min(1), startsAt: z.string().min(1), endsAt: z.string().min(1) })
    .nullable()
    .optional(),
  /** The VIP trial pass in force (a campaign reward, J-campaigns-14), or none. */
  pass: passSchema.nullable().optional(),
  /** The person's passes, newest grant first, each with how it ended. */
  passes: z.array(passSchema).optional(),
  /** Each tier's rates in the owner's default pair group, and its taker rate over regular's; null: no rows schedule. */
  rates: z
    .array(
      z.object({
        tierId: z.string().min(1),
        makerBps: z.number().int().min(0),
        takerBps: z.number().int().min(0),
        takerMultiplier: decimal.nullable(),
      }),
    )
    .nullable()
    .optional(),
  snapshots: z.array(snapshotSchema),
  excluded: z.array(z.enum(EXCLUSIONS)),
});
