import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { bankBook } from './bank-book.mjs';
import { checksum, readShopCode, sampleCodes } from './shops.mjs';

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
test('a till that asks for a tip gets its bill, and one that adds a charge is never paid too little', () => {
  const plain = codeOf('shop_one');
  const signed = (tip) => {
    const text = plain.slice(0, -8).replace('5802ID', tip + '5802ID') + '6304';
    return text + checksum(text);
  };
  assert.equal(readShopCode(signed('550201')).minor, '45000');
  for (const charge of ['550202' + '56042000', '550203' + '57015', '56042000', '550204']) assert.equal(readShopCode(signed(charge)), null);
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
