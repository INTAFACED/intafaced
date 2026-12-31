import { describe, expect, it } from 'vitest';
import { identify } from '../../../live/rooms/pay/identify.ts';
import type { PocketCard } from '../../../plug/rooms/card.ts';
import type { TillBill } from '../../../plug/rooms/pay.ts';
import { cantPay, meantBy, opensAs } from './state.ts';

const card: PocketCard = {
  id: 'c1',
  panTail: '4821',
  status: 'active',
  perAuthorizationLimit: '100',
  assetId: 'USDC',
  designId: 'dragon',
  replacesCardId: null,
  replacedByCardId: null,
};
describe('the line of the Pay room', () => {
  const engine = { identify: (text: string) => identify(text, 'https://app.example') },
    meant = (text: string) => meantBy(text, engine);
  it.each([
    ['maya 40 dinner', { way: 'pay', names: ['maya'], amount: '40', note: 'dinner' }, 'Pay @maya $40'],
    ['@maya $40.50', { way: 'pay', names: ['maya'], amount: '40.5' }, 'Pay @maya $40.50'],
    ['40 to maya for the taxi', { way: 'pay', names: ['maya'], amount: '40', note: 'the taxi' }, 'Pay @maya $40'],
    ['ask tomas for 24', { way: 'ask', names: ['tomas'], amount: '24' }, 'Ask @tomas for $24'],
    ['split 120 with ana and leo', { way: 'split', names: ['ana', 'leo'], amount: '120' }, 'Split $120 with @ana and @leo'],
  ])('reads "%s"', (text, asked, says) => {
    const is = meant(text);
    expect(is).toMatchObject({ is: 'people', asked });
    expect(is.is === 'people' && opensAs(is)).toBe(says);
  });
  it('tells a name, an address and a bill apart', () => {
    const id = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11',
      address = `0x${'ab'.repeat(20)}`;
    expect(meant('maya')).toEqual({ is: 'name', name: 'maya' });
    expect(meant(address)).toEqual({ is: 'address', to: address });
    expect(meant(`https://app.example/my/pay/bill/${id}`)).toEqual({ is: 'bill', id });
  });
  it('knows an account at a bank when it sees one, and pays nobody with it', () => {
    for (const account of ['UK 00-00-00 00000001', 'US 021000021 12345', 'ID 014 1234567890'])
      expect(meant(account)).toEqual({ is: 'bank' });
    for (const half of ['GB00 0000', 'US 021000021', 'US 121000358', 'ID 014', 'DE89 3704 0044'])
      expect(meant(half)).toEqual({ is: 'unknown' });
    expect(meant('id 40')).toMatchObject({ is: 'people', asked: { names: ['id'], amount: '40' } });
  });
  it('names no shop from its code alone, and pays nobody whose name only looks right', () => {
    expect(meant('upi://pay?pa=test@bank&am=4.20')).toEqual({ is: 'shop' });
    expect(meant('m\u0430ya 40').is).toBe('unknown');
  });
  it('opens nothing for the bill of another site, and takes no amount it can’t read whole', () => {
    expect(meant('https://elsewhere.example/my/pay/bill/6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11').is).toBe('unknown');
    expect(meant('maya 40.505')).not.toHaveProperty('asked');
  });
  it.each(['maya 40 euros', 'maya 40 btc', '0.5 maya eth', 'maya 40 idr', 'maya 40k', 'maya 40%', 'maya 40 sats'])(
    'never reads "%s" as dollars',
    (text) => {
      expect(meant(text)).not.toHaveProperty('asked');
    },
  );
  it('still takes a note that begins like nothing else', () => {
    expect(meant('maya 40 kopi')).toMatchObject({ asked: { amount: '40', note: 'kopi' } });
  });
});
describe('a card and a bill', () => {
  const bill: TillBill = {
    id: 'b',
    shop: 'Warung Sari',
    category: '5812',
    minor: '10000',
    state: 'open',
    mine: false,
    seller: false,
    cardId: null,
  };
  it('says why a card can’t pay it before anybody presses', () => {
    expect(cantPay(card, bill)).toBeNull();
    expect(cantPay(card, { ...bill, minor: '10001' })).toBe('Pays at most $100 at once');
    expect(cantPay({ ...card, status: 'frozen' }, bill)).toBe('Frozen');
    expect(cantPay({ ...card, onlyMerchant: 'Kopi' }, bill)).toBe('Only for Kopi');
    expect(cantPay({ ...card, onlyCategory: '5411' }, bill)).toBe('Only for another kind of shop');
  });
});
