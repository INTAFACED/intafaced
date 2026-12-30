import { procedureSchemaFiles } from '@intafaced/contracts/procedure';
import { sampleDisagreements } from '@intafaced/contracts/procedure-sides';
import { expect, it } from 'vitest';
import { EXAMPLES } from './examples.js';
import { FOLLOW_PROCEDURES } from './procedure-registry.js';
import { lookSchema, signalSchema } from './schemas.js';

// Catches: an amount as a number that one side of a call takes and the other refuses; the types don't see samples.
it('both sides of every call say the same about its samples', () => {
  expect(FOLLOW_PROCEDURES).toHaveLength(4);
  expect(sampleDisagreements(FOLLOW_PROCEDURES, procedureSchemaFiles(FOLLOW_PROCEDURES))).toEqual([]);
});

// Catches: a screen built against an answer that the service can't give.
it('every example is an answer that the service could give, and the three tell three different things', () => {
  for (const look of Object.values(EXAMPLES)) expect(lookSchema.parse(look)).toEqual(look);
  expect(Object.values(EXAMPLES).map(({ answer }) => answer?.verdict)).toEqual(['more', 'less', 'cannot']);
});

// Catches: a signal that says what to buy and not what to hold, or whose number could be used for two different trades.
it('a signal names its trade and what to hold afterwards', () => {
  const signal = {
    id: 'follow:0b0e7d52-7c0f-4d0e-9d2f-1f6f3c1f9a11:123456789:buy',
    followId: '0b0e7d52-7c0f-4d0e-9d2f-1f6f3c1f9a11',
    market: 'BTC',
    did: 'added',
    hold: '0.42',
    onlySmaller: false,
    traderPrice: '91250.5',
    tradedAt: '2026-12-30T08:00:00.000Z',
    seenAt: '2026-12-30T08:00:01.200Z',
    notAfter: '2026-12-30T08:00:31.000Z',
  };
  expect(signalSchema.parse(signal)).toEqual(signal);
  for (const wrong of [{ hold: 0.42 }, { id: '123456789' }, { notAfter: undefined }])
    expect(signalSchema.safeParse({ ...signal, ...wrong }).success).toBe(false);
});
