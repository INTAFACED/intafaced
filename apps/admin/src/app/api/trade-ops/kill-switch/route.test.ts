import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';
import { configureFounderEnv, founderRequest, stubFounderFetch } from '@/testing/founder-request.test-util';

const ME = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
const fetchMock = vi.fn();

beforeEach(() => {
  configureFounderEnv('http://isolated-edge:4000');
  stubFounderFetch((url, init) => fetchMock(url, init), { userId: ME });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

const post = (body: unknown) =>
  POST(
    founderRequest(
      '/api/trade-ops/kill-switch',
      { method: 'POST', body: JSON.stringify(body) },
      { userId: ME, accessToken: 'founder-session-token' },
    ),
  );

describe('trade desk kill switch route', () => {
  it('has no toggle: it answers trade_ops.bad_action and sends nothing to the edge', async () => {
    const res = await post({
      action: 'toggle',
      disabled: true,
      reason: 'incident 4471 runaway bot',
      confirmOperatorId: OTHER,
      approvalId: 'ap-1',
      operationId: 'op-1',
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ kind: 'refused', code: 'trade_ops.bad_action' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps mass_cancel as a checked blocker that sends nothing', async () => {
    const cancel = await post({
      action: 'mass_cancel',
      scope: 'market',
      target: 'BTC/USDT',
      reason: 'cleanup after halt',
      confirmOperatorId: OTHER,
    });
    expect(cancel.status).toBe(501);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
