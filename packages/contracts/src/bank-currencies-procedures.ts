import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { currency, forProfile } from './bank-call-schemas.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc', refusals: {} } as const;

export const BANK_CURRENCIES_LIST = defineProcedure({
  ...base,
  name: 'bank.currencies.list',
  kind: 'query',
  path: 'currencies.list',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  input: forProfile.optional(),
  checks: { profile_field_holds: { at: 'input.profile', says: 'Expected "personal" or "business:<account id>"' } },
  output: z.object({
    currencies: z.array(currency),
    addable: z.array(z.string()).nullable(),
    addableBlocker: z.literal('bank.account_currencies_unset').nullable(),
  }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
    { verdict: 'refuse', by: 'profile_field_holds', input: { profile: '' } },
  ],
});
