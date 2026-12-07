import { describe, expect, it } from 'vitest';
import { createApiClient } from '../../../shared/api';
import { createPortalApi } from './api';
import { isNotLive, refusalText } from './refusal';

type Call = { url: string; method: string; body: unknown };
function harness(reply: (call: Call) => { status?: number; body: unknown }) {
  const calls: Call[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    const call = { url, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const { status = 200, body } = reply(call);
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  const api = createApiClient({ fetch: fetcher });
  return { calls, portal: createPortalApi(api, 'user-1') };
}
const ok = (data: unknown) => ({ body: { result: { data } } });
const refused = (status: number, code: string) => ({ status, body: { error: { message: code, data: { cause: { code } } } } });
const procedure = (url: string) => decodeURIComponent(url.split('/trpc/')[1]!.split('?')[0]!);
const input = (url: string) => JSON.parse(decodeURIComponent(url.split('?input=')[1] ?? 'null'));

describe('portal api', () => {
  it('never sends a merchant id on the operations pages: the server derives it from the session', async () => {
    const { calls, portal } = harness(() => ok({ items: [], nextCursor: null }));
    await portal.disputePage({}, undefined);
    await portal.customers(undefined, 'acme');
    await portal.teamList(undefined, '');
    await portal.exportsList(undefined, '', '');
    await portal.notifications(undefined, false, '');
    expect(calls.map((c) => procedure(c.url))).toEqual([
      'merchantOps.disputes.list',
      'merchantOps.customers.list',
      'merchantOps.team.list',
      'merchantOps.exports.list',
      'merchantOps.notifications.list',
    ]);
    for (const call of calls) expect(JSON.stringify(input(call.url))).not.toMatch(/merchantId/i);
  });

  it('asks for a limited page and hands the opaque cursor back untouched', async () => {
    const { calls, portal } = harness(() => ok({ items: [], nextCursor: null }));
    await portal.disputePage({ status: 'open' }, 'opaque-cursor==');
    expect(input(calls[0]!.url)).toEqual({ limit: 25, cursor: 'opaque-cursor==', status: 'open' });
  });

  it('reads metrics for the named merchant over whole UTC days', async () => {
    const { calls, portal } = harness(() => ok({}));
    await portal.snapshot('m-1', 'rolling_7d');
    await portal.series('m-1', '2026-09-16T00:00:00.000Z', '2026-10-16T00:00:00.000Z');
    expect(procedure(calls[0]!.url)).toBe('merchantMetrics.snapshot');
    expect(input(calls[0]!.url)).toEqual({ merchantId: 'm-1', window: { kind: 'preset', preset: 'rolling_7d' } });
    expect(input(calls[1]!.url)).toEqual({
      merchantId: 'm-1',
      from: '2026-09-16T00:00:00.000Z',
      to: '2026-10-16T00:00:00.000Z',
      bucket: 'day',
    });
  });

  it('refuses a snapshot whose amounts are not exact decimal strings', async () => {
    const bad = {
      merchantId: 'm',
      freshness: { asOf: null, lagSeconds: null },
      balances: [{ assetCode: 'USDT', clearing: 1.5, available: '2' }],
      paymentCount: 0,
      statusMix: [],
      captured: [],
      refunded: [],
      net: [],
      settlements: [],
      averagePayment: [],
      largestPayment: [],
      linkUsage: { linksUsed: 0, paymentsViaLinks: 0 },
      feeRevenue: [],
      conversionVolume: null,
    };
    const { portal } = harness(() => ok(bad));
    const result = await portal.snapshot('m', 'today');
    expect(result.ok).toBe(false);
  });

  it('refuses without a session before any request leaves', async () => {
    const calls: unknown[] = [];
    const api = createApiClient({ fetch: (async (...a: unknown[]) => (calls.push(a), new Response('{}'))) as typeof fetch });
    const result = await createPortalApi(api, null).disputePage({}, undefined);
    expect(result.ok).toBe(false);
    expect(calls).toEqual([]);
    if (!result.ok) expect(refusalText(result)).toMatch(/sign in/i);
  });

  it('sends the idempotency id with a decision and with an export request', async () => {
    const { calls, portal } = harness(() => ({ status: 400, body: { error: { message: 'x' } } }));
    await portal.respond({ requestId: 'r-1', disputeId: 'd-1', action: 'contest' });
    await portal.createExport({ requestId: 'r-2', kind: 'payments', filters: {} });
    expect((calls[0]!.body as { requestId: string }).requestId).toBe('r-1');
    expect((calls[1]!.body as { requestId: string }).requestId).toBe('r-2');
  });
});

describe('plain-English refusals', () => {
  const failed = async (status: number, code: string) => {
    const { portal } = harness(() => refused(status, code));
    const result = await portal.teamMe();
    if (result.ok) throw new Error('expected a refusal');
    return result;
  };
  it('answers a missing dispute and a foreign dispute with the same words (M1)', async () => {
    const a = await failed(404, 'pay.dispute_not_found');
    const b = await failed(404, 'pay.dispute_not_found');
    expect(refusalText(a)).toBe(refusalText(b));
    expect(isNotLive(a)).toBe(false);
  });
  it('treats a not-built or unmounted procedure as arriving soon, not as an error', async () => {
    expect(isNotLive(await failed(501, 'pay.not_built'))).toBe(true);
    const { portal } = harness(() => ({ status: 404, body: { error: { message: 'No "query"-procedure on path "merchantOps.team.me"' } } }));
    const gone = await portal.teamMe();
    expect(!gone.ok && isNotLive(gone)).toBe(true);
  });

  it('creates the account with the merchant names beside the pricing, and never sends an owner', async () => {
    const { calls, portal } = harness(() =>
      ok({ id: '22222222-2222-4222-8222-222222222222', userId: '33333333-3333-4333-8333-333333333333', mode: 'gateway', feeBps: 150 }),
    );
    await portal.createMerchant(150, { legalName: 'Acme Ltd', country: 'GB' }, { legalName: 'Acme Ltd', displayName: 'Acme Shop' });
    await portal.createMerchant(150, { legalName: 'Acme Ltd' }, { legalName: 'Acme Ltd' });
    expect(calls.map((c) => procedure(c.url))).toEqual(['merchant.create', 'merchant.create']);
    expect(calls[0]!.body).toEqual({
      mode: 'gateway',
      pricing: { feeBps: 150 },
      settlementPrefs: { businessDetails: { legalName: 'Acme Ltd', country: 'GB' } },
      legalName: 'Acme Ltd',
      displayName: 'Acme Shop',
    });
    expect(calls[1]!.body).not.toHaveProperty('displayName');
    for (const call of calls) expect(JSON.stringify(call.body)).not.toMatch(/userId|merchantId/);
  });
});
