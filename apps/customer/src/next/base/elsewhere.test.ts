import { expect, it } from 'vitest';
import { elsewhereSays, walletName } from './elsewhere.ts';

// Catches: a total with no word that a part of it lies in a wallet that isn’t open, or one that couldn't be read told as empty. Until 2 January 2027 these
// said "isn’t counted here": now they are in the total, whichever wallet is open.
it('names what of the total lies in a wallet that isn’t open, and what couldn’t be read of it', () => {
  const says = (wallet: string | null, trading: string | null, more: object = {}) =>
    elsewhereSays({ address: '0x1234567890abcdef', ours: true, wallet, trading, ...more }, (amount) => `$${amount}`);
  const brought = { ours: false };
  expect(says('50', '10000')).toBe('$50 of the total is in your INTAFACED wallet and $10000 in its trading account');
  expect(says('50', '0')).toBe('$50 of the total is in your INTAFACED wallet');
  expect(says('0', '10000', brought)).toBe('$10000 of the total is in the trading account of your wallet 0x1234…cdef');
  expect(says('50', null)).toBe(
    '$50 of the total is in your INTAFACED wallet. The trading account of your INTAFACED wallet couldn’t be read and isn’t counted here',
  );
  expect(says(null, '10000')).toBe(
    '$10000 of the total is in the trading account of your INTAFACED wallet. Your INTAFACED wallet couldn’t be read, so only its trading account is counted here',
  );
  expect(says(null, null)).toBe('Your INTAFACED wallet couldn’t be read and isn’t counted here');
  expect(says('0', null)).toBe('The trading account of your INTAFACED wallet couldn’t be read and isn’t counted here');
  expect(says('0', '0', { onItsWay: '499' })).toBe(
    '$499 of the total is on its way between your INTAFACED wallet and another place of yours',
  );
  expect(says(null, null, { copy: true })).toBe('Your INTAFACED wallet trades with a copied account, so nothing of it is counted here');
  expect(walletName({ address: '0x1234567890abcdef', ours: false })).toBe('Wallet 0x1234…cdef');
});
