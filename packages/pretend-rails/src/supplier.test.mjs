import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { supplier } from './supplier.mjs';
test('a pass is handed over once, including across a failed save and a new supplier process', () => {
  const db = new DatabaseSync(':memory:');
  const event = (id) => ({ id: 'paid-' + id, ask: id, card: 'mine', currency: 'USD', minor: '1265', last: true, is: 'cleared' });
  const ask = { ...event('one'), medium: 'pass', shop: { name: 'Station Books', category: '5942' } };
  const lookup = (id) =>
    ['one', 'two', 'three'].includes(id)
      ? { delivered: 1, payload: JSON.stringify(ask), result: JSON.stringify({ approved: true }) }
      : null;
  const send = supplier(db, lookup, 1);
  assert.throws(() =>
    send(event('one'), null, () => {
      throw Error();
    }),
  );
  assert.equal(db.prepare('SELECT count(*) AS n FROM pass_sales').get().n, 0);
  assert.equal(
    send(event('one'), 'late', () => true),
    false,
  );
  const out = [];
  const keep = (e) => out.push(e);
  send(event('one'), null, keep);
  const restart = supplier(db, lookup, 1);
  restart(event('two'), null, keep);
  assert.deepEqual(
    out.map((e) => e.is),
    ['cleared', 'released'],
  );
  assert.equal(
    out.some((e) => 'code' in e),
    false,
  );
  assert.equal(db.prepare("SELECT count(*) AS n FROM pass_sales WHERE state='used'").get().n, 1);
  assert.equal(restart({ ...event('three'), card: 'someone' }, null, keep), false);
  assert.equal(restart({ ...event('three'), minor: '1264' }, null, keep), false);
  db.close();
});
