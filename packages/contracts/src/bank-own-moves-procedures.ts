import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { ownMoveDirectionSchema, ownMoveMessageSchema, ownMoveViewSchema } from './bank-trading-account-reads.js';
import { amountString } from './bank-earn-procedures.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc', refusals: {} } as const;

export const ownMoveView = ownMoveViewSchema;

export const moveId = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'a lower-case uuid');

export const asset = z.string().regex(/^[A-Z0-9]{2,16}$/);

export const wallet = z.string().regex(/^0x[0-9a-f]{40}$/, 'a lower-case EVM address');

export const BANK_OWN_MOVES_LIST = defineProcedure({
  ...base,
  name: 'bank.ownMoves.list',
  kind: 'query',
  path: 'ownMoves.list',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  input: z.object({ limit: z.number().int().min(1).max(100) }).strict(),
  output: z.array(ownMoveView),
  samples: [
    { verdict: 'accept', input: { limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_OWN_MOVES_MESSAGE = defineProcedure({
  ...base,
  name: 'bank.ownMoves.message',
  kind: 'query',
  path: 'ownMoves.message',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  input: z.object({ moveId, assetId: asset, amount: amountString, wallet, direction: ownMoveDirectionSchema.optional() }).strict(),
  output: ownMoveMessageSchema,
  samples: [
    {
      verdict: 'accept',
      input: {
        moveId: '11111111-1111-4111-8111-111111111111',
        assetId: 'USDC',
        amount: '1',
        wallet: '0x1111111111111111111111111111111111111111',
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_OWN_MOVES_RECORD_DEPOSIT = defineProcedure({
  ...base,
  name: 'bank.ownMoves.recordDeposit',
  kind: 'mutation',
  path: 'ownMoves.recordDeposit',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  input: z.object({ moveId, depositTx: z.string().regex(/^0x[0-9a-fA-F]{64}$/) }).strict(),
  output: ownMoveView,
  samples: [
    { verdict: 'accept', input: { moveId: '00000000-0000-4000-8000-000000000001', depositTx: `0x${'a'.repeat(64)}` } },
    { verdict: 'refuse', input: 42 },
  ],
});
