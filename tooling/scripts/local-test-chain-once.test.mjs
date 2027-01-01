import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { anvilArgs, anvilBin } from './local-test-chain.mjs';
import { hasPaid, OtherTerms, paidList, sendOnce } from './local-test-chain-once.mjs';
import { ownTemp } from './own-temp.test-util.mjs';

/** Keys made for this run alone. */
const [HOUSE, OTHER, FORMER] = Array.from({ length: 3 }, () => randomBytes(32).toString('hex'));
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
      // A block now, instead of waiting for the chain's own next one.
      await ask('evm_mine');
      const receipt = await ask('eth_getTransactionReceipt', [hash]);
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
    const pay = (key, units) => sendOnce({ ask, mined, token: { address: TOKEN }, to: ann, units, key, house: HOUSE });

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

    // Somebody else signs under the very same name with a key of their own: nobody's payment is in their hands.
    const ben = `0x${'b2'.repeat(20)}`;
    await sendOnce({ ask, mined, token: { address: TOKEN }, to: ben, units: 1n, key: 'home:five', house: OTHER });
    await pay('home:five', 1n);
    assert.equal(await holds(), 1_000_000_024n);
    await assert.rejects(sendOnce({ ask, mined, token: { address: TOKEN }, to: ann, units: 1n, key: 'home:six' }), /no key/);

    // What the partner paid with the key before this one isn't paid again, nor under other terms. Anybody can sign with that key, so what somebody else
    // sent with it doesn't take the name away.
    const byFormer = (key, to, units, sends = mined) =>
      sendOnce({ ask, mined: sends, token: { address: TOKEN }, to, units, key, house: FORMER });
    const outsider = (tx) => mined(tx.data.startsWith('0xcf092995') ? { ...tx, from } : tx);
    const paidThen = await byFormer('home:then', ann, 8n);
    const used = `0x${Buffer.from('AuthorizationUsed(address,bytes32)').toString('hex')}`;
    const { logs } = await ask('eth_getTransactionReceipt', [paidThen]);
    const topic = await ask('web3_sha3', [used]);
    const old = `0x${logs.find((one) => one.topics[0] === topic).topics[1].slice(-40)}`;
    const now = (key, units) => sendOnce({ ask, mined, token: { address: TOKEN }, to: ann, units, key, house: HOUSE, old });
    assert.equal(await now('home:then', 8n), paidThen);
    await assert.rejects(now('home:then', 9n), OtherTerms);
    await byFormer('home:taken', ben, 0n, outsider);
    await now('home:taken', 2n);
    await now('home:taken', 2n);
    await assert.rejects(now('home:taken', 3n), OtherTerms);
    assert.equal(await holds(), 1_000_000_034n);

    // The chain dies and goes on from its last copy. Nobody asks for anything, and what it had forgotten is there again, once.
    const file = path.join(ownTemp(), 'paid.jsonl');
    const named = (key, amount) => ({ key, to: ann, asset: 'USDC', amount: String(amount) });
    const send = ({ key, amount }) => pay(key, BigInt(amount));
    const has = ({ key }) => hasPaid({ ask, token: { address: TOKEN }, key, house: HOUSE });
    const list = paidList(file);
    list.put(named('home:seven', 3));
    await send(named('home:seven', 3));
    const copy = await ask('evm_snapshot');
    list.put(named('home:eight', 4));
    await send(named('home:eight', 4));
    assert.equal(await ask('evm_revert', [copy]), true);
    assert.equal(await holds(), 1_000_000_037n);
    fs.appendFileSync(file, '{"key":"home:ni');
    const after = paidList(file);
    assert.deepEqual(await after.again({ has, pay: send }), { asked: 2, again: 1, failed: 0 });
    assert.deepEqual(await after.again({ has, pay: send }), { asked: 2, again: 0, failed: 0 });
    assert.equal(await holds(), 1_000_000_041n);
    assert.throws(() => after.put(named('home:eight', 5)), OtherTerms);
    after.put(named('home:nine', 6));
    assert.equal(fs.readFileSync(file, 'utf8').trim().split('\n').length, 3, 'a line that was cut off is gone, and the next one is whole');
  },
);
