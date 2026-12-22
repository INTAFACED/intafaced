// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';

import { venueStatusSchema, type VenueUp } from '../../venue-api';
import { VenueDeadMan } from './VenueDeadMan';
import { TestVenueProvider } from '../../venue/venue.testkit';

vi.mock('./VenueOrderChanges', () => ({ useAsk: () => [vi.fn(), false] }));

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
  act(() =>
    root!.render(
      <TestVenueProvider
        api={{ scheduledCancel: vi.fn() }}
        read={() => ({
          data: { venueId: 'test-hl', asOf: '2026-12-04T10:00:00.000Z', value: { cancelsAt: null, lastFired: null } },
          failure: null,
          reload: () => undefined,
        })}
      >
        <VenueDeadMan status={s} owner={OWNER} run={vi.fn()} />
      </TestVenueProvider>,
    ),
  );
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

// Catches: auto-cancel turned on without a word that it takes the stops off an open position.
it('says that it cancels stops too, and what that leaves', () => {
  openSheet(status({ minLeadMs: 5_000, timeoutsSec: [10, 30] }));
  const said = document.querySelector('[role="alertdialog"]')?.textContent;
  expect(said).toContain('your resting stops and targets too');
  expect(said).toContain('A position left open then has no stop on TEST venue.');
});
