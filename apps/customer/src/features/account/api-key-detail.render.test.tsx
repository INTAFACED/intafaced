// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_KEY_CHANGE_REFUSALS, type ApiKeyDetail as Detail, type ApiKeyRecord } from '@intafaced/contracts/api-keys';

// TEST data only. The developer room's key list and key detail (DV-keys-03, J-developer-03 #1 and #9): every column, a
// revoked key's reason, the revoke sheet with its optional reason and one Revoke, the detail's end date, idle expiry
// (`not set` while blank) and IP policy, and the end-date form that only sends a passkey when asked.
const USER = '12345678-1234-4234-8234-123456789abc';
const KEY = '0b6f2c1e-3d4a-4f5b-8c6d-7e8f9a0b1c2d';
const GONE = '1c7f3d2e-4e5b-4a6c-9d7e-8f9a0b1c2d3e';
const world = vi.hoisted(() => ({
  queries: {} as Record<string, unknown[]>,
  mutate: [] as unknown[],
  asked: [] as Array<{ kind: string; procedure: string; input: unknown }>,
  assertions: 0,
  // The usage panel's answer, when a test holds it back (otherwise: no calls counted yet).
  usage: null as Promise<unknown> | null,
}));
const api = {
  query: (_service: string, procedure: string, input: unknown) => {
    world.asked.push({ kind: 'query', procedure, input });
    // The call log's read (J-developer-08): no calls yet, unless a test queued its own answer.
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
  // An identity record: answered as the query or mutation it is, by its path; the API version panel's read has its own answer.
  call: (record: { name: string; path: string; kind: 'query' | 'mutation' }, input: unknown) => {
    if (!record.path.startsWith('developer.apiVersion.'))
      return record.kind === 'query' ? api.query('identity', record.path, input) : api.mutate('identity', record.path, input);
    // The API version panel's read (J-developer-16 #5): no account default yet.
    world.asked.push({ kind: 'call', procedure: record.name, input: undefined });
    return Promise.resolve({ ok: true, data: { version: null, setAt: null } });
  },
  // The usage panel's read of the edge (J-developer-06 #3): no calls counted yet for this key.
  plain: (_module: string, path: string) => {
    if (world.usage) return world.usage;
    const keyId = /keys\/([^/]+)\/usage/.exec(path)?.[1] ?? '';
    return Promise.resolve({ ok: true, data: { state: 'none', asOf: '2026-11-07T08:00:00.000Z', keyId } });
  },
};
vi.mock('../session/session', () => ({ useSession: () => ({ userId: USER, api }) }));
vi.mock('../session/webauthn', () => ({
  requestPasskeyAssertion: () => {
    world.assertions += 1;
    return Promise.resolve({ ok: true, data: { id: 'cred', rawId: 'cred', type: 'public-key', response: {} } });
  },
}));

import { ApiKeyCreate } from './ApiKeyCreate';
import { ApiKeys } from './ApiKeys';
import { ApiKeyDetail, keyIdFromPath } from './ApiKeyDetail';
import { apiKeysCopy } from './api-keys-copy';
import { changeRefusal, idlePeriod } from './developer-keys-api';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// The page's dialog opens modally; the test DOM has no modal layer, so opening only marks it open.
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
const frozen: ApiKeyRecord = {
  ...live,
  id: GONE,
  name: 'bot-gone',
  revoked: true,
  revokedAt: '2026-10-21T10:00:00.000Z',
  revokedBy: 'account_freeze',
};
const list = (keys: ApiKeyRecord[]) => ({ ok: true, data: { keys, cap: { limit: 3, live: keys.filter((k) => !k.revoked).length } } });
const detail = (key: ApiKeyRecord, idleExpirySeconds: number | null = null): { ok: true; data: Detail } => ({
  ok: true,
  data: { key, requireNonEmptyIpAllowlist: true, idleExpirySeconds },
});

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
async function settleUntil(done: () => boolean) {
  for (const started = Date.now(); !done() && Date.now() - started < 5000;) await settle();
}
const shows = (text: string) => () => Boolean(host.textContent?.includes(text));
async function render(element: React.ReactElement) {
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(element));
  await settle();
}
const buttons = (pattern: RegExp, within: ParentNode = host) =>
  [...within.querySelectorAll('button')].filter((b) => pattern.test(b.textContent ?? ''));

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  // No key has asked for its own rotation unless a test says so.
  world.queries = {
    'developerKeys.rotationRequest': [{ ok: true, data: { request: null } }],
    // The account holds a passkey unless a test says otherwise (only such an account may hold a key).
    'webauthn.list': [{ ok: true, data: [{ credentialId: 'AAAAAAAAAAAAAAAAAAAAAA', createdAt: '2026-10-01T00:00:00.000Z' }] }],
  };
  world.mutate = [];
  world.asked = [];
  world.assertions = 0;
  world.usage = null;
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

