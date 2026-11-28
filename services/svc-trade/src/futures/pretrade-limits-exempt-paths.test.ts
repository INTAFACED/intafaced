/**
 * Reducing risk is never blocked by a pre-trade limit: the close, liquidation, ADL, settlement and reconcile modules
 * load and run with the limits and the credit mill unloadable, so no path through them can call either.
 * (Close through the position service and reduce-only spot orders are driven against Postgres in
 * pretrade-limits.money.test.ts: "close is never refused" and "a reduce-only order above TRADE_MAX_ORDER is never refused".)
 */
import { expect, it, vi } from 'vitest';

vi.mock('./pretrade-limits.js', () => {
  throw new Error('pretrade-limits loaded on a risk-reducing path');
});
vi.mock('./pretrade-credit.js', () => {
  throw new Error('pretrade-credit loaded on a risk-reducing path');
});

const RISK_REDUCING = [
  'close-planner',
  'liquidation-tick',
  'liquidation-planner',
  'adl-last-resort',
  'tick-stores',
  'dated-futures-settlement',
] as const;

/** Why an import failed, with the mock factory's own error vitest wraps it around. */
async function refusal(load: () => Promise<unknown>): Promise<string> {
  try {
    await load();
  } catch (err) {
    const e = err as Error & { cause?: unknown };
    return `${e.message} ${e.cause instanceof Error ? e.cause.message : String(e.cause ?? '')}`;
  }
  return 'loaded';
}

it('the limits and the credit mill cannot load here: the check is armed', async () => {
  expect(await refusal(() => import('./pretrade-limits.js'))).toMatch(/pretrade-limits loaded on a risk-reducing path/);
  expect(await refusal(() => import('./pretrade-credit.js'))).toMatch(/pretrade-credit loaded on a risk-reducing path/);
  // The open path does reach them: the position service loads the limits, so it cannot load here.
  expect(await refusal(() => import('./position-service.js'))).toMatch(/loaded on a risk-reducing path/);
});

for (const name of RISK_REDUCING) {
  it(`${name} loads with no pre-trade limit or credit mill anywhere beneath it`, async () => {
    const mod = (await import(`./${name}.js`)) as Record<string, unknown>;
    expect(Object.keys(mod).length).toBeGreaterThan(0);
  });
}
