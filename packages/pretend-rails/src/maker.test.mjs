import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID } from 'node:crypto';
import { maker, collection, printForCollection } from './maker.mjs';
test('the test maker never skips delivery and cannot resend a sample', () => {
  const db = new DatabaseSync(':memory:');
  const a = { card: '11111111-1111-4111-8111-111111111111', is: 'sample', action: 'order' };
  let time = 1000;
  const now = () => ++time;
  assert.equal(maker(db, 'disabled', now)(a), null);
  const first = maker(db, 'stand-in', now);
  assert.equal(first({ ...a, action: 'activate' }), null);
  assert.equal(first({ ...a, street: 'sample' }), null);
  assert.equal(first(a).state, 'ordered');
  assert.equal(first(a).at, '1001');
  assert.equal(first({ ...a, action: 'send' }).state, 'sent');
  const again = maker(db, 'stand-in', now);
  assert.equal(again(a).state, 'sent');
  assert.equal(again({ ...a, action: 'activate' }), null);
  assert.equal(again({ ...a, action: 'receive' }).state, 'delivered');
  assert.equal(again({ ...a, action: 'activate' }).state, 'activated');
  assert.equal(again({ ...a, action: 'send' }).at, '1004');
  assert.equal(again({ ...a, card: '22222222-2222-4222-8222-222222222222', action: 'read' }).state, 'none');
  db.close();
});

test('collection needs the print for this card after delivery and counts distinct misses across restart', () => {
  const db = new DatabaseSync(':memory:');
  const key = randomBytes(32),
    card = randomUUID(),
    old = randomUUID(),
    now = () => clock;
  let clock = 0;
  const place = { action: 'metalOrder', card },
    read = { action: 'metalRead', card };
  assert.equal(collection(db, 'disabled', { now, key })(place), null);
  const make = collection(db, 'stand-in', { now, key });
  const activate = (proof) => ({ action: 'metalActivate', card, proof });
  const printed = printForCollection(key, card);
  assert.equal(make(read).state, 'none');
  assert.equal(make(place).state, 'making');
  clock = 5000;
  assert.equal(make(place).state, 'sent');
  assert.equal(make(activate(printed)).state, 'sent');
  clock = 10000;
  const wrong = activate(printForCollection(key, old));
  assert.equal(make(wrong).left, 2);
  assert.equal(make(wrong).left, 2);
  assert.equal(make(activate(printForCollection(key, randomUUID()))).left, 1);
  const resume = collection(db, 'stand-in', { now, key });
  assert.equal(resume(activate(printForCollection(key, randomUUID()))).state, 'locked');
  assert.equal(resume(activate(printed)).state, 'locked');
  assert.equal(resume(place).state, 'locked');
  assert.equal(resume({ ...place, card: old }).state, 'making');
  clock += 10000;
  const ok = resume({ ...wrong, card: old });
  assert.equal(ok.state, 'active');
  assert.deepEqual(Object.keys(ok).sort(), ['card', 'left', 'simulated', 'state']);
  assert.equal(resume({ ...read, card: old }).state, 'active');
  assert.equal(resume(read).state, 'locked');
  db.close();
});
