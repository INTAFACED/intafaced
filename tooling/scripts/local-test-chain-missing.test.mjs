import assert from 'node:assert/strict';
import test from 'node:test';
import { FINAL_IN_ROOMS, gapLine, missingOnChain } from './local-test-chain-missing.mjs';

// Catches: a chain that went on from an older copy and told nobody which minutes it had lost (#23600).
test('a start from a copy says from when to when payments may be missing', () => {
  const line = gapLine({ savedAt: Date.parse('2027-01-02T01:50:31Z') }, Date.parse('2027-01-02T03:17:00Z'));
  assert.match(line, /between 2027-01-02T01:50:31\.000Z and 2027-01-02T03:17:00\.000Z may be missing/);
});

// Catches: payments and refunds that count as paid for ever, although the chain lost them and nobody was told.
test('what a room counts as final and the chain lost is named, and nothing is ever sent', async () => {
  const asked = [];
  const ask = async (method, [tx]) => {
    asked.push(method);
    return { '0xhere': { status: '0x1' }, '0xfailed': { status: '0x0' } }[tx] ?? null;
  };
  const rows = {
    'get_paid.payments': [
      { id: 'a', tx: '0xhere' },
      { id: 'b', tx: '0xlost' },
      { id: 'c', tx: '0xfailed' },
    ],
    'money.promises': [{ id: 'get-paid b', tx: '0xlost' }],
    'personal_pay.payments': [{ id: 'd', tx: '0xhere' }],
  };
  const read = async ({ table, sql }, [block]) => {
    assert.equal(block, 41);
    assert.match(sql, /^SELECT /);
    if (table === 'savings.runs') throw new Error('no answer');
    return rows[table] ?? null;
  };
  assert.deepEqual(await missingOnChain({ block: 41, read, ask }), [
    "  chain: Get paid counts 2 as final that it doesn't hold any more: b (0xlost), c (0xfailed)",
    '  chain: what Savings counts as final could not be compared with it (no answer)',
    "  chain: Promised dollars counts 1 as final that it doesn't hold any more: get-paid b (0xlost)",
  ]);
  assert.deepEqual(new Set(asked), new Set(['eth_getTransactionReceipt']));
  for (const schema of ['get_paid', 'personal_pay', 'payout_desk', 'savings', 'money'])
    assert.ok(
      FINAL_IN_ROOMS.some(({ table }) => table.startsWith(`${schema}.`)),
      `${schema} is looked at`,
    );
});
