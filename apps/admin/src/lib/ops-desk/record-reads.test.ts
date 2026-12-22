import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import type { FounderCallContext } from '@/lib/desk';
import { DESKS, allReads } from './catalog';
import { loadRead } from './server';

const ctx: FounderCallContext = {
  session: {
    userId: '11111111-1111-4111-8111-111111111111',
    accessToken: 'founder-access-token',
    refreshToken: 'r',
    expiresAt: '2030-01-01T00:00:00.000Z',
    issuedAt: '2026-01-01T00:00:00.000Z',
    csrf: 'c'.repeat(43),
  },
  config: { origin: 'https://admin.example', edgeUrl: 'http://edge:4000', key: Buffer.alloc(32, 1) },
};
const pools = allReads(DESKS.bank).find((r) => r.id === 'bank.pools')!;
const UNREADABLE = { kind: 'failed', message: 'svc-bank answered in a shape this console does not understand.' };
const answer = (data: unknown) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ result: { data } })),
  );
afterEach(() => vi.unstubAllGlobals());

const POOL = {
  id: '0b5f6a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b',
  assetId: 'USDC',
  kind: 'flexible',
  name: 'Flexible USDC',
  aprBps: 450,
  termDays: null,
  minDeposit: '10',
  payoutEvery: 'day',
  compounding: 'simple',
  rewardAssetId: 'USDC',
  yieldSource: 'pool_reserve',
  rateBands: null,
  commissionBps: null,
  capacity: null,
  unbondingDays: null,
};

describe('a desk read of a call with a record parses by that record', () => {
  it("earn pools: the record's answer reads; one without the minimum deposit the record requires does not", async () => {
    answer([POOL]);
    expect((await loadRead(ctx, pools)).part.kind).toBe('ok');
    const { minDeposit: _minDeposit, ...without } = POOL;
    answer([without]);
    expect((await loadRead(ctx, pools)).part).toMatchObject(UNREADABLE);
  });
  it('earn pools: a kind the record does not know is unreadable, never shown as a figure', async () => {
    answer([{ ...POOL, kind: 'something else' }]);
    expect((await loadRead(ctx, pools)).part).toMatchObject(UNREADABLE);
  });
});
