import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { amountString } from './bank-earn-procedures.js';
import { assetIdSchema } from './asset-id.js';
import { potStateOutput } from './bank-call-schemas.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const BANK_SPACES_UNNAMED = defineProcedure({
  ...base,
  name: 'bank.spaces.unnamed',
  kind: 'query',
  path: 'spaces.unnamed',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: NO_INPUT,
  output: z.array(z.object({ assetId: assetIdSchema, balance: amountString })),
  samples: [{ verdict: 'accept' }],
});

export const BANK_SPACES_SET_BILLS_POT = defineProcedure({
  ...base,
  name: 'bank.spaces.setBillsPot',
  kind: 'mutation',
  path: 'spaces.setBillsPot',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ spaceId: z.string().guid(), fallback: z.boolean() }),
  output: z.object({ spaceId: z.string(), assetId: assetIdSchema, fallback: z.boolean() }),
  samples: [
    { verdict: 'accept', input: { spaceId: '11111111-1111-4111-8111-111111111111', fallback: true } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_SPACES_CLEAR_BILLS_POT = defineProcedure({
  ...base,
  name: 'bank.spaces.clearBillsPot',
  kind: 'mutation',
  path: 'spaces.clearBillsPot',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ spaceId: z.string().guid() }),
  output: z.object({ spaceId: z.string(), billsPot: z.null() }),
  samples: [
    { verdict: 'accept', input: { spaceId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_SPACES_SET_LOCK = defineProcedure({
  ...base,
  name: 'bank.spaces.setLock',
  kind: 'mutation',
  path: 'spaces.setLock',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ spaceId: z.string().guid(), lockedUntil: z.string().datetime({ offset: true }) }),
  output: potStateOutput,
  samples: [
    { verdict: 'accept', input: { spaceId: '11111111-1111-4111-8111-111111111111', lockedUntil: '2026-01-01T00:00:00.000Z' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_SPACES_REQUEST_UNLOCK = defineProcedure({
  ...base,
  name: 'bank.spaces.requestUnlock',
  kind: 'mutation',
  path: 'spaces.requestUnlock',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ spaceId: z.string().guid() }),
  output: potStateOutput,
  samples: [
    { verdict: 'accept', input: { spaceId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_SPACES_CANCEL_UNLOCK = defineProcedure({
  ...base,
  name: 'bank.spaces.cancelUnlock',
  kind: 'mutation',
  path: 'spaces.cancelUnlock',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ spaceId: z.string().guid() }),
  output: potStateOutput,
  samples: [
    { verdict: 'accept', input: { spaceId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_SPACES_ARCHIVE = defineProcedure({
  ...base,
  name: 'bank.spaces.archive',
  kind: 'mutation',
  path: 'spaces.archive',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ spaceId: z.string().guid() }),
  output: z.object({ archived: z.literal(true) }),
  samples: [
    { verdict: 'accept', input: { spaceId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});
