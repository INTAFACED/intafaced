// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ApiKeyDetail as Detail, type ApiKeyRecord } from '@intafaced/contracts/api-keys';

const USER = '12345678-1234-4234-8234-123456789abc';
const KEY = '0b6f2c1e-3d4a-4f5b-8c6d-7e8f9a0b1c2d';
const world = vi.hoisted(() => ({
  queries: {} as Record<string, unknown[]>,
  mutate: [] as unknown[],
  asked: [] as Array<{ kind: string; procedure: string; input: unknown }>,
  assertions: 0,
  usage: null as Promise<unknown> | null,
}));
const api = {
  query: (_service: string, procedure: string, input: unknown) => {
    world.asked.push({ kind: 'query', procedure, input });
    if (procedure === 'developerKeys.calls' && !world.queries[procedure]) {
      return Promise.resolve({
        ok: true,
        data: { keyId: (input as { keyId: string }).keyId, asOf: '2026-11-07T08:00:00.000Z', calls: [] },
      });
    }
    const queue = world.queries[procedure] ?? [];
    return Promise.resolve(queue.length > 1 ? queue.shift() : queue[0]);
  },
  mutate: (_service: string, procedure: string, input: unknown) => {
    world.asked.push({ kind: 'mutate', procedure, input });
    return Promise.resolve(world.mutate.shift());
  },
  call: (record: { name: string; path: string; kind: 'query' | 'mutation' }, input: unknown) => {
    if (!record.path.startsWith('developer.apiVersion.'))
      return record.kind === 'query' ? api.query('identity', record.path, input) : api.mutate('identity', record.path, input);
    world.asked.push({ kind: 'call', procedure: record.name, input: undefined });
    return Promise.resolve({ ok: true, data: { version: null, setAt: null } });
  },
  plain: (_module: string, path: string) => {
    if (path === '/rate-limits/usage')
      return Promise.resolve({
        ok: true,
        data: {
          state: 'counted',
          asOf: '2026-11-07T08:00:00.000Z',
          day: '2026-11-07',
          callsToday: 38,
          remaining: 1146,
          burst: 1200,
          refillPerMinute: 1200,
        },
      });
    if (world.usage) return world.usage;
    const keyId = /keys\/([^/]+)\/usage/.exec(path)?.[1] ?? '';
    return Promise.resolve({ ok: true, data: { state: 'none', asOf: '2026-11-07T08:00:00.000Z', keyId } });
  },
};
vi.mock('../session/webauthn', () => ({
  requestPasskeyAssertion: () => {
    world.assertions += 1;
    return Promise.resolve({ ok: true, data: { id: 'cred', rawId: 'cred', type: 'public-key', response: {} } });
  },
}));

import { TestSessionProvider } from '../session';
import { ApiKeyCreate } from './ApiKeyCreate';
import { ApiKeys } from './ApiKeys';
import { ApiKeyDetail } from './ApiKeyDetail';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
}
let host: HTMLDivElement;
let root: Root | null = null;

const live: ApiKeyRecord = {
  id: KEY,
  name: 'reader-1',
  prefix: 'ifc_ab12cd',
  mode: 'live',
  scopes: ['trade:read'],
  ipAllowlist: ['203.0.113.7'],
  requireSignature: false,
  createdAt: '2026-10-20T10:00:00.000Z',
  expiresAt: null,
  lastUsedAt: null,
  revoked: false,
  revokedAt: null,
  revokedBy: null,
  revokeReason: null,
  accountId: null,
  kind: 'personal',
};
const list = (keys: ApiKeyRecord[]) => ({ ok: true, data: { keys, cap: { limit: 3, live: keys.filter((k) => !k.revoked).length } } });
const detail = (key: ApiKeyRecord, idleExpirySeconds: number | null = null): { ok: true; data: Detail } => ({
  ok: true,
  data: { key, requireNonEmptyIpAllowlist: true, idleExpirySeconds },
});

