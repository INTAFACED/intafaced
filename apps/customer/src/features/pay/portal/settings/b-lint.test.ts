import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApiClient } from '../../../../shared/api';
import { settingsBApi, settingsBTools } from './b-client';
import { analyticsApi } from './analytics/client';
import { developersApi } from './developers/client';
import { reportsApi } from './reports/client';

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return files(full);
    return /\.(ts|tsx)$/.test(name) ? [full] : [];
  });


async function everyCall() {
  const calls: { module: string; procedure: string; body: string }[] = [];
  const api = createApiClient({
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input), 'http://127.0.0.1');
      const trpc = url.pathname.match(/^\/api\/([a-z0-9-]+)\/trpc\/(.+)$/);
      calls.push({
        module: trpc?.[1] ?? url.pathname,
        procedure: decodeURIComponent(trpc?.[2] ?? ''),
        body: `${typeof init?.body === 'string' ? init.body : ''}${url.search}`,
      });
      return new Response(JSON.stringify({ error: { message: 'TEST: no service' } }), { status: 503 });
    },
  });
  const client = settingsBApi(api, '11111111-1111-4111-8111-111111111111');
  const parts = [developersApi, reportsApi, analyticsApi].map((part) => Object.keys(part(settingsBTools(api, null))));
  expect(Object.keys(client).sort(), 'the client is the three parts and nothing else').toEqual(parts.flat().sort());
  const signal = new AbortController().signal;
  const asks: Record<string, unknown[]> = {
    keyCreate: [{ name: 'TEST key', scopes: [], mode: 'live' }],
    deliveryAttempts: ['TEST-id', signal],
    analyticsDeclines: ['TEST-id', signal],
    ...Object.fromEntries(
      ['keysList', 'webhookHealth', 'webhookPolicy', 'webhookCatalogue', 'webhookGuide', 'reportPeople'].map((n) => [n, [signal]]),
    ),
  };
  for (const [name, call] of Object.entries(client) as [string, (...args: unknown[]) => Promise<unknown>][]) {
    const before = calls.length;
    await call(...(asks[name] ?? ['TEST-id', []])).catch((error: unknown) => {
      throw new Error(`${name}: ${String(error)}`);
    });
    expect(calls.length - before, `${name} makes one call`).toBe(1);
  }
  return calls;
}

describe('what these pages may call', () => {
  it('names only merchant-scoped and own-key procedures', async () => {
    const calls = await everyCall();
    const names = calls.map((c) => c.procedure);
    expect(names.length).toBeGreaterThanOrEqual(20);
    for (const call of calls) {
      expect(call.procedure).toMatch(
        /^(merchantOps\.(webhooks\.|exports\.|team\.list)|merchantAnalytics\.(volume|fees|declines)|merchantMetrics\.series|apiKeys\.(list|create|revoke)|setApiKeyRequestSigning|rotateSigningSecret|bindApiKeyIpAllowlist|unbindApiKeyIpAllowlist)/,
      );
      expect(call.module, call.procedure).toBe(
        /^(apiKeys\.|setApiKey|rotateSigning|bindApiKey|unbindApiKey)/.test(call.procedure) ? 'identity' : 'pay',
      );
      expect(`${call.procedure} ${call.body}`).not.toMatch(/admin:|operator|killswitch/i);
      expect(`${call.procedure} ${call.body}`).not.toMatch(new RegExp(['founder', 'Admin'].join(''), 'i'));
    }
  });
  it('never mints a live key from the portal', async () => {
    const created = (await everyCall()).filter((c) => c.procedure === 'apiKeys.create');
    expect(created).toHaveLength(1);
    expect(created[0]!.body).toMatch(/"mode":"sandbox"/);
    expect(created[0]!.body).not.toMatch(/"mode":"live"/);
  });
});

