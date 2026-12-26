import { expect, it, vi } from 'vitest';
import type { ApiResult } from '../../../shared/api';
import { tiersOf } from '../../../features/trade/risk/hurt';

const answer = {
  venueId: 'here',
  asOf: '2026-12-26T04:52:28.102Z',
  symbol: 'BTC-PERP',
  tiers: [
    { fromNotional: '0', maxLeverageBps: 400_000, maintenanceRate: '0.0125', maintenanceDeduction: '0' },
    { fromNotional: '150000000', maxLeverageBps: 200_000, maintenanceRate: '0.025', maintenanceDeduction: '1875000' },
  ],
  reason: null,
  test: true,
};
const asked = vi.hoisted(() => vi.fn());
vi.mock('../market', async () => {
  const { derive, perKey } = await import('../store');
  return { publicState: perKey((symbol) => derive(() => ({ symbol, tickSize: '1', session: { known: false } }))) };
});
vi.mock('../services', async () => {
  const { derive } = await import('../store');
  return {
    api: { read: () => ({ rest: asked }) },
    read: (_key: string, load: (signal: AbortSignal) => ApiResult<unknown>) =>
      derive(() => {
        const now = load(new AbortController().signal);
        return { data: now.ok ? now.data : null, failure: null, at: 0 };
      }),
  };
});

// Catches: the steps of a market that has several read without what is taken off at each, so that no margin could ever be worked out from them.
it('reads every step of a market whole, as the exchange answers it', async () => {
  asked.mockImplementation((_path, schema) => ({ ok: true, data: schema.parse(answer) }));
  const { marginRules } = await import('./steps');
  expect(tiersOf(marginRules('BTC-PERP').read())).toHaveLength(2);
  expect(asked).toHaveBeenCalledWith('/venue/risk-limits', expect.anything(), expect.objectContaining({ query: { symbol: 'BTC-PERP' } }));
  // another market's answer, or none, is no rule for this one
  expect(marginRules('ETH-PERP').read()).toBeNull();
});
