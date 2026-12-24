import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import { createPublicClient, custom, getAddress, type Address } from 'viem';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { TRPCError } from '@intafaced/contracts/trpc';
import { createPqAccountRouter, type PqAccountRouterDeps } from './router.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const EDGE_SECRET = 'a-protocol-pq-relay-cap-test-edge-secret';
const edge = createEdgeContext({
  secret: EDGE_SECRET,
  internalSecret: 'a-protocol-pq-relay-cap-test-internal',
  serviceName: 'svc-protocol',
});
function signedIn(userId: string) {
  const raw = encodePrincipal({
    sub: userId,
    userId,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['protocol:read'],
    tier: 'none',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
  } as Principal);
  return edge({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    },
    id: `req-${userId}`,
  });
}

const person = (n: number) => `77777777-7777-4777-8777-${String(n).padStart(12, '0')}`;
const walletOf = (userId: string): Address => getAddress(`0x${userId.replace(/-/g, '').padStart(40, '0')}`);
const FACTORY = getAddress('0x00000000000000000000000000000000000f4c70');
const MAIN = `0x${'a1'.repeat(32)}`;
const BACKUP = `0x${'b2'.repeat(32)}`;
const SIGNATURE = `0x${'11'.repeat(64)}1b`;
const turnOnInput = (deadline = '1800000000') => ({ mainKey: MAIN, backupKey: BACKUP, deadline, signature: SIGNATURE });

class DaySends {
  readonly rows = new Map<string, { userId: string; day: string }>();
  async take(input: { key: string; userId: string; day: string }, cap: number, perPerson: number) {
    const today = [...this.rows.values()].filter((r) => r.day === input.day);
    if (this.rows.get(input.key)?.day === input.day) return { count: today.length };
    if (today.length >= cap) return { refusedBy: 'cap' as const, count: today.length };
    if (today.filter((r) => r.userId === input.userId).length >= perPerson) return { refusedBy: 'person' as const, count: today.length };
    this.rows.set(input.key, { userId: input.userId, day: input.day });
    return { count: today.length + 1 };
  }
}

const minedReceipt = (hash: string) => ({
  blockHash: `0x${'0b'.repeat(32)}`,
  blockNumber: '0x1',
  contractAddress: null,
  cumulativeGasUsed: '0x5208',
  effectiveGasPrice: '0x1',
  from: FACTORY,
  gasUsed: '0x5208',
  logs: [],
  logsBloom: `0x${'0'.repeat(512)}`,
  status: '0x1',
  to: FACTORY,
  transactionHash: hash,
  transactionIndex: '0x0',
  type: '0x2',
});

const unseenChain = createPublicClient({
  pollingInterval: 10,
  transport: custom(
    {
      async request({ method, params }: { method: string; params?: unknown }) {
        if (method === 'eth_call') return `0x${'0'.repeat(64)}`;
        if (method === 'eth_blockNumber') return '0x1';
        if (method === 'eth_getTransactionReceipt') return minedReceipt(String(Array.isArray(params) ? params[0] : ''));
        throw new Error(`TEST: the stand-in chain does not answer ${method}`);
      },
    },
    { retryCount: 0 },
  ),
});

function setup(cap: number, relayUp: () => boolean = () => true) {
  const posted: unknown[] = [];
  const setting = { factory: FACTORY, relayUrl: 'http://relayer.invalid', relaySendsPerDay: cap };
  const capped = { relaySends: new DaySends() };
  const deps: PqAccountRouterDeps = {
    ...capped,
    chain: () => unseenChain,
    chainId: () => 84532,
    rpcUrl: () => 'http://127.0.0.1:8545',
    setting: () => setting,
    wallets: {
      find: async (userId: string) => ({
        userId,
        idempotencyKey: `wallet:embedded:${userId}`,
        provider: 'test',
        providerWalletId: `w-${userId}`,
        address: walletOf(userId),
        test: true,
        createdAt: new Date(0),
      }),
    },
    spend: async () => undefined,
    post: async (_url: string, body: unknown) => {
      if (!relayUp()) throw new Error('TEST: the relayer is down');
      posted.push(body);
      return { status: 200, body: { hash: `0x${String(posted.length).padStart(64, '0')}` } };
    },
    toTrpcError: (err: unknown) => new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: String(err) }),
  };
  const router = createPqAccountRouter(deps);
  return { posted, turnOn: (userId: string, input = turnOnInput()) => router.createCaller(signedIn(userId)).turnOn(input) };
}

const SENT = { code: 'CONFLICT', message: expect.stringMatching(/^protocol\.pq_account_pending:/) };
const SPENT = { code: 'TOO_MANY_REQUESTS', message: expect.stringMatching(/^protocol\.pq_relay_spent:/) };

describe('the post-quantum account relayer is capped per day (#13748)', () => {
  it('sends no more than the platform cap in a day, however many people ask', async () => {
    const { posted, turnOn } = setup(3);
    for (const n of [1, 2, 3]) await expect(turnOn(person(n))).rejects.toMatchObject(SENT);
    for (const n of [4, 5]) await expect(turnOn(person(n))).rejects.toMatchObject(SPENT);
    expect(posted).toHaveLength(3);
  });

  it('holds one person to their share of the day, and leaves the rest for everyone else', async () => {
    const { posted, turnOn } = setup(20);
    await expect(turnOn(person(1), turnOnInput('1800000001'))).rejects.toMatchObject(SENT);
    await expect(turnOn(person(1), turnOnInput('1800000002'))).rejects.toMatchObject(SENT);
    await expect(turnOn(person(1), turnOnInput('1800000003'))).rejects.toMatchObject(SPENT);
    await expect(turnOn(person(2), turnOnInput('1800000003'))).rejects.toMatchObject(SENT);
    expect(posted).toHaveLength(3);
  });

  it('counts the same signed call once, so a retry after the relayer was down costs nothing more', async () => {
    let up = false;
    const { posted, turnOn } = setup(1, () => up);
    await expect(turnOn(person(1))).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    up = true;
    await expect(turnOn(person(1))).rejects.toMatchObject(SENT);
    await expect(turnOn(person(2))).rejects.toMatchObject(SPENT);
    expect(posted).toHaveLength(1);
  });
});
