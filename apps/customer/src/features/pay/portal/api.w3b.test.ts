import { describe, expect, it } from 'vitest';
import { createApiClient } from '../../../shared/api';
import { createPortalApi } from './api';

type Call = { url: string; method: string; body: unknown };
function harness(reply: (call: Call) => { status?: number; body: unknown }) {
  const calls: Call[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    const call = { url, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const { status = 200, body } = reply(call);
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return { calls, portal: createPortalApi(createApiClient({ fetch: fetcher }), 'user-1') };
}
const ok = (data: unknown) => ({ body: { result: { data } } });
const procedure = (url: string) => decodeURIComponent(url.split('/trpc/')[1]!.split('?')[0]!);
const input = (url: string) => JSON.parse(decodeURIComponent(url.split('?input=')[1] ?? 'null'));

const M = '11111111-1111-4111-8111-111111111111';

describe('portal api (W3b reads)', () => {
  it('asks the list reads for a status and a page size, never a cursor, and names the account only because those reads require it', async () => {
    const { calls, portal } = harness(() => ok([]));
    await portal.payments(M, 'failed', 50);
    await portal.payments(M, '', 25);
    await portal.settlementPage(M, { status: 'posted' }, undefined);
    expect(calls.map((c) => procedure(c.url))).toEqual(['payment.list', 'payment.list', 'settlement.list']);
    expect(input(calls[0]!.url)).toEqual({ merchantId: M, limit: 50, status: 'failed' });
    expect(input(calls[1]!.url)).toEqual({ merchantId: M, limit: 25 });
    expect(input(calls[2]!.url)).toEqual({ merchantId: M, limit: 25, status: 'posted' });
  });
});

