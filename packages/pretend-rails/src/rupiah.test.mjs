import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { bankBook } from './bank-book.mjs';
import { readShopCode, sampleCodes } from './shops.mjs';

const MINUTE = 60_000;
// Sunday, 3 January 2027, 20:00 in Jakarta.
const SUNDAY = Date.UTC(2027, 0, 3, 13);
function open(at = SUNDAY) {
  const now = { at };
  const db = new DatabaseSync(':memory:');
  return { now, db, ...bankBook(db, () => now.at) };
}
const sticker = sampleCodes().find((one) => readShopCode(one.code).token === 'shop_two').code;
const hold = (book, ref, minor) => book.request({ op: 'hold', ref, code: sticker, minor });
function pay(book, ref, minor) {
  const { enough: _, perDollar: __, ...price } = book.request({ op: 'quote', token: 'shop_two', minor });
  return book.request({ ...price, op: 'submit', ref, code: sticker });
}
const has = (book) => book.request({ op: 'rupiah' });

test('two people want 150,000 each of the last 200,000: one gets them, the other is told before anything moves', () => {
  const book = open();
  assert.equal(has(book).low, false);
  book.leave('200000');
  assert.deepEqual(has(book), { balance: '200000', free: '200000', low: true });
  assert.equal(hold(book, 'one', '150000').state, 'held');
  assert.equal(hold(book, 'two', '150000').state, 'short');
  assert.equal(hold(book, 'one', '150000').free, '50000');
  assert.equal(pay(book, 'one', '150000').state, 'arrived');
  assert.equal(pay(book, 'one', '150000').state, 'arrived');
  assert.deepEqual(has(book), { balance: '50000', free: '50000', low: true });
  // Nobody asked first, and it still pays nothing that isn't there.
  assert.equal(pay(book, 'two', '150000').state, 'stopped');
  assert.equal(pay(book, 'two', '150000').state, 'stopped');
  assert.equal(has(book).balance, '50000');
});
test('what was set aside comes free by itself, and a stop frees it at once', () => {
  const book = open();
  book.leave('200000');
  hold(book, 'one', '150000');
  book.now.at += 3 * MINUTE;
  assert.equal(hold(book, 'two', '150000').state, 'held');
  book.request({ op: 'cancel', ref: 'two' });
  assert.equal(has(book).free, '200000');
  assert.equal(pay(book, 'two', '150000').state, 'cancelled');
  assert.equal(has(book).balance, '200000');
});
test('rupiah come again on a bank day, never at the weekend, and the lines add up to the balance', () => {
  const book = open();
  book.leave('200000');
  book.now.at += 3 * 60 * MINUTE;
  assert.equal(has(book).balance, '200000');
  book.now.at += 60 * MINUTE;
  assert.equal(has(book).balance, '50000000');
  const sum = book.db.prepare('SELECT sum(minor) AS all_of_it FROM rupiah_lines').get().all_of_it;
  assert.equal(String(sum), has(book).balance);
});
test('a code says how much is set aside, and a shop that can’t be paid takes nothing', () => {
  const book = open();
  const bill = sampleCodes().find((one) => readShopCode(one.code).token === 'shop_closed').code;
  assert.equal(book.request({ op: 'hold', ref: 'x', code: bill, minor: '1' }), null);
  assert.equal(book.request({ op: 'hold', ref: 'x', code: 'nothing', minor: '25000' }), null);
  const before = has(book).balance;
  const { enough, perDollar: _, ...price } = book.request({ op: 'quote', token: 'shop_closed', minor: '25000' });
  assert.equal(enough, true);
  assert.equal(book.request({ ...price, op: 'submit', ref: 'x', code: bill }).state, 'stopped');
  assert.equal(has(book).balance, before);
});
