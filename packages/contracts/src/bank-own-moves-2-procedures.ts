import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { moveId, ownMoveView } from './bank-own-moves-procedures.js';
import { ownMoveDirectionSchema } from './bank-trading-account-reads.js';
import { amountString, asset, stepUpApprovalField, wallet } from './bank-call-schemas.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc', refusals: {} } as const;

export const BANK_OWN_MOVES_TO_WALLET = defineProcedure({
  ...base,
  name: 'bank.ownMoves.toWallet',
  kind: 'mutation',
  path: 'ownMoves.toWallet',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  input: z
    .object({
      moveId,
      assetId: asset,
      amount: amountString,
      wallet,
      walletSignature: z.string().regex(/^0x[0-9a-fA-F]{130}$/),
      direction: ownMoveDirectionSchema.optional(),
      stepUpApprovalId: stepUpApprovalField,
    })
    .strict(),
  output: ownMoveView,
  samples: [
    {
      verdict: 'accept',
      input: {
        moveId: '00000000-0000-4000-8000-000000000001',
        assetId: 'USDC',
        amount: '10',
        wallet: `0x${'a'.repeat(40)}`,
        walletSignature: `0x${'b'.repeat(130)}`,
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});
