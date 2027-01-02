import assert from 'node:assert/strict';
import { test } from 'node:test';
import { units } from './kit.mjs';
import { heldFor, isPaid, reserved } from './settled.mjs';

const ANA = `0x${'a1'.repeat(20)}`;
const BEN = `0x${'b2'.repeat(20)}`;
const lunch = { id: '0192f0c1-0000-7000-8000-000000000001', to: ANA, amount: '7.35', name: 'ana' };
const sheet = { to: 'To @ana', amount: '$7.35', state: 'Paid' };

// Catches: a payment taken as gone because an older one, or the page behind the sheet, says "Paid".
test('only the open sheet of this person and this exact amount says that it went', () => {
  for (const state of ['On its way', 'Received', 'Paid']) assert.equal(isPaid({ ...sheet, state }, lunch), true);
  for (const state of ['Received', 'Paid']) assert.equal(isPaid({ ...sheet, state }, lunch, { there: true }), true);
  assert.notEqual(isPaid({ ...sheet, state: 'On its way' }, lunch, { there: true }), true);
  for (const wrong of [
    null,
    { to: null, amount: null, state: null },
    { ...sheet, to: 'To @anabel' },
    { ...sheet, to: '@ana paid you' },
    { ...sheet, amount: '$17.35' },
    { ...sheet, amount: '$7.3' },
    { ...sheet, amount: '$7.350' },
    { ...sheet, state: 'Not certain yet' },
    { ...sheet, state: 'Nothing was sent' },
    { ...sheet, state: 'Failed. Nothing was charged' },
  ])
    assert.notEqual(isPaid(wrong, lunch), true, JSON.stringify(wrong));
});

const row = { id: `people-pay/payment:${lunch.id}:4`, to: ANA, amount: '7.35', state: 'arrived' };
const other = { id: 'save/in:1', to: BEN, amount: '185.6', state: 'arrived' };
const none = { open: [], signed: [], sending: [] };

// Catches: a hold that stays for a payment that is final, which the day's own check takes for agreed.
test('a record left over for a settled payment is caught in each list, and another payment’s is not', () => {
  assert.deepEqual(heldFor([lunch], { open: [other], signed: [{ id: 'signed/1', to: BEN, amount: '7.35' }], sending: [] }), []);
  for (const left of [
    { ...none, open: [other, row] },
    { ...none, open: [{ ...row, state: 'taken' }] },
    { ...none, open: [{ ...row, amount: '7.34' }] },
    { ...none, signed: [{ id: 'signed/1', to: ANA.toUpperCase().replace('0X', '0x'), amount: '7.350000' }] },
    { ...none, sending: [{ id: 'sending/1', to: null, amount: '7.35' }] },
  ])
    assert.equal(heldFor([lunch], left).length, 1, JSON.stringify(left));
  assert.throws(() => heldFor([lunch], { open: [], signed: [] }), /nobody can say what is sending/);
});

// Catches: a payment that arrived, or is for later, counted as money that is still tied up.
test('only what can still leave now is taken from what is free', () => {
  const open = [row, { ...row, state: 'later' }, { ...row, state: 'taken' }, { ...row, state: 'taken', amount: '10', beside: '4' }];
  assert.equal(reserved({ open }), units('13.35'));
  assert.equal(reserved(none), 0n);
  assert.throws(() => reserved({ open: [{ ...row, state: 'final' }] }), /is final/);
});
