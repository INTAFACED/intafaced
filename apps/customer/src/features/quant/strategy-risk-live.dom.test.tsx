// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { QuantRiskScreen, QuantStrategyDetail } from '@intafaced/contracts/quant-algo';
import { QUANT_RISK_GET, QUANT_RISK_TRADING } from '@intafaced/contracts/quant-strategy-settings-procedures';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// J-algo-dev-06 #5 on the risk screen: while the platform live flag is off the screen says live is off in words; with
// it on, the switch turns on only with every cap set and the wallet's signed agent permission, and a refusal for a
// missing permission names it while the switch stays off. Every figure is TEST.
const SET: QuantRiskScreen = {
  strategyId: 's-test',
  caps: { depositPercent: '10', maxPositionNotional: '10', maxDailyLoss: '10', equityFloor: '10' },
  floorPolicy: 'reduce_only',
  unset: [],
  trading: { on: false, version: null, offByNewVersion: false },
  latestVersion: 2,
  liveEnabled: false,
  updatedAt: '2026-12-06T00:00:00.000Z',
};
type Reply = { ok: true; data: QuantRiskScreen } | { ok: false; reason: string; message: string };
let screen: QuantRiskScreen = SET;
let trading: Reply = { ok: true, data: SET };
const call = vi.fn(async (record: { name: string }, _input: unknown): Promise<Reply> =>
  record.name === QUANT_RISK_TRADING.name ? trading : { ok: true, data: screen },
);
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('../session/session', () => {
  const api = { call };
  return { useApi: () => api, useSession: () => ({ userId: 'u-test' }) };
});

const { StrategyRisk } = await import('./StrategyRisk');

async function mount() {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<StrategyRisk strategy={{ id: 's-test' } as QuantStrategyDetail} />));
  await act(async () => {});
  return host;
}
const text = (host: HTMLElement, id: string) => host.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;
const toggle = (host: HTMLElement) => host.querySelector<HTMLInputElement>('input[role="switch"]')!;

beforeEach(() => {
  call.mockClear();
  screen = SET;
  trading = { ok: true, data: SET };
});

describe('J-algo-dev-06 #5: the risk screen and the live flag', () => {
  it('J-algo-dev-06 #5 while the platform live flag is off the screen says live is off in words', async () => {
    const host = await mount();
    expect(call).toHaveBeenCalledWith(QUANT_RISK_GET, { strategyId: 's-test' }, expect.anything());
    expect(text(host, 'quant-risk-live')).toBe(
      'Live trading for strategies is off on INTAFACED, so nothing this strategy does is placed live, whatever this switch says.',
    );
    expect(host.querySelector('[data-testid="quant-risk-live"]')?.getAttribute('data-live')).toBe('false');
  });

  it('J-algo-dev-06 #5 with live on and every cap set, a missing signed agent permission is named and the switch stays off', async () => {
    screen = { ...SET, liveEnabled: true };
    trading = {
      ok: false,
      reason: 'refused',
      message:
        'quant.agent_permission_unsigned — trading stays off — your wallet has not signed the agent permission for version 2 on its sub-account',
    };
    const host = await mount();
    expect(text(host, 'quant-risk-live')).toBe(
      'Live trading for strategies is on. The switch turns on only with every cap set and your wallet’s signed agent permission for this version on its sub-account.',
    );
    await act(async () => toggle(host).click());
    expect(call).toHaveBeenCalledWith(QUANT_RISK_TRADING, { strategyId: 's-test', on: true });
    expect(text(host, 'quant-risk-refusal')).toBe(
      'Trading stays off. Your wallet has not signed the agent permission for version 2 on its sub-account; sign it when you deploy, then turn trading on.',
    );
    expect(toggle(host).getAttribute('aria-checked')).toBe('false');
  });

  it('J-algo-dev-06 #5 a permission that could not be read is said so, never shown as signed', async () => {
    screen = { ...SET, liveEnabled: true };
    trading = {
      ok: false,
      reason: 'refused',
      message:
        'quant.agent_permission_unavailable — the trading switch stays off — svc-trade did not answer within its record, so the agent permission can’t be read',
    };
    const host = await mount();
    await act(async () => toggle(host).click());
    expect(text(host, 'quant-risk-refusal')).toBe(
      'Trading stays off. Your agent permission could not be read just now, so it is not treated as signed. Try again.',
    );
    expect(toggle(host).getAttribute('aria-checked')).toBe('false');
  });

  it('J-algo-dev-06 #5 with every cap set and the permission signed, the switch turns on for the version', async () => {
    screen = { ...SET, liveEnabled: true };
    trading = { ok: true, data: { ...SET, liveEnabled: true, trading: { on: true, version: 2, offByNewVersion: false } } };
    const host = await mount();
    await act(async () => toggle(host).click());
    expect(toggle(host).getAttribute('aria-checked')).toBe('true');
    expect(text(host, 'quant-risk-trading')).toBe('Trading is on for version 2.');
    expect(text(host, 'quant-risk-refusal')).toBeNull();
  });
});
