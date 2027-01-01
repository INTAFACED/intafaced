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
    expect(readShop(payload)).toEqual({ scheme, recipient: 'shop', name: 'Cafe', currency, amount: '45.00', accepted: null });
  }
  expect(readShop(sign(field('26', account('ID.ACQUIRER.WWW')) + id))).toMatchObject({ scheme: 'QRIS', amount: null });
});
it('reads a bill that an Indonesian till made, and refuses one without its price', () => {
  const shop = field('51', field('00', 'ID.CO.QRIS.WWW') + field('02', 'ID0000000000001') + field('03', 'UMI')) + '53033605802ID5904Cafe';
  const bill = field('62', field('01', 'T1'));
  expect(readShop(sign(field('01', '12') + shop + field('54', '45000') + bill))).toMatchObject({
    scheme: 'QRIS',
    name: 'Cafe',
    recipient: 'ID0000000000001 / UMI',
    amount: '45000',
  });
  expect(readShop(sign(field('01', '12') + shop + bill))).toBeNull();
  expect(readShop(sign(field('01', '13') + shop))).toBeNull();
  const pix = field('26', account('br.gov.bcb.pix')) + '53039865802BR' + field('54', '5');
  expect(readShop(sign(pix))).not.toBeNull();
  for (const extra of [field('01', '12'), bill]) expect(readShop(sign(pix + extra))).toBeNull();
});
it('reads a QRIS code whose till asks for a tip or adds service, and refuses one that says it in two ways', () => {
  const [asks, adds, percent] = [field('55', '01'), field('55', '02') + field('56', '2000'), field('55', '03') + field('57', '5.5')];
  for (const tip of [asks, adds, percent])
    for (const kind of ['11', '12'])
      expect(readShop(sign(field('01', kind) + id + field('54', '45000') + tip))).toMatchObject({ scheme: 'QRIS', amount: '45000' });
  for (const bad of [
    field('55', '02'),
    field('55', '03') + field('57', '0'),
    field('56', '2000'),
    asks + field('56', '2000'),
    adds + field('57', '5'),
  ])
    expect(readShop(sign(id + bad))).toBeNull();
  expect(readShop(sign(field('26', account('br.gov.bcb.pix')) + '53039865802BR' + asks))).toBeNull();
});
it('keeps every firm that may collect for a shop, and the number the shop has in the whole country', () => {
  const [one, two] = [field('26', account('ID.CO.ONE.WWW')), field('27', account('COM.TWO.WWW'))];
  expect(readShop(sign(one + field('27', account('ID.CO.TWO.WWW')) + id))?.recipient).toBe(
    'ID.CO.QRIS.WWW shop · ID.CO.ONE.WWW shop · ID.CO.TWO.WWW shop',
  );
  for (const bad of [one + two + id, one + field('46', account('ID.CO.TWO.WWW')) + id, one + field('27', account('ID.CO.QRIS')) + id])
    expect(readShop(sign(bad))).toBeNull();
});
it('refuses corrupt, conflicting and ambiguous quotes', () => {
  expect(readShop(sign(id).replace('360', '361'))).toBeNull();
  for (const bad of [
    id + field('54', '3.001'),
    id + field('54', '0'),
    id + '5802ID',
    id + field('55', '04'),
    id.replace('360', '986'),
    id + '5910x',
    field('27', account('SG.PAYNOW')) + id,
  ])
    expect(readShop(sign(bad))).toBeNull();
});
it('shows a UPI intent without opening links or accepting repeated values', () => {
  const upi = 'upi://pay?pa=store@bank&pn=Test%20Shop&cu=INR&am=25.01';
  expect(readShop(upi)).toEqual({
    scheme: 'UPI',
    recipient: 'store@bank',
    name: 'Test Shop',
    currency: 'INR',
    amount: '25.01',
    accepted: null,
  });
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
it('reads only simple, static, unambiguous merchant codes', () => {
  for (const extra of [field('59', 'Café'), field('01', '12'), field('02', 'shop'), field('62', 'other')])
    expect(readShop(sign(id + extra))).toBeNull();
  const pix = field('00', 'br.gov.bcb.pix');
  for (const suffix of [field('25', 'example.test'), field('01', '   '), field('01', 'store') + field('25', 'example.test')])
    expect(readShop(sign(field('26', pix + suffix) + '53039865802BR'))).toBeNull();
  for (const extra of ['&mam=5', '&pn=%FF', '&ref=other', '&%61m=3', '&pn=+'])
    expect(readShop('upi://pay?pa=store@bank' + extra)).toBeNull();
});
it('retains the bank identifier even when names match', () => {
  for (const key of ['one@bank', 'two@bank']) {
    expect(readShop('upi://pay?pa=' + key + '&pn=Cafe')).toMatchObject({ recipient: key });
    expect(readShop(sign(field('26', field('00', 'br.gov.bcb.pix') + field('01', key)) + '53039865802BR5904Cafe'))).toMatchObject({
      recipient: key,
    });
  }
});
