import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { bankBook } from './bank-book.mjs';
import { rehearsal } from './rehearsal.mjs';

const ID = '00000000-0000-4000-8000-000000000001';
function opened() {
  const db = new DatabaseSync(':memory:');
  const now = () => 1_800_000_000_000;
  const { request } = bankBook(db, now);
  const code = request({ op: 'shops' }).codes.find((one) => one.minor === null).code;
  const { token } = request({ op: 'shop', code });
  return {
    request,
    code,
    token,
    rehearse: (...words) => rehearsal(db, now).call(words),
    quote: () => request({ op: 'quote', token, minor: '450000' }),
  };
}

test('it follows the market in steps, and a price it has said holds after that', () => {
  const { request, code, token, quote } = opened();
  const first = quote();
  assert.deepEqual([first.perDollar, first.debit], ['18522', '2430']);
  // Less than a step away, its price stays.
  assert.equal(request({ op: 'rate', market: '18559' }).perDollar, '18522');
  assert.equal(request({ op: 'rate', market: '19000' }).perDollar, '19000');
  const second = quote();
  assert.equal(second.debit, '2369');
  assert.equal(request({ op: 'rate', market: '18000' }).perDollar, '18000');
  const pays = (ref, debit) => request({ op: 'submit', ref, token, code, minor: '450000', currency: 'IDR', fee: '0', debit });
  assert.deepEqual([pays(ID, second.debit).state, pays(ID, second.debit).debit], ['arrived', '2369']);
  // One that it never said isn't taken, and the same number for another price is another payment.
  assert.equal(pays(ID.replace(/1$/, '2'), '2368'), null);
  assert.equal(pays(ID, first.debit).state, 'conflict');
  for (const no of ['', '0', '18000.5', '1e5', 18000, undefined]) assert.equal(request({ op: 'rate', market: no }), null);
});

test('it can hide a margin in its rate, and says nothing of it', () => {
  const { request, quote, rehearse } = opened();
  rehearse('hides', '100');
  assert.equal(quote().perDollar, '18336');
  assert.equal(request({ op: 'rate', market: '18522' }).perDollar, '18336');
  rehearse('over');
  assert.equal(quote().perDollar, '18522');
});
