// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { setDefaultPoller, type Poller } from '../../../../data/poll';
import { TestWalletProvider } from '../../../protocol';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const MESSAGE = 'TEST: Connect this wallet to your INTAFACED account';
const CONNECT = ['venueWallet.challenge', 'venueWallet.open'];
const world = vi.hoisted(() => ({
  refusal: '',
  connected: false,
  feeApproved: false,
  checksOnCreate: false,
  expiresBeforeSubmit: false,
  calls: [] as string[],
  made: [] as Array<{ clientRequestId?: string }>,
  rule: null as object | null,
}));
const sign = vi.fn();
const LOADING = { status: 'loading' as const };
const testPoller: Poller = {
  source: (() => ({ subscribe: () => () => undefined, getSnapshot: () => LOADING })) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};
const testWallet = {
  status: 'connected' as const,
  address: OWNER,
  chainId: 421614,
  guard: null,
  connected: null,
  wallets: [],
  problem: null,
  connect: async () => undefined,
  disconnect: () => undefined,
  switchNetwork: async () => undefined,
  sign,
};

vi.mock('../../venue/WalletBar', () => ({ WalletBar: () => null }));
vi.mock('../../../money/StepUpConfirm', () => ({
  StepUpConfirm: ({ onApproved }: { onApproved: (id: string | null) => void }) => (
    <button type="button" onClick={() => onApproved('step-up-1')}>
      It’s me
    </button>
  ),
}));

const ok = async (data: unknown): Promise<ApiResult<never>> => ({ ok: true, data: data as never });
const no = async (code: string): Promise<ApiResult<never>> => ({ ok: false, reason: 'error', code, message: 'TEST: refused' });
const typedData = {
  domain: { name: 'HyperliquidSignTransaction', version: '1', chainId: 421614, verifyingContract: `0x${'0'.repeat(40)}` },
  types: { Approve: [{ name: 'builder', type: 'address' }] },
  primaryType: 'Approve',
  message: { builder: OWNER },
};
const BUILDER = { address: `0x${'b'.repeat(40)}`, feeBps: '5' };
const STATUS = {
  enabled: true,
  available: true,
  venue: { id: 'test-hl', displayName: 'TEST venue', proofLevel: 'testnet' },
  test: true,
  chainId: 421614,
  deposit: null,
  builder: BUILDER,
};
const account = { accountId: 'a-1', status: 'open', owner: OWNER, subAccount: '0xsub', asset: 'USDC', next: null };
const market = { symbol: 'BTC-USDC', kind: 'spot', baseAsset: 'BTC', quoteAsset: 'USDC', tickSize: '1', lotSize: '0.001' };

