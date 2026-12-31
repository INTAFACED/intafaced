import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { waitlistPlaceOutput, waveOutput } from './identity-call-schemas.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

/** Everybody gets this one answer: it never says whether the address was already on the list, nor anything about its entry. */
export const IDENTITY_WAITLIST_ENROLL = defineProcedure({
  ...base,
  name: 'identity.waitlist.enroll',
  kind: 'mutation',
  path: 'waitlist.enroll',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({
    email: z.string().email().max(320),
    referralCode: z
      .string()
      .regex(/^[a-fA-F0-9]{12}$/)
      .optional(),
  }),
  output: z.object({ accepted: z.literal(true) }),
  samples: [
    { verdict: 'accept', input: { email: 'a@example.com' } },
    { verdict: 'refuse', input: { email: 'a@example.com', referralCode: 'x' } },
  ],
});

export const IDENTITY_WAITLIST_WAVES_LIST = defineProcedure({
  ...base,
  name: 'identity.waitlist.waves.list',
  kind: 'query',
  path: 'waitlist.waves.list',
  access: { caller: 'scope', scope: 'admin:read' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({
    waveSize: z.number().int().positive().nullable(),
    nextWave: z.number().int().positive(),
    waiting: z.number().int().min(0),
    waves: z.array(waveOutput),
  }),
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_WAITLIST_WAVES_RELEASE = defineProcedure({
  ...base,
  name: 'identity.waitlist.waves.release',
  kind: 'mutation',
  path: 'waitlist.waves.release',
  access: { caller: 'scope', scope: 'admin:write' },
  refusals: {},
  input: z.object({
    waveNumber: z.number().int().positive(),
    approvalId: z.string().max(128).nullish(),
    operationId: z.string().max(128).nullish(),
  }),
  output: z.object({ wave: waveOutput, created: z.boolean() }),
  samples: [
    { verdict: 'accept', input: { waveNumber: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_WAITLIST_MINE = defineProcedure({
  ...base,
  name: 'identity.waitlist.mine',
  kind: 'query',
  path: 'waitlist.mine',
  access: { caller: 'signedIn' },
  refusals: {},
  input: NO_INPUT,
  output: waitlistPlaceOutput.nullable(),
  samples: [{ verdict: 'accept' }],
});
