import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';
import { anvilArgs, anvilBin } from './local-test-chain.mjs';
import {
  CHAIN_KEEP_BUDGET_MS,
  chainKept,
  keepBudget,
  keepChain,
  keepChainEvery,
  leanState,
  putChainBack,
  runFromNow,
  watchChain,
} from './local-test-chain-kept.mjs';

const folder = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chain-kept-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'test-chain-kept.json');
};
/** A chain as far as this file asks it: its height, and what its wallets hold. */
const chain = (held = { block: 0, wallets: {} }) => {
  const it = {
    held,
    ask: async (method, [state] = []) => {
      if (method === 'eth_blockNumber') return `0x${it.held.block.toString(16)}`;
      if (method === 'anvil_dumpState') return `0x${Buffer.from(JSON.stringify(it.held)).toString('hex')}`;
      if (method === 'anvil_loadState') return void (it.held = JSON.parse(Buffer.from(state.slice(2), 'hex').toString()));
      throw new Error(`not asked here: ${method}`);
    },
  };
  return it;
};
const quiet = () => undefined;

// Catches: a wallet that reads $0.00 after the beta was started anew (#19054, #19077).
test('a chain that starts anew goes on with what every wallet held', async (t) => {
  const file = folder(t);
  assert.equal(await putChainBack({ ask: chain().ask, file, say: quiet }), null, 'the first start has nothing to go on from');
  await keepChain({ ask: chain({ block: 41, wallets: { ann: '6.00' } }).ask, file, now: () => 7 });
  const next = chain();
  assert.deepEqual(await putChainBack({ ask: next.ask, file, say: quiet }), { block: 41, savedAt: 7 });
  assert.deepEqual(next.held, { block: 41, wallets: { ann: '6.00' } });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

// Catches: a good chain set aside at the next start, and every wallet back at an older snapshot, because a block came while it was being kept.
test('a block that comes between the two questions costs nobody their wallet', async (t) => {
  const file = folder(t);
  const busy = chain({ block: 41, wallets: { ann: '6.00' } });
  const ask = async (...asked) => {
    const answer = await busy.ask(...asked);
    busy.held = { ...busy.held, block: busy.held.block + 1 };
    return answer;
  };
  await keepChain({ ask, file });
  const next = chain();
  assert.notEqual(await putChainBack({ ask: next.ask, file, say: assert.fail }), null);
  assert.deepEqual(next.held.wallets, { ann: '6.00' });
});

// Catches: the wallets of everybody written over by a chain that has just started and is still empty.
test('an empty chain never takes the place of what was kept, and what can’t be put back is set aside', async (t) => {
  const file = folder(t);
  await keepChain({ ask: chain({ block: 41, wallets: { ann: '6.00' } }).ask, file });
  const before = fs.readFileSync(file, 'utf8');
  let round;
  let seeded = false;
  const waits = [];
  const later = (work, ms) => {
    waits.push(ms);
    round = work;
  };
  const stop = keepChainEvery({ ask: chain().ask, file, seeded: () => seeded, later, warn: assert.fail });
  const turn = async () => {
    const had = waits.length;
    round();
    while (waits.length === had) await new Promise(setImmediate);
  };
  await turn();
  assert.equal(fs.readFileSync(file, 'utf8'), before, 'nothing is kept before the chain holds what it should');
  seeded = true;
  await turn();
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).block, 0);
  stop();

  fs.writeFileSync(file, before);
  const refuses = { ask: async (method) => (method === 'anvil_loadState' ? Promise.reject(new Error('Invalid request')) : '0x0') };
  const said = [];
  assert.equal(await putChainBack({ ask: refuses.ask, file, say: (line) => said.push(line) }), null);
  assert.match(said.join(), /could not be put back \(Invalid request\)/);
  assert.equal(fs.readFileSync(`${file}.refused`, 'utf8'), before);
});

// Catches: more than an hour of test payments lost at a restart, because one slow copy put the next one off for 78 minutes (#23244).
test('a slow copy puts the next one off by ten minutes at most, a quick one by two', async (t) => {
  for (const [took, wait] of [
    [100, 120_000],
    [2_000, 400_000],
    [23_400, 600_000],
  ]) {
    const waits = [];
    let round;
    let clock = 0;
    const it = chain();
    const ask = async (method, params) => {
      if (method === 'anvil_dumpState') clock += took;
      return it.ask(method, params);
    };
    const later = (work, ms) => {
      waits.push(ms);
      round = work;
    };
    const stop = keepChainEvery({ ask, file: folder(t), seeded: () => true, now: () => clock, later, warn: assert.fail });
    round();
    while (waits.length < 2) await new Promise(setImmediate);
    stop();
    assert.equal(waits[1], wait, `after a copy of ${took} ms`);
  }
});

