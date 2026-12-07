// @vitest-environment happy-dom
import { mockState, host, render, perps, press } from '../testing/desk-render.test-util';
import { describe, expect, it } from 'vitest';

// J-derivatives-04 #5 on the futures desk before a wallet is connected: the cancel-on-disconnect key is on the positions
// panel, saying what it needs or that the venue doesn't offer it.
const deadMan = () => host.querySelector('[data-testid="perps-blotter"] [data-testid="venue-dead-man"]');
const withCancel = (scheduledCancel: unknown) => {
  const on = mockState.mode as { status: Record<string, unknown> };
  mockState.mode = { ...on, status: { ...on.status, scheduledCancel } } as typeof mockState.mode;
};

describe('/trade/perps with no wallet: cancel-on-disconnect', () => {
  it('says "not offered by this venue" where the venue has no scheduled cancel', () => {
    mockState.owner = null;
    render(perps());
    expect(deadMan()?.textContent).toBe('Auto-cancel: not offered by this venue');
    press(deadMan());
    expect(document.querySelector('[data-testid="venue-dead-man-not-offered"]')?.textContent).toBe(
      'Not offered by this venue: TEST Venue has no scheduled cancel, so auto-cancel can’t be turned on here.',
    );
  });

  it('where the venue offers it, asks for a wallet and offers nothing to sign', () => {
    mockState.owner = null;
    withCancel({ minLeadMs: 5_000, timeoutsSec: [10, 30] });
    render(perps());
    expect(deadMan()?.textContent).toBe('Auto-cancel: connect a wallet to turn it on');
    press(deadMan());
    const sheet = document.querySelector('[role="alertdialog"]')!;
    expect(sheet.querySelector('[data-testid="venue-dead-man-no-wallet"]')?.textContent).toBe(
      'Connect a wallet first: auto-cancel runs on your own TEST Venue account, on the venue’s own scheduled cancel.',
    );
    const keys = [...sheet.querySelectorAll('button')].map((b) => b.textContent);
    expect(keys.filter((k) => k === 'Turn on' || k === 'Refresh now' || k === 'Turn off')).toEqual([]);
  });
});