const api = {
  rest(path: string, _schema: unknown, options: { body?: unknown } = {}) {
    if (path === '/venue/status') return ok(STATUS);
    if (path === '/venue/markets') return ok({ value: [market], asOf: '2026-12-04T00:00:00.000Z' });
    if (!options.body) return no('test.not_answered');
    world.calls.push(path);
    if (path === '/venue/agent-accounts') return world.checksOnCreate && !world.connected ? no(world.refusal) : ok(account);
    if (path.endsWith('/abandon')) return ok({ ...account, status: 'abandoned' });
    if (path === '/venue/submit' && world.expiresBeforeSubmit) Object.assign(world, { expiresBeforeSubmit: false, connected: false });
    if (!world.connected) return no(world.refusal);
    if (path === '/venue/prepare') {
      const signer = { role: 'owner', address: OWNER };
      const prepared = { venueId: 'test-hl', signer, nonce: '1', venueClientOrderId: null, typedData, digest: `0x${'cd'.repeat(32)}` };
      return ok({ actionKey: 'builder:1', prepared, reused: false, signed: false, lastOutcome: null });
    }
    world.feeApproved = true;
    return ok({
      actionKey: 'builder:1',
      outcome: { definite: true, accepted: true, venueRef: null, order: null, asOf: '' },
      readBack: null,
    });
  },
  call(record: { path: string }, input: { clientRequestId?: string; prepare?: boolean }) {
    if (record.path === 'venueWallet.challenge') {
      world.calls.push(record.path);
      return ok({ message: MESSAGE, challenge: 'sealed', expiresAt: '2026-12-05T00:00:00.000Z' });
    }
    if (record.path === 'venueWallet.open') {
      world.calls.push(record.path);
      world.connected = true;
      return ok({ address: OWNER, status: 'live', expiresAt: '2026-12-05T00:00:00.000Z' });
    }
    if (record.path === 'bots.recurring.create') return create(input, 'trade.recurring_builder_fee_unapproved', { status: 'active' });
    if (record.path === 'bots.recurring.list') return ok([world.rule ?? RULE]);
    if (record.path === 'bots.recurring.get') return prepare(input, world.rule ?? RULE);
    if (record.path === 'bots.recurring.pause' || record.path === 'bots.recurring.resume') {
      const paused = record.path === 'bots.recurring.pause';
      world.calls.push(paused ? 'pause' : 'resume');
      world.rule = { ...(world.rule ?? RULE), status: paused ? 'paused' : 'active', nextRunAt: paused ? null : '2026-12-26T00:00:00.000Z' };
      return ok(world.rule);
    }
    if (record.path === 'bots.recurring.submitPermission') return permitted({ ...RULE, status: 'active' });
    return no('test.not_answered');
  },
};
const NEXT = { step: 'approve_agent', actionKey: 'agent:1', digest: `0x${'ef'.repeat(32)}`, typedData };
const VENUE = { id: 'test-hl', name: 'TEST venue', test: true, owner: OWNER, agentAddress: `0x${'a'.repeat(40)}`, agentName: 'TEST agent' };
const RULE = {
  ruleId: 'r-1',
  clientRequestId: 'recurring-1',
  status: 'signing',
  statusReason: null,
  quoteAsset: 'USDC',
  amount: '10',
  frequency: 'daily',
  maxInvestment: null,
  funding: 'venue',
  basket: [{ symbol: 'BTC-USDC', baseAsset: 'BTC', weightPct: '100', lowestPrice: null, highestPrice: null }],
  nextRunAt: null,
  createdAt: '2026-12-04T00:00:00.000Z',
  slots: [],
  conversions: [],
  result: { cost: '0', value: null, profitPct: null },
  venue: VENUE,
  next: null,
};
function prepare(input: { prepare?: boolean }, view: object) {
  if (!input.prepare) return ok(view);
  world.calls.push('prepare');
  if (!world.connected) return no(world.refusal);
  return ok({ ...view, next: NEXT });
}
function permitted(view: object) {
  world.calls.push('submitPermission');
  return ok({ ...view, next: null });
}
function create(input: { clientRequestId?: string }, unapproved: string, view: object) {
  world.calls.push('create');
  world.made.push(input);
  if (!world.feeApproved) return no(unapproved);
  if (!world.connected) return no(world.refusal);
  return ok({ ruleId: 'r-1', botId: 'b-1', amount: '10', quoteAsset: 'USDC', next: null, ...view });
}

import { VenueGridFacts, useVenueGrid } from './GridVenue';
import { RecurringBuyButton, RecurringRoom } from './RecurringBuy';
import { VenueFollowWizard } from './VenueFollowWizard';
import type { ApiResult } from '../../../../shared/api';
import type { GridRequest, RoomApi } from './api';
import { TestSessionProvider } from '../../../session';

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setDefaultPoller(testPoller);
  Object.assign(world, {
    refusal: 'trade.wallet_connection_expired',
    connected: false,
    feeApproved: false,
    checksOnCreate: false,
    expiresBeforeSubmit: false,
    calls: [],
    made: [],
    rule: null,
  });
  sign.mockReset().mockImplementation(async (request: { kind: string }) => {
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    return { status: 'signed', signature: `0x${request.kind}` };
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setDefaultPoller(null);
});