// Catches: 87 minutes of payments lost, because every copy took longer than the minute it was given and none was ever made (#23600).
test('a chain whose copy takes longer than its time gets more of it, and is not taken for frozen meanwhile', async (t) => {
  const file = folder(t);
  const took = 90_000;
  let clock = 0;
  let round;
  const waits = [];
  const warned = [];
  const it = chain({ block: 41, wallets: { ann: '6.00' } });
  const ask = async (method, params, within = CHAIN_KEEP_BUDGET_MS) => {
    if (method === 'anvil_dumpState') {
      clock += Math.min(took, within);
      if (took > within) throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    }
    return it.ask(method, params);
  };
  const later = (work, ms) => {
    waits.push(ms);
    round = work;
  };
  const stop = keepChainEvery({ ask, file, seeded: () => true, now: () => clock, later, warn: (line) => warned.push(line) });
  t.after(stop);
  for (let turn = 0; turn < 3 && !fs.existsSync(file); turn++) {
    const had = waits.length;
    clock += waits.at(-1);
    round();
    while (waits.length === had) await new Promise(setImmediate);
  }
  assert.equal(warned.length, 1);
  assert.ok(clock < 15 * 60_000, `the first copy came after ${clock / 1000} s`);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).block, 41);
});

test('the time for a copy follows the size of the last one, and the silence that counts as frozen follows it', (t) => {
  const file = folder(t);
  const budget = keepBudget(file);
  assert.deepEqual([budget.ms(), budget.silentMs()], [60_000, 120_000]);
  const write = (size) => fs.writeFileSync(file, JSON.stringify({ savedAt: 7, block: 41, size, lean: true, state: '0x1f' }));
  write(205_000_000);
  assert.deepEqual(chainKept(file), { savedAt: 7, size: 205_000_000 });
  assert.deepEqual([budget.ms(), budget.silentMs()], [205_000, 410_000]);
  budget.missed();
  budget.missed();
  assert.equal(budget.ms(), 240_000, 'a chain that never gets done is not silent for ever');
  write(1_000);
  budget.made();
  assert.equal(budget.ms(), 60_000);
});

// Catches: a wallet, a receipt or a contract changed or cut off by what is left out of the copy.
test('a copy leaves out the code beside each transaction, and nothing else', async () => {
  const held = (code) => ({
    accounts: { '0xc0': { code: '0x6001' } },
    transactions: Array.from({ length: 40 }, (_, i) => ({ trace: { data: `0x${'ab'.repeat(i)}`, bytecode: code(i), output: '0x' } })),
    said: '\\"bytecode\\":\\"0x12',
  });
  const pack = (it) => `0x${gzipSync(JSON.stringify(it)).toString('hex')}`;
  // Longer than one piece of the stream, so a code and the words before it are cut in two somewhere.
  const full = pack(held((i) => (i % 3 ? `0x${'60'.repeat(9_000 + i)}` : null)));
  const lean = JSON.parse(gunzipSync(Buffer.from((await leanState(full)).slice(2), 'hex')));
  assert.deepEqual(
    lean,
    held(() => null),
  );
  for (const other of ['0x00', full.slice(0, -40)]) assert.equal(await leanState(other), other, 'what can’t be read stays as it was');
});

// Catches: a chain ended while it only writes itself out, or because the machine slept.
test('a chain counts as frozen after two minutes without an answer, and not before', async () => {
  let clock = 0;
  let answers = true;
  let turn;
  const ended = [];
  const ask = async () => {
    if (answers) return '0x1';
    clock += 10_000;
    throw new Error('timeout');
  };
  const stop = watchChain({ ask, frozen: (ms) => ended.push(ms), now: () => clock, later: (work) => void (turn = work) });
  const look = async (pause = 10_000) => {
    const work = turn;
    turn = null;
    clock += pause;
    work();
    for (let i = 0; i < 5; i++) await new Promise(setImmediate);
  };
  await look();
  answers = false;
  for (let i = 0; i < 4; i++) await look();
  answers = true;
  await look();
  assert.deepEqual(ended, [], 'a minute and more of silence is a copy being written');

  answers = false;
  await look(3_600_000);
  await look();
  assert.deepEqual(ended, [], 'an hour the machine slept is no silence of the chain');
  answers = true;
  await look();

  answers = false;
  for (let i = 0; i < 5; i++) await look();
  assert.deepEqual(ended, []);
  await look();
  assert.deepEqual(ended, [120_000]);
  assert.equal(turn, null, 'told once');
  stop();
});