describe('the key list', () => {
  it('shows the safety guidance and the empty state with no keys', async () => {
    world.queries['developerKeys.list'] = [list([])];
    await render(<ApiKeys />);
    expect(host.textContent).toContain('Keeping a key safe');
    expect(host.textContent).toContain('You have no API keys.');
    expect(host.querySelector('table')).toBeNull();
  });

  it('shows every column, links each name to its detail, and a revoked key says why with no Revoke', async () => {
    const SUB = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    world.queries['developerKeys.list'] = [
      list([live, frozen, { ...frozen, id: KEY.replace('0b', '0c'), name: 'old', revokedBy: null, accountId: SUB }]),
    ];
    world.queries['subAccounts.list'] = [
      {
        ok: true,
        data: [
          {
            id: SUB,
            label: 'Sub B',
            purpose: null,
            revoked: false,
            frozen: false,
            kind: 'standard',
            nickname: null,
            createdAt: '2026-11-01T00:00:00.000Z',
          },
        ],
      },
    ];
    await render(<ApiKeys />);
    const headers = [...host.querySelectorAll('thead th')].map((th) => th.textContent);
    expect(headers).toEqual([
      'Name',
      'Prefix',
      'Mode',
      'Account',
      'Permissions',
      'IP addresses',
      'Created',
      'Ends',
      'Last used',
      'State',
      'Actions',
    ]);
    // J-developer-15 #1: a key bound to a sub-account names it on the list; the account's own keys say so.
    const accounts = [...host.querySelectorAll('[data-testid="api-keys__account"]')].map((td) => td.textContent);
    expect(accounts).toEqual(['This account', 'This account', 'Sub-account: Sub B']);
    const rows = [...host.querySelectorAll('tbody tr')];
    expect(rows[0]!.querySelector('a')!.getAttribute('href')).toBe(`/uc/safe/api-keys/${KEY}`);
    expect(buttons(/Revoke/, rows[0]!)).toHaveLength(1);
    expect(rows[1]!.textContent).toContain('Revoked when the account was frozen');
    expect(buttons(/Revoke/, rows[1]!)).toHaveLength(0);
    expect(rows[2]!.textContent).toContain('Revoked. The reason was not recorded.');
  });

  it('shows no approval queue: an agent key cannot move money, so nothing waits (J-developer-15 #6)', async () => {
    world.queries['developerKeys.list'] = [list([live])];
    await render(<ApiKeys />);
    expect(host.textContent).not.toContain('Waiting for your approval');
    expect(world.asked.some((a) => a.procedure === 'developerKeys.approvals')).toBe(false);
  });

  it('revokes with an optional reason and no second factor, then reads the list again and shows the reason', async () => {
    world.queries['developerKeys.list'] = [
      list([live]),
      list([{ ...live, revoked: true, revokedAt: '2026-10-29T10:00:00.000Z', revokedBy: 'owner', revokeReason: 'TEST: rotated' }]),
    ];
    world.mutate = [{ ok: true, data: { changed: true, record: live } }];
    await render(<ApiKeys />);
    await act(async () => buttons(/^Revoke$/)[0]!.click());
    const dialog = host.querySelector('dialog')!;
    expect(dialog.querySelector('h2')!.textContent).toBe('Revoke this key');
    // One button in the sheet matches /Revoke/, so a loose match finds exactly it.
    expect(buttons(/Revoke/i, dialog).map((b) => b.textContent)).toEqual(['Revoke']);
    dialog.querySelector<HTMLInputElement>('input[name="reason"]')!.value = '  TEST: rotated ';
    await act(async () => dialog.querySelector('form')!.requestSubmit());
    await settleUntil(shows('Revoked by you'));
    expect(world.asked.find((a) => a.kind === 'mutate')).toEqual({
      kind: 'mutate',
      procedure: 'developerKeys.revoke',
      input: { keyId: KEY, reason: 'TEST: rotated' },
    });
    expect(world.assertions).toBe(0);
    expect(host.querySelector('dialog')).toBeNull();
    expect(host.querySelector('tbody tr')!.textContent).toContain('Revoked by you: TEST: rotated');
  });

  it('sends no reason when the field is blank, and keeps the sheet with the typed refusal when one comes back', async () => {
    world.queries['developerKeys.list'] = [list([live])];
    world.mutate = [{ ok: false, reason: 'refused', status: 404, code: 'identity.key_not_found', message: 'gone' }];
    await render(<ApiKeys />);
    await act(async () => buttons(/^Revoke$/)[0]!.click());
    await act(async () => host.querySelector<HTMLFormElement>('dialog form')!.requestSubmit());
    await settleUntil(shows('This key is not on your account.'));
    expect(world.asked.find((a) => a.kind === 'mutate')!.input).toEqual({ keyId: KEY });
    expect(host.querySelector('dialog')).not.toBeNull();
  });

  it('counts the reason in code points as the service does: 200 emoji are sent, 201 refuse without sending', async () => {
    world.queries['developerKeys.list'] = [list([live]), list([live])];
    world.mutate = [{ ok: true, data: { changed: true, record: live } }];
    await render(<ApiKeys />);
    await act(async () => buttons(/^Revoke$/)[0]!.click());
    const field = () => host.querySelector<HTMLInputElement>('dialog input[name="reason"]')!;
    expect(field().maxLength).toBe(-1);
    field().value = '\u{1F511}'.repeat(201);
    await act(async () => host.querySelector<HTMLFormElement>('dialog form')!.requestSubmit());
    await settleUntil(shows('Use a reason of at most 200 characters'));
    expect(world.asked.some((a) => a.kind === 'mutate')).toBe(false);
    field().value = '\u{1F511}'.repeat(200);
    await act(async () => host.querySelector<HTMLFormElement>('dialog form')!.requestSubmit());
    await settleUntil(() => world.asked.some((a) => a.kind === 'mutate'));
    expect(world.asked.find((a) => a.kind === 'mutate')!.input).toEqual({ keyId: KEY, reason: '\u{1F511}'.repeat(200) });
  });

  it('says a sentence for every typed refusal the contract names', () => {
    for (const code of API_KEY_CHANGE_REFUSALS) {
      const key = changeRefusal({ ok: false, reason: 'error', message: code, code });
      expect(key, code).toBe(`changeRefused.${code}`);
      for (const locale of ['en', 'es', 'fr'] as const) expect(apiKeysCopy.forLocale(locale).t(key!), code).not.toContain('changeRefused');
    }
  });

  it('a lost answer closes the sheet, says it is unconfirmed and reads the list again', async () => {
    world.queries['developerKeys.list'] = [list([live])];
    world.mutate = [{ ok: false, reason: 'uncertain', message: 'lost' }];
    await render(<ApiKeys />);
    await act(async () => buttons(/^Revoke$/)[0]!.click());
    await act(async () => host.querySelector<HTMLFormElement>('dialog form')!.requestSubmit());
    await settleUntil(shows('We could not confirm that the key was revoked.'));
    expect(world.asked.filter((a) => a.procedure === 'developerKeys.list')).toHaveLength(2);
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
    expect(host.querySelector('a[href="/uc/safe/api-keys/new"]')).toBeNull();
    const [create] = buttons(/^Create a key$/);
    expect(create!.disabled).toBe(true);
    expect(described(create!)).toContain(reason);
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
    // The notice comes before the first field a trader fills.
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
  it('reads the key id from the path only when it is one', () => {
    expect(keyIdFromPath(`/uc/safe/api-keys/${KEY.toUpperCase()}`)).toBe(KEY);
    expect(keyIdFromPath('/uc/safe/api-keys/new')).toBeNull();
    expect(keyIdFromPath(`/uc/safe/api-keys/${KEY}/x`)).toBeNull();
  });

  it('shows the end date as its last day, idle expiry not set, and the IP policy', async () => {
    world.queries['developerKeys.get'] = [detail({ ...live, expiresAt: '2099-01-01T00:00:00.000Z' })];
    await render(<ApiKeyDetail keyId={KEY} />);
    const region = host.querySelector('section[aria-label="Key detail"]')!;
    expect(region.textContent).toContain('Works through 2098-12-31 (UTC)');
    expect(region.textContent).toMatch(/Idle expiry\s*not set/);
    expect(region.textContent).toContain('IP policy');
    expect(region.textContent).toContain('Only from 203.0.113.7');
    expect(region.textContent).toContain('An empty address list refuses every call.');
    expect(world.asked[0]).toEqual({ kind: 'query', procedure: 'developerKeys.get', input: { keyId: KEY } });
  });

  describe('on a fixed clock', () => {
    // Only Date is faked: the settle loop's setTimeout stays real, and no test here waits with settleUntil, whose
    // five-second limit reads Date.now() and would never pass on a frozen clock.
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
        expiry: 'Ended. Its last day was 2026-11-29 (UTC).',
        state: 'Ended',
      });
    });

    it('a key that ends at this very instant has already ended', async () => {
      expect(await expiryOf('2026-11-30T12:00:00.000Z')).toEqual({
        expiry: 'Ended. Its last day was 2026-11-30 (UTC).',
        state: 'Ended',
      });
    });

    it('a key that ends later still works through its last day, and its state is Active', async () => {
      const { expiry, state } = await expiryOf('2026-12-01T00:00:00.000Z');
      expect(expiry).toMatch(/^Works through 2026-11-30 \(UTC\)\. It stops at .+\.$/);
      expect(state).toBe('Active');
    });
  });

  it('an empty address list says the key refuses every call when the list is required, and any address when not', async () => {
    const noAddress = { ...live, ipAllowlist: [] };
    world.queries['developerKeys.get'] = [detail(noAddress)];
    await render(<ApiKeyDetail keyId={KEY} />);
    const policy = () => host.querySelector('[data-testid="api-keys__ip-policy"]')!.textContent;
    expect(policy()).toContain('No address: this key refuses every call.');
    expect(policy()).not.toContain('Any address');
    await act(async () => root!.unmount());
    root = null;
    world.queries['developerKeys.get'] = [
      { ok: true, data: { key: noAddress, requireNonEmptyIpAllowlist: false, idleExpirySeconds: null } },
    ];
    await render(<ApiKeyDetail keyId={KEY} />);
    expect(policy()).toContain('Any address.');
    expect(policy()).not.toContain('refuses every call');
  });

  it('shows the owner idle period in days once it is set, and no end-date form on a revoked key', async () => {
    world.queries['developerKeys.get'] = [detail(frozen, 90 * 86_400)];
    await render(<ApiKeyDetail keyId={GONE} />);
    expect(host.textContent).toMatch(/Idle expiry\s*90 days/);
    expect(host.textContent).toContain('Revoked when the account was frozen');
    expect(host.querySelector('input[name="expiry"]')).toBeNull();
    expect(host.textContent).toContain('This key is revoked or has ended, so it cannot change.');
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
    expect(host.textContent).toContain('Works through 2099-01-01 (UTC)');
  });

  it("shows a key's own rotation request and approves it with a passkey, sending only the request id", async () => {
    const requestId = '2d8e4f3a-5b6c-4d7e-8f9a-0b1c2d3e4f5a';
    world.queries['developerKeys.get'] = [detail(live)];
    world.queries['developerKeys.rotationRequest'] = [
      { ok: true, data: { request: { requestId, keyId: KEY, overlapSeconds: 0, createdAt: '2026-11-07T10:00:00.000Z' } } },
    ];
    world.mutate = [{ ok: false, reason: 'uncertain', message: 'lost' }];
    await render(<ApiKeyDetail keyId={KEY} />);
    await settleUntil(shows('Rotation request'));
    const region = host.querySelector('section[aria-labelledby="api-keys__rotation-request"]')!;
    expect(region.textContent).toContain('The old key stops working as soon as you approve.');
    await act(async () => buttons(/^Approve the rotation$/, region)[0]!.click());
    await settleUntil(() => world.asked.some((a) => a.kind === 'mutate'));
    expect(world.assertions).toBe(1);
    expect(world.asked.find((a) => a.kind === 'mutate')).toMatchObject({
      procedure: 'developerKeys.approveRotation',
      input: { requestId, factorProof: { webauthn: { id: 'cred' } } },
    });
    expect(world.asked).toContainEqual({ kind: 'query', procedure: 'developerKeys.rotationRequest', input: { keyId: KEY } });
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
    // Everything drawn before the button in the page, as it stands while the other reads are still out.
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

  it('asks for a day before sending anything', async () => {
    world.queries['developerKeys.get'] = [detail(live)];
    await render(<ApiKeyDetail keyId={KEY} />);
    await act(async () => host.querySelector<HTMLFormElement>('form')!.requestSubmit());
    expect(host.textContent).toContain('Choose a day.');
    expect(world.asked.filter((a) => a.kind === 'mutate')).toHaveLength(0);
  });

  it('a key that is not yours reads as the typed not-found sentence', async () => {
    world.queries['developerKeys.get'] = [{ ok: false, reason: 'refused', status: 404, code: 'identity.key_not_found', message: 'x' }];
    await render(<ApiKeyDetail keyId={KEY} />);
    expect(host.textContent).toContain('This key is not on your account.');
  });
});

