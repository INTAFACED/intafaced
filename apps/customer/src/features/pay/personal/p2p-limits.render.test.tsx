// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ApiResult } from '../../../shared/api';
import { TakeFailureNote } from './TakeOffer';
import { takeRefusalIsDefinite } from './p2p-model';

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
});
