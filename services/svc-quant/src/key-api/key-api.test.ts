import { expect, it } from 'vitest';
import { partial } from '@intafaced/service-kit/testing';
import { claimKeyIdempotency, createMemoryKeyIdempotencyRepository, refuseKeyCall, type QuantContext } from './key-api.js';

const principal = (scopes: string[]) => partial<NonNullable<QuantContext['principal']>>({ userId: 'u-1', kid: 'key-1', scopes });

// Catches: an API key that reaches a call outside the published list, or starts a run with a read-only key.
it('an API key calls only the published strategy addresses, each with its own permission', () => {
  expect(() => refuseKeyCall(principal(['quant:read']), ['studio.list'])).not.toThrow();
  expect(() => refuseKeyCall(principal(['quant:run']), ['backtest.start'])).not.toThrow();
  expect(() => refuseKeyCall(principal(['quant:read', 'quant:run']), ['studio.delete'])).toThrow(/not in the strategy API/);
  expect(() => refuseKeyCall(principal(['quant:read']), ['studio.list', 'backtest.start'])).toThrow(/"quant:run" is required/);
});

// Catches: one request key answering for two different runs.
it('a request key is good for one request: the same one again passes, another one is refused', async () => {
  const store = createMemoryKeyIdempotencyRepository();
  const ctx = partial<QuantContext>({ principal: principal(['quant:run']), idempotencyKeyHeader: 'run-1' });
  const start = (input: unknown) => claimKeyIdempotency(ctx, 'u-1', 'backtest.start', input, store, new Date(0));
  await start({ strategyId: 's-1' });
  await expect(start({ strategyId: 's-1' })).resolves.toBeUndefined();
  await expect(start({ strategyId: 's-2' })).rejects.toThrow(/used for a different request/);
});
