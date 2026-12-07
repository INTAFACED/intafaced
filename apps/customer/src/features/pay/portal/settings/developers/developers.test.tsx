import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import type { SettingsBApi } from '../b-client';
import { Docs } from './Docs';
import { EndpointView } from './Endpoint';
import { HealthStrip } from './Webhooks';
import { CreateKey, KeysView } from './Keys';
import { canManageWebhooks, isPrivateHost, shownEndpointUrl, webhookUrlProblem } from './model';
import { AllowedIps, SigningSettings } from './Signing';
import { developersApi } from './client';
import { SandboxView } from './Sandbox';
import type { ApiKey, Endpoint, Health } from './schemas';

// TEST DATA only.
const api = {} as SettingsBApi;
const ready = <T,>(data: T) => ({ status: 'ready' as const, data });
const key = (patch: Partial<ApiKey> = {}): ApiKey => ({
  id: 'TEST-key-1',
  name: 'TEST Checkout system',
  prefix: 'test_ab12',
  scopes: ['pay:read', 'pay:write'],
  lastUsedAt: null,
  revoked: false,
  mode: 'sandbox',
  requireSignature: false,
  requireNonEmptyIpAllowlist: false,
  ipAllowlist: [],
  ...patch,
});
const endpoint = (patch: Partial<Endpoint> = {}): Endpoint => ({
  id: 'TEST-endpoint-1',
  url: 'https://receiver.example/events?token=TOP-SECRET',
  status: 'active',
  disabledReason: null,
  consecutiveFailures: 2,
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-02T00:00:00.000Z',
  ...patch,
});
const health = (): Health => ({
  asOf: '2026-10-17T03:00:00.000Z',
  endpoints: [
    {
      endpointId: 'TEST-endpoint-1',
      status: 'active',
      consecutiveFailures: 2,
      deliveries: { pending: 1, delivered: 7, failed: 2, dead: 1 },
      lastDeliveredAt: '2026-10-16T00:00:00.000Z',
    },
  ],
});
const keysView = (keys: ApiKey[], scopes: string[] = ['pay:read', 'pay:write']) =>
  renderToString(<KeysView resource={ready(keys)} reload={() => {}} api={api} scopes={scopes} />);

describe('webhook address guard', () => {
  it.each([
    ['https://receiver.example/events', null],
    ['', 'empty'],
    ['not a url', 'invalid'],
    ['http://receiver.example/events', 'https'],
    ['https://user:pass@receiver.example/', 'credentials'],
    ['https://localhost/hook', 'private'],
    ['https://127.0.0.1/hook', 'private'],
    ['https://10.1.2.3/hook', 'private'],
    ['https://192.168.1.5/hook', 'private'],
    ['https://172.20.0.1/hook', 'private'],
    ['https://169.254.169.254/latest', 'private'],
    ['https://[::1]/hook', 'private'],
    ['https://metadata.internal/hook', 'private'],
    ['https://intranet/hook', 'private'],
  ])('%s -> %s', (url, expected) => {
    expect(webhookUrlProblem(url)).toBe(expected);
  });
  it('lets a public address through, including one that looks close to a private range', () => {
    expect(isPrivateHost('172.32.0.1')).toBe(false);
    expect(isPrivateHost('203.0.113.9')).toBe(false);
    expect(isPrivateHost('api.example.com')).toBe(false);
  });
  it('never prints a query string', () => {
    expect(shownEndpointUrl('https://receiver.example/events?token=TOP-SECRET#x')).toBe('https://receiver.example/events');
  });
});

describe('allowed addresses', () => {
  it('never saves an empty list as a plain Save: emptying it is its own "Remove all addresses" choice', () => {
    const out = renderToString(<AllowedIps api={api} keyId="TEST-key-1" />);
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*>Replace allowed addresses/);
    expect(out).toContain('Enter at least one address, or use Remove all addresses.');
    expect(out).toMatch(/<button(?![^>]*disabled="")[^>]*>Remove all addresses/);
  });
});

describe('API keys', () => {
  it('lists pay keys only, with their mode, and offers revoke for an active key only', () => {
    const out = keysView([
      key(),
      key({ id: 'TEST-key-2', name: 'TEST Old', prefix: 'test_zz99', revoked: true }),
      key({ id: 'TEST-key-3', name: 'UNRELATED', prefix: 'other_1', scopes: ['trade:read'] }),
    ]);
    expect(out).toContain('TEST Checkout system');
    expect(out).toContain('TEST Old');
    expect(out).not.toContain('UNRELATED');
    expect(out).toContain('Test');
    expect((out.match(/Revoke key/g) ?? []).length).toBe(1); // only the active key can be revoked
    expect(out).toContain('Showing 2 of 2 keys');
  });
  it('does not print a key secret anywhere on the list page', () => {
    expect(keysView([key()])).not.toMatch(/test_TEST-NOT-A-REAL-KEY/);
  });
  it('turns the create form off, with the reason, when the person holds no key permission', () => {
    const out = renderToString(<CreateKey api={api} scopes={[]} onCreated={() => {}} />);
    expect(out).toContain('Only the account owner');
    expect(out).toMatch(/disabled/);
  });
  it('offers only the permissions the owner holds', () => {
    const out = renderToString(<CreateKey api={api} scopes={['pay:read']} onCreated={() => {}} />);
    expect(out).toContain('pay:read');
    expect(out).toContain('pay:refund');
    expect(out.match(/data-disabled/g)?.length).toBeGreaterThanOrEqual(2);
  });
});

