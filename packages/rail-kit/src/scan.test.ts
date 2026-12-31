import { expect, it } from 'vitest';
import { checksum, readShop } from './scan.js';
function field(id: string, value: string) {
  return id + String(value.length).padStart(2, '0') + value;
}
function sign(data: string) {
  const raw = '000201' + data + '6304';
  return raw + checksum(raw);
}
function account(gui: string) {
  return field('00', gui) + field('01', 'shop');
}
const id = field('51', account('ID.CO.QRIS.WWW')) + '53033605802ID';
it('reads five merchant templates without assuming any can take a payment', () => {
  expect(checksum('123456789')).toBe('29B1');
  for (const [scheme, gui, country, iso, currency] of [
    ['QRIS', 'ID.CO.QRIS.WWW', 'ID', '360', 'IDR'],
    ['Pix', 'br.gov.bcb.pix', 'BR', '986', 'BRL'],
    ['PromptPay', 'A000000677010111', 'TH', '764', 'THB'],
    ['DuitNow', 'A0000006150001', 'MY', '458', 'MYR'],
    ['PayNow', 'SG.PAYNOW', 'SG', '702', 'SGD'],
  ] as const) {
    const payload = sign(field('26', account(gui)) + field('53', iso) + field('54', '45.00') + field('58', country) + field('59', 'Cafe'));
    expect(readShop(payload)).toEqual({ scheme, name: 'Cafe', currency, amount: '45.00', accepted: null });
  }
  expect(readShop(sign(field('26', account('ID.ACQUIRER.WWW')) + id))).toMatchObject({ scheme: 'QRIS', amount: null });
});
it('refuses corrupt, conflicting and ambiguous quotes', () => {
  expect(readShop(sign(id).replace('360', '361'))).toBeNull();
  for (const bad of [
    id + field('54', '3.001'),
    id + field('54', '0'),
    id + '5802ID',
    id + field('55', '01'),
    id.replace('360', '986'),
    id + '5910x',
    field('27', account('SG.PAYNOW')) + id,
  ])
    expect(readShop(sign(bad))).toBeNull();
});
it('shows a UPI intent without opening links or accepting repeated values', () => {
  const upi = 'upi://pay?pa=store@bank&pn=Test%20Shop&cu=INR&am=25.01';
  expect(readShop(upi)).toEqual({ scheme: 'UPI', name: 'Test Shop', currency: 'INR', amount: '25.01', accepted: null });
  for (const invalid of [
    upi + '&am=3',
    upi + '&pa=other@bank',
    upi.replace('INR', 'USD'),
    upi.replace('25.01', '1e4'),
    upi.replace('Test', '%E2%80%AE'),
    upi.replace('upi:', 'https:'),
  ])
    expect(readShop(invalid)).toBeNull();
});
