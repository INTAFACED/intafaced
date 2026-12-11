import { describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import { serviceAuthHeadersForBody } from '@intafaced/contracts';
import { parseAmount, type Amount } from '@intafaced/ledger-client';
import { registerInternalStake } from './internal-stake.js';
import { accessTierFor, feeDiscountBps, DEFAULT_FEE_DISCOUNT_SCHEDULE } from './economics/staking.js';

const SECRET = 'test-internal-secret-for-token-stake-gate';
const USER = '11111111-1111-4111-8111-111111111111';

async function build(staked: Amount) {
  const app = Fastify();
  registerInternalStake(app, {
    internalSecret: SECRET,
    accessOf: vi.fn(async () => ({
      staked,
      tier: accessTierFor(staked),
      feeDiscountBps: feeDiscountBps(staked, DEFAULT_FEE_DISCOUNT_SCHEDULE),
    })),
  });
  await app.ready();
  return app;
}

const EMPTY = '';
const s2s = (service: string) => serviceAuthHeadersForBody(service, SECRET, EMPTY);

const get = (app: Awaited<ReturnType<typeof build>>, headers?: Record<string, string>) =>
  app.inject({ method: 'GET', url: `/internal/stake/${USER}`, headers });

describe('GET /internal/stake/:userId', () => {
  it('401 without service auth', async () => {
    const app = await build(parseAmount('10000'));
    const res = await get(app);
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('token.unauthenticated');
    await app.close();
  });

  it.each([
    ['0', 'Base', 0],
    ['1000', 'Initiate', 1],
    ['10000', 'Operator', 3],
    ['100000', 'Architect', 10],
    ['1000000', 'Sovereign', 50],
  ])('200 with a serialisable body for a %s stake (%s, %i vendor slots)', async (amount, tierName, vendorSlots) => {
    const app = await build(parseAmount(amount));
    const res = await get(app, s2s('svc-academy'));

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.tier.name).toBe(tierName);
    expect(body.tier.vendorSlots).toBe(vendorSlots);
    expect(body.tier.minStake).toBe(amount);
    await app.close();
  });

  it('round-trips `staked` through parseAmount to the original amount', async () => {
    const staked = parseAmount('12345.678');
    const app = await build(staked);
    const res = await get(app, s2s('svc-trade'));

    expect(res.statusCode).toBe(200);
    expect(res.json().staked).toBe('12345.678');
    expect(parseAmount(res.json().staked)).toBe(staked);
    expect(res.json().staked).not.toBe(staked.toString());
    await app.close();
  });

  it('carries the fee discount for the stake', async () => {
    const staked = parseAmount('100000');
    const app = await build(staked);
    const res = await get(app, s2s('svc-trade'));
    expect(res.json().feeDiscountBps).toBe(feeDiscountBps(staked, DEFAULT_FEE_DISCOUNT_SCHEDULE));
    await app.close();
  });
});
