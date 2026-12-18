import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { Address, Hex } from 'viem';
import { AccountRegistry, MemoryAccountStore } from '../accounts/registry.js';
import { ProtocolChain } from './client.js';
import { chainIdentityReader } from './identity.js';

const CHAIN_ID = 31337;
const ZERO = '0x0000000000000000000000000000000000000000' as Address;
const ACCOUNT = '33333333-3333-4333-8333-333333333333';
const ADDRESS = '0x4444444444444444444444444444444444444444' as Address;
const Z32 = `0x${'0'.repeat(64)}`;

const genesisBlock = (hash: Hex) => ({
  number: '0x0',
  hash,
  parentHash: Z32,
  timestamp: '0x1',
  nonce: '0x0000000000000000',
  difficulty: '0x0',
  totalDifficulty: '0x0',
  gasLimit: '0x1c9c380',
  gasUsed: '0x0',
  miner: ZERO,
  extraData: '0x',
  logsBloom: `0x${'0'.repeat(512)}`,
  transactionsRoot: Z32,
  stateRoot: Z32,
  receiptsRoot: Z32,
  sha3Uncles: Z32,
  mixHash: Z32,
  size: '0x200',
  baseFeePerGas: '0x1',
  transactions: [],
  uncles: [],
});

let running: Server | null = null;
async function startChain(genesis: Hex, port = 0): Promise<number> {
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      const answer = (call: { id: number; method: string }) => ({
        jsonrpc: '2.0',
        id: call.id,
        result:
          call.method === 'eth_chainId'
            ? `0x${CHAIN_ID.toString(16)}`
            : call.method === 'eth_blockNumber'
              ? '0x0'
              : call.method === 'eth_getBlockByNumber'
                ? genesisBlock(genesis)
                : null,
      });
      const body = JSON.parse(raw) as { id: number; method: string } | { id: number; method: string }[];
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(Array.isArray(body) ? body.map(answer) : answer(body)));
    });
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  running = server;
  return (server.address() as AddressInfo).port;
}
async function stopChain(): Promise<void> {
  const server = running;
  running = null;
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
}
afterEach(stopChain);

describe('a TEST chain started again (over HTTP)', () => {
  it('reads a new genesis, and a deployment recorded after the restart carries the new one', async () => {
    const port = await startChain(`0x${'a1'.repeat(32)}`);
    const chain = new ProtocolChain({
      chainId: CHAIN_ID,
      rpcUrl: `http://127.0.0.1:${port}`,
      entryPoint: ZERO,
      factory: ZERO,
      implementation: ZERO,
    });
    const identity = chainIdentityReader(chain, 0);

    const store = new MemoryAccountStore();
    await store.upsert({
      userId: ACCOUNT,
      chainId: CHAIN_ID,
      address: ADDRESS,
      owner: ADDRESS,
      userSalt: Z32 as Hex,
      deployed: false,
      verifiedAt: null,
    });
    const accounts = new AccountRegistry(store, { chainId: CHAIN_ID }, identity);

    const first = await identity();
    expect(first).toMatchObject({ chainId: CHAIN_ID });
    expect(first.genesisHash).toMatch(/^0x[0-9a-f]{64}$/);
    await accounts.recordDeployment(ADDRESS);
    expect(await accounts.ownerOfRecord(ADDRESS)).toMatchObject({ deployed: true, deployedGenesisHash: first.genesisHash });

    await stopChain();
    await expect(identity()).rejects.toThrow();
    await startChain(`0x${'b2'.repeat(32)}`, port);
    const second = await identity();
    expect(second.chainId).toBe(CHAIN_ID);
    expect(second.genesisHash).toBe(`0x${'b2'.repeat(32)}`);
    expect(second.genesisHash).not.toBe(first.genesisHash);

    await accounts.recordDeployment(ADDRESS);
    expect(await accounts.ownerOfRecord(ADDRESS)).toMatchObject({ deployed: true, deployedGenesisHash: second.genesisHash });
  });
});
