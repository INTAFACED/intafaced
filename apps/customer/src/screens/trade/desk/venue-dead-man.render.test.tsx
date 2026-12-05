// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The dead-man sheet states the venue's daily limit on scheduled cancels where the venue declares one, and nothing where
// it declares none.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';

vi.mock('../../../features/trade/venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../../features/trade/venue/VenueKit')>();
  return { ...real, useVenueApi: () => ({ scheduledCancel: vi.fn() }) };
});
vi.mock('../../../features/trade/venue/shared-read', () => ({
  useVenueRead: () => ({
    data: { venueId: 'test-hl', asOf: '2026-12-04T10:00:00.000Z', value: { cancelsAt: null, lastFired: null } },
    failure: null,
    reload: () => undefined,
  }),
}));
vi.mock('./VenueOrderChanges', () => ({ useAsk: () => [vi.fn(), false] }));
vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { venueStatusSchema, type VenueUp } from '../../../features/trade/venue-api';
import { VenueDeadMan } from './VenueDeadMan';

function status(scheduledCancel: Record<string, unknown>): VenueUp {
  const parsed = venueStatusSchema.parse({
    enabled: true,
    available: true,
    venue: { id: 'test-hl', displayName: 'TEST venue', proofLevel: 'partner-sandbox' },
    test: true,
    chainId: 421614,
    deposit: null,
    builder: null,
    scheduledCancel,
  });
  if (!parsed.enabled || !parsed.available) throw new Error('the status is up');
  return parsed;
}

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
  document.body.innerHTML = '';
});

function openSheet(s: VenueUp) {
  root = createRoot(host);
  act(() => root!.render(<VenueDeadMan status={s} owner={OWNER} run={vi.fn()} />));
  const button = document.querySelector<HTMLButtonElement>('[data-testid="venue-dead-man"]');
  if (!button) throw new Error('no dead-man button');
  act(() => button.click());
}

describe('VenueDeadMan: the venue daily limit on scheduled cancels (#13206)', () => {
  it('states the limit the venue declares', () => {
    openSheet(status({ minLeadMs: 5_000, timeoutsSec: [10, 30], firesPerDay: 10 }));
    expect(document.querySelector('[data-testid="venue-dead-man-fires-per-day"]')?.textContent).toBe(
      'TEST venue runs a scheduled cancel at most 10 times a day.',
    );
  });

  it('shows nothing where the venue declares none', () => {
    openSheet(status({ minLeadMs: 5_000, timeoutsSec: [10, 30] }));
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="venue-dead-man-fires-per-day"]')).toBeNull();
  });
});
