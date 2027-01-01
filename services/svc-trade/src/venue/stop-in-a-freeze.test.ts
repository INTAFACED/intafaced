import { expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent } from '@intafaced/venue-contracts';
import { AccountFreezeUnavailable, createIdentityFreezeRead } from '../quant/live-run/ports.js';
import type { SpotConditional } from './spot-conditional-store.js';
import { spotKeys } from './spot-keys.js';
import { isItsSale } from './stop-in-a-freeze.js';

const a = parseAmount;
const SET = new Date('2026-12-30T00:00:00.000Z');
const stop: SpotConditional = {
  id: '11111111-1111-4111-8111-111111111111',
  userId: '22222222-2222-4222-8222-222222222222',
  venueId: 'practice',
  owner: `0x${'aa'.repeat(20)}`,
  clientKey: 'one',
  kind: 'stop_limit',
  symbol: 'BTC-USDC',
  side: 'sell',
  quantity: a('2'),
  triggerPrice: a('90'),
  limitPrice: a('89'),
  takeProfitPrice: null,
  entryPrice: null,
  entryTif: null,
  closePrice: null,
  exitQuantity: null,
  expireAt: null,
  agentAddress: `0x${'bb'.repeat(20)}`,
  region: 'DE',
  status: 'firing',
  failure: null,
  cancelReason: null,
  firedAt: null,
  createdAt: SET,
  termsAt: SET,
};
const account = { venueId: 'practice', owner: stop.owner, subAccount: null };
const sale: PlaceUserOrderIntent = {
  kind: 'place_order',
  symbol: 'BTC-USDC',
  side: 'sell',
  type: 'limit',
  amount: a('2'),
  price: a('89'),
  timeInForce: 'GTC',
  reduceOnly: false,
  clientOrderKey: spotKeys.fire(stop),
  builderFee: null,
};

// Catches: a sale that a freeze lets through because of some stop, and that isn't the one it was set for.
it('knows the sale of a stop from every other order', () => {
  expect(isItsSale(stop, { account, intent: sale })).toBe(true);
  expect(isItsSale(stop, { account, intent: { ...sale, amount: a('1') } })).toBe(true);
  for (const other of [
    { account: { ...account, owner: `0x${'cc'.repeat(20)}` } },
    { account: { ...account, subAccount: 'second' } },
    { account: { ...account, venueId: 'elsewhere' } },
    { intent: { ...sale, symbol: 'ETH-USDC' } },
    { intent: { ...sale, side: 'buy' as const } },
    { intent: { ...sale, amount: a('2.000000000000000001') } },
    { intent: { ...sale, price: a('88') } },
    { intent: { ...sale, type: 'market' as const } },
    { intent: { ...sale, clientOrderKey: spotKeys.fire({ ...stop, clientKey: 'two' }) } },
    { intent: { ...sale, trigger: { price: a('80'), source: 'last' as const, role: 'stop_loss' as const } } },
    { intent: { kind: 'cancel_order' as const, symbol: 'BTC-USDC', clientOrderKey: spotKeys.fire(stop) } },
  ])
    expect(isItsSale(stop, { account, intent: sale, ...other })).toBe(false);
  expect(isItsSale({ ...stop, status: 'armed' }, { account, intent: sale })).toBe(false);
});

// Catches: what is left of a stop that a thin book sold only in part turned away in a frozen account, or another key passed off as its sale.
it('knows a later sale of the same stop, at the market and at its limit', () => {
  const atMarket = { ...stop, kind: 'stop_market' as const, limitPrice: null };
  const rest = { ...sale, type: 'market' as const, timeInForce: 'IOC' as const, clientOrderKey: spotKeys.sale(atMarket, 2) };
  expect(isItsSale(atMarket, { account, intent: rest })).toBe(true);
  const again = { ...sale, clientOrderKey: spotKeys.sale(stop, 2) };
  expect(isItsSale(stop, { account, intent: again })).toBe(true);
  expect(isItsSale(stop, { account, intent: { ...again, price: a('88') } })).toBe(false);
  for (const end of [':try:', ':try:1', ':try:02', ':try:2x', ':try:2:try:3', ':again'])
    expect(isItsSale(atMarket, { account, intent: { ...rest, clientOrderKey: spotKeys.fire(atMarket) + end } })).toBe(false);
});

// Catches: a freeze without its moment, or no answer at all, taken for an open account.
it('takes only a clear answer about a freeze', async () => {
  const at = '2026-12-31T10:00:00.000Z';
  const since = (body: object, status = 200) =>
    createIdentityFreezeRead('http://identity.test', 'TEST-internal-secret-of-32-characters', undefined, async () =>
      Response.json({ userId: stop.userId, ...body }, { status }),
    ).since(stop.userId);
  expect(await since({ frozen: true, since: at })).toEqual(new Date(at));
  expect(await since({ frozen: false, since: null })).toBeNull();
  await expect(since({ frozen: true, since: null })).rejects.toThrow(AccountFreezeUnavailable);
  await expect(since({ frozen: true, since: at }, 503)).rejects.toThrow(AccountFreezeUnavailable);
});
