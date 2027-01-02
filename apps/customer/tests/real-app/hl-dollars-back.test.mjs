import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  decodeFunctionData,
  encodeAbiParameters,
  keccak256,
  numberToHex,
  parseAbi,
  parseTransaction,
  recoverTypedDataAddress,
  serializeSignature,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { feesForTheWayBack, fetched, REFILLS, spareEtherSold, testDollarsBackAlone } from './hl-test-purse.mjs';

// The daily run's money steps by hand (hl-venue-daily.yml, only_return and only_gather), on a made-up chain and exchange: nothing here reaches a network.
const NODE = 'http://test-chain.invalid';
const owner = privateKeyToAccount(`0x${'7'.repeat(64)}`);
const somebody = privateKeyToAccount(`0x${'8'.repeat(64)}`);
const USDC = '0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d';
const abi = parseAbi([
  'function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s)',
  'function approve(address, uint256) returns (bool)',
  'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) payable returns (uint256)',
  'function depositForBurnWithHook(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold, bytes hookData)',
]);
/** What an address answers while it acts as a contract, by the permission a swap for test ETH gives. */
const LENT = `0xef0100${'e'.repeat(40)}`;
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
    price: 4_800n,
    theirs: 0n,
    behind: 0,
    ...over,
  };
  const burns = [];
  const swaps = [];
  const fetches = [];
  const signed = [];
  // One of the same amount is there from before.
  const credits = [usd(17.27)];
  const mined = new Map();
  const chain = {
    eth_chainId: () => numberToHex(at.chainId),
    eth_getTransactionCount: ([, tag]) => numberToHex(at.nonce + (tag === 'pending' ? at.waiting : 0)),
    eth_getBalance: () => numberToHex(at.ether),
    // `behind`: that many answers still come from before the last transaction.
    eth_getCode: () => (mined.size > 0 && at.behind-- > 0 ? LENT : at.code),
    // The quoter answers four words, the coin one: what somebody holds.
    eth_call: ([{ data }]) =>
      data.startsWith('0xc6a5026a')
        ? `${numberToHex((BigInt(`0x${data.slice(138, 202)}`) * at.price) / 10n ** 12n, { size: 32 })}${'0'.repeat(192)}`
        : data === '0x06fdde03' || data === '0x54fd4d50'
          ? encodeAbiParameters([{ type: 'string' }], [data === '0x06fdde03' ? 'USD Coin' : '2'])
          : numberToHex(data.includes(somebody.address.slice(2).toLowerCase()) ? at.theirs : at.dollars, { size: 32 }),
    eth_estimateGas: () => numberToHex(200_000),
    eth_gasPrice: () => numberToHex(10n ** 8n),
    eth_maxPriorityFeePerGas: () => '0x0',
    eth_blockNumber: () => (mined.size > 0 && at.behind-- > 0 ? '0xf' : '0x10'),
    eth_getBlockByNumber: () => ({ number: '0x10', baseFeePerGas: numberToHex(10n ** 8n), timestamp: '0x1', transactions: [] }),
    eth_sendRawTransaction: ([raw]) => {
      const hash = keccak256(raw);
      const { authorizationList, data, to, value } = parseTransaction(raw);
      if (authorizationList) {
        assert.equal(authorizationList[0].address, `0x${'0'.repeat(40)}`);
        assert.equal(authorizationList[0].nonce, at.nonce + 1);
        signed.push('plain again');
        at.nonce += 2;
        at.code = '0x';
        mined.set(hash, 'plain again');
        return hash;
      }
      const { functionName, args } = decodeFunctionData({ abi, data });
      signed.push(functionName);
      at.nonce += 1;
      if (functionName === 'depositForBurnWithHook') {
        burns.push({ to, amount: args[0], maxFee: args[5], hook: args[7] });
        if (at.lost) return Promise.reject(new Error('TEST the answer got lost'));
        at.dollars -= args[0];
        for (let n = 0; n < (at.credited ?? 1); n += 1) credits.push(args[0] - args[5]);
      }
      if (functionName === 'transferWithAuthorization') {
        fetches.push({ to, args });
        if (at.lost) return Promise.reject(new Error('TEST the answer got lost'));
        at.theirs -= args[2];
        at.dollars += args[2];
      }
      if (functionName === 'exactInputSingle') {
        swaps.push({ to, value, ...args[0] });
        if (at.lost) return Promise.reject(new Error('TEST the answer got lost'));
        at.ether -= value;
        at.dollars += at.brings ?? (value * at.price) / 10n ** 12n;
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
  const fetch9 = () => fetched(somebody, owner, { node: NODE, say: (text) => said.push(text) });
  const sell = () => spareEtherSold(owner, { node: NODE, say: (text) => said.push(text) });
  const back = () => testDollarsBackAlone(owner, { node: NODE, say: (text) => said.push(text), looks: 1, every: 1 });
  try {
    return await work({ at, back, burns, credits, fetch9, fetches, said, sell, signed, swaps });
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

// Catches: a way back that stops for good a hair below the fee (0.000198 of 0.0002 on 2 January), a swap nobody needs, one that is done twice, and one
// while something is unsure.
test('a wallet short of test ETH swaps for it once before the way back, and only then', async () => {
  const ENOUGH = 2n * 10n ** 14n;
  const first = async ({ at }, refill) => {
    let swaps = 0;
    const done = feesForTheWayBack(owner, {
      node: NODE,
      refill: async () => {
        swaps += 1;
        await refill?.();
        at.ether = 5n * 10n ** 14n;
      },
    });
    return { swaps: () => swaps, done };
  };
  await withNetwork({ ether: ENOUGH - 1n }, async (net) => {
    const { done, swaps } = await first(net);
    await done;
    assert.equal(swaps(), 1);
    assert.equal(await net.back(), usd(17.47));
  });
  await withNetwork({ ether: ENOUGH }, async (net) => {
    const { done, swaps } = await first(net);
    await done;
    assert.equal(swaps(), 0);
  });
  await withNetwork({ ether: 1n }, async (net) => {
    const { done, swaps } = await first(net, () => Promise.reject(new Error('TEST the answer got lost')));
    await assert.rejects(done, /answer got lost/);
    assert.equal(swaps(), 1);
  });
  for (const [over, why] of [
    [{ waiting: 1 }, /still under way/],
    [{ chainId: 42_161 }, /another network/],
    [{ code: '0xef01' }, /isn't a plain wallet/],
  ])
    await withNetwork({ ether: 1n, ...over }, async (net) => {
      const { done, swaps } = await first(net);
      await assert.rejects(done, why);
      assert.equal(swaps(), 0, String(why));
    });
});

// Catches: a wallet that stays a contract after its swap and so blocks every later way back, also when the node still tells what was before.
test('a wallet left as a contract is a plain one again before the way back, even with a node that is behind', async () => {
  for (const behind of [0, 3])
    await withNetwork({ code: LENT, behind }, async ({ back, signed }) => {
      await assert.rejects(back(), /isn't a plain wallet/);
      assert.deepEqual(signed, []);
      await feesForTheWayBack(owner, { node: NODE, say: () => {} });
      assert.equal(await back(), usd(17.47));
      assert.deepEqual(signed, ['plain again', 'approve', 'depositForBurnWithHook']);
    });
}, 30_000);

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

// Catches: the test ETH that pays the next fees sold along, a swap to somebody else or at any price, and one that is done twice.
test('test ETH beyond the fees is sold once, to the same wallet, for nearly what was quoted', () =>
  withNetwork({}, async ({ at, sell, signed, swaps }) => {
    assert.equal(await sell(), usd(22.56));
    assert.equal(at.ether, 3n * 10n ** 14n);
    const [{ value, amountIn, recipient, amountOutMinimum }] = swaps;
    assert.equal(value, amountIn);
    assert.equal(recipient, owner.address);
    assert.equal(amountOutMinimum, usd(21.432));
    assert.equal(await sell(), 0n);
    assert.deepEqual(signed, ['exactInputSingle']);
  }));

// Catches: a second swap because the first one's answer is missing, and a green run although too little came or something was unsure.
test('a swap that is unsure, lost, failed or too small ends with an error, after one at most', async () => {
  for (const [over, why, times] of [
    [{ waiting: 1 }, /still under way/, 0],
    [{ chainId: 42_161 }, /another network/, 0],
    [{ lost: true }, /answer got lost/, 1],
    [{ status: '0x0' }, /failed/, 1],
    [{ brings: usd(20) }, /less than the 21\.432/, 1],
  ])
    await withNetwork(over, async ({ sell, swaps }) => {
      await assert.rejects(sell(), why);
      assert.equal(swaps.length, times, String(why));
    });
}, 60_000);

// Catches: a permission that lets more go, or to somebody else, or that stays open; one that the coin would refuse; and a second payment.
test('what the walks paid to somebody else comes back once, by a signature for exactly that much', async () => {
  await withNetwork({ theirs: usd(2.58) }, async ({ at, fetch9, fetches }) => {
    assert.equal(await fetch9(), usd(2.58));
    assert.equal(at.dollars, usd(23.05));
    const [from, to, value, validAfter, validBefore, nonce, v, r, s] = fetches[0].args;
    assert.deepEqual([fetches[0].to, from, to, value], [USDC, somebody.address, owner.address, usd(2.58)]);
    assert.ok(Number(validBefore) - Date.now() / 1000 <= 600);
    // The coin's own domain and words, as EIP-3009 writes them.
    const field = (name, type) => ({ name, type });
    const signer = await recoverTypedDataAddress({
      domain: { name: 'USD Coin', version: '2', chainId: 421_614, verifyingContract: USDC },
      types: {
        TransferWithAuthorization: [
          field('from', 'address'),
          field('to', 'address'),
          field('value', 'uint256'),
          field('validAfter', 'uint256'),
          field('validBefore', 'uint256'),
          field('nonce', 'bytes32'),
        ],
      },
      primaryType: 'TransferWithAuthorization',
      message: { from, to, value, validAfter, validBefore, nonce },
      signature: serializeSignature({ r, s, v: BigInt(v) }),
    });
    assert.equal(signer, somebody.address);
    assert.equal(await fetch9(), 0n);
    assert.equal(fetches.length, 1);
  });
  for (const over of [{ waiting: 1 }, { lost: true }])
    await withNetwork({ theirs: usd(2.58), ...over }, async ({ fetch9, fetches }) => {
      await assert.rejects(fetch9(), /still under way|answer got lost/);
      assert.equal(fetches.length, over.lost ? 1 : 0);
    });
});
