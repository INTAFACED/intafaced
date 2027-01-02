import http from 'node:http';
import { afterEach, expect, it, vi } from 'vitest';
import { getAddress, keccak256, pad, toHex, zeroAddress } from 'viem';
import { startChainDeposits } from '@intafaced/venue-sim';
import { freshFiles } from './fresh-file.testkit.js';
import { PracticeStore } from './store.js';

const freshFile = freshFiles();
const address = (n: number) => toHex(n, { size: 20 });
const [sender, recipient, external] = [address(10), address(11), address(12)];
const route = { chainId: 84532, token: address(20), tokenDecimals: 6, address: address(21), asset: 'USDC' };
const transfer = (from: string, to: string, index: number, value = 20010000n, block = 1) => ({
  address: route.token,
  topics: [keccak256(toHex('Transfer(address,address,uint256)')), pad(from as `0x${string}`), pad(to as `0x${string}`)],
  data: toHex(value, { size: 32 }),
  blockNumber: toHex(block),
  transactionHash: toHex(index, { size: 32 }),
  logIndex: '0x0',
  removed: false,
});
const servers: http.Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

// One mined block. Reopening the file replays the same logs, even after the wallet has spent all its coins.
async function chain() {
  const file = freshFile();
  const sent: unknown[] = [];
  const seen = vi.fn(async (a: string) => a.toLowerCase() === recipient);
  const sim = {
    venue: { id: 'practice' },
    pendingWithdrawals: () => [],
    credit: vi.fn(),
    trackChainDeposit: vi.fn(),
    settleWithdrawal: vi.fn(),
  };
  const state = {
    version: 'anvil',
    chainId: route.chainId,
    pending: 0,
    nonce: 0,
    outgoing: 0,
    gas: 0n,
    dollars: 20010000n,
    logs: [transfer(sender, recipient, 1)],
    loseReply: false,
    head: 1,
  };
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const { id, method, params } = JSON.parse(body);
    const result: Record<string, unknown> = {
      eth_chainId: toHex(state.chainId),
      web3_clientVersion: state.version,
      anvil_impersonateAccount: true,
      anvil_setBalance: true,
      eth_blockNumber: toHex(state.head),
      eth_getLogs: params?.[0]?.topics?.[2]
        ? []
        : state.logs.filter(
            (l) => Number(l.blockNumber) >= Number(params?.[0]?.fromBlock) && Number(l.blockNumber) <= Number(params?.[0]?.toBlock),
          ),
      eth_getTransactionCount: toHex(params?.[0] === recipient ? state.outgoing : params?.[1] === 'pending' ? state.pending : state.nonce),
      eth_getBalance: toHex(state.gas),
      eth_call: toHex(state.dollars, { size: 32 }),
      eth_sendTransaction: toHex(7, { size: 32 }),
    };
    if (method === 'eth_sendTransaction') {
      sent.push(params[0]);
      state.pending++;
      if (state.loseReply) {
        res.end(JSON.stringify({ id, jsonrpc: '2.0', error: { code: -32602, message: 'lost reply' } }));
        return;
      }
    }
    res.end(JSON.stringify({ id, jsonrpc: '2.0', result: result[method] }));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const rpcUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const run = async (makesDollars = true) => {
    const store = new PracticeStore(file);
    const log = vi.fn();
    try {
      const stop = await startChainDeposits({ sim, route, rpcUrl, makesDollars, feeCoins: { ...store.feeCoins, eligible: seen }, log });
      stop();
    } finally {
      store.close();
    }
    return log.mock.calls.map(([entry]) => entry.msg);
  };
  return { sim, state, sent, seen, run };
}

// Catches: paying a pasted destination, crediting the recipient's Trading, or paying twice when two transfers arrive together.
it('pays the TEST wallet once from the venue, and moves no dollars', async () => {
  const { sim, state, sent, seen, run } = await chain();
  state.logs.push(transfer(sender, external, 2), transfer(route.address, recipient, 3));
  expect(await run()).toEqual(['test-venue.network_fee_sent']);
  state.nonce = state.pending;
  state.gas = 10n ** 15n;
  await run();
  state.gas = 0n;
  await run();
  expect(seen).toHaveBeenCalledWith(getAddress(external));
  expect(sent).toEqual([{ from: route.address, to: recipient, value: toHex(10n ** 15n), nonce: '0x0' }]);
  expect(sim.credit).not.toHaveBeenCalled();
  expect(sim.trackChainDeposit).not.toHaveBeenCalled();
  expect(sim.settleWithdrawal).not.toHaveBeenCalled();
});

