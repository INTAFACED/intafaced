// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const calls: Array<{ kind: string; target: string; body?: unknown }> = [];
let doorOff = false;
let ceiling: string | null = '1000.00';
let connected = false;
let revokeWaiting = false;
let walletOn = false;
let abandonAnswers = true;
let subAccountOpened = false;
let dailyLoss = '25';
/** What the venue wants traded before it opens an account, and what its answer for one wallet says. */
let volume: string | null = null;
let counted: unknown = null;
let permission: unknown = { venue: 'TEST venue simulator', reach: 'own_account_only' };
const OPENING_NEXT = {
  actionKey: 'agent:account:x:create',
  step: 'open_sub_account',
  signed: false,
  prepared: { digest: '0x01', typedData: { domain: { name: 'TEST venue', chainId: 1 }, types: { A: [] }, primaryType: 'A', message: {} } },
};

const ACCOUNT = {
  accountId: '11111111-1111-4111-8111-111111111111',
  status: 'open',
  owner: '0x00000000000000000000000000000000000000aa',
  subAccount: '0x00000000000000000000000000000000000000bb',
  name: 'assistant-111111111111',
  asset: 'USDC',
  cap: '200.00',
  room: '50.00',
  balances: { asOf: '2026-11-14T00:00:00.000Z', value: [{ asset: 'USDC', free: '150', locked: '0', total: '150.00' }] },
  next: null,
  test: true,
};
/** An account that was made but isn't open, as the list answers it. */
let opening: Record<string, unknown> | null = null;
let wallets = '0x00000000000000000000000000000000000000AA';
let signs: { status: string; signature?: string; message?: string } = { status: 'rejected' };
const signRequests: { hashed?: unknown }[] = [];
let afterSubmit: Record<string, unknown> = {};
let createRefused: { message: string; code: string } | null = null;
const LIMITS = () => ({ maxOrderNotional: null, maxLeverage: '2', maxDailyLoss: dailyLoss });
const MOVING = {
  ...ACCOUNT,
  moves: [{ moveId: 'm-1', actionKey: 'agent:move:m-1', direction: 'out_of_sub_account', amount: '20.00', state: 'pending' }],
  next: { ...OPENING_NEXT, actionKey: 'agent:move:m-1', step: 'move_out', prepared: { ...OPENING_NEXT.prepared, nonce: '1790000000002' } },
};
const OPENING_ID = '55555555-5555-4555-8555-555555555555';
const OPENING = {
  ...ACCOUNT,
  accountId: OPENING_ID,
  status: 'opening',
  subAccount: null,
  name: 'assistant-555555',
  balances: null,
  moves: [{ moveId: OPENING_ID, actionKey: `agent:move:${OPENING_ID}`, direction: 'into_sub_account', amount: '150.00', state: 'pending' }],
  next: { ...OPENING_NEXT, prepared: { ...OPENING_NEXT.prepared, nonce: '1790000000001' } },
  held: null,
};
const KEY_ID = '22222222-2222-4222-8222-222222222222';
const RECORD = {
  id: KEY_ID,
  name: 'TEST assistant',
  prefix: 'ifc_agent_TEST',
  mode: 'live',
  scopes: ['trade:read', 'trade:write'],
  ipAllowlist: [],
  requireSignature: true,
  createdAt: '2026-11-01T00:00:00.000Z',
  expiresAt: null,
  lastUsedAt: null,
  revoked: false,
  revokedAt: null,
  revokedBy: null,
  revokeReason: null,
  accountId: null,
  kind: 'agent',
};

const ACTIVITY = [
  {
    at: '2026-12-07T13:18:00.000Z',
    tool: 'place_order',
    outcome: 'refused',
    status: 422,
    code: 'trade.venue.insufficient_balance',
    order: { clientOrderId: 'agent-2e204150-ab06-4ac2-bd05-226ee10b1b7e', venueOrderId: '0x00000000000000000000000000000000000000cc' },
    requestId: 'req-1',
  },
  {
    at: '2026-12-07T13:17:00.000Z',
    tool: 'GET /api/v1/venue/balances',
    outcome: 'refused',
    status: 403,
    code: null,
    order: null,
    requestId: 'req-2',
  },
];

