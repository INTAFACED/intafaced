import { expect, it } from 'vitest';
import { elsewhereSays } from './elsewhere.ts';

// Catches: a wallet of theirs that isn't open left out of the total without a word, or one that couldn't be read told as empty.
it('names what lies in a wallet that isn’t open, and what couldn’t be read of it', () => {
  const says = (wallet: string | null, trading: string | null, ours = true) =>
    elsewhereSays({ address: '0x1234567890abcdef', ours, wallet, trading }, (amount) => `$${amount}`);
  expect(says('50', '10000')).toBe('$50 in your INTAFACED wallet and $10000 in its trading account aren’t counted here');
  expect(says('50', '0')).toBe('$50 in your INTAFACED wallet isn’t counted here');
  expect(says('0', '10000', false)).toBe('$10000 in the trading account of your wallet 0x1234…cdef isn’t counted here');
  expect(says('50', null)).toBe('$50 in your INTAFACED wallet isn’t counted here, and its trading account couldn’t be read');
  expect(says(null, '10000')).toBe(
    '$10000 in the trading account of your INTAFACED wallet isn’t counted here, and the wallet couldn’t be read',
  );
  expect(says(null, null)).toBe('Your INTAFACED wallet couldn’t be read and isn’t counted here');
  expect(says(null, '0')).toBe('Your INTAFACED wallet couldn’t be read and isn’t counted here');
  expect(says('0', null)).toBe('The trading account of your INTAFACED wallet couldn’t be read and isn’t counted here');
});
