import { defineProcedure } from './procedure.js';
import { accountTermsOutput, forProfile, profileOutput } from './bank-call-schemas.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const BANK_ACCOUNTS_FEATURES = defineProcedure({
  ...base,
  name: 'bank.accounts.features',
  kind: 'query',
  path: 'accounts.features',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: forProfile.optional(),
  checks: { profile_field_holds: { at: 'input.profile', says: 'Expected "personal" or "business:<account id>"' } },
  output: accountTermsOutput,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
    { verdict: 'refuse', by: 'profile_field_holds', input: { profile: '' } },
  ],
});

export const BANK_ACCOUNTS_PROFILE = defineProcedure({
  ...base,
  name: 'bank.accounts.profile',
  kind: 'query',
  path: 'accounts.profile',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: forProfile,
  checks: { profile_field_holds: { at: 'input.profile', says: 'Expected "personal" or "business:<account id>"' } },
  output: profileOutput,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
    { verdict: 'refuse', by: 'profile_field_holds', input: { profile: '' } },
  ],
});
