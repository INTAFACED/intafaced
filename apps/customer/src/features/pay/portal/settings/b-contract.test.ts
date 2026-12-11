import { describe, expect, it } from 'vitest';
import { createApiClient } from '../../../../shared/api';
import { NOT_MINE, createSettingsBMock, mockContext, refuse } from './b-mock.mjs';
import { settingsBApi, type SettingsBApi } from './b-client';

const USER = '22222222-2222-4222-8222-222222222222';
const MERCHANT = '11111111-1111-4111-8111-111111111111';
const NOW = Date.parse('2026-10-17T04:00:00.000Z');

/** The real client against the stand-in with no browser: each request is handed to the mock as a route. */
function clientFor(scenario = 'active', role = 'owner'): { api: SettingsBApi; ctx: ReturnType<typeof mockContext> } {
  const ctx = mockContext(scenario, NOW, { role });
  const mock = createSettingsBMock(ctx);
  const fetcher = async (url: string | URL | Request, init?: RequestInit) => {
    let out = { status: 500, body: '' };
    const href = new URL(String(url), 'http://stand-in.test');
    const procedure = decodeURIComponent(href.pathname.split('/trpc/')[1] ?? '');
    const method = init?.method ?? 'GET';
    const input =
      method === 'GET' ? (JSON.parse(href.searchParams.get('input') ?? 'null') ?? {}) : init?.body ? JSON.parse(String(init.body)) : {};
    const route = {
      fulfill: async (r: { status?: number; body: string }) => {
        out = { status: r.status ?? 200, body: r.body };
      },
    };
    const answered = await mock.handle(procedure, input, route);
    if (answered === NOT_MINE) await refuse(route, 404, '', `No procedure ${procedure}`);
    return new Response(out.body, { status: out.status });
  };
  return { api: settingsBApi(createApiClient({ fetch: fetcher as typeof fetch }), USER), ctx };
}

const ID = 'f1000000-0000-4000-8000-000000000001';
const q = { merchantId: MERCHANT, from: '2026-09-17T00:00:00.000Z', to: '2026-10-18T00:00:00.000Z', bucket: 'day' as const };
// reportPeople reads the team list, which the shared stand-in answers; analyticsDailySeries reads the shared metrics series.

describe('the developers, reports and analytics client against the stand-in', () => {
  it('shows a secret only on the first rotate of a request id', async () => {
    const { api } = clientFor();
    const first = await api.endpointRotate('TEST-endpoint-1', ID);
    const again = await api.endpointRotate('TEST-endpoint-1', ID);
    expect(first.ok && first.data.rotated && first.data.secret).toBeTruthy();
    expect(again.ok && again.data.rotated).toBe(false);
    expect(again.ok && again.data.secret).toBeNull();
  });
  it('refuses a change to a webhook for a role that may only read', async () => {
    const { api } = clientFor('active', 'viewer');
    const result = await api.endpointCreate('https://receiver.example/new', ['payment.captured']);
    expect(result.ok).toBe(false);
  });
  it('keeps the exact decimal strings the service sent', async () => {
    const { api } = clientFor();
    const fees = await api.analyticsFees(q);
    expect(fees.ok && fees.data.items.every((i) => /^\d+(\.\d+)?$/.test(i.fees))).toBe(true);
  });
  it('sends the filters it was given to the service', async () => {
    const { api } = clientFor();
    const failed = await api.deliveriesList(undefined, { status: 'failed', endpointId: 'TEST-endpoint-1' });
    expect(failed.ok && failed.data.items.every((d) => d.status === 'failed' && d.endpointId === 'TEST-endpoint-1')).toBe(true);
  });
});
