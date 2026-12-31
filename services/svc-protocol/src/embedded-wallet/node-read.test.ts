import { expect, it } from 'vitest';
import { embeddedWalletKey } from '@intafaced/contracts/protocol-embedded-wallet';
import { MemoryEmbeddedWalletStore } from './embedded.js';
import { walletNodeReader } from './node-read.js';

const PERSON = '11111111-1111-4111-8111-111111111111';
const CHAIN = 11155111;

// Catches: a node that changes its network while we run, and answers for the wrong one from then on.
it('asks a node again which network it is on, and reads nothing from one that changed it', async () => {
  const store = new MemoryEmbeddedWalletStore();
  await store.insert({
    userId: PERSON,
    idempotencyKey: embeddedWalletKey(PERSON),
    provider: 'turnkey',
    providerWalletId: 'sub/wallet',
    address: '0x1111111111111111111111111111111111111111',
    test: false,
    createdAt: new Date(),
  });
  let [at, on] = [1_000_000, CHAIN];
  const asked: string[] = [];
  const read = walletNodeReader({
    store,
    nodes: () => ({ kind: 'set', urls: new Map([[CHAIN, 'http://127.0.0.1:6262']]) }),
    post: async (_url, body) => {
      const { method } = JSON.parse(body);
      asked.push(method);
      return { result: method === 'eth_chainId' ? `0x${on.toString(16)}` : '0x100' };
    },
    now: () => at,
  });
  const block = () => read(PERSON, { chainId: CHAIN, method: 'eth_blockNumber', params: [] });
  expect(await block()).toEqual({ chainId: CHAIN, result: '0x100', error: null });
  at += 29_999;
  await block();
  expect(asked).toEqual(['eth_chainId', 'eth_blockNumber', 'eth_blockNumber']);
  on = 1;
  at += 1;
  asked.length = 0;
  await expect(block()).rejects.toMatchObject({ code: 'wallet.node_down' });
  await expect(block()).rejects.toMatchObject({ code: 'wallet.node_down' });
  expect(asked).toEqual(['eth_chainId', 'eth_chainId']);
  on = CHAIN;
  expect(await block()).toMatchObject({ result: '0x100' });
});
