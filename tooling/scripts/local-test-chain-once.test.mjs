import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import test from 'node:test';
import { anvilArgs, anvilBin } from './local-test-chain.mjs';
import { OtherTerms, sendOnce } from './local-test-chain-once.mjs';

const TOKEN = '0x000000000000000000000000000000000000d011';
const word = (hex) => hex.replace(/^0x/, '').padStart(64, '0');
const text = (said) => `${word(said.length.toString(16))}${Buffer.from(said).toString('hex').padEnd(64, '0')}`;

// Catches: somebody's whole Spending paid into their wallet twice, because the chain or whoever pays there started again in the middle.
test(
  'a payment under one name arrives once, also after a crash and on a chain that was put back',
  { skip: !anvilBin() && 'no anvil here' },
  async (t) => {
    const port = 20_001 + (process.pid % 20_000);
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
    const child = spawn(anvilBin(), anvilArgs(port, 84532), { stdio: 'ignore' });
    t.after(() => child.kill('SIGTERM'));
    for (const until = Date.now() + 30_000; Date.now() < until;) if (await ask('eth_chainId').catch(() => null)) break;

    const sent = async (tx) => {
      const hash = await ask('eth_sendTransaction', [tx]);
      let receipt = null;
      for (const until = Date.now() + 20_000; !receipt && Date.now() < until;) {
        receipt = await ask('eth_getTransactionReceipt', [hash]);
        if (!receipt) await new Promise((done) => setTimeout(done, 100));
      }
      if (receipt?.status !== '0x1') throw new Error(`reverted: ${hash}`);
      return receipt;
    };
    const made = JSON.parse(fs.readFileSync(new URL('../../services/svc-protocol/contracts/out/TestToken.json', import.meta.url), 'utf8'));
    const code = typeof made.bytecode === 'string' ? made.bytecode : made.bytecode.object;
    const [from] = await ask('eth_accounts');
    const { contractAddress } = await sent({
      from,
      data: `${code.startsWith('0x') ? code : `0x${code}`}${word('60')}${word('a0')}${word('6')}${text('TEST USD')}${text('TESTUSD')}`,
    });
    await ask('anvil_setCode', [TOKEN, await ask('eth_getCode', [contractAddress, 'latest'])]);

    const ann = `0x${'a1'.repeat(20)}`;
    const holds = async () => BigInt(await ask('eth_call', [{ to: TOKEN, data: `0x70a08231${word(ann)}` }, 'latest']));
    const mined = async (tx) => (await sent(tx)).transactionHash;
    const pay = (key, units) => sendOnce({ ask, mined, token: { address: TOKEN }, to: ann, units, key });

    const first = await pay('home:ann', 1_000_000_000n);
    assert.equal(await pay('home:ann', 1_000_000_000n), first, 'whoever asks again hears of the payment that was made');
    await assert.rejects(pay('home:ann', 5n), OtherTerms);
    assert.equal(await holds(), 1_000_000_000n);

    const both = await Promise.all([pay('home:two', 7n), pay('home:two', 7n), pay('home:three', 7n)]);
    assert.equal(both[0], both[1]);
    assert.equal(await holds(), 1_000_000_014n, 'the same sum in the same moment: two names are two payments');

    const before = await ask('evm_snapshot');
    await pay('home:four', 9n);
    assert.equal(await ask('evm_revert', [before]), true);
    assert.equal(await holds(), 1_000_000_014n);
    await pay('home:four', 9n);
    await pay('home:four', 9n);
    assert.equal(await holds(), 1_000_000_023n, 'a chain that lost the payment gets it again, once');
  },
);