describe('one-time secrets', () => {
  it('shows no secret on the pages before one is made', () => {
    for (const html of [
      keysView([key()]),
      renderToString(
        <SigningSettings api={api} keyId="TEST-key-1" requireSignature={false} requireNonEmptyIpAllowlist={false} onSecret={() => {}} />,
      ),
      renderToString(<EndpointView api={api} endpoint={endpoint()} health={health()} canManage reload={() => {}} />),
      renderToString(<Docs />),
    ])
      expect(html).not.toMatch(/ifs_[A-Za-z0-9_-]{8,}|TEST-ONLY-SECRET/);
  });
});

describe('signing', () => {
  it('shows the saved signing posture and selects those choices', () => {
    const out = renderToString(
      <SigningSettings api={api} keyId="TEST-key-1" requireSignature requireNonEmptyIpAllowlist={false} onSecret={() => {}} />,
    );
    expect(out).toContain('Signed requests required: yes. Allowed address required: no.');
    expect(out).toContain('Requests with this key need a valid signature, or they are refused.');
    expect(out).toContain('The key does not need an allowed IP address.');
    expect(out).not.toContain('ifs_');
    expect((out.match(/type="radio"/g) ?? []).length).toBe(4);
    expect((out.match(/checked=""/g) ?? []).length).toBe(2);
  });
  it('turns "not revoked" into a refusal, and reads "not retried" as the replay of a request already queued', async () => {
    const tools = {
      identityMutateRecord: async () => ({ ok: true, data: { revoked: false } }),
      mutateRecord: async () => ({ ok: true, data: { retried: false, delivery: {} } }),
    } as unknown as Parameters<typeof developersApi>[0];
    const real = developersApi(tools);
    const revoked = await real.keyRevoke('k');
    expect(revoked.ok).toBe(false);
    expect(revoked.ok ? '' : revoked.message).toContain('already revoked, or it is not yours');
    const retried = await real.deliveryRetry('d', 'r');
    expect(retried.ok).toBe(true);
    const done = developersApi({ identityMutateRecord: async () => ({ ok: true, data: { revoked: true } }) } as unknown as Parameters<
      typeof developersApi
    >[0]);
    expect((await done.keyRevoke('k')).ok).toBe(true);
  });
});

describe('webhooks', () => {
  it('tells who may change webhooks', () => {
    expect(['owner', 'admin', 'developer'].every(canManageWebhooks)).toBe(true);
    expect(['finance', 'viewer', null].some((r) => canManageWebhooks(r))).toBe(false);
  });
  it('says plainly when health cannot be read, and shows no zeros', () => {
    const out = renderToString(
      <HealthStrip resource={{ status: 'failed', failure: { ok: false, reason: 'unreachable', message: 'x', code: '' } as never }} />,
    );
    expect(out).toContain('cannot be shown right now');
    expect(out).not.toContain('pp-kpi');
  });
  it('shows an endpoint without its query string, with failures, and no way to turn it back on', () => {
    const out = renderToString(<EndpointView api={api} endpoint={endpoint()} health={health()} canManage reload={() => {}} />);
    expect(out).toContain('https://receiver.example/events');
    expect(out).not.toContain('TOP-SECRET');
    expect(out).toContain('Turn off endpoint');
    const off = renderToString(
      <EndpointView
        api={api}
        endpoint={endpoint({ status: 'disabled', disabledReason: 'disabled_by_merchant' })}
        health={null}
        canManage
        reload={() => {}}
      />,
    );
    expect(off).not.toContain('Turn off endpoint');
    expect(off).toContain('add it as a new endpoint');
    expect(off).toContain('disabled by merchant');
  });
  it('turns changes off with the reason for a role that may only read', () => {
    const out = renderToString(<EndpointView api={api} endpoint={endpoint()} health={null} canManage={false} reload={() => {}} />);
    expect(out).toContain('can look at webhooks but not change them');
  });
});

describe('test mode and the guide', () => {
  const failure = { status: 'failed' as const, failure: { ok: false, reason: 'unreachable', message: 'x', code: '' } as never };
  it('shows a dash, never a zero, for a count it could not read', () => {
    const out = renderToString(<SandboxView keys={failure} health={failure} reload={() => {}} />);
    expect(out).toContain('Some counts cannot be shown');
    expect(out).toContain('—');
  });
});
