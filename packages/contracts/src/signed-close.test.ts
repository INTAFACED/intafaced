import { describe, expect, it } from 'vitest';
import { signedClose } from './signed-close.js';

const ME = `0x${'aB'.repeat(20)}`;
const OTHER = `0x${'cd'.repeat(20)}`;
const field = (names: string) => names.split(',').map((name) => ({ name, type: 'string' }));
const payload = {
  kind: 'place_order',
  symbol: 'BTC-PERP',
  side: 'sell',
  type: 'market',
  amount: '0.25',
  price: '61000.5',
  timeInForce: 'IOC',
  reduceOnly: true,
  clientOrderKey: 'close:1',
  builderFee: null,
  expiresAfter: '1798700000000',
};
const message = {
  venue: 'practice',
  owner: ME.toLowerCase(),
  subAccount: '',
  signer: ME.toLowerCase(),
  signerRole: 'owner',
  kind: 'place_order',
  payload: JSON.stringify(payload),
  nonce: '1798699700000',
};
const typed = {
  domain: { name: 'INTAFACED Practice', version: '1', chainId: 421_614 },
  types: { Action: field('venue,owner,subAccount,signer,signerRole,kind,payload,nonce') },
  primaryType: 'Action',
  message,
};
const says = (over: Readonly<Record<string, unknown>>) => ({
  ...typed,
  message: { ...message, payload: JSON.stringify({ ...payload, ...over }) },
});
const without = (name: keyof typeof payload) => {
  const { [name]: _, ...rest } = payload;
  return { ...typed, message: { ...message, payload: JSON.stringify(rest) } };
};

it('reads one order that only closes, at once and within minutes', () => {
  expect(signedClose(typed, ME)).toEqual({ ...payload, venue: 'practice' });
  const fee = { builder: OTHER, feeBps: '1' };
  expect(signedClose(says({ builderFee: fee }), ME)).toMatchObject({ builderFee: fee });
});

// Catches: a wallet that signs, in an account that is frozen, anything that could open a trade, wait for a price, or belong to somebody else.
describe('nothing else is one', () => {
  it.each([
    ['one that may open', says({ reduceOnly: false })],
    ['one that doesn’t say that it only closes', without('reduceOnly')],
    ['one that rests', says({ timeInForce: 'GTC' })],
    ['one without an end', without('expiresAfter')],
    ['one that waits for a price', says({ trigger: { price: '60000', source: 'mark', role: 'stop_loss' } })],
    ['one that belongs to another order', says({ parentClientOrderKey: 'order:1' })],
    ['one with a word nobody knows', says({ leverageBps: 100_000 })],
    ['another action', says({ kind: 'withdraw' })],
    ['no amount', says({ amount: '0' })],
    ['less than nothing', says({ amount: '-1' })],
    ['an amount as a number', says({ amount: 0.25 })],
    ['several orders', { ...typed, message: { ...message, kind: 'place_orders' } }],
    ['another person’s account', { ...typed, message: { ...message, owner: OTHER } }],
    ['another signer', { ...typed, message: { ...message, signer: OTHER } }],
    ['a trading key', { ...typed, message: { ...message, signerRole: 'agent' } }],
    ['an account beside it', { ...typed, message: { ...message, subAccount: OTHER } }],
    ['a field more in what is signed', { ...typed, message: { ...message, to: OTHER } }],
    ['another site', { ...typed, domain: { ...typed.domain, name: 'HyperliquidSignTransaction' } }],
    ['a site with a contract', { ...typed, domain: { ...typed.domain, verifyingContract: OTHER } }],
    ['no site', { ...typed, domain: undefined }],
    ['another form', { ...typed, primaryType: 'Permit' }],
    ['a field missing in its form', { ...typed, types: { Action: field('venue,owner') } }],
    ['a form more', { ...typed, types: { ...typed.types, Permit: field('owner,spender') } }],
    ['what isn’t readable', { ...typed, message: { ...message, payload: '{' } }],
  ])('%s', (_, one) => {
    expect(signedClose(one, ME)).toBeNull();
  });
  it('nor for another wallet', () => {
    expect(signedClose(typed, OTHER)).toBeNull();
  });
});
