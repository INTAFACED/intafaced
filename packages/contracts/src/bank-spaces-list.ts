import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { defineProcedure } from './procedure.js';

const amount = z.string().regex(/^\d+(\.\d{1,18})?$/, 'amount must be an unsigned decimal string (max 18dp)');

export const spaceLedgerAccountSchema = z.object({ ownerType: z.string(), ownerId: z.string(), assetId: assetIdSchema, kind: z.string() });

export const bankSpaceSchema = z.object({
  id: z.string(),
  assetId: assetIdSchema,
  kind: z.enum(['primary', 'named']),
  name: z.string(),
  goalTarget: z.string().nullable(),
  lockedUntil: z.string().nullable(),
  unlocksAt: z.string().nullable(),
  unlockRequestedAt: z.string().nullable(),
  billsPot: z.object({ fallback: z.boolean() }).nullable(),
  balance: amount,
  ledgerAccount: spaceLedgerAccountSchema.nullable(),
  heldAt: z
    .object({
      label: z.string(),
      asOf: z.string().datetime(),
      figure: z
        .object({
          state: z.enum(['known', 'stale']),
          source: z.string(),
          amount,
          asOf: z.string().datetime(),
          staleAfterMs: z.number().int().positive(),
          reason: z.null(),
        })
        .strict(),
    })
    .nullable(),
  /** What the money in here waits for. A bill says its name and its day, where it can still be read. Left out: it is nobody's but the owner's. */
  setAside: z.object({ for: z.enum(['bill', 'card']), name: z.string().optional(), dueAt: z.string().optional() }).optional(),
});
export type BankSpace = z.output<typeof bankSpaceSchema>;

export const BANK_SPACES_LIST = defineProcedure({
  name: 'bank.spaces.list',
  service: 'svc-bank',
  module: 'bank',
  transport: 'trpc',
  kind: 'query',
  path: 'spaces.list',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({
    assetId: assetIdSchema.min(1).max(16).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  }),
  output: z.array(bankSpaceSchema),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'accept', input: { assetId: 'EUR', limit: 50 } },
    { verdict: 'refuse', input: { limit: 0 } },
    { verdict: 'refuse', input: { assetId: '' } },
  ],
});
