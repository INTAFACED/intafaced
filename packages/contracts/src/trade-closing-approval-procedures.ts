import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

/**
 * Whether what a wallet is asked to sign, by its hash, is the permission with which our service closes trades for somebody whose account is frozen: made
 * ready by svc-trade for this person and this wallet, and over within minutes. Asked by the service behind the wallets we made, which signs no other
 * permission in a freeze.
 */
export const TRADE_CLOSING_APPROVAL = defineProcedure({
  name: 'trade.closingApproval',
  service: 'svc-trade',
  transport: 'http',
  method: 'GET',
  path: '/internal/venue/closing-approval/:userId/:owner/:digest',
  params: z.object({
    userId: z.string().uuid(),
    owner: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
    digest: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  }),
  access: { caller: 'service', callers: ['svc-protocol'] },
  refusals: {
    'trade.unauthenticated': 'UNAUTHORIZED',
    'trade.forbidden': 'FORBIDDEN',
    'trade.venue_request_invalid': 'BAD_REQUEST',
    'trade.closing_approval_unavailable': 'SERVICE_UNAVAILABLE',
  },
  input: NO_INPUT,
  output: z.object({ userId: z.string().uuid(), digest: z.string(), closes: z.boolean() }),
  samples: [{ verdict: 'accept' }],
});
