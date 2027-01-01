import { expect, it } from 'vitest';
import { closedByIdeas, closedParts, noneEnded } from './ended.ts';

// Catches: "No trade has ended yet" beside "Trades closed −$217,270.01", for parts that were closed of trades that are still open (seen on the beta).
it('says that no closed trades in full where parts of open ones were closed', () => {
  expect(noneEnded({ parts: closedParts({ closed: '-217270.01' }), untold: false, when: 'yet' })).toBe('No trade has ended in full yet');
  expect(noneEnded({ parts: closedParts({ closed: '0' }), untold: false, when: 'yet' })).toBe('No trade has ended yet');
  expect(noneEnded({ parts: true, untold: false, when: 'in these weeks' })).toBe('No trade ended in full in these weeks');
  expect(noneEnded({ parts: false, untold: false, when: 'that day' })).toBe('No trade ended that day');
});
it('takes coins that were sold for no part of a trade', () => {
  expect(closedParts({ closed: '12.50', sold: '12.5' })).toBe(false);
  expect(closedParts({ closed: '-3', sold: '12.5' })).toBe(true);
});
it('never says that none ended where the exchange no longer lists them all', () => {
  expect(noneEnded({ parts: true, untold: true, when: 'yet' })).toBe('The exchange no longer lists every trade in full');
});
// Catches: "No trade has ended in full yet" beside what a copy had closed, on an account without a trade of its own (#22497).
it('says whose trades were closed where ideas or copies closed them', () => {
  const copied = { closed: '-24.39', ideas: '-24.39' };
  expect(closedByIdeas([{}, copied])).toBe(true);
  expect(noneEnded({ parts: closedParts(copied), untold: false, ideas: true, when: 'yet' })).toBe('Closed by your ideas and copies');
  const both = { closed: '-20', ideas: '-24.39' };
  expect(noneEnded({ parts: closedParts(both), untold: false, ideas: true, when: 'yet' })).toBe(
    'No trade of your own has ended in full yet',
  );
});
