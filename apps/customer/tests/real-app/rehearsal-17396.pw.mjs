// World: restart, stack
import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from './journey.mjs';
import { ROOT, stackUrl } from './stack.mjs';
import { GATE_URL } from '../../../../tooling/scripts/local-test-facts.mjs';
import { stackRecordsFile } from '../../../../tooling/scripts/local-test-facts.mjs';
import { localStackState } from '../../../../tooling/scripts/local-test-state.mjs';

// Throwaway, never merged: the beta's own move, from main's stack script to this branch's, then a move after that.
const STATE = localStackState();
const say = (label, text) => console.log(`REHEARSAL ${label}: ${text}`);
const ADDRESS = '0x00000000000000000000000000000000beef1739';
const COINS = '0x4563918244f40000';
const rpc = async (method, params) => {
  const res = await fetch(GATE_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return (await res.json()).result;
};
const scripts = (kind) => {
  for (const f of ['local-test-stack', 'local-test-host']) copyFileSync(path.join(ROOT, `tooling/rehearsal-old/${f}${kind}.txt`), path.join(ROOT, `tooling/scripts/${f}.mjs`));
};
const stack = (...args) => {
  const t = Date.now();
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tooling/scripts/local-test-stack.mjs'), ...args], {
    cwd: ROOT, encoding: 'utf8', timeout: 300_000, env: { ...process.env, LOCAL_STACK_USER_VENUE: 'on', LOCAL_STACK_PUBLIC_ORIGIN: 'https://beta.example.com' },
  });
  const out = `${r.stdout}${r.stderr}`;
  say(`${args.join(' ')} -> ${r.status} in ${Math.round((Date.now() - t) / 1000)} s`, `\n${out.split('\n').filter((l) => /switch|chain|venue|DOWN|refus|fail|Error|host/i.test(l)).join('\n')}`);
  return { status: r.status, out };
};
const pids = () => {
  const recs = JSON.parse(readFileSync(stackRecordsFile(STATE), 'utf8'));
  return Object.fromEntries(['chain', 'test-venue', 'customer', 'trade', 'edge'].map((n) => [n, recs[n]?.pid ?? null]));
};

test('the beta moves to a version with the venue and the chain in processes of their own', async () => {
  test.setTimeout(20 * 60_000);
  // A whole stop first: the machine started on this branch, whose chain would otherwise go on beside the old host.
  expect(stack('stop').status).toBe(0);
  scripts('');
  expect(stack('start').status).toBe(0);
  const old = pids();
  say('old', JSON.stringify(old));
  expect(old.chain).not.toBe(null);

  // Main today: a move ends the chain, and the coins on it are gone.
  await rpc('anvil_setBalance', [ADDRESS, COINS]);
  appendFileSync(path.join(ROOT, 'tooling/scripts/local-test-host.mjs'), '\n// a next version of main\n');
  const today = stack('switch', '--pause', path.join(STATE, 'rehearsal-pause'));
  expect(today.status, today.out).toBe(0);
  expect(stack('start').status).toBe(0);
  say('main today: coins after a move', await rpc('eth_getBalance', [ADDRESS, 'latest']));

  scripts('.new');
  const pause = path.join(STATE, 'rehearsal-pause');
  const first = stack('switch', '--pause', pause);
  expect(first.status, first.out).toBe(0);
  const launch = stack('start');
  expect(launch.status, launch.out).toBe(0);
  const now = pids();
  say('after the first move', JSON.stringify(now));
  expect(new Set([now.chain, now['test-venue'], now.trade]).size).toBe(3);

  await rpc('anvil_setBalance', [ADDRESS, COINS]);
  appendFileSync(path.join(ROOT, 'tooling/scripts/local-test-host.mjs'), '\n// a next version\n');
  const second = stack('switch', '--pause', pause);
  expect(second.status, second.out).toBe(0);
  expect(second.out).toContain('the door was shut');
  expect(second.out).not.toMatch(/ends:.*chain/);
  const after = pids();
  say('after the second move', JSON.stringify(after));
  expect(after.chain).toBe(now.chain);
  expect(after['test-venue']).not.toBe(after.trade);
  expect(await rpc('eth_getBalance', [ADDRESS, 'latest'])).toBe(COINS);
  const again = stack('start');
  expect(again.status, again.out).toBe(0);
  expect(again.out).toContain('chain: already seeded');
  const kept = await rpc('eth_getBalance', [ADDRESS, 'latest']);
  say('this branch: coins after a move', kept);
  expect(kept).toBe(COINS);
  expect((await fetch(`${stackUrl('test-venue')}/health`)).status).toBe(200);
  expect(stack('status').status).toBe(0);
});
