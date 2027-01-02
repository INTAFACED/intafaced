import { describe, expect, it } from 'vitest';
import { signedBorrow, signedClose, signedCloseBeside, signedPayBack, signedTakeBack } from './signed-close.js';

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

describe('a close on an account of theirs beside the main one (project-state decision PR #6230)', () => {
  const at = (over: object = {}, order: Readonly<Record<string, unknown>> = {}) => ({
    ...typed,
    message: { ...message, subAccount: OTHER, payload: JSON.stringify({ ...payload, ...order }), ...over },
  });
  it('is read with the account it is for, and only by who asks for that', () => {
    expect(signedCloseBeside(at(), ME)).toEqual({ ...payload, venue: 'practice', subAccount: OTHER });
    expect(signedClose(at(), ME)).toBeNull();
    expect(signedCloseBeside(typed, ME)).toBeNull();
  });
  // Catches: a wallet that signs, in an account that is frozen, an order that opens, a move of money or the end of a stop, because it names an account beside.
  it.each([
    ['one that may open', at({}, { reduceOnly: false })],
    ['one that rests', at({}, { timeInForce: 'GTC' })],
    ['one that waits for a price', at({}, { trigger: { price: '60000', source: 'mark', role: 'stop_loss' } })],
    ['one without an end', at({}, { expiresAfter: undefined })],
    ['a word more', at({}, { destination: OTHER })],
    ['money moved out of it', at({ kind: 'sub_account_transfer' }, { kind: 'sub_account_transfer' })],
    ['money moved under the name of an order', at({}, { kind: 'sub_account_transfer' })],
    [
      'an order taken back',
      at({
        kind: 'cancel_orders',
        payload: JSON.stringify({
          kind: 'cancel_orders',
          orders: [{ symbol: 'BTC-PERP', venueClientOrderId: '12345' }],
          expiresAfter: '1798700000000',
        }),
      }),
    ],
    ['another person’s account', at({ owner: OTHER })],
    ['another signer', at({ signer: OTHER })],
    ['a trading key', at({ signerRole: 'agent' })],
    ['what is no account', at({ subAccount: 'main' })],
    ['a field more', at({ to: OTHER })],
    ['a site with a contract', { ...at(), domain: { ...typed.domain, verifyingContract: OTHER } }],
  ])('%s isn’t', (_, one) => {
    expect([signedCloseBeside(one, ME), signedClose(one, ME), signedTakeBack(one, ME), signedPayBack(one, ME)]).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });
});

describe('waiting orders taken back', () => {
  const orders = [
    { symbol: 'BTC-PERP', venueClientOrderId: `0x${'1'.repeat(32)}` },
    { symbol: 'ETH-PERP', venueClientOrderId: '12345' },
  ];
  const back = { kind: 'cancel_orders', orders, expiresAfter: '1798700000000' };
  const asks = (over: Readonly<Record<string, unknown>> = {}, more: object = {}) => ({
    ...typed,
    message: { ...message, kind: 'cancel_orders', payload: JSON.stringify({ ...back, ...over }), ...more },
  });
  it('is read, and is never a close, nor a close one of them', () => {
    expect(signedTakeBack(asks(), ME)).toEqual({ ...back, venue: 'practice' });
    expect(signedClose(asks(), ME)).toBeNull();
    expect(signedTakeBack(typed, ME)).toBeNull();
  });
  // Catches: an order that hides under the name of a cancel, or a cancel that lasts for ever.
  it.each([
    ['an order under its name', asks({ kind: 'place_order' })],
    ['an order beside it', asks({ order: payload })],
    ['a word more on one of them', asks({ orders: [{ ...orders[0], price: '1' }] })],
    ['none', asks({ orders: [] })],
    ['one without an end', asks({ expiresAfter: undefined })],
    ['another name outside than inside', asks({}, { kind: 'place_order' })],
    ['a trading key', asks({}, { signerRole: 'agent' })],
    ['another person', asks({}, { owner: OTHER })],
  ])('%s isn’t', (_, one) => {
    expect([signedTakeBack(one, ME), signedClose(one, ME)]).toEqual([null, null]);
  });
});

