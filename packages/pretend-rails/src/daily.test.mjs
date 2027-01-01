import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { bankBook } from './bank-book.mjs';
import { onlyForADay } from './daily.mjs';

test('the same number on the next day is another payment, and is found on the day it went', () => {
  // A minute before a Friday ends in Jakarta.
  let now = Date.UTC(2027, 0, 1, 16, 59);
  const book = bankBook(new DatabaseSync(':memory:'), () => now);
  const ask = onlyForADay(book.request, () => now);
  const code = book.request({ op: 'shops' }).codes[1].code;
  const { token } = ask({ op: 'shop', code });
  const { enough: _, perDollar: __, ...price } = ask({ op: 'quote', token, minor: '50000' });
  const ref = '11111111-1111-4111-8111-111111111111';
  const left = () => ask({ op: 'rupiah' }).balance;
  const before = ask({ op: 'lookup', ref });
  assert.deepEqual([before.state, before.numbers, before.day, before.ref], ['missing', 'day', '2027-01-01', ref]);
  assert.equal(ask({ ...price, op: 'submit', ref, code }).state, 'arrived');
  assert.equal(ask({ ...price, op: 'submit', ref, code }).ref, ref);
  assert.equal(left(), '49950000');
  now += 120_000;
  assert.equal(ask({ op: 'lookup', ref }).state, 'missing');
  assert.equal(ask({ op: 'lookup', ref, day: '2027-01-01' }).state, 'arrived');
  assert.equal(ask({ ...price, op: 'submit', ref, code }).state, 'arrived');
  assert.equal(left(), '49900000');
  // Its statement is asked for by the day, and has both of them under that number.
  const lines = ['2027-01-01', '2027-01-02'].flatMap((day) => ask({ op: 'daybook', day, after: '0' }).lines);
  assert.deepEqual(
    lines.filter((line) => line.ref === ref).map((line) => line.minor),
    ['-50000', '-50000'],
  );
  // The other one takes it once, whatever the day.
  assert.equal(book.request({ op: 'lookup', ref }).numbers, 'ever');
});
