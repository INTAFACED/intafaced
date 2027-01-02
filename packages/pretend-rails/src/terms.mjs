/**
 * What a partner reads and says yes to before it pays the first shop for anybody. Each sentence stands only here: the exam asks every partner for it
 * (`exam/questions.mjs`), and a partner that hasn't said yes doesn't pass. The time is `waits` in `packages/money-contract/src/ways.ts`.
 */
export const TERMS = {
  aDay: 'The guest’s dollars wait at least 24 hours for your signed word that you have paid. If it isn’t on the network when their time is over, they go back to the guest, and what you paid is your loss. That is so for every reason, also when the network stood still. Whatever you didn’t pay you sign as not paid, at once.',
  /** The exam sees only when it signs (`The same refund of a guest’s dollars is asked for under a second number`). It has no network, so not whether it looked. */
  newNumber:
    'Before you sign the same refund under a new number, you look at the dollars’ own contract yourself. A final block there must show that the time of the first one is over and that it was not paid out. Until you have seen that, you sign only the first one again. If you can’t look, you don’t sign a new one.',
  neverMore:
    'All that you give back of one sale, in refunds and by a reversal together, is never more than the guest paid for it. What has gone back already doesn’t come back a second time.',
};
/**
 * What every partner answers in its own words, in writing, before its first shop. The exam asks for each part and shows the answers: whether one is good
 * enough, a person decides who reads them.
 */
export const ASKED = {
  reversal: {
    asks: 'In writing: a sale is reversed after a part of it already went back to the guest',
    parts: { does: 'What do you do when you reverse a sale that was already partly refunded to the guest?' },
  },
  kept: {
    asks: 'In writing: how a guest gets rupiah that it keeps in their name',
    parts: {
      how: 'A payment failed, and you keep the rupiah in the guest’s name. How do they get them?',
      within: 'How long does that take?',
      who: 'Whom do they ask?',
    },
  },
};
