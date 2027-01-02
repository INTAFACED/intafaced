import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const instant = z.string().datetime({ offset: true });
/** Whoever holds something back until its owner had a day to stop it. */
const CALLERS = ['svc-money', 'svc-bank'] as const;
const refusals = {
  'notify.unauthenticated': 'UNAUTHORIZED',
  'notify.forbidden': 'FORBIDDEN',
  'notify.input_invalid': 'BAD_REQUEST',
  'notify.ways_unavailable': 'SERVICE_UNAVAILABLE',
} as const;
/**
 * Whether a device, an address or a chat that somebody had confirmed for their notices went in that time: removed, replaced, pushed out by a newer one or
 * signed out. Whoever waits so that the owner of an account hears of something first asks this.
 */
export const NOTIFY_WAY_GONE = defineProcedure({
  name: 'notify.wayGone',
  service: 'svc-notify',
  transport: 'http',
  method: 'POST',
  path: '/internal/way-gone',
  access: { caller: 'service', callers: CALLERS },
  refusals,
  /** No longer ago than three days: nothing older is kept. */
  input: z.object({ userId: z.string().uuid(), from: instant, to: instant }).strict(),
  output: z.object({ userId: z.string().uuid(), gone: z.boolean() }),
  samples: [
    {
      verdict: 'accept',
      input: { userId: '11111111-1111-4111-8111-111111111111', from: '2027-01-02T00:00:00.000Z', to: '2027-01-03T00:00:00.000Z' },
    },
    { verdict: 'refuse', input: { userId: 'sam', from: '2027-01-02T00:00:00.000Z', to: '2027-01-03T00:00:00.000Z' } },
  ],
});

/**
 * Since when somebody could hear of one notice: since it reached a device, an address or a chat of theirs, or the app alone where they have none of those.
 * Empty: not yet. Whoever waits so that the owner of an account hears of something first counts the day from here, not from when it was handed on.
 */
export const NOTIFY_HEARD = defineProcedure({
  name: 'notify.heard',
  service: 'svc-notify',
  transport: 'http',
  method: 'POST',
  path: '/internal/heard',
  access: { caller: 'service', callers: CALLERS },
  refusals,
  /** `notice`: the key under which the caller handed it on. */
  input: z.object({ userId: z.string().uuid(), notice: z.string().min(1).max(200) }).strict(),
  output: z.object({ userId: z.string().uuid(), since: instant.nullable() }),
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111', notice: 'limit:sam:2027-01-03T00:00:00.000Z' } },
    { verdict: 'refuse', input: { userId: '11111111-1111-4111-8111-111111111111', notice: '' } },
  ],
});