describe('the idle period and who revoked a key', () => {
  it('states the idle period exactly: whole days, else whole hours, else seconds, never 0 days', () => {
    expect(idlePeriod(90 * 86_400)).toEqual({ key: 'idleDays', params: { days: 90 } });
    expect(idlePeriod(86_400)).toEqual({ key: 'idleDay' });
    expect(idlePeriod(36 * 3_600)).toEqual({ key: 'idleHours', params: { hours: 36 } });
    expect(idlePeriod(3_600)).toEqual({ key: 'idleHour' });
    expect(idlePeriod(5_400)).toEqual({ key: 'idleSeconds', params: { seconds: 5_400 } });
    expect(idlePeriod(1)).toEqual({ key: 'idleSecond' });
  });

  it.each([
    [36 * 3_600, '36 hours'],
    [5_400, '5,400 seconds'],
    [86_400, '1 day'],
  ])('shows an idle period of %i seconds as %s', async (seconds, words) => {
    world.queries['developerKeys.get'] = [detail(live, seconds)];
    await render(<ApiKeyDetail keyId={KEY} />);
    const idle = host.querySelector('[data-testid="api-keys__idle"]')!.textContent!;
    expect(idle.startsWith(words)).toBe(true);
    expect(idle).not.toContain('0 days');
  });

  it('names a support recovery and a key that was never issued', async () => {
    world.queries['developerKeys.list'] = [
      list([
        { ...frozen, revokedBy: 'support' },
        { ...frozen, id: KEY, name: 'never', revokedBy: 'system' },
      ]),
    ];
    await render(<ApiKeys />);
    const rows = [...host.querySelectorAll('tbody tr')];
    expect(rows[0]!.textContent).toContain('Revoked by our team during account recovery');
    expect(rows[1]!.textContent).toContain('Revoked automatically: the key was never issued');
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
