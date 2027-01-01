import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { anvilArgs, anvilBin } from './local-test-chain.mjs';
import { keepChain, keepChainEvery, putChainBack, runFromNow } from './local-test-chain-kept.mjs';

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