const api = {
  rest: async (path: string, _schema: unknown, opts: { method?: string; body?: unknown; query?: unknown } = {}) => {
    if (path === '/venue/status')
      return doorOff ? { ok: true, data: { enabled: false } } : { ok: true, data: { enabled: true, available: true, chainId: 84532 } };
    calls.push({ kind: opts.method ?? 'GET', target: path, body: opts.body });
    if (doorOff) return { ok: false, reason: 'not_mounted', message: 'off', code: 'trade.user_venue_off' };
    if (path === '/venue/agent-accounts/terms')
      return { ok: true, data: { ceiling, asset: 'USDC', agentPermission: permission, subAccountVolume: volume } };
    if (path === '/venue/agent-accounts/opening') {
      calls.at(-1)!.body = opts.query;
      return counted;
    }
    if (path === '/venue/agent-accounts' && opts.method !== 'POST')
      return { ok: true, data: { accounts: [{ ...ACCOUNT, limits: LIMITS() }, ...(opening ? [opening] : [])] } };
    if (path === '/venue/agent-accounts/connections')
      return {
        ok: true,
        data: {
          connections: connected ? [{ keyId: KEY_ID, accountId: ACCOUNT.accountId, subAccount: ACCOUNT.subAccount }] : [],
          revokesWaiting: revokeWaiting ? [{ keyId: KEY_ID, accountId: ACCOUNT.accountId }] : [],
        },
      };
    if (path === '/venue/agent-accounts' && opts.method === 'POST') {
      const ask = opts.body as { accountId: string; owner: string; cap: string; stepUpApprovalId: string | null };
      if (ceiling === null)
        return {
          ok: false,
          reason: 'error',
          message: 'the owner has published no ceiling for agent accounts, so none can be made',
          code: 'agents.account_ceiling_unset',
        };
      if (Number(ask.cap) > Number(ceiling))
        return {
          ok: false,
          reason: 'error',
          message: `a cap of ${ask.cap}.00 USDC is above the ceiling of ${ceiling} USDC`,
          code: 'agents.account_cap_above_ceiling',
        };
      if (createRefused) return { ok: false, reason: 'error', ...createRefused };
      if (!ask.stepUpApprovalId)
        return {
          ok: false,
          reason: 'error',
          message: 'Confirm this with your passkey or authenticator code first: no confirmation was sent',
          code: 'identity.step_up_required',
        };
      return {
        ok: true,
        data: {
          ...ACCOUNT,
          accountId: ask.accountId,
          owner: ask.owner,
          status: 'opening',
          subAccount: null,
          balances: null,
          next: OPENING_NEXT,
        },
      };
    }
    if (path === `/venue/agent-accounts/${ACCOUNT.accountId}/limits`) {
      const ask = opts.body as { maxDailyLoss: string; stepUpApprovalId?: string };
      if (Number(ask.maxDailyLoss) > Number(dailyLoss) && ask.stepUpApprovalId !== `approval-1:${dailyLoss}`)
        return { ok: false, reason: 'error', message: 'Confirm this with your passkey first', code: 'identity.step_up_required' };
      dailyLoss = ask.maxDailyLoss;
      return { ok: true, data: { ...ACCOUNT, limits: LIMITS() } };
    }
    if (path.endsWith('/submit')) {
      const data = { ...(opening ?? ACCOUNT), ...afterSubmit };
      if (opening) opening = data;
      return { ok: true, data };
    }
    if (path.endsWith('/withdraw')) return { ok: true, data: MOVING };
    if (path.endsWith('/abandon') && opening) {
      const data = { ...opening, status: 'abandoned', next: null, held: null };
      opening = subAccountOpened ? { ...data, subAccount: ACCOUNT.subAccount } : null;
      return { ok: true, data: { ...data, subAccount: subAccountOpened ? ACCOUNT.subAccount : null } };
    }
    if (path.endsWith('/abandon'))
      return abandonAnswers
        ? {
            ok: true,
            data: { ...ACCOUNT, status: 'abandoned', subAccount: subAccountOpened ? ACCOUNT.subAccount : null, balances: null },
          }
        : { ok: false, reason: 'unreachable', message: 'Gateway error', code: 'trade.venue_unreachable' };
    if (path === `/venue/agent-accounts/connections/${KEY_ID}/revoke`)
      return {
        ok: true,
        data: {
          keyId: KEY_ID,
          accountId: ACCOUNT.accountId,
          subAccount: ACCOUNT.subAccount,
          endedAt: '2026-12-10T00:00:00.000Z',
          cancels: [],
          agentKeyDropped: true,
          agent: { address: '0x00000000000000000000000000000000000000dd', onVenue: true },
          next: { ...OPENING_NEXT, actionKey: `agent:account:${ACCOUNT.accountId}:revoke`, step: 'revoke_agent' },
          test: true,
        },
      };
    if (path === `/venue/agent-accounts/connections/${KEY_ID}/activity`)
      return { ok: true, data: { keyId: KEY_ID, accountId: ACCOUNT.accountId, asOf: '2026-12-07T13:18:00.000Z', rows: ACTIVITY } };
    if (path === `/venue/agent-accounts/${ACCOUNT.accountId}/connections`) {
      connected = true;
      return { ok: true, data: { keyId: KEY_ID, accountId: ACCOUNT.accountId, subAccount: ACCOUNT.subAccount } };
    }
    return { ok: false, reason: 'error', message: 'unexpected' };
  },
  query: async (_m: string, procedure: string) => {
    calls.push({ kind: 'query', target: procedure });
    if (procedure === 'developerKeys.list') return { ok: true, data: { keys: [] } };
    return { ok: false, reason: 'error', message: 'unexpected' };
  },
  mutate: async (_m: string, procedure: string, input: { scopes: string[]; kind: string }) => {
    calls.push({ kind: 'mutate', target: procedure, body: input });
    if (procedure === 'developerKeys.create') {
      if (input.scopes.includes('trade:withdraw'))
        return { ok: false, reason: 'error', message: 'An agent key cannot hold …', code: 'auth.agent_scope_forbidden' };
      return { ok: true, data: { record: RECORD, key: 'ifc_agent_TEST_key', signingSecret: 'TEST_signing_secret', replayed: false } };
    }
    return { ok: false, reason: 'error', message: 'unexpected' };
  },
  call: async (record: { path: string; kind: 'query' | 'mutation' }, input: { scopes: string[]; kind: string }) =>
    record.kind === 'query' ? api.query('identity', record.path) : api.mutate('identity', record.path, input),
};
vi.mock('../session/webauthn', () => ({
  requestPasskeyAssertion: async () => ({ ok: true, data: { id: 'TEST' } }),
}));
vi.mock('../money/StepUpConfirm', () => ({
  StepUpConfirm: ({
    onApproved,
    request,
  }: {
    onApproved: (id: string) => void;
    request: () => { scope: string; fields: Record<string, string> };
  }) => (
    <button
      type="button"
      data-scope={request().scope}
      onClick={() => onApproved(['approval-1', request().fields.maxDailyLossFrom].filter(Boolean).join(':'))}
    >
      TEST confirm
    </button>
  ),
}));
const frames: Array<number | undefined> = [];
vi.mock('../protocol/wallet/WalletProvider', () => ({
  WalletProvider: ({ chainId, children }: { chainId?: number; children: unknown }) => {
    frames.push(chainId);
    return children;
  },
  useWallet: () =>
    walletOn
      ? {
          status: 'connected',
          address: wallets,
          chainId: 84532,
          guard: null,
          wallets: [],
          problem: null,
          disconnect: () => undefined,
          sign: async (request: { hashed?: unknown }) => {
            signRequests.push(request);
            return signs;
          },
        }
      : { status: 'disconnected', address: null, wallets: [], problem: null, sign: async () => ({ status: 'rejected' }) },
}));
import { TestSessionProvider } from '../session';
const { AgentConnect } = await import('./AgentConnect');
const { carryAccount } = await import('./agents-room/carried');