const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
async function press(text: string) {
  await vi.waitFor(() => expect(button(text)?.disabled, text).toBe(false));
  await act(async () => button(text)!.click());
}
async function type(label: string, text: string) {
  const found = [...document.querySelectorAll('label')].find((l) => l.textContent?.startsWith(label));
  const box = document.getElementById(found?.getAttribute('for') ?? '') ?? found?.querySelector('input');
  if (!box) throw new Error(`no box labelled ${label}`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, text);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const asked = () => sign.mock.calls.map(([request]) => request.kind);
const EACH = ['trade.wallet_connection_none', 'trade.wallet_connection_expired'];

describe('a grid bot', () => {
  let grid: ReturnType<typeof useVenueGrid>;
  const room = { gridCreate: (input) => create(input, 'trade.bots_grid_builder_fee_unapproved', {}) } as RoomApi;
  function Grid() {
    grid = useVenueGrid(room, STATUS as never, 'BTC-USDC');
    return null;
  }
  const start = async () => {
    await act(async () =>
      root.render(
        <TestWalletProvider value={testWallet}>
          <TestSessionProvider
            value={{
              userId: 'u-12823',
              session: { accessToken: 't' },
              api,
            }}
          >
            <Grid />
          </TestSessionProvider>
        </TestWalletProvider>,
      ),
    );
    return act(() => grid.create({ clientRequestId: 'grid-1' } as GridRequest));
  };

  it.each(EACH)('%s: asks for the connection signature, then the approval goes through', async (refusal) => {
    world.refusal = refusal;
    expect(await start()).toMatchObject({ ok: true });
    expect(asked()).toEqual(['message', 'typedData']);
    expect(sign.mock.calls[0]![0].message).toBe(MESSAGE);
    expect(world.calls).toEqual(['create', '/venue/prepare', ...CONNECT, '/venue/prepare', '/venue/submit', 'create']);
  });

  it('run out after the approval was signed: the same signed approval is sent once the wallet is connected', async () => {
    Object.assign(world, { connected: true, expiresBeforeSubmit: true });
    expect(await start()).toMatchObject({ ok: true });
    expect(asked()).toEqual(['typedData', 'message']);
    expect(world.calls).toEqual(['create', '/venue/prepare', '/venue/submit', ...CONNECT, '/venue/submit', 'create']);
  });

  it('with the fee approved before: the bot itself asks for the connection, under the same request', async () => {
    world.feeApproved = true;
    expect(await start()).toMatchObject({ ok: true });
    expect(world.calls).toEqual(['create', ...CONNECT, 'create']);
    expect(world.made[1]).toEqual(world.made[0]);
  });

  it('declined: nothing is approved', async () => {
    sign.mockResolvedValue({ status: 'rejected' });
    expect(await start()).toMatchObject({ ok: false, reason: 'aborted' });
    expect(world.calls).not.toContain('/venue/submit');
  });
});

describe('a recurring buy', () => {
  const save = async () => {
    await act(async () =>
      root.render(
        <TestWalletProvider value={testWallet}>
          <TestSessionProvider
            value={{
              userId: 'u-12823',
              session: { accessToken: 't' },
              api,
            }}
          >
            <RecurringBuyButton asset="BTC" />
          </TestSessionProvider>
        </TestWalletProvider>,
      ),
    );
    await press('Recurring buy');
    await press('Save');
  };

  it.each(EACH)('%s: asks for the connection signature, then the approval goes through', async (refusal) => {
    world.refusal = refusal;
    await save();
    await vi.waitFor(() => expect(document.querySelector('[role="status"]')?.textContent).toContain('Saved. It buys 10 USDC'));
    expect(asked()).toEqual(['message', 'typedData']);
    expect(world.calls).toEqual(['create', '/venue/prepare', ...CONNECT, '/venue/prepare', '/venue/submit', 'create']);
  });

  it('declined: the form says so, and the next press is the same request', async () => {
    sign.mockResolvedValueOnce({ status: 'rejected' });
    await save();
    await vi.waitFor(() =>
      expect(document.querySelector('[role="alert"]')?.textContent).toContain('You declined to connect your wallet to your account.'),
    );
    await press('Save');
    await vi.waitFor(() => expect(document.querySelector('[role="status"]')?.textContent).toContain('Saved.'));
    expect(new Set(world.made.map((m) => m.clientRequestId)).size).toBe(1);
  });
});

describe('a weekly recurring buy, managed from the coin page (#15209)', () => {
  // Catches: the coin page's recurring buy losing its next date, its source, its cap or its Pause/Resume, so a beta tester cannot see or stop what it will buy; the list page holding them is off the beta.
  it('lists it with its next buy, and its Manage shows the source, the cap and a Pause that becomes Resume', async () => {
    const aWeekBeforeTheNextBuySoItReadsAsADateNotToday = Date.parse('2026-12-12T12:00:00.000Z');
    vi.useFakeTimers({ toFake: ['Date'], now: aWeekBeforeTheNextBuySoItReadsAsADateNotToday });
    onTestFinished(() => void vi.useRealTimers());
    world.connected = true;
    world.rule = { ...RULE, status: 'active', frequency: 'weekly', maxInvestment: '100', nextRunAt: '2026-12-19T00:00:00.000Z' };
    await act(async () =>
      root.render(
        <TestWalletProvider value={testWallet}>
          <TestSessionProvider
            value={{
              userId: 'u-12823',
              session: { accessToken: 't' },
              api,
            }}
          >
            <RecurringBuyButton asset="BTC" />
          </TestSessionProvider>
        </TestWalletProvider>,
      ),
    );
    await press('My recurring buys');
    await vi.waitFor(() => expect(document.querySelector('table')?.textContent).toContain('19 Dec'));
    await press('Manage');
    const facts = () => [...document.querySelectorAll('dialog, [role="dialog"]')].map((d) => d.textContent).join(' ');
    await vi.waitFor(() => expect(facts()).toContain('Next buy'));
    expect(facts()).toContain('Weekly');
    expect(facts()).toContain('19 Dec');
    expect(facts()).toContain('USDC on your venue account');
    expect(facts()).toContain('100 USDC');
    await press('Pause');
    await vi.waitFor(() =>
      expect(document.querySelector('[role="status"]')?.textContent).toBe('Paused. Nothing is bought until you resume it.'),
    );
    expect(facts()).toContain('None while paused');
    await press('Resume');
    await vi.waitFor(() => expect(document.querySelector('[role="status"]')?.textContent).toContain('Resumed. The next buy is 26 Dec'));
    expect(world.calls).toEqual(['pause', 'resume']);
  });
});

describe('a copy follow', () => {
  const onFollowed = vi.fn();
  const room: Partial<RoomApi> = {
    checkVenueFollow: () => ok({ follow: null }),
    venueFollow: () => ok({ followId: 'f-1' }),
    grantCopying: () => ok({}),
  };
  async function follow() {
    onFollowed.mockReset();
    const props = { open: true, onOpenChange: () => undefined, api: room as RoomApi, desk: null, initialLeader: 'lead-1', onFollowed };
    await act(async () =>
      root.render(
        <TestWalletProvider value={testWallet}>
          <TestSessionProvider
            value={{
              userId: 'u-12823',
              session: { accessToken: 't' },
              api,
            }}
          >
            <VenueFollowWizard {...props} venueName="TEST venue" builder={BUILDER as never} />
          </TestSessionProvider>
        </TestWalletProvider>,
      ),
    );
    await type('Your country', 'ID');
    await press('Next');
    await vi.waitFor(() => expect(document.querySelector('[role="checkbox"], input[type="checkbox"]')).not.toBeNull());
    await act(async () => document.querySelector<HTMLElement>('[role="checkbox"], input[type="checkbox"]')!.click());
    await press('Next');
    await type('Most per order', '10');
    await type('Most in total', '20');
    await type('Fixed amount', '5');
    await type('Permission ends', '2099-01-01T00:00');
    await press('Next');
    await press('Start copying');
    await press('It’s me');
  }

  it.each(EACH)('%s: asks for the connection signature, then the approval goes through', async (refusal) => {
    world.refusal = refusal;
    await follow();
    await vi.waitFor(() => expect(onFollowed).toHaveBeenCalledOnce());
    expect(asked()).toEqual(['message', 'typedData']);
    expect(world.calls).toEqual(['/venue/agent-accounts', '/venue/prepare', ...CONNECT, '/venue/prepare', '/venue/submit']);
  });

  it('refused when its agent account opens: asks there, and the same account goes on', async () => {
    world.checksOnCreate = true;
    await follow();
    await vi.waitFor(() => expect(onFollowed).toHaveBeenCalledOnce());
    expect(world.calls).toEqual(['/venue/agent-accounts', ...CONNECT, '/venue/agent-accounts', '/venue/prepare', '/venue/submit']);
  });

  it('declined when its agent account opens: the account is ended and nothing is followed', async () => {
    world.checksOnCreate = true;
    sign.mockResolvedValue({ status: 'rejected' });
    await follow();
    await vi.waitFor(() => expect(world.calls.at(-1)).toMatch(/\/abandon$/));
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('You declined to connect your wallet to your account.');
    expect(onFollowed).not.toHaveBeenCalled();
  });
});

describe('a bot waiting for its permission, read while the connection had run out (#12887)', () => {
  const BOT = { botId: 'b-1', status: 'signing', next: null, venue: VENUE };
  const fake: Partial<RoomApi> = {
    gridPrepare: () => prepare({ prepare: true }, BOT),
    gridSubmitPermission: () => permitted({ ...BOT, status: 'running' }),
  };
  const room = fake as RoomApi;

  it.each(EACH)('a grid bot, %s: signing asks for the connection signature, then the permission', async (refusal) => {
    world.refusal = refusal;
    const onDone = vi.fn();
    await act(async () =>
      root.render(
        <TestWalletProvider value={testWallet}>
          <TestSessionProvider
            value={{
              userId: 'u-12823',
              session: { accessToken: 't' },
              api,
            }}
          >
            <VenueGridFacts bot={BOT as never} api={room} onDone={onDone} />
          </TestSessionProvider>
        </TestWalletProvider>,
      ),
    );
    await press('Sign the agent permission');
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(asked()).toEqual(['message', 'typedData']);
    expect(sign.mock.calls[0]![0].message).toBe(MESSAGE);
    expect(world.calls).toEqual(['prepare', ...CONNECT, 'prepare', 'submitPermission']);
  });

  it('a running grid bot due for renewal: renewing asks for the connection signature, then the new permission', async () => {
    const onDone = vi.fn();
    const due = { ...BOT, status: 'running', venue: { ...VENUE, needsRenewal: true } };
    await act(async () =>
      root.render(
        <TestWalletProvider value={testWallet}>
          <TestSessionProvider
            value={{
              userId: 'u-12823',
              session: { accessToken: 't' },
              api,
            }}
          >
            <VenueGridFacts bot={due as never} api={room} onDone={onDone} />
          </TestSessionProvider>
        </TestWalletProvider>,
      ),
    );
    await press('Renew the agent permission');
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(asked()).toEqual(['message', 'typedData']);
    expect(world.calls).toEqual(['prepare', ...CONNECT, 'prepare', 'submitPermission']);
  });

  it.each(EACH)('a recurring buy, %s: signing asks for the connection signature, then the permission', async (refusal) => {
    world.refusal = refusal;
    await act(async () =>
      root.render(
        <TestWalletProvider value={testWallet}>
          <TestSessionProvider
            value={{
              userId: 'u-12823',
              session: { accessToken: 't' },
              api,
            }}
          >
            <RecurringRoom path="/trade/recurring" />
          </TestSessionProvider>
        </TestWalletProvider>,
      ),
    );
    await press('Manage');
    await press('Sign the agent permission');
    await vi.waitFor(() => expect(document.querySelector('[role="status"]')?.textContent).toContain('Agent permission updated.'));
    expect(asked()).toEqual(['message', 'typedData']);
    expect(world.calls).toEqual(['prepare', ...CONNECT, 'prepare', 'submitPermission']);
  });

  it('declined: nothing is signed or sent', async () => {
    sign.mockResolvedValue({ status: 'rejected' });
    const onDone = vi.fn();
    await act(async () =>
      root.render(
        <TestWalletProvider value={testWallet}>
          <TestSessionProvider
            value={{
              userId: 'u-12823',
              session: { accessToken: 't' },
              api,
            }}
          >
            <VenueGridFacts bot={BOT as never} api={room} onDone={onDone} />
          </TestSessionProvider>
        </TestWalletProvider>,
      ),
    );
    await press('Sign the agent permission');
    await vi.waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain('You declined to connect your wallet'));
    expect(asked()).toEqual(['message']);
    expect(world.calls).toEqual(['prepare', ...CONNECT.slice(0, 1)]);
    expect(onDone).not.toHaveBeenCalled();
  });
});
