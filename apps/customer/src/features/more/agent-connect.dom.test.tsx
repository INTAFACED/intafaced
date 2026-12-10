// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Every call the room sent. */
const calls: Array<{ kind: string; target: string; body?: unknown }> = [];
let doorOff = false;
/** The owner's agent-account ceiling as svc-trade publishes it: `null` is blank. */
let ceiling: string | null = '1000.00';
let connected = false;
/** svc-trade refuses the connect, as it does a key ending past the venue's maximum. */
let connectRefuses = false;
/** A revoke svc-trade lists as still waiting on the wallet: the connection itself has ended. */
let revokeWaiting = false;
/** The wallet: connected or not, and whether the venue's abandon answers. */
let walletOn = false;
let abandonAnswers = true;
/** Whether the venue had opened the sub-account before the rejected signature. */
let subAccountOpened = false;
/** The terms' agent permission reach, as svc-trade read it from the venue. */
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

/** The assistant's calls as svc-trade answers them: a refused order's long code and its two long order ids. */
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

vi.mock('../session/session', () => {
  const api = {
    rest: async (path: string, _schema: unknown, opts: { method?: string; body?: unknown } = {}) => {
      calls.push({ kind: opts.method ?? 'GET', target: path, body: opts.body });
      if (doorOff) return { ok: false, reason: 'not_mounted', message: 'off', code: 'trade.user_venue_off' };
      if (path === '/venue/agent-accounts/terms') return { ok: true, data: { ceiling, asset: 'USDC', agentPermission: permission } };
      if (path === '/venue/agent-accounts' && opts.method !== 'POST') return { ok: true, data: { accounts: [ACCOUNT] } };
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
        // As svc-trade does (agent-account.ts `create`): the owner's terms first, then step-up, then the account.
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
        if (connectRefuses)
          return {
            ok: false,
            reason: 'error',
            message: 'TEST venue simulator lets an agent permission last at most 180 days',
            code: 'agents.key_expiry_above_venue_max',
          };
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
      if (procedure === 'developerKeys.revoke') return { ok: true, data: { ...RECORD, revoked: true } };
      return { ok: false, reason: 'error', message: 'unexpected' };
    },
    /** A record call, answered as the query or mutation it is, by its path. */
    call: async (record: { path: string; kind: 'query' | 'mutation' }, input: { scopes: string[]; kind: string }) =>
      record.kind === 'query' ? api.query('identity', record.path) : api.mutate('identity', record.path, input),
  };
  return { useSession: () => ({ api, userId: 'user-1' }) };
});
vi.mock('../session/webauthn', () => ({
  requestPasskeyAssertion: async () => ({ ok: true, data: { id: 'TEST' } }),
}));
// Step-up is its own tested component (StepUpConfirm); here it answers at once with one approval.
vi.mock('../money/StepUpConfirm', () => ({
  StepUpConfirm: ({ onApproved, request }: { onApproved: (id: string) => void; request: () => { scope: string } }) => (
    <button type="button" data-scope={request().scope} onClick={() => onApproved('approval-1')}>
      TEST confirm
    </button>
  ),
}));
/** The signing network each wallet frame the room mounted was given. */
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
          address: '0x00000000000000000000000000000000000000AA',
          chainId: 84532,
          guard: null,
          wallets: [],
          problem: null,
          disconnect: () => undefined,
          sign: async () => ({ status: 'rejected' }),
        }
      : { status: 'disconnected', address: null, wallets: [], problem: null, sign: async () => ({ status: 'rejected' }) },
}));
vi.mock('../trade/use-venue-mode', () => ({
  useVenueMode: () =>
    doorOff ? { mode: 'off' } : { mode: 'on', status: { enabled: true, available: true, chainId: 84532 }, reload: () => undefined },
}));

const { AgentConnect } = await import('./AgentConnect');

/** Lets every answer the mocked services already gave reach the page: they resolve as microtasks, never on a clock. */
const settle = () =>
  act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });

async function render() {
  const host = document.createElement('div');
  document.body.replaceChildren(host);
  const root = createRoot(host);
  await act(async () => root.render(<AgentConnect />));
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
    connectRefuses = false;
    revokeWaiting = false;
    walletOn = false;
    abandonAnswers = true;
    subAccountOpened = false;
    permission = { venue: 'TEST venue simulator', reach: 'own_account_only' };
  });

  it('says what the assistant can and cannot do, the owner ceiling, and offers Create agent account', async () => {
    const host = await render();
    expect(host.querySelector('[data-testid="agent-connect__can"]')?.textContent).toContain(
      'Trade spot and perps in its own agent account',
    );
    const cannot = host.querySelector('[data-testid="agent-connect__cannot"]')?.textContent ?? '';
    for (const word of ['Move money', 'Withdraw', 'Bank', 'Pay', 'Use cards']) expect(cannot).toContain(word);
    expect(host.querySelector('[data-testid="agent-connect__ceiling"]')?.textContent).toContain('1000.00 USDC');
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
    // Still said with the step-up, before any signature. The only create sent so far is the terms check with no
    // confirmation, which svc-trade answers before it stores anything (agent-account.ts `create`): nothing is made.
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
    [null, '0', 'no agent account can be made (agents.account_ceiling_unset)'],
    ['500.00', '600', 'a cap of 600.00 USDC is above the ceiling of 500.00 USDC (agents.account_cap_above_ceiling)'],
  ])(
    'J-agents-21 #1 #5: with the ceiling %s, a cap of %s is refused in words before step-up is asked for (#13309)',
    async (owners, cap, words) => {
      walletOn = true;
      ceiling = owners;
      const host = await render();
      await click(button(host, 'Create agent account'));
      const form = host.querySelector('[data-testid="agent-connect__create"] form') as HTMLFormElement;
      (form.querySelector('input[name=cap]') as HTMLInputElement).value = cap === '0' ? '200' : cap;
      (form.querySelector('input[name=fund]') as HTMLInputElement).value = '150';
      await act(async () => form.requestSubmit());
      await settle();
      const said = host.querySelector('[data-testid="agent-connect__create"] [role=alert]')?.textContent ?? '';
      expect(said).toContain(words);
      expect(said).not.toMatch(/^Refused: agents\./);
      expect(button(host, 'TEST confirm')).toBeUndefined();
      const posts = calls.filter((c) => c.kind === 'POST' && c.target === '/venue/agent-accounts');
      expect(posts.map((c) => (c.body as { stepUpApprovalId: unknown }).stepUpApprovalId)).toEqual([null]);
      expect(calls.some((c) => c.target.endsWith('/submit'))).toBe(false);
    },
  );

  it.each([
    [true, false, 'Nothing moved and no account was made.'],
    [false, false, 'could not be ended just now'],
    // Rejected after the venue opened the sub-account: never "no account was made" while the venue keeps one.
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

  it('refuses a withdraw scope at create, then binds a trade-only agent key and shows its secret and MCP setup once', async () => {
    const host = await render();
    const form = () => host.querySelector('[data-testid="agent-connect__connect"] form') as HTMLFormElement;
    (form().querySelector('input[name=name]') as HTMLInputElement).value = 'TEST assistant';
    const withdraw = form().querySelector('input[value="trade:withdraw"]') as HTMLInputElement;
    await click(withdraw);
    await act(async () => form().requestSubmit());
    await settle();
    expect(host.querySelector('[data-testid="agent-connect__refusal"]')?.textContent).toContain('auth.agent_scope_forbidden');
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

    // Shown once: after Done the key is gone from the page; the connection is listed without it.
    await click(secret.querySelector('input[type=checkbox]') as HTMLInputElement);
    await click(button(host, 'Done'));
    expect(host.textContent).not.toContain('ifc_agent_TEST_key');
    expect(host.querySelector('[data-testid="agent-connect__connections"]')?.textContent).toContain(ACCOUNT.name);
  });

  // Catches: a refused connect leaving its new agent key unrevoked and the form stuck on step-up; the key is made before the venue refuses, so only this flow shows it.
  it('a refused connect revokes the key it made and brings the form back to correct (#14873)', async () => {
    connectRefuses = true;
    const host = await render();
    const form = () => host.querySelector('[data-testid="agent-connect__connect"] form') as HTMLFormElement | null;
    (form()!.querySelector('input[name=name]') as HTMLInputElement).value = 'TEST assistant';
    (form()!.querySelector('input[name=ends]') as HTMLInputElement).value = '2099-01-01';
    await act(async () => form()!.requestSubmit());
    await settle();
    await click(button(host, 'TEST confirm'));
    expect(host.querySelector('[data-testid="agent-connect__refusal"]')?.textContent).toContain('agents.key_expiry_above_venue_max');
    expect(calls.find((c) => c.target === 'developerKeys.revoke')?.body).toMatchObject({ keyId: KEY_ID });
    expect(button(host, 'TEST confirm')).toBeUndefined();
    expect(form()?.querySelector('input[name=ends]')).toBeTruthy();
    expect(form()?.querySelector('input[name=name]')).toBeTruthy();
  });

  // Catches: the Sign the venue's revoke control living only in page memory, so a reload removes it while the venue still lists the agent; no type or schema sees page state.
  it("after a reload, a revoke the wallet has not signed still offers Sign the venue's revoke, and asks the wallet again (#14870)", async () => {
    revokeWaiting = true;
    walletOn = true;
    const host = await render();
    // The connection has ended, so none is listed; the waiting revoke is, from svc-trade's answer.
    expect(host.querySelector('[data-testid="agent-connect__connections"]')?.textContent).toContain('No assistant is connected.');
    const waiting = host.querySelector(`[data-testid="agent-connect__revoke-waiting"][data-key="${KEY_ID}"]`) as HTMLElement;
    expect(waiting?.textContent).toContain('the venue still lists its agent permission');
    await click(button(waiting, 'Sign the venue’s revoke'));
    expect(calls.filter((c) => c.target === `/venue/agent-accounts/connections/${KEY_ID}/revoke`).map((c) => c.body)).toEqual([{}]);
    // The wallet (rejecting here) was asked; nothing was sent for it, and the control stays.
    expect(host.querySelector('[data-testid="agent-connect__said"]')?.textContent).toContain('you rejected the signature');
    expect(button(host, 'Sign the venue’s revoke')).toBeTruthy();
  });

  it('stacks each Activity row as labelled fields, so a long code and both order ids stay inside the panel (#14581)', async () => {
    connected = true;
    const host = await render();
    const row = host.querySelector(`tr[data-key="${KEY_ID}"]`) as HTMLElement;
    await click([...row.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Activity') as HTMLButtonElement);
    const activity = host.querySelector('[data-testid="agent-connect__activity"]') as HTMLElement;
    const table = activity.querySelector('table') as HTMLTableElement;
    // The kit's stacked table (templates.css, data-stack="always"): each cell its own line under its column's name.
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
    // Each value is its own box beside its label, so a value longer than the row breaks inside it (overflow-wrap).
    for (const td of table.querySelectorAll('tbody td')) expect(td.children).toHaveLength(1);
  });
});
