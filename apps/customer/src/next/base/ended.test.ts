import { expect, it } from 'vitest';
import { closedParts, noneEnded } from './ended.ts';

// Catches: "No trade has ended yet" beside "Trades closed −$217,270.01", for parts that were closed of trades that are still open (seen on the beta).
it('says that no trade ended in full where parts of open ones were closed', () => {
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
