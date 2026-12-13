import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { amountString } from './bank-earn-procedures.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const reason = z
  .object({
    key: z.enum(['lending_policy', 'product_open', 'assets_open', 'origination_fee', 'jurisdiction_rules']),
    state: z.enum(['met', 'unmet', 'not_set']),
    code: z.string().nullable(),
  })
  .strict();

export const BANK_LOANS_PRODUCTS = defineProcedure({
  ...base,
  name: 'bank.loans.products',
  kind: 'query',
  path: 'loans.products',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({
    assetId: assetIdSchema.min(1).max(16).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  }),
  output: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      debtAssetId: z.string(),
      collateralAssetId: z.string(),
      quoteAssetId: z.string(),
      aprBps: z.number().int(),
      maxLtvBps: z.number().int(),
      marginCallLtvBps: z.number().int(),
      liquidationLtvBps: z.number().int(),
      marginWarningLtvBps: z.number().int().nullable(),
      minPrincipal: amountString,
    }),
  ),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_LOANS_ELIGIBILITY = defineProcedure({
  ...base,
  name: 'bank.loans.eligibility',
  kind: 'query',
  path: 'loans.eligibility',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({ productId: z.string().guid() }).strict(),
  output: z.object({ productId: z.string(), eligible: z.boolean(), reasons: z.array(reason) }).strict(),
  samples: [
    { verdict: 'accept', input: { productId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_LOANS_LIST = defineProcedure({
  ...base,
  name: 'bank.loans.list',
  kind: 'query',
  path: 'loans.list',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z
    .object({
      limit: z.number().int().min(1).max(200).optional(),
    })
    .optional(),
  output: z.array(
    z.object({
      id: z.string(),
      productId: z.string(),
      debtAssetId: z.string(),
      collateralAssetId: z.string(),
      principal: amountString,
      outstandingPrincipal: amountString,
      outstandingInterest: amountString,
      collateral: amountString,
      aprBps: z.number().int(),
      status: z.string(),
      marginCalledAt: z.string().nullable(),
    }),
  ),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_LOANS_RELEASABLE = defineProcedure({
  ...base,
  name: 'bank.loans.releasable',
  kind: 'query',
  path: 'loans.releasable',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({ loanId: z.string().guid() }),
  output: z.object({
    loanId: z.string(),
    held: amountString,
    releasable: amountString,
    maxLtvBps: z.number().int(),
    ltvBps: z.number().int(),
  }),
  samples: [
    { verdict: 'accept', input: { loanId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_LOANS_HEALTH = defineProcedure({
  ...base,
  name: 'bank.loans.health',
  kind: 'query',
  path: 'loans.health',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({
    debtValue: amountString,
    collateralValue: amountString,
    portfolioLtvBps: z.number().int(),
    loans: z.array(
      z.object({
        loanId: z.string(),
        debtValue: amountString,
        collateralValue: amountString,
        ltvBps: z.number().int(),
      }),
    ),
  }),
  samples: [{ verdict: 'accept' }],
});
