import { defineProcedure, NO_INPUT } from './procedure.js';
import { listOutput } from './identity-call-schemas.js';
import { z } from 'zod';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_RECEIVE_CONTACTS_LIST = defineProcedure({
  ...base,
  name: 'identity.receiveContacts.list',
  kind: 'query',
  path: 'receiveContacts.list',
  access: { caller: 'signedIn' },
  refusals: {},
  input: NO_INPUT,
  output: listOutput,
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_RECEIVE_CONTACTS_ADD = defineProcedure({
  ...base,
  name: 'identity.receiveContacts.add',
  kind: 'mutation',
  path: 'receiveContacts.add',
  access: { caller: 'signedIn' },
  refusals: {},
  input: z.object({ channel: z.enum(['email', 'phone']), target: z.string().max(320) }).strict(),
  output: listOutput,
  samples: [
    { verdict: 'accept', input: { channel: 'email', target: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_RECEIVE_CONTACTS_VERIFY = defineProcedure({
  ...base,
  name: 'identity.receiveContacts.verify',
  kind: 'mutation',
  path: 'receiveContacts.verify',
  access: { caller: 'signedIn' },
  refusals: {},
  input: z.object({ id: z.string().guid(), code: z.string().max(16) }).strict(),
  output: listOutput,
  samples: [
    { verdict: 'accept', input: { id: '11111111-1111-4111-8111-111111111111', code: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_RECEIVE_CONTACTS_REMOVE = defineProcedure({
  ...base,
  name: 'identity.receiveContacts.remove',
  kind: 'mutation',
  path: 'receiveContacts.remove',
  access: { caller: 'signedIn' },
  refusals: {},
  input: z.object({ id: z.string().guid() }).strict(),
  output: listOutput,
  samples: [
    { verdict: 'accept', input: { id: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});
