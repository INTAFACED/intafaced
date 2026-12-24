import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { BETA_SLOT as HOST_BETA } from '../beta/beta-host.mjs';
import { SLOTS, claimSlot, dropClaim, localStackSlot, slotClaims } from './local-test-facts.mjs';
import { BETA_SLOT, RULE, SHARED_SLOTS, STACK_GIB, QUEUE_MINUTES, memoryShort, queueTurn } from './stack-rule.mjs';
import { fileURLToPath } from 'node:url';

test('the rule: ten shared slots, the beta its own, every one with ports; the beta host and the start read the same file', () => {
  assert.deepEqual(SHARED_SLOTS, [0, 1, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.equal(SHARED_SLOTS.length, 10);
  assert.ok(!SHARED_SLOTS.includes(2), 'slot 2 stays unshared');
  assert.equal(BETA_SLOT, 3);
  assert.deepEqual(SLOTS, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  assert.equal(HOST_BETA, RULE.beta, 'beta-host.mjs takes its slot from stack-slots.json');
  assert.ok(!SHARED_SLOTS.includes(BETA_SLOT), "the beta's slot is never a shared one");
  for (const s of [...SHARED_SLOTS, BETA_SLOT]) assert.ok(SLOTS.includes(s), `slot ${s} has ports`);
  assert.ok(STACK_GIB > 0 && QUEUE_MINUTES > 0);
  for (const s of SLOTS) assert.equal(localStackSlot({ LOCAL_STACK_SLOT: String(s) }), s);
  for (const bad of ['-1', '16', '00', '01', 'a', '']) {
    assert.throws(() => localStackSlot({ LOCAL_STACK_SLOT: bad }), /LOCAL_STACK_SLOT must be an integer from 0 to 15/);
  }
});

test('the queue: first come first served; a gone start leaves it', () => {
  const alive = (pid) => pid !== 9;
  const t = [
    { pid: 5, at: 300 },
    { pid: 9, at: 100 },
    { pid: 7, at: 200 },
  ];
  assert.deepEqual(queueTurn(t, { pid: 7, at: 200 }, alive), { ahead: 0, dead: [t[1]] }, 'the oldest live ticket goes first');
  assert.equal(queueTurn(t, { pid: 5, at: 300 }, alive).ahead, 1);
  assert.equal(queueTurn([], { pid: 5, at: 300 }, alive).ahead, 0, 'an empty queue: its own turn');
});

test("an agent's start that may not run a stack exits 3 before it claims anything", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-rule-'));
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('./local-test-stack.mjs', import.meta.url)), 'start'], {
    env: { PATH: process.env.PATH, HOME: home, T3CODE_THREAD_ID: 't', LOCAL_STACK_SLOT: '2' },
    encoding: 'utf8',
    timeout: 60_000,
  });
  assert.equal(r.status, 3, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /local-test-stack: refusing: (an agent starts no local stack on the Mac|slot 2 is not a shared slot)/);
  assert.equal(fs.existsSync(path.join(home, '.intafaced', 'slots')), false, 'no slot was claimed');
});

test('a stack does not start on the memory the running beta needs', () => {
  const free = (gib) => `MemTotal: ${30 * 2 ** 20} kB\nMemAvailable: ${Math.round(gib * 2 ** 20)} kB\n`;
  const need = STACK_GIB + 30 * RULE.keepFree;
  assert.equal(memoryShort(free(need + 0.1)), null);
  assert.match(memoryShort(free(need - 0.1)), /GiB available, under/);
});

test('claimSlot and dropClaim work across high slots (0..15) and refuse unknown slots', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-slot-claim-'));
  try {
    const state = path.join(home, '.intafaced', 'local-test-stack-11');
    assert.equal(claimSlot(16, { state, home }), false, 'unknown slot is refused');
    assert.equal(claimSlot(11, { state, pid: 0, home }), true, 'high shared slot 11 can be claimed');
    const claim = slotClaims(home).find((c) => c.slot === 11)?.claim;
    assert.equal(claim?.state, state);
    assert.equal(dropClaim(11, claim, home), true, 'dead claim on slot 11 can be dropped');
    assert.equal(slotClaims(home).find((c) => c.slot === 11)?.claim, null);
    assert.equal(dropClaim(16, claim, home), false, 'dropping an unknown slot returns false');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
