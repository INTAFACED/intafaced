import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { defineProcedure, type Refusals, type RefusalStatus } from './procedure.js';

const amount = z.string().regex(/^\d+(\.\d{1,18})?$/, 'amount must be an unsigned decimal string (max 18dp)');

export const bankDepositNetworkSchema = z.object({
  id: z.string(),
  label: z.string(),
  minimumDeposit: amount,
  confirmationsRequired: z.number().int().nonnegative(),
  estimatedArrivalMinutes: z.number().int().nonnegative(),
  requirements: z.array(z.string().min(1)).optional(),
  unsupported: z.array(z.string().min(1)).optional(),
  warnings: z.array(z.string().min(1)).optional(),
});
export type BankDepositNetwork = z.output<typeof bankDepositNetworkSchema>;

export const bankDepositHaltedSchema = z.object({
  assetId: assetIdSchema,
  networkId: z.string(),
  label: z.string(),
  haltNote: z.string().nullable(),
  blockedBy: z.literal('registry').optional(),
  assetState: z.enum(['active', 'halted', 'retired']).nullable().optional(),
});
export type BankDepositHalted = z.output<typeof bankDepositHaltedSchema>;

export const bankDepositCatalogueSchema = z.object({
  assets: z.array(
    z.object({
      assetId: assetIdSchema,
      precision: z.number().int().nonnegative().optional(),
      networks: z.array(bankDepositNetworkSchema),
    }),
  ),
  halted: z.array(bankDepositHaltedSchema).optional(),
});
export type BankDepositCatalogue = z.output<typeof bankDepositCatalogueSchema>;

export const bankDepositPendingSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      assetId: assetIdSchema,
      networkId: z.string(),
      amount,
      confirmations: z.number().int().nonnegative(),
      confirmationsRequired: z.number().int().nonnegative().nullable(),
    }),
  ),
});
export type BankDepositPending = z.output<typeof bankDepositPendingSchema>;

const STATUS = {
  'bank.deposit_custody_unset': 'PRECONDITION_FAILED',
  'bank.deposit_catalogue_invalid': 'PRECONDITION_FAILED',
  'bank.deposit_pending_unbounded': 'PRECONDITION_FAILED',
} as const satisfies Record<string, RefusalStatus>;
type Code = keyof typeof STATUS;
const refuse = (...codes: Code[]): Refusals => Object.freeze(Object.fromEntries(codes.map((c) => [c, STATUS[c]])));

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc', refusals: {} } as const;
const READ = { caller: 'scope', scope: 'bank:read', module: 'bank' } as const;

export const BANK_DEPOSITS_ASSETS = defineProcedure({
  ...base,
  name: 'bank.deposits.assets',
  kind: 'query',
  path: 'deposits.assets',
  access: READ,
  refusals: refuse('bank.deposit_custody_unset'),
  output: bankDepositCatalogueSchema,
});

export const BANK_DEPOSITS_PENDING = defineProcedure({
  ...base,
  name: 'bank.deposits.pending',
  kind: 'query',
  path: 'deposits.pending',
  access: READ,
  refusals: refuse('bank.deposit_custody_unset', 'bank.deposit_pending_unbounded', 'bank.deposit_catalogue_invalid'),
  output: bankDepositPendingSchema,
});
