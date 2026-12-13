// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

const ADDRESS = '0x7a3e00000000000000000000000000000000c91e';
const arrived: { value: unknown[] } = { value: [] };
const asked: string[] = [];

const venue = {
  arrivals: async (owner: string) => {
    asked.push(owner);
    return { ok: true, data: { venueId: 'hyperliquid', asOf: '2026-12-12T06:37:00.000Z', value: arrived.value } };
  },
};
vi.mock('../../trade', () => ({ useVenueApi: () => venue }));

import { TestMoney } from './TestMoney';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function shown() {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<TestMoney address={ADDRESS} />));
  await act(async () => {});
  const stages = [...host.querySelectorAll('.app-track li')].map((li) => ({
    label: li.textContent,
    state: li.className || 'next',
    current: li.getAttribute('aria-current'),
  }));
  const text = host.textContent ?? '';
  root.unmount();
  host.remove();
  return { stages, text };
}

afterEach(() => {
  arrived.value = [];
  asked.length = 0;
});

describe('You’re in: the 25 TEST USDC bar (#15488)', () => {
  // Catches: the drawn Sent / Confirming / In bar missing from You're in, or claiming the money landed before the venue
  // lists it; the journeys read the heading, not the bar.
  it('keeps the first stage in progress until the venue lists the transfer, then marks all three done', async () => {
    const waiting = await shown();
    expect(asked).toEqual([ADDRESS]);
    expect(waiting.text).toContain('25 TEST USDC is on its way to your trading account');
    expect(waiting.stages).toEqual([
      { label: 'Sent', state: 'app-track--now', current: 'step' },
      { label: 'Confirming', state: 'next', current: null },
      { label: 'In your account', state: 'next', current: null },
    ]);

    arrived.value = [
      { arrivalId: 'transfer:0x1', kind: 'transfer_in', asset: 'USDC-PERP', amount: '25', arrivedAt: '2026-12-12T06:37:00.000Z' },
    ];
    const landed = await shown();
    expect(landed.text).toContain('25 TEST USDC is in your trading account');
    expect(landed.stages.map((stage) => stage.state)).toEqual(['app-track--done', 'app-track--done', 'app-track--done']);
    expect(landed.stages.some((stage) => stage.current)).toBe(false);
  });
});
