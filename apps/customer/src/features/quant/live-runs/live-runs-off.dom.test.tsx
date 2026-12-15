// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

import { TestSessionProvider } from '../../session';
import { LiveRunsRoom } from './LiveRunsRoom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RAW = 'the user-venue door is off on this deployment (TRADE_USER_VENUE_URL unset)';
const rest = vi.fn();
const api = { rest };

async function open() {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ userId: 'u-test', api }}>
        <LiveRunsRoom />
      </TestSessionProvider>,
    ),
  );
  await act(async () => {});
  return host;
}

describe('/quant/live', () => {
  it('says live trading is off here, in words, with no config name', async () => {
    rest.mockResolvedValue({ ok: false, reason: 'not_found', status: 404, code: 'trade.user_venue_off', message: RAW });
    const host = await open();
    expect(host.querySelector('[data-testid="live-runs-off"]')?.textContent).toBe(
      'Live trading on your own venue account is off on this service, so no strategy can run live. Your strategies, backtests and paper runs still work.',
    );
    expect(host.textContent).not.toContain('TRADE_USER_VENUE_URL');
    expect(host.querySelector('[data-testid="live-run-row"]')).toBeNull();
  });
});
