import { expect, it } from 'vitest';
import { said } from './said.js';

const CODES = /asset=|\b[a-z]+[A-Z]\w*|nonce|builder|0x/;

// Catches: a person who reads "Order must have minimum value of $10. asset=1" and doesn't know what to do.
it.each([
  ['Order must have minimum value of $10. asset=1', /from \$10 on.*larger amount/],
  ['Insufficient margin to place order. asset=1', /smaller amount/],
  ['Order could not immediately match against any resting orders. asset=1', /try again/i],
  ['iocCancelRejected', /try again/i],
  ['User or API Wallet 0x1111111111111111111111111111111111111111 does not exist.', /new key/],
  ['Builder fee has not been approved. asset=1', /Sign the fee approval/],
  ['Invalid nonce: duplicate nonce 1798000000000', /Try again/],
  ['Hyperliquid has a different order under this id: buy 1 BTC at 50000.', /your trades/],
  ['tickRejected', /try again/],
  ['Something new happened. asset=7 code=x12', /“Something new happened\.”/],
])('%s', (text, words) => {
  expect(said(text)).toMatch(words);
  expect(said(text)).not.toMatch(CODES);
});

it('nothing said is nothing shown', () => expect(said(null)).toBeNull());