// Catches: a chain that takes connections and answers none for as long as its process runs (#23244).
test('a real chain that stands still is noticed, and can be ended', { skip: !anvilBin() && 'no anvil here' }, async (t) => {
  const port = 40_000 + (process.pid % 20_000);
  const child = spawn(anvilBin(), anvilArgs(port, 84532), { stdio: 'ignore' });
  t.after(() => child.kill('SIGKILL'));
  const ask = async (method, params = []) => {
    const res = await fetch(`http://127.0.0.1:${port}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(1_000),
    });
    return (await res.json()).result;
  };
  let up = null;
  for (const until = Date.now() + 30_000; !up && Date.now() < until;) up = await ask('eth_chainId').catch(() => null);
  assert.ok(up, 'anvil did not answer');
  const gone = new Promise((done) => child.once('exit', (_, signal) => done(signal)));
  child.kill('SIGSTOP');
  const stop = watchChain({ ask, silentMs: () => 2_000, everyMs: 50, frozen: () => child.kill('SIGKILL') });
  t.after(stop);
  assert.equal(await gone, 'SIGKILL');
});

// Catches: a chain older than a day, whose saved state is larger than anvil takes by itself, so that every wallet is empty after all.
test(
  'a real chain of a day comes back with its blocks, its transfers and its wallets',
  { skip: !anvilBin() && 'no anvil here' },
  async (t) => {
    const file = folder(t);
    const port = 20_000 + (process.pid % 20_000);
    const ask = async (method, params = []) => {
      const res = await fetch(`http://127.0.0.1:${port}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(30_000),
      });
      const { result, error } = await res.json();
      if (error) throw new Error(error.message);
      return result;
    };
    const running = [];
    const start = async () => {
      const child = spawn(anvilBin(), anvilArgs(port, 84532), { stdio: 'ignore' });
      running.push(child);
      // It runs silent: that it answers is the only sign.
      for (const until = Date.now() + 30_000; Date.now() < until;) if (await ask('eth_chainId').catch(() => null)) return child;
      throw new Error('anvil did not answer');
    };
    const stop = (child) => new Promise((done) => (child.once('exit', done), child.kill('SIGTERM')));
    t.after(() => running.forEach((child) => child.kill('SIGTERM')));

    const ann = `0x${'a1'.repeat(20)}`;
    const first = await start();
    const [from] = await ask('eth_accounts');
    const sent = await ask('eth_sendTransaction', [{ from, to: ann, value: '0x38d7ea4c68000' }]);
    await ask('anvil_mine', ['0x4380', '0x5']);
    const last = await ask('eth_getBlockByNumber', ['latest', false]);
    await keepChain({ ask, file });
    assert.ok(fs.statSync(file).size > 2_000_000, 'a day is larger than what anvil takes by itself');
    await stop(first);

    await start();
    assert.equal(await ask('eth_getBalance', [ann, 'latest']), '0x0');
    assert.ok(await putChainBack({ ask, file, say: assert.fail }));
    assert.equal(await ask('eth_getBalance', [ann, 'latest']), '0x38d7ea4c68000');
    assert.equal((await ask('eth_getBlockByNumber', ['latest', false])).hash, last.hash, 'the indexer’s rows are of this chain');
    assert.equal((await ask('eth_getTransactionReceipt', [sent])).status, '0x1');

    // Catches: every payment refused for five minutes after a whole restart, and a clock that ends a signed payment too early (#22193).
    const from0 = Math.floor(Date.now() / 1000);
    await runFromNow({ ask });
    const final = await ask('eth_getBlockByNumber', ['finalized', false]);
    assert.equal(await ask('eth_getBalance', [ann, { blockHash: final.hash, requireCanonical: true }]), '0x38d7ea4c68000');
    const clock = Number((await ask('eth_getBlockByNumber', ['latest', false])).timestamp);
    assert.ok(clock >= from0 && clock <= Math.floor(Date.now() / 1000) + 1, `the chain says ${clock}, and it is ${from0}`);
  },
);