// Catches: the node accepted the payment and lost its reply, and a restart finds it pending or already spent.
it('keeps the same payment across a lost reply and a restart', async () => {
  const { state, sent, run } = await chain();
  state.loseReply = true;
  expect(await run()).toContain('test-venue.chain_unreachable');
  state.loseReply = false;
  await run();
  state.nonce = state.pending;
  state.outgoing++;
  await run();
  expect(sent).toHaveLength(1);
});

// Catches: a provider outage swallowing the receipt, or an unrelated venue payment being counted as the missing coins.
it('tries again after a provider outage and a payment dropped before mining', async () => {
  const { state, sent, seen, run } = await chain();
  seen.mockRejectedValueOnce(new Error('not ready'));
  expect(await run()).toContain('test-venue.chain_unreachable');
  expect(sent).toEqual([]);
  expect(await run()).toContain('test-venue.network_fee_sent');
  state.nonce = state.pending; // a different venue payment took its place, leaving the wallet empty and untouched
  expect(await run()).toContain('test-venue.network_fee_sent');
  expect(sent).toMatchObject([{ nonce: '0x0' }, { nonce: '0x1' }]);
  state.nonce = state.pending;
  state.gas = 10n ** 15n;
  expect(await run()).toEqual([]);
});

// Catches: free coins on a mint, a removed transfer, or anything but a funded practice wallet on the local TEST chain.
it('requires a spendable receipt on the configured practice chain', async () => {
  const { state, seen, sent, run } = await chain();
  await run(false);
  state.version = 'other';
  expect(await run()).toContain('test-venue.chain_unreachable');
  state.version = 'anvil';
  state.chainId++;
  expect(await run()).toContain('test-venue.chain_unreachable');
  state.chainId--;
  state.logs = [
    transfer(sender, recipient, 1, 0n),
    transfer(zeroAddress, recipient, 2),
    transfer(recipient, recipient, 3),
    transfer(sender, route.address, 4),
    transfer(sender, zeroAddress, 5),
    { ...transfer(sender, recipient, 6), removed: true },
  ];
  await run();
  expect(seen).not.toHaveBeenCalled();
  state.dollars = 0n;
  state.logs = [transfer(sender, recipient, 7)];
  await run();
  state.dollars = 1n;
  state.logs = [transfer(sender, recipient, 8)];
  state.gas = 10n ** 15n / 2n;
  await run();
  expect(sent).toEqual([]);
});

// Catches: a start that asks about a wallet once for each transfer to it. The beta's door stayed shut ten seconds longer for that (1 Jan 2027).
it('asks about a wallet once in a pass, however often it was paid', async () => {
  const { state, sent, seen, run } = await chain();
  state.logs = [...Array.from({ length: 50 }, (_, i) => transfer(sender, external, 100 + i)), transfer(sender, recipient, 1)];
  expect(await run()).toEqual(['test-venue.network_fee_sent']);
  expect(seen.mock.calls).toEqual([[getAddress(external)], [getAddress(recipient)]]);
  expect(sent).toHaveLength(1);
  await run();
  expect(seen.mock.calls.filter(([a]) => a === getAddress(external))).toHaveLength(2);
});

// Catches: all transfers since the first block in one answer. Past 10 MB the client refuses it, and from then on nobody got coins (2 Jan 2027).
it('still pays when the chain holds more transfers than one answer can carry', async () => {
  const { state, sent, run } = await chain();
  state.head = 25_000;
  state.logs = Array.from({ length: state.head }, (_, i) => transfer(sender, external, 100 + i, 1n, i + 1));
  state.logs.push(transfer(sender, recipient, 1, 1n, state.head));
  expect(JSON.stringify(state.logs).length).toBeGreaterThan(10 * 1024 * 1024);
  expect(await run()).toEqual(['test-venue.network_fee_sent']);
  state.nonce = state.pending;
  state.gas = 10n ** 15n;
  expect(await run()).toEqual([]);
  expect(sent).toHaveLength(1);
}, 30_000);
