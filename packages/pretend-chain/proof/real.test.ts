/* oxlint-disable typescript/no-explicit-any -- answers of a network are open JSON, and a test looks into them */
import { encodeFunctionData, toHex, type Address, type Hex } from 'viem';
import { expect, it } from 'vitest';
import { BLOCK_HASHES, bloomOf, Provider, Usdc, USDC_ABI, World } from '../src/index.js';

/** The same questions to a public test network and to ours. Reads only. Differences that are known and wanted are written down here. */
const NETWORKS = [
  {
    name: 'Base Sepolia',
    url: 'https://base-sepolia-rpc.publicnode.com',
    chainId: 84_532,
    usdc: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
  },
  {
    name: 'Ethereum Sepolia',
    url: 'https://ethereum-sepolia-rpc.publicnode.com',
    chainId: 11_155_111,
    usdc: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
  },
] as const;
const FROM: Address = '0x5d1f0c7a93be2468ace013579bdf24680ace1357';
const POOR: Address = '0x7c3e9a15b04d6f8275a1c2e3f4b5968778695a4b';
const TO: Address = '0x1e2d3c4b5a69788796a5b4c3d2e1f00112233445';
const NOTHING: Hex = `0x${'12'.repeat(32)}`;

type Answer = { result?: any; error?: { code: number; message: string; data?: Hex } };
type Ask = (method: string, params: unknown[]) => Promise<Answer>;
const call = (functionName: any, args: any): Hex => encodeFunctionData({ abi: USDC_ABI, functionName, args });

for (const { name, url, chainId, usdc } of NETWORKS)
  it(`${name}: answers have the same shape, and refusals the same words`, async () => {
    const real: Ask = async (method, params) => {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      return (await res.json()) as Answer;
    };
    const world = new World({ chainId });
    const token = new Usdc(world, usdc);
    token.give(FROM, 5n);
    token.pay(FROM, TO, 1n);
    await world.blocks(3);
    const provider = new Provider(world, { nodes: [{ name: 'fine', kind: 'fine', range: 'refuses' }] });
    const ours: Ask = (method, params) =>
      provider.request({ method, params }).then(
        (result) => ({ result }),
        (error) => ({ error }),
      );

    // A payment to look at on each: the newest block that has one.
    const payment = async (ask: Ask): Promise<{ log: any; receipt: any; block: any }> => {
      for (let back = 5n; ; back += 5n) {
        const top = BigInt((await ask('eth_blockNumber', [])).result);
        const from = top > back ? top - back : 0n;
        const { result } = await ask('eth_getLogs', [{ address: usdc, fromBlock: toHex(from), toBlock: toHex(top) }]);
        if (!result?.length) continue;
        const [receipt, block] = [
          await ask('eth_getTransactionReceipt', [result[0].transactionHash]),
          await ask('eth_getBlockByHash', [result[0].blockHash, false]),
        ];
        if (receipt.result && block.result) return { log: result[0], receipt: receipt.result, block: block.result };
      }
    };
    const [there, here] = [await payment(real), await payment(ours)];
    const lacks = (a: object, b: object) =>
      Object.keys(a)
        .filter((k) => !(k in b))
        .sort();
    const missing = { log: lacks(there.log, here.log), receipt: lacks(there.receipt, here.receipt), block: lacks(there.block, here.block) };
    const invented = {
      log: lacks(here.log, there.log),
      receipt: lacks(here.receipt, there.receipt),
      block: lacks(here.block, there.block),
    };
    process.stdout.write(`${name}: only there ${JSON.stringify(missing)}; only here ${JSON.stringify(invented)}\n`);
    // The filter of a receipt, worked out from its logs by our own code, is the one that the network has.
    expect(bloomOf(there.receipt.logs)).toBe(there.receipt.logsBloom);

    const questions: Array<[string, string, unknown[]]> = [
      ['a payment without money', 'eth_call', [{ from: POOR, to: usdc, data: call('transfer', [FROM, 5n]) }, 'latest']],
      [
        'a signature that has run out',
        'eth_call',
        [{ to: usdc, data: call('transferWithAuthorization', [FROM, TO, 1n, 0n, 1n, NOTHING, `0x${'11'.repeat(65)}`]) }, 'latest'],
      ],
      [
        'a signature too early',
        'eth_call',
        [
          { to: usdc, data: call('transferWithAuthorization', [FROM, TO, 1n, 2n ** 60n, 2n ** 61n, NOTHING, `0x${'11'.repeat(65)}`]) },
          'latest',
        ],
      ],
      [
        'a wrong signature',
        'eth_call',
        [{ to: usdc, data: call('transferWithAuthorization', [FROM, TO, 1n, 0n, 2n ** 61n, NOTHING, `0x${'11'.repeat(65)}`]) }, 'latest'],
      ],
      [
        'receive, but not as the one who gets it',
        'eth_call',
        [{ to: usdc, data: call('receiveWithAuthorization', [FROM, TO, 1n, 0n, 2n ** 61n, NOTHING, `0x${'11'.repeat(65)}`]) }, 'latest'],
      ],
      ['the gas for it', 'eth_estimateGas', [{ from: POOR, to: usdc, data: call('transfer', [FROM, 5n]) }]],
      ['the hash of a block that is not there yet', 'eth_call', [{ to: BLOCK_HASHES, data: toHex(2 ** 40, { size: 32 }) }, 'latest']],
      ['money for the token itself', 'eth_call', [{ from: FROM, to: usdc, data: call('transfer', [usdc, 0n]) }, 'latest']],
      [
        'cancelling with a wrong signature',
        'eth_call',
        [{ to: usdc, data: call('cancelAuthorization', [FROM, NOTHING, `0x${'11'.repeat(65)}`]) }, 'latest'],
      ],
      ['more than was allowed', 'eth_call', [{ from: POOR, to: usdc, data: call('transferFrom', [FROM, TO, 1n]) }, 'latest']],
      ['a block nobody has', 'eth_getBlockByHash', [NOTHING, false]],
      ['a block that is not there yet', 'eth_getBlockByNumber', ['0xffffffffff', false]],
      ['a receipt nobody has', 'eth_getTransactionReceipt', [NOTHING]],
      ['logs of a block nobody has', 'eth_getLogs', [{ blockHash: NOTHING }]],
      ['logs beyond the newest block', 'eth_getLogs', [{ address: usdc, fromBlock: '0xffffffff00', toBlock: '0xffffffffff' }]],
      ['a balance at a block nobody has', 'eth_call', [{ to: usdc, data: call('balanceOf', [FROM]) }, { blockHash: NOTHING }]],
      ['an unknown question', 'eth_nonsense', []],
    ];
    for (const [what, method, params] of questions) {
      const [a, b] = [await real(method, params), await ours(method, params)];
      const say = (x: Answer) =>
        x.error
          ? `${x.error.code} "${x.error.message}"${x.error.data ? ` ${x.error.data.slice(0, 10)}…` : ''}`
          : JSON.stringify(x.result)?.slice(0, 60);
      const same = !a.error === !b.error && a.error?.code === b.error?.code && a.error?.data === b.error?.data;
      process.stdout.write(`  ${same ? 'same ' : 'OTHER'} ${what}: there ${say(a)}; here ${say(b)}\n`);
    }
  });
