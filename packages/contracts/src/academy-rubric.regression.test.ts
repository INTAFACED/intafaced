import { expect, it } from 'vitest';
import { academySaveReviewStepsInputSchema } from './academy-courses.js';

// A level that is not a decimal is named as the field it is, never thrown from the ordering check.
it('reports a non-decimal rubric level as an invalid form field', () => {
  const parse = () =>
    academySaveReviewStepsInputSchema.safeParse({
      itemId: '11111111-1111-4111-8111-111111111111',
      revision: 0,
      peer: true,
      peerCount: 2,
      self: false,
      criteria: [{ name: 'Clarity', levels: ['0', 'one'] }],
    });

  expect(parse).not.toThrow();
  const result = parse();
  expect(result.success).toBe(false);
  expect(result.error?.issues).toEqual(expect.arrayContaining([expect.objectContaining({ path: ['criteria', 0, 'levels', 1] })]));
});
