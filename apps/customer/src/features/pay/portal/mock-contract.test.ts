import { describe, expect, it } from 'vitest';
import { createApiClient } from '../../../shared/api';
import { createPortalApi, type PortalApi } from './api';
import { createPortalMock } from './portal.mock.mjs';
import type { ContractCase, ContractPart } from './mock-contract-kit';
import { moneyContract } from './money/contract-cases';
import { paymentsContract } from './payments/contract-cases';
import { settingsContract } from './settings/contract-cases';
import { catalogContract } from './catalog/contract-cases';

const USER = '22222222-2222-4222-8222-222222222222';
const merchant = '11111111-1111-4111-8111-111111111111';

const core: ContractPart = {
  cases: [
    { method: 'merchant', run: (p) => p.merchant() },
    { method: 'rails', run: (p) => p.rails() },
    { method: 'snapshot', run: (p) => p.snapshot(merchant, 'today') },
    { method: 'settlementAssets', run: (p) => p.settlementAssets(merchant) },
    { method: 'partnerTerms', run: (p) => p.partnerTerms(merchant) },
    { method: 'series', run: (p) => p.series(merchant, '2026-09-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z') },
    { method: 'teamMe', run: (p) => p.teamMe() },
    { method: 'permissionCatalogue', run: (p) => p.permissionCatalogue() },
    { method: 'myAccess', run: (p) => p.myAccess(), mock: { myAccess: 'owner' } },
    { method: 'myAccess', run: (p) => p.myAccess(), mock: { myAccess: 'finance', role: 'finance' } },
    { method: 'myAccess', run: (p) => p.myAccess(), mock: { myAccess: 'payfac' } },
    { method: 'haltStatus', run: (p) => p.haltStatus(merchant) },
    { method: 'notifications', run: (p) => p.notifications(undefined, false, '') },
    { method: 'unreadCount', run: (p) => p.unreadCount() },
    { method: 'preferences', run: (p) => p.preferences() },
    { method: 'preferenceHistory', run: (p) => p.preferenceHistory(undefined) },
  ],
  notMocked: {
    userId: 'a value, not a call',
    markRead: 'a write: the stand-in answers it, and the Playwright run exercises it',
    markAllRead: 'a write: the stand-in answers it, and the Playwright run exercises it',
    setPreference: 'a write: the stand-in answers it, and the Playwright run exercises it',
  },
};
const parts: Record<string, ContractPart> = {
  core,
  money: moneyContract,
  payments: paymentsContract,
  settings: settingsContract,
  catalog: catalogContract,
};

/** Run the real client against the stand-in with no browser: a fetch that hands each request to the mock as a route. */
function clientFor(mock: ReturnType<typeof createPortalMock>): PortalApi {
  const fetcher = async (url: string | URL | Request, init?: RequestInit) => {
    let out: { status: number; body: string } = { status: 500, body: '' };
    const href = new URL(String(url), 'http://stand-in.test').toString();
    const route = {
      request: () => ({
        url: () => href,
        method: () => init?.method ?? 'GET',
        postDataJSON: () => (init?.body ? JSON.parse(String(init.body)) : null),
      }),
      fulfill: async (r: { status?: number; body: string }) => {
        out = { status: r.status ?? 200, body: r.body };
      },
    };
    await mock.handle(route);
    return new Response(out.body, { status: out.status });
  };
  return createPortalApi(createApiClient({ fetch: fetcher as typeof fetch }), USER);
}

describe('stand-in answers match the shapes the client parses', () => {
  const all: ContractCase[] = Object.values(parts).flatMap((part) => part.cases);
  it.each(all.map((c, i) => [`${c.method}${c.mock ? ` (${JSON.stringify(c.mock)})` : ''}`, c, i] as const))('%s', async (_name, c) => {
    const result = await c.run(clientFor(createPortalMock('active', c.mock)));
    expect(result.ok, JSON.stringify(result)).toBe(true);
  });
});