const settle = () =>
  act(async () => {
    await Promise.resolve();
  });
async function settleUntil(done: () => boolean) {
  await vi.waitFor(
    async () => {
      await settle();
      expect(done()).toBe(true);
    },
    { timeout: 5000, interval: 5 },
  );
}
const shows = (text: string) => () => Boolean(host.textContent?.includes(text));
async function render(element: React.ReactElement) {
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<TestSessionProvider value={{ userId: USER, api }}>{element}</TestSessionProvider>));
  await settle();
}
const onPhone = () => {
  const wide = window.matchMedia.bind(window);
  return vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
    const list = wide(query);
    Object.defineProperty(list, 'matches', { value: false });
    return list;
  });
};
const buttons = (pattern: RegExp, within: ParentNode = host) =>
  [...within.querySelectorAll('button')].filter((b) => pattern.test(b.textContent ?? ''));

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  world.queries = {
    'developerKeys.rotationRequest': [{ ok: true, data: { request: null } }],
    'webauthn.list': [{ ok: true, data: [{ credentialId: 'AAAAAAAAAAAAAAAAAAAAAA', createdAt: '2026-10-01T00:00:00.000Z' }] }],
    apiRateTiers: [{ ok: true, data: { asOf: '2026-11-07T08:00:00.000Z', tiers: [], grantCeilingPerMinute: null } }],
    'developerSandboxes.list': [{ ok: true, data: { sandboxes: [], cap: { limit: null, held: 0 }, baseUrl: null } }],
  };
  world.mutate = [];
  world.asked = [];
  world.assertions = 0;
  world.usage = null;
});
afterEach(() => {
  vi.restoreAllMocks();
  act(() => root?.unmount());
  root = null;
  host.remove();
});

describe('the key list', () => {
  it('shows no approval queue: an agent key cannot move money, so nothing waits (J-developer-15 #6)', async () => {
    world.queries['developerKeys.list'] = [list([live])];
    await render(<ApiKeys />);
    expect(host.textContent).not.toContain('Waiting for your approval');
    expect(world.asked.some((a) => a.procedure === 'developerKeys.approvals')).toBe(false);
  });
});

