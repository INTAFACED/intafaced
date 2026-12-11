import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Server rendering has no browser store to subscribe to, so the preferences hook answers with the stored defaults.
vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
// The room reads the address it came back to and listens for the page being shown again; the server has neither.
vi.stubGlobal('window', {
  location: new URL('https://app.example.com/bank/ramps/new'),
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
});
vi.stubGlobal('location', new URL('https://app.example.com/bank/ramps/new'));

import { SessionProvider } from '../../session';
import { AddMoneyRoom } from './AddMoneyRoom';

describe('/bank/ramps/new', () => {
  it("draws the Bank's room tabs in the room's section slot, full width, never inside the flow's narrow step column (#11454)", () => {
    const html = renderToString(
      <SessionProvider>
        <AddMoneyRoom />
      </SessionProvider>,
    );
    const slot = html.indexOf('class="lt-room-section"');
    const tabs = html.indexOf('data-testid="money-bank-nav"');
    expect(slot).toBeGreaterThan(-1);
    expect(tabs).toBeGreaterThan(slot);
    expect(tabs).toBeLessThan(html.indexOf('data-region="step"'));
  });
});