const settle = () =>
  act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });

async function render() {
  const host = document.createElement('div');
  document.body.replaceChildren(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ api, userId: 'user-1' }}>
        <AgentConnect />
      </TestSessionProvider>,
    ),
  );
  await settle();
  return host;
}
const button = (host: HTMLElement, name: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === name) as HTMLButtonElement;
async function click(el: HTMLElement) {
  await act(async () => el.click());
  await settle();
}

describe('Connect your assistant (J-agents-21 #2, #6)', () => {
  beforeEach(() => {
    calls.length = 0;
    doorOff = false;
    ceiling = '1000.00';
    connected = false;
    revokeWaiting = false;
    walletOn = false;
    abandonAnswers = true;
    subAccountOpened = false;
    dailyLoss = '25';
    opening = null;
    wallets = '0x00000000000000000000000000000000000000AA';
    signs = { status: 'rejected' };
    signRequests.length = 0;
    afterSubmit = {};
    createRefused = null;
    volume = null;
    counted = null;
    carryAccount(null);
    permission = { venue: 'TEST venue simulator', reach: 'own_account_only' };
  });

  it('says what the assistant can and cannot do, the owner ceiling, and offers Create agent account', async () => {
    const host = await render();
    expect(host.querySelector('[data-testid="agent-connect__can"]')?.textContent).toContain(
      'Trade spot and perps in its own agent account',
    );
    const cannot = host.querySelector('[data-testid="agent-connect__cannot"]')?.textContent ?? '';
    for (const word of ['Move money', 'Withdraw', 'Bank', 'Pay', 'Use cards']) expect(cannot).toContain(word);
    expect(host.querySelector('[data-testid="agent-connect__ceiling"]')?.textContent).toContain('1,000.00 USDC');
    expect(button(host, 'Create agent account')).toBeTruthy();
    expect(host.querySelector('[data-testid="agent-connect__accounts"]')?.textContent).toContain('150.00 USDC');
  });

  it('with the venue door off still shows the room, its Create control switched off and why', async () => {
    doorOff = true;
    const host = await render();
    expect(host.querySelector('[data-testid="agent-connect__cannot"]')).toBeTruthy();
    expect(host.textContent).toContain('venue connection is off');
    expect(button(host, 'Create agent account').disabled).toBe(true);
  });

  it.each([
    [
      { venue: 'TEST venue simulator', reach: 'own_account_only' },
      'own_account_only',
      'nothing else, so TEST venue simulator itself holds it to your cap',
    ],
    [{ venue: 'TEST venue simulator', reach: 'owner_accounts' }, 'owner_accounts', 'Our policy check is then the only limit'],
    [null, 'unknown', 'can act for your other accounts there too'],
  ])('says how far the agent permission reaches (%j) before anything is sent or signed', async (reach, attr, words) => {
    permission = reach;
    walletOn = true;
    const host = await render();
    await click(button(host, 'Create agent account'));
    const notice = host.querySelector('[data-testid="agent-connect__create"] [data-testid="agent-connect__reach"]') as HTMLElement;
    expect(notice.dataset.reach).toBe(attr);
    expect(notice.textContent).toContain(words);
    expect(calls.filter((c) => c.kind === 'POST')).toEqual([]);
    const form = host.querySelector('[data-testid="agent-connect__create"] form') as HTMLFormElement;
    (form.querySelector('input[name=cap]') as HTMLInputElement).value = '200';
    (form.querySelector('input[name=fund]') as HTMLInputElement).value = '150';
    await act(async () => form.requestSubmit());
    await settle();
    expect(host.querySelector('[data-testid="agent-connect__reach"]')?.textContent).toContain(words);
    expect(button(host, 'TEST confirm')).toBeDefined();
    const creates = calls.filter((c) => c.kind === 'POST' && c.target === '/venue/agent-accounts');
    expect(creates.map((c) => (c.body as { stepUpApprovalId: unknown }).stepUpApprovalId)).toEqual([null]);
    expect(calls.some((c) => c.target.endsWith('/submit'))).toBe(false);
  });

  it("sits in the venue's wallet frame, on the venue's signing network, so the person's wallet can be connected and sign here", async () => {
    frames.length = 0;
    const host = await render();
    expect(frames).toContain(84532);
    expect(host.querySelector('[data-testid="agent-connect__create"] [data-testid="venue-wallet"]')).toBeTruthy();
  });

  it('Create agent account with no wallet connected says so and sends nothing', async () => {
    const host = await render();
    await click(button(host, 'Create agent account'));
    const form = host.querySelector('[data-testid="agent-connect__create"] form') as HTMLFormElement;
    (form.querySelector('input[name=cap]') as HTMLInputElement).value = '200';
    (form.querySelector('input[name=fund]') as HTMLInputElement).value = '150';
    const before = calls.length;
    await act(async () => form.requestSubmit());
    expect(host.querySelector('[data-testid="agent-connect__create"] [role=alert]')?.textContent).toContain('Connect the wallet');
    expect(calls.slice(before).filter((c) => c.kind === 'POST')).toEqual([]);
  });

  it.each([
    [null, '0', 'no agent account can be made. Nothing was made.', 'agents.account_ceiling_unset'],
    ['500.00', '600', 'a cap of 600.00 USDC is above the ceiling of 500.00 USDC', 'agents.account_cap_above_ceiling'],
  ])(
    'J-agents-21 #1 #5: with the ceiling %s, a cap of %s is refused in words before step-up is asked for (#13309)',
    async (owners, cap, words, code) => {
      walletOn = true;
      ceiling = owners;
      const host = await render();
      await click(button(host, 'Create agent account'));
      const form = host.querySelector('[data-testid="agent-connect__create"] form') as HTMLFormElement;
      (form.querySelector('input[name=cap]') as HTMLInputElement).value = cap === '0' ? '200' : cap;
      (form.querySelector('input[name=fund]') as HTMLInputElement).value = '150';
      await act(async () => form.requestSubmit());
      await settle();
      const alert = host.querySelector<HTMLElement>('[data-testid="agent-connect__create"] [role=alert]');
      expect(alert?.dataset.code).toBe(code);
      expect(alert?.textContent).toMatch(new RegExp(`${words.replaceAll('.', '\\.')}$`));
      expect(alert?.textContent).not.toContain(code);
      expect(button(host, 'TEST confirm')).toBeUndefined();
      const posts = calls.filter((c) => c.kind === 'POST' && c.target === '/venue/agent-accounts');
      expect(posts.map((c) => (c.body as { stepUpApprovalId: unknown }).stepUpApprovalId)).toEqual([null]);
      expect(calls.some((c) => c.target.endsWith('/submit'))).toBe(false);
    },
  );

  it.each([
    [true, false, 'Nothing moved and no account was made.'],
    [false, false, 'could not be ended just now'],
    [true, true, 'The venue had already opened its empty sub-account assistant-111111111111 under your earlier signature, and keeps it'],
  ])(
    'a rejected signature while the account opens ends it (abandon answers: %s, sub-account opened: %s), and never says more than it knows',
    async (answers, opened, words) => {
      walletOn = true;
      abandonAnswers = answers;
      subAccountOpened = opened;
      const host = await render();
      await click(button(host, 'Create agent account'));
      const form = host.querySelector('[data-testid="agent-connect__create"] form') as HTMLFormElement;
      (form.querySelector('input[name=cap]') as HTMLInputElement).value = '200';
      (form.querySelector('input[name=fund]') as HTMLInputElement).value = '150.0';
      await act(async () => form.requestSubmit());
      await settle();
      const confirm = button(host, 'TEST confirm');
      expect(confirm.dataset.scope).toBe('trade.step_up.venue.agentAccount');
      await click(confirm);
      const create = calls.filter((c) => c.kind === 'POST' && c.target === '/venue/agent-accounts').at(-1)?.body as Record<string, unknown>;
      expect(create).toMatchObject({
        owner: '0x00000000000000000000000000000000000000aa',
        asset: 'USDC',
        cap: '200',
        fund: '150',
        stepUpApprovalId: 'approval-1',
      });
      await settle();
      expect(calls.some((c) => c.target.endsWith('/submit'))).toBe(false);
      expect(calls.some((c) => c.target === `/venue/agent-accounts/${String(create.accountId)}/abandon`)).toBe(true);
      expect(host.querySelector('[data-testid="agent-connect__create"] [role=alert]')?.textContent).toContain(words);
    },
  );

  const ask = async (host: HTMLElement) => {
    await click(button(host, 'Create agent account'));
    const form = host.querySelector('[data-testid="agent-connect__create"] form') as HTMLFormElement;
    (form.querySelector('input[name=cap]') as HTMLInputElement).value = '200';
    (form.querySelector('input[name=fund]') as HTMLInputElement).value = '150';
    await act(async () => form.requestSubmit());
    await settle();
  };
  const rule = (host: HTMLElement) => host.querySelector<HTMLElement>('[data-testid="agent-connect__volume"]');
  const createKey = (host: HTMLElement) =>
    button(host.querySelector('[data-testid="agent-connect__create"]') as HTMLElement, 'Create agent account');
  const typed = (host: HTMLElement) => host.querySelector('[data-testid="agent-connect__create"] input');

  // Catches: a person who fills in a cap and a first move for an account the venue won't open for their wallet yet.
  it('says what the venue wants traded and what it counts for this wallet instead of the form, with nothing typed or confirmed', async () => {
    volume = '100000';
    counted = { ok: true, data: { volumeRule: { needed: '100000', traded: '1234.5', met: false } } };
    walletOn = true;
    carryAccount({ cap: '200', fund: '150' });
    const host = await render();
    expect(rule(host)?.textContent).toBe(
      'TEST venue simulator opens a sub-account only for a wallet that has traded at least 100,000 USD there. It counts 1,234.5 USD for your wallet, so you can’t create an agent account.',
    );
    expect(createKey(host).disabled).toBe(true);
    expect(typed(host)).toBeNull();
    expect(calls.find((c) => c.target === '/venue/agent-accounts/opening')?.body).toEqual({ owner: wallets.toLowerCase() });
    expect(calls.filter((c) => c.kind === 'POST')).toEqual([]);
  });

  it('says the rule before a wallet is connected, and opens the form for a wallet that meets it', async () => {
    volume = '100000';
    counted = { ok: true, data: { volumeRule: { needed: '100000', traded: '100000', met: true } } };
    let host = await render();
    expect(rule(host)?.textContent).toContain('at least 100,000 USD there. Connect your wallet to see how much it counts for yours.');
    expect(createKey(host).disabled).toBe(true);
    expect(calls.some((c) => c.target === '/venue/agent-accounts/opening')).toBe(false);
    walletOn = true;
    host = await render();
    expect(rule(host)).toBeNull();
    await click(createKey(host));
    expect(typed(host)).toBeTruthy();
  });

  it.each([
    [{ ok: false, reason: 'unreachable', message: 'no answer', code: 'trade.venue_unreachable' }, null, 'Try again'],
    [{ ok: false, reason: 'error', message: 'not yours', code: 'trade.wallet_connection_none' }, '/wallet/venue', null],
  ])('says it could not read what the venue counts, never zero, and offers a way on (%j)', async (failure, href, retry) => {
    volume = '100000';
    counted = failure;
    walletOn = true;
    const host = await render();
    const create = host.querySelector('[data-testid="agent-connect__create"]') as HTMLElement;
    expect(rule(host)?.textContent).toMatch(/We could not read how much it counts for your wallet\.$/);
    expect(createKey(host).disabled).toBe(true);
    if (href) expect(create.querySelector(`a[href="${href}"]`)).toBeTruthy();
    if (!retry) return;
    counted = { ok: true, data: { volumeRule: null } };
    await click(button(create, retry));
    expect(rule(host)).toBeNull();
    expect(createKey(host).disabled).toBe(false);
  });

  const openingRow = (host: HTMLElement) =>
    host.querySelector(`[data-testid="agent-connect__opening"][data-account="${OPENING_ID}"]`) as HTMLElement;
  const accounts = (host: HTMLElement) => host.querySelector('[data-testid="agent-connect__accounts"]') as HTMLElement;
  const saidOf = (host: HTMLElement) =>
    [...accounts(host).querySelectorAll(':scope > [data-testid="agent-connect__said"]')].at(0)?.textContent;

  // Catches: a person who confirms a new account without being told that nothing limits its orders yet.
  it('says beside the confirmation of a new account that its orders start with no limits', async () => {
    walletOn = true;
    const host = await render();
    await ask(host);
    expect(button(host, 'TEST confirm')).toBeTruthy();
    const line = host.querySelector('[data-testid="agent-connect__no-limits"]')?.textContent ?? '';
    for (const word of ['no limits', 'size', 'leverage', 'daily loss']) expect(line).toContain(word);
  });

  it.each([
    ['agents.account_venue_volume', 'TEST venue wants at least 100000 USD traded, and counts 0 USD.', 'at least 100000 USD', null],
    ['trade.wallet_connection_none', 'This wallet is not connected to your account.', 'isn’t linked to your account', '/wallet/venue'],
  ])('says %s before it asks for the confirmation, makes nothing, and says where to go on', async (code, message, words, href) => {
    walletOn = true;
    createRefused = { code, message };
    const host = await render();
    await ask(host);
    const alert = host.querySelector('[data-testid="agent-connect__create"] [role=alert]');
    expect(alert?.textContent).toContain(words);
    expect(alert?.querySelector('a')?.getAttribute('href') ?? null).toBe(href);
    expect(button(host, 'TEST confirm')).toBeUndefined();
    expect(signRequests).toEqual([]);
  });

  // Catches: an account the venue refused to go on with, which the page listed as Opening and gave no way to leave or try again (#16960).
  it('an account that is stuck while it opens says why, and can be checked again or given up, also after a reload', async () => {
    opening = {
      ...OPENING,
      name: 'assistant-555555555555',
      next: null,
      held: { code: 'trade.venue.venue_rejected', message: 'name too long' },
    };
    const host = await render();
    expect(openingRow(host).textContent).toContain('name too long');
    expect(button(openingRow(host), 'Go on opening it')).toBeUndefined();
    const reads = () => calls.filter((c) => c.kind === 'GET' && c.target === '/venue/agent-accounts').length;
    const before = reads();
    await click(button(openingRow(host), 'Check again'));
    expect(reads()).toBe(before + 1);
    await click(button(openingRow(host), 'Give it up'));
    expect(calls.some((c) => c.target === `/venue/agent-accounts/${OPENING_ID}/abandon`)).toBe(true);
    expect(openingRow(host)).toBeNull();
    expect(saidOf(host)).toBe('You gave up assistant-555555555555. Nothing moved. You can create another agent account.');
    expect(button(host, 'Create agent account')).toBeTruthy();
  });

  it('goes on with an account that waits for the wallet, and tells the wallet exactly what it signs', async () => {
    walletOn = true;
    opening = OPENING;
    signs = { status: 'signed', signature: '0x02' };
    afterSubmit = { status: 'open', subAccount: ACCOUNT.subAccount, next: null, balances: ACCOUNT.balances };
    const host = await render();
    expect(openingRow(host).textContent).toContain('It waits for your wallet');
    await click(button(openingRow(host), 'Go on opening it'));
    expect(signRequests.map((r) => r.hashed)).toEqual([{ kind: 'open_sub_account', name: 'assistant-555555', nonce: '1790000000001' }]);
    expect(calls.filter((c) => c.target.endsWith('/submit')).map((c) => (c.body as { actionKey: string }).actionKey)).toEqual([
      OPENING_NEXT.actionKey,
    ]);
    expect(saidOf(host)).toBe('Agent account open: balance 150.00 USDC, cap 200.00 USDC, as the venue reports it.');
    expect(openingRow(host)).toBeNull();
  });

  it('says the venue refused what the wallet signed, not that the account still waits', async () => {
    walletOn = true;
    opening = OPENING;
    signs = { status: 'signed', signature: '0x02' };
    afterSubmit = { status: 'abandoned', next: null, refusal: { code: 'venue_rejected', detail: 'Too many sub-accounts.' } };
    const host = await render();
    await click(button(openingRow(host), 'Go on opening it'));
    expect(saidOf(host)).toBe('The venue refused it: Too many sub-accounts. Nothing moved, and the agent account is not open.');
  });

  it('asks for the wallet the account belongs to before anything is signed', async () => {
    opening = OPENING;
    walletOn = true;
    wallets = '0x00000000000000000000000000000000000000CC';
    const host = await render();
    await click(button(openingRow(host), 'Go on opening it'));
    expect(saidOf(host)).toContain('belongs to your wallet');
    expect(signRequests).toEqual([]);
  });

  // Catches: a move the venue refused, reported as moved.
  it.each([
    ['refused', 'The venue refused this move, so nothing moved.'],
    ['done', 'Moved. The agent account now holds 150.00 USDC, as the venue reports it.'],
  ])('a move back that ends %s says so, and the wallet was told its amount, direction and sub-account', async (state, words) => {
    walletOn = true;
    signs = { status: 'signed', signature: '0x02' };
    afterSubmit = { next: null, moves: [{ ...MOVING.moves[0], state }] };
    const host = await render();
    const form = host.querySelector('[data-testid="agent-connect__withdraw"]') as HTMLFormElement;
    (form.querySelector('input[name=amount]') as HTMLInputElement).value = '20';
    await act(async () => form.requestSubmit());
    await settle();
    expect(signRequests.map((r) => r.hashed)).toEqual([
      { kind: 'move_sub_account', direction: 'out', subAccount: ACCOUNT.subAccount, usdc: '20.00', nonce: '1790000000002' },
    ]);
    expect(host.querySelector('[data-testid="agent-connect__manage"] [data-testid="agent-connect__said"]')?.textContent).toBe(words);
  });

  it('refuses a withdraw scope at create, then binds a trade-only agent key and shows its secret and MCP setup once', async () => {
    const host = await render();
    const form = () => host.querySelector('[data-testid="agent-connect__connect"] form') as HTMLFormElement;
    (form().querySelector('input[name=name]') as HTMLInputElement).value = 'TEST assistant';
    const withdraw = form().querySelector('input[value="trade:withdraw"]') as HTMLInputElement;
    await click(withdraw);
    await act(async () => form().requestSubmit());
    await settle();
    const refused = host.querySelector<HTMLElement>('[data-testid="agent-connect__refusal"]');
    expect(refused?.dataset.code).toBe('auth.agent_scope_forbidden');
    expect(refused?.textContent).toBe('Refused: an assistant’s key cannot hold the withdraw permission. No key was made.');
    expect(calls.some((c) => c.target.endsWith('/connections') && c.kind === 'POST')).toBe(false);

    await click(form().querySelector('input[value="trade:withdraw"]') as HTMLInputElement);
    (form().querySelector('input[name=name]') as HTMLInputElement).value = 'TEST assistant';
    await act(async () => form().requestSubmit());
    await settle();
    const created = calls.filter((c) => c.target === 'developerKeys.create').at(-1)?.body as { scopes: string[]; kind: string };
    expect(created).toMatchObject({ kind: 'agent', scopes: ['trade:read', 'trade:write'] });
    const confirm = button(host, 'TEST confirm');
    expect(confirm.dataset.scope).toBe('trade.step_up.venue.agentConnect');
    await click(confirm);
    expect(calls.find((c) => c.target === `/venue/agent-accounts/${ACCOUNT.accountId}/connections`)?.body).toEqual({
      keyId: KEY_ID,
      stepUpApprovalId: 'approval-1',
    });
    const secret = host.querySelector('[data-testid="agent-connect__secret"]')!;
    expect(secret.textContent).toContain('Agent');
    expect(host.querySelector('[data-testid="agent-connect__bound"]')?.textContent).toContain(ACCOUNT.name);
    expect(host.querySelector('[data-testid="agent-connect__scopes"]')?.textContent).toBe('Permissions: trade:read, trade:write');
    expect(host.querySelector('[data-testid="agent-connect__key"]')?.textContent).toBe('ifc_agent_TEST_key');
    const mcp = JSON.parse(host.querySelector('[data-testid="agent-connect__mcp"]')?.textContent ?? '{}');
    expect(mcp.mcpServers.intafaced.env).toMatchObject({
      INTAFACED_AGENT_KEY: 'ifc_agent_TEST_key',
      INTAFACED_AGENT_SIGNING_SECRET: 'TEST_signing_secret',
    });

    await click(secret.querySelector('input[type=checkbox]') as HTMLInputElement);
    await click(button(host, 'Done'));
    expect(host.textContent).not.toContain('ifc_agent_TEST_key');
    expect(host.querySelector('[data-testid="agent-connect__connections"]')?.textContent).toContain(ACCOUNT.name);
  });

  // Catches: the Sign the venue's revoke control living only in page memory, so a reload removes it while the venue still lists the agent; no type or schema sees page state.
  it("after a reload, a revoke the wallet has not signed still offers Sign the venue's revoke, and asks the wallet again (#14870)", async () => {
    revokeWaiting = true;
    walletOn = true;
    const host = await render();
    expect(host.querySelector('[data-testid="agent-connect__connections"]')?.textContent).toContain('No assistant is connected.');
    const waiting = host.querySelector(`[data-testid="agent-connect__revoke-waiting"][data-key="${KEY_ID}"]`) as HTMLElement;
    expect(waiting?.textContent).toContain('the venue still lists its agent permission');
    await click(button(waiting, 'Sign the venue’s revoke'));
    expect(calls.filter((c) => c.target === `/venue/agent-accounts/connections/${KEY_ID}/revoke`).map((c) => c.body)).toEqual([{}]);
    expect(host.querySelector('[data-testid="agent-connect__said"]')?.textContent).toContain('you rejected the signature');
    expect(button(host, 'Sign the venue’s revoke')).toBeTruthy();
  });

  // Catches: a confirmation asked for with values other than the ones on screen, or a tighter cap that asks for one; both routes answer the same shape, so types miss it.
  it('saves a lower cap at once, and a higher one only after a confirmation of the values it shows', async () => {
    const host = await render();
    const controls = host.querySelector('[data-testid="agent-connect__manage"]') as HTMLElement;
    const save = async (value: string) => {
      const form = controls.querySelector('[data-testid="agent-connect__set-limits"]') as HTMLFormElement;
      (form.querySelector('input[name=maxDailyLoss]') as HTMLInputElement).value = value;
      await act(async () => form.requestSubmit());
      await settle();
    };
    const said = () => controls.querySelector('[data-testid="agent-connect__said"]')?.textContent;
    await save('10');
    expect(said()).toBe('Caps saved.');
    expect(button(controls, 'TEST confirm')).toBeUndefined();

    await save('40');
    expect(said()).toBeUndefined();
    expect(controls.querySelector('[data-testid="agent-connect__loosen"] li')?.textContent).toBe('Daily-loss cap: from 10 USDC to 40 USDC');
    expect(button(controls, 'TEST confirm').dataset.scope).toBe('trade.step_up.venue.agentLimits');
    dailyLoss = '5';
    await click(button(controls, 'TEST confirm'));
    expect(said()).toContain('nothing was changed');
    expect(controls.querySelector('[data-testid="agent-connect__loosen"] li')?.textContent).toBe('Daily-loss cap: from 5 USDC to 40 USDC');
    await click(button(controls, 'TEST confirm'));
    expect(said()).toBe('Caps saved.');
    expect(dailyLoss).toBe('40');
    expect(controls.querySelector('[data-testid="agent-connect__set-limits"]')).toBeTruthy();
  });

  it('stacks each Activity row as labelled fields, so a long code and both order ids stay inside the panel (#14581)', async () => {
    connected = true;
    const host = await render();
    const row = host.querySelector(`tr[data-key="${KEY_ID}"]`) as HTMLElement;
    await click([...row.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Activity') as HTMLButtonElement);
    const activity = host.querySelector('[data-testid="agent-connect__activity"]') as HTMLElement;
    const table = activity.querySelector('table') as HTMLTableElement;
    expect(table.getAttribute('data-stack')).toBe('always');
    const heads = [...table.querySelectorAll('thead th')].map((th) => th.textContent);
    expect(heads).toEqual(['Time', 'Tool', 'Outcome', 'Status', 'Code', 'Order id', 'Venue order id']);
    const first = [...(table.querySelector('tr[data-request="req-1"]') as HTMLElement).querySelectorAll('td')];
    expect(first.map((td) => td.getAttribute('data-label'))).toEqual(heads);
    expect(first.map((td) => td.textContent)).toEqual([
      '2026-12-07 13:18 UTC',
      'place_order',
      'Refused',
      '422',
      'trade.venue.insufficient_balance',
      ACTIVITY[0]!.order!.clientOrderId,
      ACTIVITY[0]!.order!.venueOrderId,
    ]);
    for (const td of table.querySelectorAll('tbody td')) expect(td.children).toHaveLength(1);
  });
});
