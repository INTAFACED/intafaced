import { scannedWith } from '../../../get-paid/whose.ts';
import { it, expect } from 'vitest';
import { identify } from './identify.ts';
const origin = 'https://example.test';
it('only recognises unmodified bill links for this app, never passing links or fragments on as names', () => {
  const bill = '/my/pay/bill/11111111-1111-4111-8111-111111111111';
  expect(identify(origin + bill, origin).kind).toBe('bill');
  for (const bad of [
    'https://other.test' + bill,
    origin + bill + '#extra',
    origin + bill + '?next',
    origin + '/money#claim',
    '0x12',
    '0x' + '0'.repeat(40),
    '@Al\u202eice',
    'Pay\nMe',
    '0002011234',
  ])
    expect(identify(bad, origin)).toEqual({ kind: 'unknown', value: '', why: expect.any(String) });
  expect(identify('@Maya', origin).kind).toBe('person');
  expect(identify('0x' + 'a'.repeat(40), origin).kind).toBe('address');
  expect(identify('upi://pay?pa=test@bank&am=4.20', origin)).toMatchObject({
    kind: 'shop',
    value: '',
    shop: {
      accepted: null,
      amount: '4.20',
      ways: [
        { way: 'qr', totalMinor: null },
        { way: 'card', totalMinor: null },
      ],
    },
  });
});
it('says why a shop’s code isn’t shown, and never takes it for a name', () => {
  const online = '00020126460014br.gov.bcb.pix2524pix.example.com/qr/v2/1753039865802BR63043E10';
  const why = (text: string) => identify(text, origin).why;
  expect(why(online)).toMatch(/keeps its price online/);
  expect(why(online.slice(0, -6))).toMatch(/damaged/);
  expect(why('upi://pay?pa=a@bank&PA=b@bank')).toMatch(/can’t read this code for certain/);
  expect(why('upi://pay?pa=a@bank&cu=USD')).toMatch(/currency and country/);
});
it('checks mixed-case addresses, handles and bill codes before opening a review', () => {
  for (const input of ['0x' + '0'.repeat(36) + 'dead', '0x' + 'a'.repeat(39) + 'B', '@Ma\u0443a', '0002011234'])
    expect(identify(input, origin)).toMatchObject({ kind: 'unknown', value: '', why: expect.stringMatching(/\S+/) });
  const id = 'aaaaaaaa-aaaa-4111-8111-111111111111';
  expect(identify(origin + '/my/pay/bill/' + id.toUpperCase(), origin)).toEqual({ kind: 'bill', value: id });
  expect(identify('upi://pay?pa=test@bank&am=4.20', origin).shop).toMatchObject({ recipient: 'test@bank' });
});

it('reads the same checkout on either phone without following a link', () => {
  const code = 'QF4X-dM8_k53Z5';
  const link = origin + '/pay/' + code;
  expect(identify(link, origin)).toEqual({ kind: 'checkout', value: code });
  expect(scannedWith(code)).toBe('');
  const to = `#to=0x${'ab'.repeat(20)}`;
  expect(identify(link + to, origin)).toEqual({ kind: 'checkout', value: code });
  expect(scannedWith(code)).toBe(to);
  for (const invalid of [
    link + '?total=45',
    link + '#someone',
    link + '#to=0x12',
    link + '/',
    link.replace(origin, 'https://elsewhere.test'),
    link.replace(code, 'short'),
    link.replace('-', '%2D'),
  ]) {
    expect(identify(invalid, origin).kind).toBe('unknown');
  }
  expect(identify('upi://pay?pa=test@bank&pn=Cafe&am=4.20', origin)).toMatchObject({
    kind: 'shop',
    shop: { name: 'Cafe', recipient: 'test@bank', currency: 'INR', amount: '4.20', accepted: null },
  });
});
