import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_STREAM_CREDENTIAL = defineProcedure({
  ...base,
  name: 'academy.streamCredential',
  kind: 'mutation',
  path: 'streamCredential',
  access: { caller: 'scope', scope: 'academy:write', module: 'academy' },
  refusals: { 'academy.session_not_found': 'NOT_FOUND', 'academy.session_not_live': 'CONFLICT' },
  input: z.object({ sessionId: z.string().guid() }),
  output: z.object({ url: z.string(), token: z.string(), expiresAt: z.iso.datetime({ offset: true }) }),
  samples: [
    { verdict: 'accept', input: { sessionId: '33333333-3333-4333-8333-333333333333' } },
    { verdict: 'refuse', input: 42 },
  ],
});
