import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { profileField } from './bank-call-schemas.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const assetId = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9]{2,16}$/);

export const currency = z.object({ assetId: assetIdSchema, spaceId: z.string(), balance: z.string() });

export const BANK_CURRENCIES_ADD = defineProcedure({
  ...base,
  name: 'bank.currencies.add',
  kind: 'mutation',
  path: 'currencies.add',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ assetId, profile: profileField }).strict(),
  checks: { profile_field_holds: { at: 'input.profile', says: 'Expected "personal" or "business:<account id>"' } },
  output: currency,
  samples: [
    { verdict: 'accept', input: { assetId: 'BTC' } },
    { verdict: 'refuse', input: 42 },
    { verdict: 'refuse', by: 'profile_field_holds', input: { assetId: 'BTC', profile: 'Expected' } },
  ],
});
