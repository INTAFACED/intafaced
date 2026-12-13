import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { request, assetId, amount, country, ONRAMP_METHODS, rail, quote } from './bank-call-schemas.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const BANK_ADD_MONEY_REQUEST = defineProcedure({
  ...base,
  name: 'bank.addMoney.request',
  kind: 'query',
  path: 'addMoney.request',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({ requestId: z.string().guid() }).strict(),
  output: request,
  samples: [
    { verdict: 'accept', input: { requestId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_ADD_MONEY_REQUESTS = defineProcedure({
  ...base,
  name: 'bank.addMoney.requests',
  kind: 'query',
  path: 'addMoney.requests',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({ limit: z.number().int().min(1).max(50) }).strict(),
  output: z.array(request),
  samples: [
    { verdict: 'accept', input: { limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_ADD_MONEY_METHODS = defineProcedure({
  ...base,
  name: 'bank.addMoney.methods',
  kind: 'query',
  path: 'addMoney.methods',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({ assetId, amount, country }).strict(),
  checks: { amount_holds: { at: 'input.amount', says: 'The amount must be above zero' } },
  output: z.object({
    methods: z.array(
      z.object({
        method: z.enum(ONRAMP_METHODS),
        rail,
        quote: quote.nullable(),
        blocker: z.string().nullable(),
        standIn: z.string().nullable(),
        payStandIn: z.string().nullable(),
      }),
    ),
  }),
  samples: [
    { verdict: 'accept', input: { assetId: 'placeholder', amount: '1.50', country: 'DE' } },
    { verdict: 'refuse', input: 42 },
    { verdict: 'refuse', by: 'amount_holds', input: { assetId: 'placeholder', amount: '0', country: 'DE' } },
  ],
});
