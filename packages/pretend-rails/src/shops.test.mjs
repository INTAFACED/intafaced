import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { bankBook } from './bank-book.mjs';
import { checksum } from './connect/code.mjs';
import { readShopCode, sampleCodes } from './shops.mjs';

const open = () => bankBook(new DatabaseSync(':memory:'), () => 1_800_000_000_000);
const codeOf = (token) => sampleCodes().find((one) => readShopCode(one.code).token === token).code;
function pay(book, code, ref, minor) {
  const shop = book.request({ op: 'shop', code });
  const price = book.request({ op: 'quote', token: shop.token, minor: minor ?? shop.minor });
  return book.request({ ...price, op: 'submit', ref, code });
}

test('a shop has its rupiah at once, and one bill is paid once whoever asks', () => {
  const book = open();
  const code = codeOf('shop_one');
  const price = book.request({ op: 'quote', token: 'shop_one', minor: '45000' });
  // 45,000 / 18,522 = 2.4296 dollars, rounded up to the next cent.
  assert.deepEqual([price.debit, price.currency, price.perDollar, price.margin], ['243', 'IDR', '18522', 'allowed']);
  assert.equal(book.request({ op: 'shop', code }).taken, false);
  const first = pay(book, code, 'first');
  assert.deepEqual([first.state, first.minor], ['arrived', '45000']);
  assert.equal(pay(book, code, 'first').state, 'arrived');
  assert.equal(book.request({ op: 'shop', code }).taken, true);
  assert.equal(pay(book, code, 'second').state, 'stopped');
  assert.equal(book.request({ op: 'lookup', ref: 'first' }).state, 'arrived');
});
test('a sticker is paid as often as somebody buys, and a closed shop never', () => {
  const book = open();
  const sticker = codeOf('shop_two');
  assert.equal(pay(book, sticker, 'a', '12500').state, 'arrived');
  assert.equal(pay(book, sticker, 'b', '12500').state, 'arrived');
  const closed = codeOf('shop_closed');
  assert.equal(pay(book, closed, 'c').state, 'stopped');
  assert.equal(book.request({ op: 'shop', code: closed }).taken, false);
});
test('a till’s own charge is in the amount, a tip may come on top, and neither makes a payment smaller than the bill', () => {
  const plain = codeOf('shop_one');
  const signed = (tip) => {
    const text = plain.slice(0, -8).replace('5802ID', tip + '5802ID') + '6304';
    return text + checksum(text);
  };
  const reads = (adds) => {
    const { minor, charge, asksTip } = readShopCode(signed(adds));
    return [minor, charge, asksTip];
  };
  assert.deepEqual(reads(''), ['45000', null, false]);
  assert.deepEqual(reads('550201'), ['45000', null, true]);
  assert.deepEqual(reads('550202' + '56042000'), ['47000', '2000', false]);
  assert.deepEqual(reads('550203' + '570210'), ['49500', '4500', false]);
  // 5.55% of 45,000 is 2,497.5, and there is no half a rupiah.
  assert.deepEqual(reads('550203' + '57045.55'), ['47498', '2498', false]);
  assert.deepEqual(reads('550203' + '57035.5'), ['47475', '2475', false]);
  // Two ways to read it, an empty one, or one nobody knows: nobody is paid.
  for (const bad of ['550202', '550203' + '57010', '550203' + '56042000', '550201' + '56042000', '56042000', '550204'])
    assert.equal(readShopCode(signed(bad)), null);
  // A charge on a sticker without an amount can't be said before the yes.
  const sticker =
    codeOf('shop_two')
      .slice(0, -8)
      .replace('5802ID', '550203' + '570210' + '5802ID') + '6304';
  assert.equal(readShopCode(sticker + checksum(sticker)), null);

  const book = open();
  const service = codeOf('shop_service');
  assert.equal(book.request({ op: 'hold', ref: 's', code: service, minor: '200000' }), null);
  assert.equal(pay(book, service, 's', '200000'), null);
  assert.equal(pay(book, service, 's', '220001'), null);
  assert.deepEqual([pay(book, service, 's').state, book.request({ op: 'lookup', ref: 's' }).minor], ['arrived', '220000']);
  const tip = codeOf('shop_tip');
  assert.equal(pay(book, tip, 't', '49999'), null);
  assert.ok(book.request({ op: 'hold', ref: 't', code: tip, minor: '55000' }));
  assert.deepEqual([pay(book, tip, 't', '55000').state, book.request({ op: 'lookup', ref: 't' }).minor], ['arrived', '55000']);
});
test('nobody who passes a code on can change the shop or the amount', () => {
  const book = open();
  const code = codeOf('shop_one');
  const price = (token, minor) => ({ ...book.request({ op: 'quote', token, minor }), op: 'submit', ref: 'x' });
  assert.equal(book.request({ ...price('shop_one', '1000'), code }), null);
  assert.equal(book.request({ ...price('shop_two', '45000'), code }), null);
  assert.equal(book.request(price('shop_one', '45000')), null);
  assert.equal(book.request({ ...price('id', '45000'), code }), null);
  assert.equal(book.request({ op: 'lookup', ref: 'x' }).state, 'missing');
  for (const changed of [code.replace('45000', '95000'), code.replace('Satu', 'Dua1'), code.slice(0, -1), code + ' ', '', null])
    assert.equal(readShopCode(changed), null);
});
