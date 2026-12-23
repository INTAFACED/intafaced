/**
 * LOCAL TEST identity level for derivatives on the local test stack: `local-test-gates.mjs futures` publishes it
 * (two-person approval). Its tier gates every futures open; its question is no longer asked. Not an owner value.
 */

export const TEST_ELIGIBILITY_RULES = Object.freeze({
  questions: [
    {
      id: 'test-liquidation',
      prompt: 'TEST question: what can happen when an isolated position falls below its maintenance margin?',
      options: [
        { id: 'a', text: 'It is liquidated and can lose all of its margin' },
        { id: 'b', text: 'Nothing, margin is guaranteed' },
      ],
      correctOptionId: 'a',
    },
  ],
  passMark: 1,
  minKycTier: 'full',
});
