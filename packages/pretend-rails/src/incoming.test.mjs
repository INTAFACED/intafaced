import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { bankBook } from './bank-book.mjs';
test('wrong references stay at the receiving account, amounts bind to bank ids, and recalls have a durable cursor', () => {
  const db = new DatabaseSync(':memory:');
  const { request, incoming } = bankBook(db, Date.now);
  const a = request({ op: 'assign', owner: 'one' });
  const b = request({ op: 'assign', owner: 'two' });
  assert.notEqual(a.account, b.account);
  const read = (owner, after = '0') => request({ op: 'arrivals', owner, after }).events;
  const send = { kind: 'deposit', ref: 'pay-1', cents: '123456789012', ...a };
  assert.equal(request({ op: 'deposit', ...send }), null);
  assert.equal(incoming(send), true);
  assert.equal(incoming(send), true);
  for (const change of [{ cents: '1' }, { account: b.account }, { reference: '' }]) assert.equal(incoming({ ...send, ...change }), false);
  assert.equal(incoming({ ...send, ref: 'pay-2', reference: b.reference }), true);
  assert.equal(incoming({ ...send, ref: 'pay-3', reference: '' }), true);
  assert.deepEqual(
    read('one').map((x) => x.state),
    ['matched', 'different', 'missing'],
  );
  assert.deepEqual(read('two'), []);
  const recall = { kind: 'recall', account: a.account, ref: send.ref };
  assert.equal(incoming({ ...recall, account: b.account }), false);
  assert.equal(incoming(recall), true);
  assert.equal(incoming(recall), true);
  assert.equal(incoming(send), true);
  const restarted = bankBook(db, Date.now);
  assert.deepEqual(restarted.request({ op: 'assign', owner: 'one' }), a);
  const [last] = read('one', '3');
  assert.equal(last.state, 'recalled');
  assert.equal(last.cents, send.cents);
  assert.deepEqual(read('one', last.seq), []);
  db.close();
});

test('the same statement identifies itself on restart and reports its current head', () => {
  const db = new DatabaseSync(':memory:');
  const book = bankBook(db, Date.now);
  const a = book.request({ op: 'assign', owner: 'one' });
  const read = () => book.request({ op: 'arrivals', owner: 'one', after: '0' });
  const first = read();
  assert.match(first.bookId, /^[0-9a-f-]{36}$/);
  assert.equal(first.headSeq, '0');
  assert.equal(book.incoming({ ...a, kind: 'deposit', ref: 'first', cents: '200' }), true);
  const restarted = bankBook(db, Date.now);
  assert.deepEqual(restarted.request({ op: 'status' }), { bookId: first.bookId, headSeq: '1' });
  assert.equal(read().headSeq, '1');
  db.close();
});