describe('a loan paid back', () => {
  const back = { kind: 'repay', asset: 'USDC', amount: '50.5', moveKey: 'loan:1', changes: 2, expiresAfter: '1798700000000' };
  const asks = (over: Readonly<Record<string, unknown>> = {}, more: object = {}) => ({
    ...typed,
    message: { ...message, kind: 'repay', payload: JSON.stringify({ ...back, ...over }), ...more },
  });
  it('is read with where and when it was signed, and is neither of the others', () => {
    expect(signedPayBack(asks(), ME)).toEqual({ ...back, venue: 'practice', chainId: 421_614, nonce: message.nonce });
    expect(signedPayBack(asks({ changes: 3 }), ME)).toMatchObject({ changes: 3 });
    expect([signedClose(asks(), ME), signedTakeBack(asks(), ME), signedPayBack(typed, ME)]).toEqual([null, null, null]);
  });
  // Catches: a new loan or a payment under the name of a pay-back, or one that can be kept for later.
  it.each([
    ['a new loan', asks({ kind: 'borrow' }, { kind: 'borrow' })],
    ['an address in it', asks({ destination: OTHER })],
    ['another coin', asks({ asset: 'BTC' })],
    ['nothing', asks({ amount: '0' })],
    ['a count that isn’t any', asks({ changes: '3' })],
    ['one for whatever is owed by then', asks({ changes: undefined })],
    ['one without an end', asks({ expiresAfter: undefined })],
    ['a trading key', asks({}, { signerRole: 'agent' })],
    ['another person', asks({}, { owner: OTHER })],
  ])('%s isn’t', (_, one) => {
    expect(signedPayBack(one, ME)).toBeNull();
  });
});

describe('a loan on a coin they keep', () => {
  const lent = {
    kind: 'borrow',
    asset: 'USDC',
    amount: '200',
    behind: { asset: 'BTC', amount: '0.0171' },
    moveKey: 'loan:1',
    changes: 0,
    expiresAfter: '1798700000000',
  };
  const asks = (over: Readonly<Record<string, unknown>> = {}, more: object = {}, form: object = {}) => ({
    ...typed,
    ...form,
    message: { ...message, kind: 'borrow', payload: JSON.stringify({ ...lent, ...over }), ...more },
  });
  it('is read for the page, and is none of what a frozen account may sign', () => {
    expect(signedBorrow(asks(), ME)).toEqual({ ...lent, venue: 'practice' });
    expect([signedClose(asks(), ME), signedTakeBack(asks(), ME), signedPayBack(asks(), ME)]).toEqual([null, null, null]);
  });
  // Catches: a real transfer that carries the words of a loan beside its own, or a loan with something in it that nobody read.
  it.each([
    [
      'a transfer of real dollars',
      asks(
        {},
        { from: ME, to: OTHER, value: '1000000000000' },
        {
          domain: { name: 'USD Coin', version: '2', chainId: 8453, verifyingContract: OTHER },
          primaryType: 'TransferWithAuthorization',
        },
      ),
    ],
    ['one word more', asks({}, { to: OTHER })],
    ['a contract behind it', asks({}, {}, { domain: { ...typed.domain, verifyingContract: OTHER } })],
    ['a second form', asks({}, {}, { types: { ...typed.types, Other: [{ name: 'to', type: 'address' }] } })],
    ['another name for the form', asks({}, {}, { primaryType: 'Other' })],
    ['a trading key', asks({}, { signerRole: 'agent' })],
    ['another person', asks({}, { signer: OTHER })],
    ['no number of its own', asks({}, { nonce: 'soon' })],
    ['an address in it', asks({ destination: OTHER })],
    ['one that says nothing of what stands behind it', asks({ behind: { asset: 'BTC' } })],
    ['one without an end', asks({ expiresAfter: undefined })],
  ])('%s isn’t', (_, one) => {
    expect(signedBorrow(one, ME)).toBeNull();
  });
});
