import { expect, it } from 'vitest';
import { portfolioOnceVenueAnswers } from './home-portfolio';

// Catches: a person whose money is all at the venue shown a new account's $0 while the venue has yet to answer. Every state is valid, so types miss it, and a journey sees it only when the bank answers first.
it('never reads an empty bank as a new account before the venue has answered', () => {
  const empty = { status: 'empty' } as const;
  expect(portfolioOnceVenueAnswers({ mode: 'checking' }, empty)).toEqual({ status: 'loading' });
  expect(portfolioOnceVenueAnswers({ mode: 'checking', retrying: true }, empty)).toEqual({ status: 'loading' });
  expect(portfolioOnceVenueAnswers({ mode: 'off' }, empty)).toEqual(empty);
});
