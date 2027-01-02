/**
 * What a partner reads and says yes to before it pays the first shop for anybody. Each sentence stands only here: the exam asks every partner for it
 * (`exam/questions.mjs`), and a partner that hasn't said yes doesn't pass. The time is `waits` in `packages/money-contract/src/ways.ts`.
 */
export const TERMS = {
  aDay: 'The guest’s dollars wait at least 24 hours for your signed word that you have paid. If it isn’t on the network when their time is over, they go back to the guest, and what you paid is your loss. That is so for every reason, also when the network stood still. Whatever you didn’t pay you sign as not paid, at once.',
  /** The exam sees only when it signs (`The same refund of a guest’s dollars is asked for under a second number`). It has no network, so not whether it looked. */
  newNumber:
    'Before you sign the same refund under a new number, you look at the dollars’ own contract yourself. A final block there must show that the time of the first one is over and that it was not paid out. Until you have seen that, you sign only the first one again. If you can’t look, you don’t sign a new one.',
};
