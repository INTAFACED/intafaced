import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { bankBook } from './bank-book.mjs';

const OWNER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
test('a shop gives back what it got, once for each number and never more', () => {
  const book = bankBook(new DatabaseSync(':memory:'), () => Date.UTC(2027, 0, 4, 5));
  for (const owner of [OWNER, OTHER]) book.request({ op: 'claim', owner, name: 'Kopi', city: 'Ubud' });
  const { code } = book.request({ op: 'bill', owner: OWNER, bill: 'B1234567890AB', minor: '300000' });
  const { token } = book.request({ op: 'shop', code });
  const { enough: _, perDollar: __, ...price } = book.request({ op: 'quote', token, minor: '300000' });
  const give = (ref, minor, owner = OWNER) => book.request({ op: 'refund', ref, of: 'paid', owner, minor });
  assert.equal(give('early', '1000').state, 'refused');
  assert.equal(book.request({ ...price, op: 'submit', ref: 'paid', code }).state, 'arrived');
  assert.equal(give('theirs', '1000', OTHER).state, 'refused');
  const first = give('one', '100000');
  assert.equal(first.state, 'done');
  assert.deepEqual(give('one', '100000'), first);
  assert.deepEqual(book.request({ op: 'refund_lookup', ref: 'one' }), first);
  assert.equal(give('one', '200000').state, 'conflict');
  assert.equal(give('two', '200001').state, 'refused');
  assert.equal(book.request({ op: 'refund_lookup', ref: 'three' }).state, 'missing');
  assert.equal(give('three', '200000').state, 'done');
  assert.equal(give('four', '1').state, 'refused');
  assert.equal(book.request({ op: 'rupiah' }).balance, '50000000');
});
