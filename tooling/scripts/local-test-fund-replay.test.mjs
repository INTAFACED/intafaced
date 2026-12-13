import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replayLostReply } from './local-test-stack.mjs';

const reply = (status) => ({ res: { status }, text: status < 300 ? '{"txId":"tx-1"}' : '{"message":"Ledger request failed"}' });

function ledgerOf(...answers) {
  const sent = [];
  const send = async () => {
    const next = answers[sent.length];
    sent.push('same body');
    if (next === 'drop') throw new TypeError('fetch failed');
    return reply(next);
  };
  return { sent, send };
}
const now = { wait: async () => {} };

test('a lost 500 is asked again once, and the second answer is the one used', async () => {
  const ledger = ledgerOf(500, 200);
  const { res } = await replayLostReply(ledger.send, now);
  assert.equal(res.status, 200);
  assert.equal(ledger.sent.length, 2);
});

test('a dropped connection is asked again once', async () => {
  const ledger = ledgerOf('drop', 200);
  assert.equal((await replayLostReply(ledger.send, now)).res.status, 200);
  assert.equal(ledger.sent.length, 2);
});

test('a second lost reply is the answer: no third ask', async () => {
  const ledger = ledgerOf(500, 503);
  assert.equal((await replayLostReply(ledger.send, now)).res.status, 503);
  assert.equal(ledger.sent.length, 2);
});

test('a definite answer is never asked again: a booking, a refusal', async () => {
  for (const status of [200, 400, 409, 412]) {
    const ledger = ledgerOf(status, 200);
    assert.equal((await replayLostReply(ledger.send, now)).res.status, status);
    assert.equal(ledger.sent.length, 1, `status ${status}`);
  }
});
