// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ApiResult } from '../../../shared/api';
import { TakeFailureNote } from './TakeOffer';
import { takeFailureKind, takeRefusalIsDefinite } from './p2p-model';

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

type Failure = Extract<ApiResult<unknown>, { ok: false }>;
const refused = (code: string, p2pLimit?: Failure['p2pLimit']): Failure => ({
  ok: false,
  reason: 'error',
  message: 'service text',
  code,
  status: 409,
  ...(p2pLimit ? { p2pLimit } : {}),
});

async function note(failure: Failure) {
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<TakeFailureNote failure={failure} context="quote" />));
  return host.querySelector<HTMLElement>('[data-testid="take-failure"]')!;
}

describe('take limits in plain words (P-trade-orders-03, P-disputes-security-15)', () => {
  it('gives the pair bounds and says the limit has no end time', async () => {
    const shown = await note(refused('p2p.pair_limit_exceeded', { until: null, min: '10', max: '500', currency: 'EUR' }));
    expect(shown.textContent).toContain('between 10 and 500 EUR');
    expect(shown.textContent).toContain('no end time');
  });

  it('gives what is left today and when the daily allowance starts again, with the way to raise it', async () => {
    const shown = await note(
      refused('p2p.verification_daily_limit', { until: '2026-10-24T00:00:00.000Z', remaining: '11.6', currency: 'EUR' }),
    );
    expect(shown.dataset.kind).toBe('verificationLimit');
    expect(shown.textContent).toContain('11.6 EUR is left today');
    expect(shown.textContent).toContain('starts again at');
    expect(shown.querySelector('a[href="/verification"]')?.textContent).toBe('Raise your verification level');
  });

  it('says by how much a sale into a buy ad falls short of the seller’s free balance, and that nothing was held (J-p2p-02 #2)', async () => {
    const shown = await note(refused('p2p.insufficient_balance', { until: null, available: '30', shortBy: '370' }));
    expect(shown.dataset.kind).toBe('shortBalance');
    expect(shown.textContent).toContain('Your free balance of this coin is 30, 370 short of this order. Nothing was held');
    expect(takeRefusalIsDefinite({ reason: 'error', code: 'p2p.insufficient_balance', status: 409 })).toBe(true);
    root?.unmount();
    expect((await note(refused('p2p.insufficient_balance'))).textContent).toContain(
      'Your free balance of this coin is short of this order.',
    );
  });

  it('asks for the take’s fresh confirmation in words, links Security, and counts it as nothing placed', async () => {
    const shown = await note(refused('auth.step_up_required'));
    expect(shown.dataset.kind).toBe('stepUp');
    expect(shown.textContent).toContain('Confirm this order with your authenticator app or a passkey before it is placed.');
    expect(shown.querySelector<HTMLAnchorElement>('a[href="/uc/safe"]')!.textContent).toBe(
      'Set up an authenticator app or a passkey in Security',
    );
    root?.unmount();
    expect((await note(refused('auth.step_up_expired'))).textContent).toContain('Your last confirmation has ended.');
    root?.unmount();
    const failed = await note(refused('auth.step_up_failed'));
    expect(failed.dataset.kind).toBe('stepUpFailed');
    expect(failed.textContent).not.toContain('service text');
    for (const code of ['auth.step_up_required', 'auth.step_up_expired', 'auth.step_up_failed']) {
      expect(takeRefusalIsDefinite({ reason: 'forbidden', code, status: 403 })).toBe(true);
    }
    root?.unmount();
    // A confirmation that could not be checked does not ask for a new passkey: one would fail the same way.
    const unchecked = await note(refused('p2p.step_up_unverifiable'));
    expect(unchecked.dataset.kind).toBe('stepUpUnchecked');
    expect(unchecked.textContent).toContain('Your confirmation could not be checked just now, so nothing was placed.');
    expect(unchecked.querySelector('a[href="/uc/safe"]')).toBeNull();
    expect(takeRefusalIsDefinite({ reason: 'error', code: 'p2p.step_up_unverifiable', status: 412 })).toBe(true);
  });

  it('counts every limit as a refusal before anything was reserved', () => {
    for (const code of ['p2p.active_order_cap', 'p2p.pair_limit_exceeded', 'p2p.config_unset', 'p2p.verification_daily_limit']) {
      expect(takeRefusalIsDefinite({ reason: 'error', code, status: 409 })).toBe(true);
    }
    expect(takeFailureKind({ reason: 'error', code: 'p2p.config_unset' })).toBe('limitsUnset');
  });
});
