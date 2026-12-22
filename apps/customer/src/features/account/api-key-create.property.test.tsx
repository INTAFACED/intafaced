// @vitest-environment happy-dom
import fc from 'fast-check';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

const world = vi.hoisted(() => ({ queries: {} as Record<string, unknown> }));
const api = {
  query: (_service: string, procedure: string) => Promise.resolve(world.queries[procedure]),
  mutate: () => Promise.resolve({ ok: false, reason: 'refused', status: 400, code: 'test.not_sent', message: 'not sent' }),
  call: (record: { path: string; kind: 'query' | 'mutation' }) =>
    record.path.startsWith('developer.apiVersion.')
      ? Promise.resolve({ ok: true, data: { version: null, setAt: null } })
      : record.kind === 'query'
        ? api.query('identity', record.path)
        : api.mutate(),
  plain: () => Promise.resolve({ ok: true, data: { state: 'none', asOf: '2026-11-07T08:00:00.000Z', keyId: '' } }),
};
vi.mock('../session/webauthn', () => ({ requestPasskeyAssertion: () => Promise.resolve({ ok: false, reason: 'cancelled' }) }));

import { TestSessionProvider } from '../session';
import { ApiKeyCreate } from './ApiKeyCreate';
import { ApiKeys } from './ApiKeys';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement | null = null;
let root: Root | null = null;

async function render(element: React.ReactElement, ready: (host: HTMLDivElement) => boolean) {
  host = document.createElement('div');
  document.body.append(host);
  const mounted = (root = createRoot(host));
  await act(async () =>
    mounted.render(<TestSessionProvider value={{ userId: '12345678-1234-4234-8234-123456789abc', api }}>{element}</TestSessionProvider>),
  );
  for (let tick = 0; !ready(host) && tick < 200; tick += 1) await act(async () => {});
  return host;
}
function unmount() {
  const mounted = root;
  if (mounted) act(() => mounted.unmount());
  host?.remove();
  root = null;
  host = null;
}
afterEach(unmount);

const buttons = (within: ParentNode, pattern: RegExp) =>
  [...within.querySelectorAll('button')].filter((b) => pattern.test(b.textContent ?? ''));
const reason = (within: ParentNode, el: Element) => {
  const id = el.getAttribute('aria-describedby');
  return id ? (within.querySelector(`#${id}`)?.textContent ?? '').trim() : '';
};

const aKey = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'reader-1',
  prefix: 'ifc_ab12cd',
  mode: 'live',
  scopes: ['trade:read'],
  ipAllowlist: [],
  requireSignature: false,
  createdAt: '2026-10-20T10:00:00.000Z',
  expiresAt: null,
  lastUsedAt: null,
  revoked: false,
  revokedAt: null,
  revokedBy: null,
  revokeReason: null,
};

describe('Create a key is offered only while the account can hold another key (#13189)', () => {
  // Catches: the API keys list or its form offering Create a key while the account's key cap is unset or full, so the
  // person fills the form and confirms a second factor only to be refused; types and lint can't see the cap, and the
  // example cases pin one unset cap, one full cap and one cap with room, not every cap and count.
  it('holds Create back with its reason exactly when the cap is unset or full, on the list and on the form', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-02T09:00:00.000Z'));
    const cap = fc.record({
      limit: fc.option(fc.integer({ min: 0, max: 6 }), { nil: null }),
      live: fc.integer({ min: 0, max: 8 }),
    });
    await fc.assert(
      fc.asyncProperty(cap, async ({ limit, live }) => {
        unmount();
        const room = limit !== null && live < limit;
        world.queries = {
          'developerKeys.list': { ok: true, data: { keys: live > 0 ? [aKey] : [], cap: { limit, live } } },
          'developerKeys.scopes': { ok: true, data: { scopes: [] } },
          'developerKeys.calls': { ok: true, data: { keyId: aKey.id, asOf: '2026-11-02T09:00:00.000Z', total: 0, calls: [] } },
          'subAccounts.list': { ok: true, data: [] },
          apiRateTiers: { ok: true, data: { asOf: '2026-11-07T08:00:00.000Z', tiers: [], grantCeilingPerMinute: null } },
          'developerSandboxes.list': { ok: true, data: { sandboxes: [], cap: { limit: null, held: 0 }, baseUrl: null } },
          'webauthn.list': { ok: true, data: [{ credentialId: 'AAAAAAAAAAAAAAAAAAAAAA', createdAt: '2026-10-01T00:00:00.000Z' }] },
        };

        const list = await render(<ApiKeys />, (h) => h.querySelector('#api-keys-cap') !== null);
        const offered = list.querySelector('a[href="/uc/safe/api-keys/new"]') !== null;
        expect(offered, `the list offers Create at a cap of ${limit} with ${live} in use`).toBe(room);
        if (!room) {
          expect(buttons(list, /^Create a key$/)).toEqual([]);
          expect(list.querySelector('#api-keys-cap-reason')?.textContent).toContain(
            limit === null ? 'is not set, so new keys are refused.' : 'holds as many keys as it may.',
          );
        }
        unmount();

        const form = await render(<ApiKeyCreate />, (h) => buttons(h, /^Create key$/).length > 0);
        const submits = [...buttons(form, /^Create key$/), ...buttons(form, /^Create with a passkey$/)];
        expect(submits.length).toBeGreaterThan(0);
        for (const submit of submits) {
          expect(submit.disabled, `the form's ${submit.textContent} at a cap of ${limit} with ${live} in use`).toBe(!room);
          if (!room) expect(reason(form, submit)).not.toBe('');
        }
      }),
      { numRuns: 16, includeErrorInReport: true, endOnFailure: true, seed: Math.floor(Math.random() * 2 ** 31) },
    );
  });
});
