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
it('checks mixed-case addresses, handles and bill codes before opening a review', () => {
  for (const input of ['0x' + '0'.repeat(36) + 'dead', '0x' + 'a'.repeat(39) + 'B', '@Ma\u0443a', '0002011234'])
    expect(identify(input, origin)).toMatchObject({ kind: 'unknown', value: '', why: expect.stringMatching(/\S+/) });
  const id = 'aaaaaaaa-aaaa-4111-8111-111111111111';
  expect(identify(origin + '/my/pay/bill/' + id.toUpperCase(), origin)).toEqual({ kind: 'bill', value: id });
  expect(identify('upi://pay?pa=test@bank&am=4.20', origin).shop).toMatchObject({ recipient: 'test@bank' });
});
