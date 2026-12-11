import { describe, expect, it } from 'vitest';
import { MemoryLedger } from '../memory-ledger.js';
import { formatAmount, parseAmount } from '../money.js';
import type { PostRequest } from '../types.js';
import { recipes } from '../recipes/index.js';
import { fakeLedgerDoor, type DoorVerify } from './ledger-door.js';

const accept: DoorVerify = () => ({ service: 'svc-test', rejected: null });
const USER = '11111111-1111-4111-8111-111111111111';

const call = (door: typeof fetch, path: string, body: unknown) =>
  door(`http://ledger.test${path}`, { method: 'POST', headers: {}, body: JSON.stringify(body) });

const wire = (request: PostRequest) => ({
  ...request,
  entries: request.entries.map((e) => ({ ...e, amount: formatAmount(e.amount) })),
});
const deposit = (railRef: string, amount: string) =>
  wire(recipes.deposit({ userId: USER, assetId: 'USDT', amount: parseAmount(amount), rail: 'test', railRef }));

describe('fakeLedgerDoor answers as svc-ledger s2s-http does', () => {
  it('returns booked metadata on /trpc/txById', async () => {
    const ledger = new MemoryLedger();
    const door = fakeLedgerDoor(ledger, 'secret', accept);
    const posted = await (await call(door, '/trpc/post', deposit('door-meta-1', '2'))).json();
    const res = await call(door, '/trpc/txById', { txId: (posted as { txId: string }).txId });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      found: true,
      meta: { rail: 'test', railRef: 'door-meta-1' },
    });
  });
});
