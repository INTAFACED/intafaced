// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => ({ ...real.currentPreferences(), timeZone: 'UTC' }) };
});

import { DailyLossRefused, dailyLossRefusal } from './DailyLossParts';
import type { CountedDailyLoss } from './daily-loss-source';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

// TEST figures: a blocking limit of 100 TEST and today's loss as the desk read it.
const view = (loss: string | null): CountedDailyLoss =>
  ({
    venue: { id: 'test', name: 'TEST venue', test: true },
    owner: '0x0000000000000000000000000000000000000001',
    asset: 'USDC',
    active: { limit: '100', mode: 'blocking' },
    pending: null,
    today: { loss, since: '2026-12-05T00:00:00.000Z', asOf: null, resetsAt: '2026-12-06T00:00:00.000Z', reached: false },
  }) as CountedDailyLoss;

function sheet(code: 'trade.daily_loss_limit_reached' | 'trade.daily_loss_unreadable', loss: string | null): HTMLElement {
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(<DailyLossRefused view={view(loss)} code={code} />));
  return host.querySelector<HTMLElement>('[data-testid="daily-loss-refused"]')!;
}

describe('the daily-loss sheet on a refused opening order (#13563)', () => {
  it('takes both daily-loss refusals and no other', () => {
    expect(dailyLossRefusal('trade.daily_loss_limit_reached')).toBe('trade.daily_loss_limit_reached');
    expect(dailyLossRefusal('trade.daily_loss_unreadable')).toBe('trade.daily_loss_unreadable');
    expect(dailyLossRefusal('trade.risk_size.too_small')).toBeNull();
  });

  it('says the limit could not be checked when today’s loss could not be counted', () => {
    const el = sheet('trade.daily_loss_unreadable', '12');
    expect(el.dataset.code).toBe('trade.daily_loss_unreadable');
    expect(el.textContent).toContain('Stopped by your daily loss limit');
    expect(el.textContent).toContain(
      'Today’s loss could not be counted, so your daily loss limit of 100 USDC could not be checked and this opening order was refused. Nothing was sent.',
    );
    expect(el.textContent).not.toContain('has reached');
  });

  it('keeps the reached wording for a reached limit', () => {
    const el = sheet('trade.daily_loss_limit_reached', '120');
    expect(el.dataset.code).toBe('trade.daily_loss_limit_reached');
    expect(el.textContent).toContain('Today’s loss of 120 USDC has reached your daily loss limit of 100 USDC');
  });
});
