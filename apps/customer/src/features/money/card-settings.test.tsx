import { describe, expect, it } from 'vitest';

import { cardDepthCopy } from './card-depth-copy';
import { orderSpec } from './CardPanels';
import { sendReviewed, wire } from './write-flow';
import { cardSchema } from './contracts';

const copy = cardDepthCopy.forLocale('en');
const id = '7d0a2cd4-6a46-4f6b-9d8f-0d5f27ec7b11';
const requestId = '0c1f0a52-5c7f-4c1c-8e7b-6f2d3b9a1e44';
const card = {
  ...cardSchema.parse({
    id,
    assetId: 'USDT',
    settlementAssetId: 'USDT',
    issuer: 'issuer-x',
    simulated: false,
    panTail: '4242',
    status: 'active',
    cashbackBps: 0,
    perAuthorizationLimit: '250.5',
    dailyLimit: '1000',
    monthlyLimit: null,
    cashLimit: '200',
    online: true,
    contactless: false,
    atm: true,
    abroad: false,
    cardType: 'virtual',
    shippingAddress: null,
  }),
  usesAllowed: null,
  designId: null,
  deliverySpeed: null,
  replacesCardId: null,
  replacedByCardId: null,
};
describe('ordering a physical card', () => {
  const assets = [{ assetId: 'USDT', available: '500' }];
  const address = { name: 'Ada Lovelace', line1: '1 High St', line2: '', city: 'London', region: '', postalCode: 'N1 9GU', country: 'gb' };
  const physical = orderSpec(copy, assets, 'physical', address);
  const virtual = orderSpec(copy, assets, 'virtual', address);
  it('sends the address only for a physical card, with the request id as the card id', () => {
    const values = { assetId: 'USDT', perAuthorizationLimit: '100' };
    expect(physical.input(values, requestId)).toEqual({
      cardId: requestId,
      assetId: 'USDT',
      perAuthorizationLimit: '100',
      cardType: 'physical',
      shippingAddress: { name: 'Ada Lovelace', line1: '1 High St', city: 'London', postalCode: 'N1 9GU', country: 'GB' },
    });
    expect(virtual.input(values, requestId)).toEqual({ cardId: requestId, assetId: 'USDT', perAuthorizationLimit: '100' });
    expect(physical.input(values, requestId)).toEqual(physical.input(values, requestId));
  });
  it('confirms the card that came back, and not one for a different address', async () => {
    const values = { assetId: 'USDT', perAuthorizationLimit: '100' };
    const issued = {
      ...card,
      id: requestId,
      perAuthorizationLimit: '100',
      cardType: 'physical',
      shippingAddress: {
        name: 'Ada Lovelace',
        line1: '1 High St',
        line2: null,
        city: 'London',
        region: null,
        postalCode: 'N1 9GU',
        country: 'GB',
      },
    };
    expect((await sendReviewed(physical, values, requestId, async () => wire(issued))).outcome.ok).toBe(true);
    const elsewhere = { ...issued, shippingAddress: { ...issued.shippingAddress, line1: '9 Low Rd' } };
    expect((await sendReviewed(physical, values, requestId, async () => wire(elsewhere))).outcome).toMatchObject({
      ok: false,
      reason: 'uncertain',
    });
  });
});
