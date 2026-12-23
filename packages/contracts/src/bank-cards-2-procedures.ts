import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { amountString, cardOutput } from './bank-call-schemas.js';
import { stepUpApprovalField } from './bank-cards-procedures.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc', refusals: {} } as const;

export const BANK_CARDS_ISSUE = defineProcedure({
  ...base,
  name: 'bank.cards.issue',
  kind: 'mutation',
  path: 'cards.issue',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  input: z.object({
    cardId: z.string().guid(),
    assetId: assetIdSchema.min(1).max(16),
    perAuthorizationLimit: amountString,
    cardType: z.enum(['virtual']).optional(),
    stepUpApprovalId: stepUpApprovalField,
  }),
  output: cardOutput,
  samples: [
    { verdict: 'accept', input: { cardId: '11111111-1111-4111-8111-111111111111', assetId: 'USDC', perAuthorizationLimit: '1' } },
    { verdict: 'refuse', input: 42 },
  ],
});
