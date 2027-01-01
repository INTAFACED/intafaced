import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { bankBook } from './bank-book.mjs';

const AT = 1_800_000_000_000;
const joins = (book, who) => book.request({ op: 'claim', owner: who, name: 'Kopi Ubud', city: 'Ubud' });
/** Both of these shops have joined. */
const open = () => {
  const book = bankBook(new DatabaseSync(':memory:'), () => AT);
  for (const who of [owner, other]) joins(book, who);
  return book;
};
const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const bill = { op: 'bill', owner, bill: 'B00000000000001', minor: '45000' };
function pay(book, code, ref) {
  const shop = book.request({ op: 'shop', code });
  const price = book.request({ op: 'quote', token: shop.token, minor: shop.minor });
  return book.request({ ...price, op: 'submit', ref, code });
}
const received = (book, who = owner) => book.request({ op: 'received', owner: who, bills: [bill.bill] }).bills;

test('a bill has one code for one payment, and its shop is told of rupiah alone', () => {
  const book = open();
  const { code } = book.request(bill);
  assert.match(code, /^000201010212/);
  assert.match(code, /540545000/);
  // The answer got lost and the till asks again.
  assert.equal(book.request(bill).code, code);
  assert.equal(book.request({ ...bill, minor: '46000' }), null);
  assert.equal(book.request({ ...bill, owner: other }), null);
  const shop = book.request({ op: 'shop', code });
  assert.deepEqual([shop.name, shop.minor, shop.once, shop.taken], ['Kopi Ubud', '45000', true, false]);
  // The code itself says that it isn't real: a cashier, or another app, reads it without us.
  assert.match(code, /5919Simulated Kopi Ubud/);
  assert.deepEqual(received(book), []);
  assert.equal(pay(book, code, 'first').state, 'arrived');
  assert.equal(pay(book, code, 'second').state, 'stopped');
  assert.deepEqual(received(book), [{ bill: bill.bill, minor: '45000', receipt: 'first', atMs: String(AT) }]);
  // What one shop got is nobody else's to read.
  assert.deepEqual(received(book, other), []);
});
test('a shop takes nothing before it has joined, and keeps its number under a new name', () => {
  const book = bankBook(new DatabaseSync(':memory:'), () => AT);
  assert.equal(book.request(bill), null);
  const { number } = joins(book, owner);
  assert.match(number, /^ID9\d{12}$/);
  const { code } = book.request(bill);
  assert.ok(code.includes(number) && code.includes('6004Ubud'));
  assert.deepEqual(book.request({ op: 'claim', owner, name: 'Warung Baru', city: 'Denpasar' }), { number });
  // A code that is out there still says what it said.
  const before = book.request({ op: 'shop', code });
  assert.deepEqual([before.name, before.city], ['Kopi Ubud', 'Ubud']);
  const after = book.request({ op: 'shop', code: book.request({ ...bill, bill: 'B00000000000002' }).code });
  assert.deepEqual([after.name, after.city, after.tail], ['Warung Baru', 'Denpasar', before.tail]);
  assert.notEqual(joins(book, other).number, number);
  for (const wrong of [
    { name: '' },
    { name: 'café' },
    { name: 'x'.repeat(26) },
    { name: ' x' },
    { city: '' },
    { city: 'x'.repeat(16) },
    { owner: 'me' },
  ])
    assert.equal(book.request({ op: 'claim', owner, name: 'Kopi', city: 'Ubud', ...wrong }), null);
});
test('a code that was changed or never written here is no till’s', () => {
  const book = open();
  const { code } = book.request(bill);
  for (const wrong of [code.replace('45000', '95000'), code.replace('Kopi', 'Kopa'), code + ' ', '', null, 7])
    assert.equal(book.request({ op: 'shop', code: wrong }).match, 'unknown');
  for (const wrong of [{ minor: '0' }, { minor: '45000.5' }, { bill: 'x' }, { owner: 'me' }])
    assert.equal(book.request({ ...bill, bill: 'B00000000000002', ...wrong }), null);
  // A till's price can't be paid to another till, nor without its code.
  const price = { ...book.request({ op: 'quote', token: 'till_1', minor: '45000' }), op: 'submit', ref: 'x' };
  assert.equal(book.request(price), null);
  assert.equal(book.request({ ...price, token: 'till_2', code }), null);
  assert.equal(book.request({ op: 'lookup', ref: 'x' }).state, 'missing');
});
test('a code that the shop called off takes no payment, not even one that was on its way', () => {
  const book = open();
  const { code } = book.request(bill);
  const close = { op: 'close', owner, bill: bill.bill };
  const shop = book.request({ op: 'shop', code });
  const price = book.request({ op: 'quote', token: shop.token, minor: shop.minor });
  assert.equal(book.request({ ...close, owner: other }), null);
  assert.deepEqual([book.request(close), book.request(close)], [{ state: 'closed' }, { state: 'closed' }]);
  assert.deepEqual([book.request({ op: 'shop', code }).closed, book.request({ op: 'shop', code }).taken], [true, false]);
  const late = { ...price, op: 'submit', ref: 'late', code };
  assert.equal(book.request(late).state, 'stopped');
  // Sent again after a lost answer, it is the same payment.
  assert.equal(book.request(late).state, 'stopped');
  assert.deepEqual(received(book), []);
  // Paid first: then it can't be called off.
  const next = { ...bill, bill: 'B00000000000002' };
  assert.equal(pay(book, book.request(next).code, 'first').state, 'arrived');
  assert.deepEqual(book.request({ ...close, bill: next.bill }), { state: 'paid' });
  assert.equal(book.request({ op: 'lookup', ref: 'first' }).state, 'arrived');
});
