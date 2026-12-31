import { procedureSchemaFiles } from '@intafaced/contracts/procedure';
import { sampleDisagreements } from '@intafaced/contracts/procedure-sides';
import { expect, it } from 'vitest';
import { EXAMPLES } from './examples.js';
import { FOLLOW_PROCEDURES } from './procedure-registry.js';
import { lookSchema, wantsSchema } from './schemas.js';

// Catches: an amount as a number that one side of a call takes and the other refuses; the types don't see samples.
it('both sides of every call say the same about its samples', () => {
  expect(FOLLOW_PROCEDURES).toHaveLength(8);
  expect(sampleDisagreements(FOLLOW_PROCEDURES, procedureSchemaFiles(FOLLOW_PROCEDURES))).toEqual([]);
});

// Catches: a screen built against an answer that the service can't give.
it('every example is an answer that the service could give, and the three tell three different things', () => {
  for (const look of Object.values(EXAMPLES)) expect(lookSchema.parse(look)).toEqual(look);
  expect(Object.values(EXAMPLES).map(({ answer }) => answer?.verdict)).toEqual(['more', 'less', 'cannot']);
});

// Catches: an answer that says what to buy and not what to hold, or a trade whose number could belong to another one.
it('says what to hold, by which trade and until when it may open', () => {
  const [followId, asOf] = ['0b0e7d52-7c0f-4d0e-9d2f-1f6f3c1f9a11', '2026-12-30T08:00:00.000Z'];
  const want = { market: 'BTC', size: '-0.42', id: `follow:${followId}:12`, opensUntil: '2026-12-30T08:01:10.000Z', why: null };
  const all = { followId, asOf, wants: [want], over: null };
  expect(wantsSchema.parse(all)).toEqual(all);
  for (const wrong of [{ size: 0.42 }, { id: '12' }, { opensUntil: undefined }, { size: undefined }])
    expect(wantsSchema.safeParse({ ...all, wants: [{ ...want, ...wrong }] }).success).toBe(false);
});
