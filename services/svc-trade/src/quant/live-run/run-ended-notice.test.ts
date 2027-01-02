import { expect, it } from 'vitest';
import { MemoryEventBus, type PayloadOf } from '@intafaced/events';
import { busRunEnded } from './run-ended-notice.js';

const ENDED: PayloadOf<'strategyRunEnded'> = {
  endKey: 'strategy-run-ended:0d8d6c1e-1111-4111-8111-111111111111',
  userId: '11111111-1111-4111-8111-111111111111',
  runId: '0d8d6c1e-1111-4111-8111-111111111111',
  name: 'TEST trend',
  symbol: 'BTC-PERP',
  reason: 'daily_loss',
  endedAt: '2026-12-31T03:00:00.000Z',
};

// Catches: "what it held is being closed" about an idea that held nothing, because only those an assistant prepared were looked at, and a message that
// never leaves because the exchange doesn't answer.
it('looks at what every idea still holds before it says that it ended, and says it also when nobody can look', async () => {
  const bus = new MemoryEventBus('svc-trade');
  for (const state of ['closed', 'closing', null] as const) {
    const exposureAtStop = async () => state ?? Promise.reject(new Error('TEST: away'));
    await busRunEnded(bus, { exposureAtStop })(ENDED);
  }
  expect(bus.emitted('strategyRunEnded').map(({ payload }) => payload.exposure?.state)).toEqual(['closed', 'closing', 'unknown']);
});
