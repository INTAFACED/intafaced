import { expect, it } from 'vitest';
import { until } from './wait.js';

it('reports the exact last amount on timeout without changing successful reads or errors', async () => {
  const value = { balances: [9007199254740993n] };
  await expect(until('payment', () => value, { seconds: -1, good: () => false, told: () => 'pending' })).rejects.toThrow(
    'payment did not happen in -1 s; last seen: {"balances":["9007199254740993"]}\npending',
  );
  await expect(
    until(
      'payment',
      () => value,
      () => true,
    ),
  ).resolves.toBe(value);
  const failed = new Error('read failed');
  await expect(
    until(
      'payment',
      () => Promise.reject(failed),
      () => true,
    ),
  ).rejects.toBe(failed);
});
