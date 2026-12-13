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
  trial: z
    .object({ applicationId: z.string().min(1), tierId: z.string().min(1), startsAt: z.string().min(1), endsAt: z.string().min(1) })
    .nullable()
    .optional(),
  pass: passSchema.nullable().optional(),
  passes: z.array(passSchema).optional(),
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
