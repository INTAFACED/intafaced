import assert from 'node:assert/strict';
import { test } from 'vitest';
import { decodeFunctionData, keccak256, numberToHex, parseAbi, parseTransaction } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { REFILLS, testDollarsBackAlone } from './hl-test-purse.mjs';

// The way back of the daily run's test dollars, alone (hl-venue-daily.yml, only_return), on a made-up chain and exchange: nothing here reaches a network.
const NODE = 'http://test-chain.invalid';
const owner = privateKeyToAccount(`0x${'7'.repeat(64)}`);
const abi = parseAbi([
  'function approve(address, uint256) returns (bool)',
  'function depositForBurnWithHook(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold, bytes hookData)',
]);
const usd = (dollars) => BigInt(Math.round(dollars * 1e6));

/** One address on the chain, and what the exchange credits. `over`: what goes wrong. */
async function withNetwork(over, work) {
  const at = {
    chainId: 421_614,
    dollars: usd(20.47),
    ether: 5n * 10n ** 15n,
    nonce: 43,
    waiting: 0,
    code: '0x',
    fee: 200_000,
    status: '0x1',
    ...over,
  };
  const burns = [];
  const signed = [];
  // One of the same amount is there from before.
  const credits = [usd(17.27)];
  const mined = new Map();
  const chain = {
    eth_chainId: () => numberToHex(at.chainId),
    eth_getTransactionCount: ([, tag]) => numberToHex(at.nonce + (tag === 'pending' ? at.waiting : 0)),
    eth_getBalance: () => numberToHex(at.ether),
    eth_getCode: () => at.code,
    eth_call: () => numberToHex(at.dollars, { size: 32 }),
    eth_estimateGas: () => numberToHex(200_000),
    eth_gasPrice: () => numberToHex(10n ** 8n),
    eth_maxPriorityFeePerGas: () => '0x0',
    eth_blockNumber: () => '0x10',
    eth_getBlockByNumber: () => ({ number: '0x10', baseFeePerGas: numberToHex(10n ** 8n), timestamp: '0x1', transactions: [] }),
    eth_sendRawTransaction: ([raw]) => {
      const hash = keccak256(raw);
      const { data, to } = parseTransaction(raw);
      const { functionName, args } = decodeFunctionData({ abi, data });
      signed.push(functionName);
      at.nonce += 1;
      if (functionName === 'depositForBurnWithHook') {
        burns.push({ to, amount: args[0], maxFee: args[5], hook: args[7] });
        if (at.lost) return Promise.reject(new Error('TEST the answer got lost'));
        at.dollars -= args[0];
        for (let n = 0; n < (at.credited ?? 1); n += 1) credits.push(args[0] - args[5]);
      }
      mined.set(hash, functionName);
      return hash;
    },
    eth_getTransactionReceipt: ([hash]) =>
      mined.has(hash)
        ? {
            transactionHash: hash,
            status: mined.get(hash) === 'approve' ? '0x1' : at.status,
            blockNumber: '0x10',
            transactionIndex: '0x0',
            logs: [],
            gasUsed: '0x1',
            cumulativeGasUsed: '0x1',
            effectiveGasPrice: '0x1',
            type: '0x2',
          }
        : null,
  };
  const real = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input?.url ?? input);
    const json = (value) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
    if (url.startsWith('https://iris-api-sandbox.circle.com/'))
      return json([{ finalityThreshold: 1_000, minimumFee: 0, forwardFee: { med: at.fee } }]);
    if (url.startsWith('https://api.hyperliquid-testnet.xyz/info')) {
      if (at.unread) return new Response('', { status: 502 });
      const { user } = JSON.parse(init.body);
      assert.equal(user, REFILLS);
      return json(
        credits.map((units, nonce) => ({
          time: Date.now(),
          hash: '0xe1',
          delta: { type: 'spotTransfer', nonce, token: 'USDC', amount: String(Number(units) / 1e6), user: `0x2${'0'.repeat(39)}` },
        })),
      );
    }
    assert.ok(url.startsWith(NODE), `it asked ${url}`);
    const { id, method, params } = JSON.parse(init?.body ?? (await input.text()));
    assert.ok(chain[method], `the made-up chain doesn't know ${method}`);
    try {
      return json({ jsonrpc: '2.0', id, result: await chain[method](params) });
    } catch (error) {
      return json({ jsonrpc: '2.0', id, error: { code: -32_000, message: error.message } });
    }
  };
  const said = [];
  const back = () => testDollarsBackAlone(owner, { node: NODE, say: (text) => said.push(text), looks: 1, every: 1 });
  try {
    return await work({ at, back, burns, credits, said, signed });
  } finally {
    globalThis.fetch = real;
  }
}

// Catches: the same dollars sent twice, another amount or another destination, and the 3 for the next fee sent along.
test('everything but what stays goes back once, to the account that refills, and a second run sends nothing', () =>
  withNetwork({}, async ({ at, back, burns, said, signed }) => {
    assert.equal(await back(), usd(17.47));
    assert.deepEqual(signed, ['approve', 'depositForBurnWithHook']);
    assert.equal(burns[0].amount, usd(17.47));
    assert.equal(burns[0].maxFee, 200_000n);
    assert.ok(burns[0].hook.includes(REFILLS.slice(2)));
    assert.equal(at.dollars, usd(3));
    assert.match(said.at(-1), /credited 17\.27 of 17\.47 .* entry 0xe1:1$/);
    assert.equal(await back(), 0n);
    assert.equal(burns.length, 1);
    assert.match(said.at(-1), /nothing went back/);
  }));

// Catches: something signed although an earlier transaction, the fee, the chain or the address isn't what this step knows.
test('it signs nothing when anything is unsure', async () => {
  for (const [over, why] of [
    [{ waiting: 1 }, /still under way/],
    [{ ether: 1n }, /too little for the fee/],
    [{ chainId: 42_161 }, /another network/],
    [{ code: '0xef01' }, /isn't a plain wallet/],
    [{ fee: 1_000_001 }, /Circle asks 1\.000001/],
    [{ unread: true }, /what the exchange credited isn't known/],
  ])
    await withNetwork(over, async ({ back, signed }) => {
      await assert.rejects(back(), why);
      assert.deepEqual(signed, [], String(why));
    });
  await withNetwork({ dollars: usd(12.999999) }, async ({ back, signed }) => {
    assert.equal(await back(), 0n);
    assert.deepEqual(signed, []);
  });
});

// Catches: a second payment because the first one's answer, receipt or credit is missing, and a green run on an earlier credit of the same amount.
// A question without an answer is asked again for some seconds first.
test('without an answer, with a failed transaction or without the credit it ends with an error and the money went at most once', async () => {
  for (const [over, why] of [
    [{ lost: true }, /answer got lost/],
    [{ status: '0x0' }, /failed/],
    [{ credited: 0 }, /credit isn't seen: .*no new credit.*Look before anything is sent again/],
    [{ credited: 2 }, /credit isn't seen: .*more than one/],
  ])
    await withNetwork(over, async ({ back, burns }) => {
      await assert.rejects(back(), why);
      assert.equal(burns.length, 1, String(why));
    });
}, 60_000);