describe('the key list on the app system (#15109)', () => {
  // Catches: /uc/safe/api-keys falling back to the old kit's settings template, or the port losing a column, the one
  // Create a key link, or the revoke sheet's Reason field that the journeys read.
  it('draws its panels in the app scope on the phone, keeps every column, and opens the revoke sheet inside the scope', async () => {
    onPhone();
    world.queries['developerKeys.list'] = [list([live])];
    await render(<ApiKeys />);
    await settleUntil(shows('reader-1'));
    expect(host.querySelector('[data-system="app"]'), 'the page is drawn in the app scope').not.toBeNull();
    const scope = host.querySelector('[data-system="app"]')!;
    expect(scope.querySelector('h1')?.textContent).toBe('API keys');
    expect(
      [...scope.querySelectorAll('section.app-ledger-list:not(.app-panel) > .app-panel__head > h2')].map((h) => h.textContent),
    ).toEqual(['Keys on this account', 'Usage', 'Call log', 'Keeping a key safe', 'Connected apps', 'Limits', 'API version']);
    await settleUntil(shows('Left this minute'));
    expect(
      [...scope.querySelectorAll('[data-testid="api-keys__usage"] dl div')].map((d) => [
        d.querySelector('dt')?.textContent,
        d.querySelector('dd')?.textContent,
      ]),
      'the account budget the edge counted, never a figure of our own',
    ).toEqual([
      ['Calls today', '38'],
      ['Limit a minute', '1,200'],
      ['Left this minute', '1,146'],
    ]);
    expect(scope.querySelector('[data-testid="api-keys__usage"]')?.textContent).toContain('As of 08:00 UTC.');
    expect(scope.querySelector('[data-testid="api-keys__limits"]')?.textContent, 'no tier set: no figure').toContain(
      'No limits are set yet',
    );
    expect(scope.querySelector('[data-testid="api-keys__limits"] .app-row__value')).toBeNull();
    const table = scope.querySelector('table[data-testid="api-keys__table"]')!;
    expect(table.classList.contains('app-table')).toBe(true);
    expect([...table.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual([
      'Name',
      'Can do',
      'Key',
      'Last used',
      'Ends',
      'State',
      'Actions',
    ]);
    const row = table.querySelector(`tbody tr[data-key-id="${KEY}"]`)!;
    expect(row.querySelector('th[scope="row"]')?.textContent).toBe('reader-1');
    expect(
      [...row.querySelectorAll('a')].filter((link) => (link.getAttribute('aria-label') ?? link.textContent ?? '').includes('reader-1')),
      'one link in the row is named for the key (J-developer-03 #9 finds it by name)',
    ).toHaveLength(1);
    expect([...row.querySelectorAll('td')].map((td) => td.textContent)).toEqual([
      'Read onlytrade:read203.0.113.7',
      'ifc_ab12cdLive',
      'Not used',
      'No end date',
      'Active',
      'RotateRevoke',
    ]);
    expect(
      [...row.querySelectorAll('[data-cell="ips"], [data-cell="mode"]')].map((cell) => cell.className),
      'the address and mode are spoken, not drawn: the key page shows them',
    ).toEqual(['app-sr', 'app-sr']);
    expect([...scope.querySelectorAll('a[href="/uc/safe/api-keys/new"]')].map((a) => a.textContent)).toEqual(['Create a key']);
    act(() => buttons(/^Revoke$/, row)[0]!.click());
    const dialog = scope.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector('h2')?.textContent).toBe('Revoke this key');
    const reason = [...dialog.querySelectorAll('label')].find((l) => l.textContent?.startsWith('Reason (optional)'));
    expect(dialog.querySelector(`#${CSS.escape(reason!.htmlFor)}`)?.getAttribute('name')).toBe('reason');
    expect(dialog.textContent).not.toContain('TEST');
  });

  // Catches: the empty list losing "You have no API keys." or its one Create a key (J-developer-03 #1, J-identity-06-apps read both), or a second Create a key link the journey's click by name would then find twice;
  // and the drawn screen's Limits showing a figure the server did not send, Connected apps losing its honest empty state, or the sandbox rows drifting from the drawing.
  it('with no keys: the one empty line, the one lime Create a key, Limits, the sandbox rows and Connected apps with its empty state', async () => {
    onPhone();
    world.queries['developerKeys.list'] = [list([])];
    world.queries.apiRateTiers = [
      {
        ok: true,
        data: {
          asOf: '2026-11-07T08:00:00.000Z',
          tiers: [
            { id: 'base', burst: 240, refillPerMinute: 1234 },
            { id: 'user', burst: 600, refillPerMinute: 4321 },
          ],
          grantCeilingPerMinute: null,
        },
      },
    ];
    world.queries['developerSandboxes.list'] = [
      { ok: true, data: { sandboxes: [], cap: { limit: 3, held: 0 }, baseUrl: 'https://sandbox.example.test/v1' } },
    ];
    await render(<ApiKeys />);
    await settleUntil(shows('You have no API keys.'));
    expect(host.querySelector('[data-system="app"]'), 'the page is drawn in the app scope').not.toBeNull();
    const scope = host.querySelector('[data-system="app"]')!;
    expect(scope.querySelector('[data-testid="api-keys__table"]')).toBeNull();
    expect(scope.textContent).toContain('0 of 3 keys in use.');
    const create = [...scope.querySelectorAll('a[href="/uc/safe/api-keys/new"]')];
    expect(create.map((a) => [a.textContent, a.className])).toEqual([['Create a key', 'app-key app-key--lime']]);
    const heads = [...scope.querySelectorAll('section.app-ledger-list:not(.app-panel) > .app-panel__head > h2')].map((h) => h.textContent);
    expect(heads).toEqual([
      'Keys on this account',
      'What a key can do',
      'Try it in the sandbox first',
      'Keeping a key safe',
      'Connected apps',
      'Limits',
      'API version',
    ]);
    const limits = scope.querySelector('[data-testid="api-keys__limits"]')!;
    expect(limits.querySelector('.app-row__name')?.textContent).toBe('Calls a minute');
    expect(limits.querySelector('.app-row__value')?.textContent).toBe('1,234');
    expect(limits.textContent).toContain('As of 08:00 UTC.');
    expect(limits.querySelector('a[href="/developers/rate-limits"]')?.textContent).toBe('Ask for more in Developers.');
    const sandbox = scope.querySelector('section[aria-labelledby="api-keys-sandbox"]')!;
    expect([...sandbox.querySelectorAll('.app-row__name')].map((n) => n.textContent)).toEqual(['Address', 'Money', 'API guide']);
    expect(sandbox.querySelector('[data-testid="api-keys__sandbox-address"]')?.textContent).toBe('sandbox.example.test');
    const apps = scope.querySelector('section[aria-labelledby="api-keys-apps"]')!;
    expect(apps.textContent).toContain('No connected apps.');
    expect(apps.querySelectorAll('button, li')).toHaveLength(0);
  });

  // Catches: the desktop key room losing a column, the one Create a key link, the drawn address and mode, the chosen
  // key beside the table, or the revoke sheet's Reason field that the journeys read (project-state decision PR #5070).
  it('on desktop: one workspace, every column, the address and mode drawn, the chosen key beside the table, and the revoke sheet', async () => {
    world.queries['developerKeys.list'] = [list([live])];
    await render(<ApiKeys />);
    await settleUntil(shows('reader-1'));
    const scope = host.querySelector('[data-system="app"]')!;
    expect(scope.querySelector('[data-testid="api-keys-desk"]'), 'the room is one workspace').not.toBeNull();
    expect(scope.querySelector('h1')?.textContent).toBe('API keys');
    const heads = [...scope.querySelectorAll('h2')].map((h) => h.textContent);
    for (const head of [
      'Keys on this account',
      'Usage',
      'Call log',
      'reader-1',
      'Keeping a key safe',
      'Limits',
      'Connected apps',
      'API version',
    ])
      expect(heads, head).toContain(head);
    const table = scope.querySelector('table[data-testid="api-keys__table"]')!;
    expect([...table.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual([
      'Name',
      'Can do',
      'Key',
      'Last used',
      'Ends',
      'State',
      'Actions',
    ]);
    const row = table.querySelector(`tbody tr[data-key-id="${KEY}"]`)!;
    expect(row.querySelector('th[scope="row"]')?.textContent).toBe('reader-1');
    expect([...row.querySelectorAll('td')].map((td) => td.textContent)).toEqual([
      'Read onlytrade:read203.0.113.7',
      'ifc_ab12cdLive',
      'Not used',
      'No end date',
      'Active',
      'RotateRevoke',
    ]);
    expect(
      [...row.querySelectorAll('[data-cell="ips"], [data-cell="mode"]')].map((cell) => cell.className),
      'on desktop the address and mode are drawn in the table',
    ).toEqual(['ak-sub', 'ak-sub']);
    expect(row.hasAttribute('data-current'), 'the one live key is the chosen one').toBe(true);
    const chosen = scope.querySelector('[data-testid="api-keys__chosen"]')!;
    expect(chosen.textContent).toContain('Only 203.0.113.7');
    expect(chosen.textContent).toContain('trade:read');
    expect(chosen.textContent).toContain('Calls on record');
    expect([...scope.querySelectorAll('a[href="/uc/safe/api-keys/new"]')].map((a) => a.textContent)).toEqual(['Create a key']);
    act(() => buttons(/^Revoke$/, row)[0]!.click());
    const dialog = scope.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector('h2')?.textContent).toBe('Revoke this key');
    const reason = [...dialog.querySelectorAll('label')].find((l) => l.textContent?.startsWith('Reason (optional)'));
    expect(dialog.querySelector(`#${CSS.escape(reason!.htmlFor)}`)?.getAttribute('name')).toBe('reason');
  });

  // Catches: the empty desktop room losing "You have no API keys.", its one lime Create a key, or the panes that say what a key can do.
  it('on desktop with no keys: the one empty line, the one lime Create a key, and what a key can do', async () => {
    world.queries['developerKeys.list'] = [list([])];
    await render(<ApiKeys />);
    await settleUntil(shows('You have no API keys.'));
    const scope = host.querySelector('[data-system="app"]')!;
    expect(scope.querySelector('[data-testid="api-keys__table"]')).toBeNull();
    expect(scope.textContent).toContain('0 of 3 keys in use.');
    const create = [...scope.querySelectorAll('a[href="/uc/safe/api-keys/new"]')];
    expect(create.map((a) => [a.textContent, a.className])).toEqual([['Create a key', 'app-key app-key--lime']]);
    const heads = [...scope.querySelectorAll('h2')].map((h) => h.textContent);
    for (const head of [
      'Keys on this account',
      'What a key can do',
      'Try it in the sandbox first',
      'Keeping a key safe',
      'Connected apps',
      'Limits',
    ])
      expect(heads, head).toContain(head);
    const apps = scope.querySelector('section[aria-labelledby="api-keys-apps"]')!;
    expect(apps.textContent).toContain('No connected apps.');
    expect(apps.querySelectorAll('button, li')).toHaveLength(0);
  });
});

describe('an account that can hold no more keys', () => {
  const described = (el: Element) => host.querySelector(`#${el.getAttribute('aria-describedby')}`)?.textContent;
  const listed = (limit: number | null, used: number) => ({ ok: true, data: { keys: [], cap: { limit, live: used } } });
  const form = async (limit: number | null, used: number) => {
    world.queries['developerKeys.list'] = [listed(limit, used)];
    world.queries['developerKeys.scopes'] = [{ ok: true, data: { scopes: [] } }];
    world.queries['subAccounts.list'] = [{ ok: true, data: [] }];
    await render(<ApiKeyCreate />);
    await settleUntil(() => buttons(/^Create key$/).length > 0);
    return [...buttons(/^Create key$/), ...buttons(/^Create with a passkey$/)];
  };

  it.each([
    [null, 0, 'The number of keys an account may hold is not set, so new keys are refused.'],
    [3, 3, 'This account holds as many keys as it may. Revoke one to make another.'],
  ])('cap %s with %s in use: the list and the form hold Create back with the reason', async (limit, used, reason) => {
    world.queries['developerKeys.list'] = [listed(limit, used)];
    await render(<ApiKeys />);
    await settleUntil(shows(reason));
    expect(host.querySelector('a[href="/uc/safe/api-keys/new"]'), 'no create at the cap, project-state decision PR #4818').toBeNull();
    expect(buttons(/^Create a key$/)).toEqual([]);
    expect(host.querySelector('#api-keys-cap-reason')?.textContent).toContain(reason);
    act(() => root?.unmount());

    const submits = await form(limit, used);
    expect(submits.map((b) => [b.disabled, described(b)])).toEqual([
      [true, reason],
      [true, reason],
    ]);
  });

  it('offers Create while there is room', async () => {
    world.queries['developerKeys.list'] = [listed(3, 2)];
    await render(<ApiKeys />);
    await settleUntil(shows('2 of 3'));
    expect(host.querySelector('a[href="/uc/safe/api-keys/new"]')).not.toBeNull();
    act(() => root?.unmount());
    expect((await form(3, 2)).map((b) => b.disabled)).toEqual([false, false]);
  });
});

describe('an account with no passkey (#13336)', () => {
  const form = async (passkeys: unknown) => {
    world.queries['developerKeys.list'] = [list([])];
    world.queries['developerKeys.scopes'] = [{ ok: true, data: { scopes: [] } }];
    world.queries['subAccounts.list'] = [{ ok: true, data: [] }];
    world.queries['webauthn.list'] = [passkeys];
    await render(<ApiKeyCreate />);
    await settleUntil(() => buttons(/^Create key$/).length > 0);
  };
  const notice =
    'This account has no passkey yet. Only an account with a passkey can hold API keys, so add one on Security before you make a key.';

  it('is told before filling the form that a key needs a passkey, with the way to Security', async () => {
    await form({ ok: true, data: [] });
    const said = host.querySelector('[data-testid="api-keys__needs-passkey"]');
    expect(said?.getAttribute('role')).toBe('status');
    expect(said?.textContent).toContain(notice);
    expect(said?.querySelector('a')?.getAttribute('href')).toBe('/uc/safe');
    expect(said?.querySelector('a')?.textContent).toBe('Add a passkey on Security');
    const name = host.querySelector('input[name="name"]')!;
    expect(said!.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('says nothing when the account holds a passkey, or when its passkeys could not be read', async () => {
    await form({ ok: true, data: [{ credentialId: 'AAAAAAAAAAAAAAAAAAAAAA', createdAt: '2026-10-01T00:00:00.000Z' }] });
    expect(host.textContent).not.toContain(notice);
    act(() => root?.unmount());
    await form({ ok: false, reason: 'unavailable', code: 'unavailable', message: 'down' });
    expect(host.textContent).not.toContain(notice);
    expect(buttons(/^Create key$/)).toHaveLength(1);
  });
});

describe('the key detail', () => {
  it('shows the end date as its last day, idle expiry not set, and the IP policy', async () => {
    world.queries['developerKeys.get'] = [detail({ ...live, expiresAt: '2099-01-01T00:00:00.000Z' })];
    await render(<ApiKeyDetail keyId={KEY} />);
    const region = host.querySelector('section[aria-label="Key detail"]')!;
    expect(region.textContent).toContain('Works through 31 Dec 2098 (UTC)');
    expect(region.textContent).toMatch(/Idle expiry\s*not set/);
    expect(region.textContent).toContain('IP policy');
    expect(region.textContent).toContain('Only from 203.0.113.7');
    expect(region.textContent).toContain('An empty address list refuses every call.');
    expect(world.asked[0]).toEqual({ kind: 'query', procedure: 'developerKeys.get', input: { keyId: KEY } });
  });

  describe('on a fixed clock', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-11-30T12:00:00.000Z'));
    });
    afterEach(() => vi.useRealTimers());

    const expiryOf = async (expiresAt: string) => {
      world.queries['developerKeys.get'] = [detail({ ...live, expiresAt })];
      await render(<ApiKeyDetail keyId={KEY} />);
      const region = host.querySelector('section[aria-label="Key detail"]')!;
      return {
        expiry: host.querySelector('[data-testid="api-keys__expiry"]')!.textContent,
        state: /State\s*(Active|Ended|Revoked)/.exec(region.textContent ?? '')?.[1],
      };
    };

    it('a key whose end has passed reads Ended with its last day, and its state is Ended', async () => {
      expect(await expiryOf('2026-11-30T00:00:00.000Z')).toEqual({
        expiry: 'Ended. Its last day was 29 Nov 2026 (UTC).',
        state: 'Ended',
      });
    });

    it('a key that ends at this very instant has already ended', async () => {
      expect(await expiryOf('2026-11-30T12:00:00.000Z')).toEqual({
        expiry: 'Ended. Its last day was 30 Nov 2026 (UTC).',
        state: 'Ended',
      });
    });

    it('a key that ends later still works through its last day, and its state is Active', async () => {
      const { expiry, state } = await expiryOf('2026-12-01T00:00:00.000Z');
      expect(expiry).toMatch(/^Works through 30 Nov 2026 \(UTC\)\. It stops at .+\.$/);
      expect(state).toBe('Active');
    });
  });

  it('saves an end date with no factor, and shows the typed refusal when a later one needs a passkey, then sends one', async () => {
    world.queries['developerKeys.get'] = [detail(live)];
    world.mutate = [
      { ok: false, reason: 'refused', status: 412, code: 'auth.step_up_required', message: 'confirm' },
      { ok: true, data: { record: { ...live, expiresAt: '2099-01-02T00:00:00.000Z' } } },
    ];
    await render(<ApiKeyDetail keyId={KEY} />);
    host.querySelector<HTMLInputElement>('input[name="expiry"]')!.value = '2099-01-01';
    await act(async () => host.querySelector<HTMLFormElement>('form')!.requestSubmit());
    await settleUntil(shows('A later end date needs a passkey.'));
    expect(world.asked.filter((a) => a.kind === 'mutate')[0]!.input).toEqual({ keyId: KEY, expiresAt: '2099-01-02T00:00:00.000Z' });
    await act(async () => buttons(/Save with a passkey/)[0]!.click());
    await settleUntil(shows('The end date is saved.'));
    expect(world.assertions).toBe(1);
    expect(world.asked.filter((a) => a.kind === 'mutate')[1]!.input).toMatchObject({ factorProof: { webauthn: { id: 'cred' } } });
    expect(host.textContent).toContain('Works through 1 Jan 2099 (UTC)');
  });

  // Catches: the usage as-of time losing its seconds, so a Refresh a few seconds later shows the same time and J-developer-06 #3 ("an as-of time that moves on Refresh") cannot be seen.
  it('writes the usage as-of time to the second', async () => {
    world.queries['developerKeys.get'] = [detail(live)];
    world.usage = Promise.resolve({ ok: true, data: { state: 'none', asOf: '2026-11-07T08:00:05.000Z', keyId: KEY } });
    await render(<ApiKeyDetail keyId={KEY} />);
    await settleUntil(() => Boolean(host.querySelector('[data-testid="api-keys__usage-as-of"]')));
    expect(host.querySelector('[data-testid="api-keys__usage-as-of"]')?.textContent).toMatch(/^As of .+, \d{2}:\d{2}:05( UTC(\+8)?)?$/);
  });

  it('nothing that loads after the key moves its Rotate button: the rotation request and usage arrive below it (#13486)', async () => {
    const requestId = '2d8e4f3a-5b6c-4d7e-8f9a-0b1c2d3e4f5a';
    let answerRequest!: (value: unknown) => void;
    let answerUsage!: (value: unknown) => void;
    world.queries['developerKeys.get'] = [detail(live)];
    world.queries['developerKeys.rotationRequest'] = [new Promise((resolve) => (answerRequest = resolve))];
    world.usage = new Promise((resolve) => (answerUsage = resolve));
    await render(<ApiKeyDetail keyId={KEY} />);
    const rotate = buttons(/^Rotate$/)[0]!;
    expect(rotate).toBeDefined();
    const above = () =>
      [...host.querySelectorAll('*')]
        .filter((el) => !el.contains(rotate) && el.compareDocumentPosition(rotate) & Node.DOCUMENT_POSITION_FOLLOWING)
        .map((el) => el.outerHTML)
        .join('');
    const before = above();
    await act(async () => {
      answerRequest({ ok: true, data: { request: { requestId, keyId: KEY, overlapSeconds: 0, createdAt: '2026-11-07T10:00:00.000Z' } } });
      answerUsage({ ok: true, data: { state: 'none', asOf: '2026-11-07T08:00:00.000Z', keyId: KEY } });
    });
    await settleUntil(shows('Rotation request'));
    expect(host.textContent).toContain('Rotation request');
    expect(buttons(/^Rotate$/)[0]).toBe(rotate);
    expect(above()).toBe(before);
  });
});

describe("the key's call log (J-developer-08)", () => {
  const calls = [
    {
      requestId: 'req-outside',
      method: 'GET',
      path: '/api/v1/account/balance',
      status: 401,
      errorCode: null,
      outsideIpList: true,
      at: '2026-11-12T08:00:02.000Z',
    },
    {
      requestId: 'req-denied',
      method: 'POST',
      path: '/api/v1/orders',
      status: 403,
      errorCode: null,
      outsideIpList: false,
      at: '2026-11-12T08:00:01.000Z',
    },
    {
      requestId: 'req-ok',
      method: 'GET',
      path: '/api/v1/account/balance',
      status: 200,
      errorCode: null,
      outsideIpList: false,
      at: '2026-11-12T08:00:00.000Z',
    },
  ];
  const log = (rows: typeof calls, asOf: string) => ({ ok: true, data: { keyId: KEY, asOf, calls: rows } });
  const table = () => host.querySelector<HTMLTableElement>('table[aria-labelledby="api-key-call-log"]');
  const rows = () => [...(table()?.querySelectorAll('tbody tr') ?? [])] as HTMLTableRowElement[];

  it('shows each call with its status and request id, flags the one from outside the IP list, and an as-of time', async () => {
    world.queries['developerKeys.get'] = [detail(live)];
    world.queries['developerKeys.calls'] = [log(calls, '2026-11-12T09:00:00.000Z')];
    await render(<ApiKeyDetail keyId={KEY} />);
    await settleUntil(() => rows().length === 3);
    expect(document.getElementById('api-key-call-log')?.textContent).toBe('Call log');
    expect(rows().map((r) => [r.dataset.requestId, r.dataset.status])).toEqual([
      ['req-outside', '401'],
      ['req-denied', '403'],
      ['req-ok', '200'],
    ]);
    expect(rows()[0]!.textContent).toContain('Outside the IP list');
    expect(rows()[1]!.textContent).toContain('POST /api/v1/orders');
    expect(rows()[1]!.textContent).not.toContain('Outside the IP list');
    expect(host.querySelector('[data-testid="api-keys__calls-as-of"] time')?.getAttribute('datetime')).toBe('2026-11-12T09:00:00.000Z');
    expect(world.asked.find((a) => a.procedure === 'developerKeys.calls')?.input).toEqual({ keyId: KEY, limit: 100 });
  });

  it('Refresh reads again with the status and days chosen, and the as-of time moves', async () => {
    world.queries['developerKeys.get'] = [detail(live)];
    world.queries['developerKeys.calls'] = [log(calls, '2026-11-12T09:00:00.000Z'), log([calls[1]!], '2026-11-12T09:00:05.000Z')];
    await render(<ApiKeyDetail keyId={KEY} />);
    await settleUntil(() => rows().length === 3);
    const form = table()!.closest('section')!.querySelector('form')!;
    form.querySelector<HTMLSelectElement>('select[name="status"]')!.value = '403';
    form.querySelector<HTMLInputElement>('input[name="from"]')!.value = '2026-11-12';
    form.querySelector<HTMLInputElement>('input[name="to"]')!.value = '2026-11-12';
    await act(async () => form.requestSubmit());
    await settleUntil(() => rows().length === 1);
    expect(rows()[0]!.dataset.requestId).toBe('req-denied');
    expect(host.querySelector('[data-testid="api-keys__calls-as-of"] time')?.getAttribute('datetime')).toBe('2026-11-12T09:00:05.000Z');
    expect(world.asked.filter((a) => a.procedure === 'developerKeys.calls').at(-1)?.input).toEqual({
      keyId: KEY,
      limit: 100,
      status: 403,
      from: '2026-11-12',
      to: '2026-11-12',
    });
  });

  it("someone else's key shows the refusal and no call log", async () => {
    world.queries['developerKeys.get'] = [
      { ok: false, reason: 'refused', code: 'identity.key_not_found', message: 'not found [identity.key_not_found]', status: 404 },
    ];
    await render(<ApiKeyDetail keyId={KEY} />);
    expect(table()).toBeNull();
    expect(world.asked.some((a) => a.procedure === 'developerKeys.calls')).toBe(false);
  });
});
