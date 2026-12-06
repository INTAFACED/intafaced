// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Repeat buy names its blocker where the person sees it, from the bank's auto-invest policy as it answers: scheduling
 * switched off reads "Automated investing is disabled", and scheduling on with no conversion connected reads "Conversion is
 * not connected"; neither offers the form. The blocked-room sweep (registry-blockers.pw.mjs) leans on this test: the TEST
 * stack switches scheduling on, so the sweep opens the form there and cannot see either line.
 */

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
let policy: unknown;
vi.mock('./components', async (original) => {
  const real = await original<typeof import('./components')>();
  const useBankRead = (procedure: string) => ({
    resource: procedure === 'autoInvest.policy' ? { status: 'ready', data: policy } : { status: 'loading' },
    reload: () => undefined,
  });
  return { ...real, useBankRead, useBankRecord: (record: { path: string }) => useBankRead(record.path) };
});
vi.mock('../session', async (original) => {
  const real = await original<typeof import('../session')>();
  return { ...real, useSession: () => ({ mode: 'Personal', api: {}, userId: 'TEST-user' }), useApi: () => ({}) };
});
import { RepeatBuy } from './repeat-buy';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

function draw(answer: { enabled: boolean; convertWired: boolean }) {
  policy = { ...answer, dcaRequiresConvert: true, inventsRates: false };
  root = createRoot(host);
  act(() => root?.render(<RepeatBuy asset="BTC" open={() => undefined} />));
  return host.textContent ?? '';
}

describe('Repeat buy names its blocker from the bank policy', () => {
  it('scheduling switched off: "Automated investing is disabled", and no form', () => {
    const text = draw({ enabled: false, convertWired: false });
    expect(text).toContain('Automated investing is disabled');
    expect(text).not.toContain('Conversion is not connected');
    expect(host.querySelector('select')).toBeNull();
  });

  it('scheduling on, no conversion connected: "Conversion is not connected", and no form', () => {
    const text = draw({ enabled: true, convertWired: false });
    expect(text).toContain('Conversion is not connected');
    expect(text).not.toContain('Automated investing is disabled');
    expect(host.querySelector('select')).toBeNull();
  });

  it('scheduling on and conversion connected: neither blocker line', () => {
    const text = draw({ enabled: true, convertWired: true });
    expect(text).not.toContain('Automated investing is disabled');
    expect(text).not.toContain('Conversion is not connected');
  });
});
