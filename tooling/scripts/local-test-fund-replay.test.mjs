// local:fund asks the ledger once more, with the same body, when its reply was lost (replayLostReply), as J-agents-11's
// start met it on main in run 47204360915: `ledger post refused (500)` for one fresh TEST account, which failed the
// journey's start and so all eight of its steps. Run: node --test tooling/scripts/local-test-fund-replay.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replayLostReply } from './local-test-stack.mjs';

const reply = (status) => ({ res: { status }, text: status < 300 ? '{"txId":"tx-1"}' : '{"message":"Ledger request failed"}' });

/** A ledger that answers in turn from `answers` (a status, or 'drop' for no reply), counting the bodies it was sent. */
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

test('it pauses before asking again', async () => {
  const waited = [];
  await replayLostReply(ledgerOf(500, 200).send, { pauseMs: 7, wait: async (ms) => waited.push(ms) });
  assert.deepEqual(waited, [7]);
});
