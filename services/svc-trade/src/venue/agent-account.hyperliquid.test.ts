import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { StepUpCheckError, type StepUpCheck } from '@intafaced/contracts';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import type { PreparedVenueAction } from '@intafaced/venue-contracts';
import {
  HL_TESTNET_WALLET_CHAIN_ID,
  HyperliquidTestnetUserVenue,
  SUB_ACCOUNT_NAME_MAX_LENGTH,
  userVenueHandler,
  type FetchLike,
} from '@intafaced/venue-hyperliquid';
import { AgentAccounts, parseAgentAccountValues, type AgentAccountView } from './agent-account.js';
import { InMemoryAgentAccountStore, NO_LIMITS } from './agent-account-store.js';
import { HttpUserVenue } from './http-user-venue.js';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { MemoryWalletConnectionGate } from './wallet-connection.testkit.js';

const NOW = Date.parse('2026-12-23T00:00:00.000Z');
const servers: http.Server[] = [];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(async () => {
  vi.useRealTimers();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
});

const USER = '11111111-1111-4111-8111-1111111111c1';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333c3',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(NOW + 600_000),
} as Principal;

const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade agent account on hyperliquid')));
const owner = key.address.toLowerCase();
const SUB = '0x1d9470d4b963f552e6f671a81619d395877bf409';

type TypedData = Parameters<typeof key.signTypedData>[0];
async function sign(prepared: PreparedVenueAction) {
  return { digest: prepared.digest, signature: await key.signTypedData(prepared.typedData as TypedData), signedBy: owner };
}

/** The part of the exchange these accounts use, answering as Hyperliquid's interface does. */
function exchange({ traded = '250000.0' }: { traded?: string } = {}) {
  const subs: { name: string; subAccountUser: string }[] = [];
  const agents: { name: string; address: string; validUntil: number }[] = [];
  const ledger: Record<string, unknown>[] = [];
  const actions: Record<string, unknown>[] = [];
  let held = 0n;
  let time = NOW;
  const info: Record<string, (body: Record<string, unknown>) => unknown> = {
    meta: () => ({ universe: [{ name: 'BTC', szDecimals: 5, maxLeverage: 40 }], marginTables: [] }),
    spotMeta: () => ({ tokens: [{ name: 'USDC', szDecimals: 8, weiDecimals: 8, index: 0 }], universe: [] }),
    userRateLimit: () => ({ cumVlm: traded, nRequestsUsed: 0, nRequestsCap: 10_000 }),
    subAccounts: () => (subs.length === 0 ? null : subs),
    extraAgents: () => agents,
    userAbstraction: () => 'default',
    frontendOpenOrders: () => [],
    spotClearinghouseState: () => ({ balances: [] }),
    clearinghouseState: (body) => {
      const value = body.user === SUB ? `${held / 1_000_000n}.${String(held % 1_000_000n).padStart(6, '0')}` : '1000.0';
      return { marginSummary: { accountValue: value, totalMarginUsed: '0.0' }, withdrawable: value, assetPositions: [], time };
    },
    userNonFundingLedgerUpdates: () => ledger,
  };
  const act = (action: Record<string, unknown>) => {
    actions.push(action);
    time += 1_000;
    if (action.type === 'createSubAccount') {
      subs.push({ name: String(action.name), subAccountUser: SUB });
      return { type: 'createSubAccount', data: SUB };
    }
    if (action.type === 'approveAgent')
      agents.push({ name: 'assistant', address: String(action.agentAddress), validUntil: NOW + 86_400_000 });
    if (action.type === 'subAccountTransfer') {
      const usd = BigInt(Number(action.usd));
      held += action.isDeposit ? usd : -usd;
      const [user, destination] = action.isDeposit ? [owner, SUB] : [SUB, owner];
      ledger.push({
        time,
        hash: `0x0${ledger.length + 1}`,
        delta: { type: 'subAccountTransfer', usdc: String(Number(usd) / 1e6), user, destination },
      });
    }
    return { type: 'default' };
  };
  const fetch: FetchLike = async (url, init) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    if (!url.endsWith('/info')) {
      const answer = { status: 'ok', response: act(body.action as Record<string, unknown>) };
      return { ok: true, status: 200, text: async () => JSON.stringify(answer) };
    }
    const read = info[String(body.type)];
    if (!read) return { ok: false, status: 400, text: async () => `unknown info type ${String(body.type)}` };
    return { ok: true, status: 200, text: async () => JSON.stringify(read(body)) };
  };
  const venue = new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch, clock: () => new Date(NOW), timeoutMs: 500, readBackGapMs: 0 });
  return { venue, actions, subs };
}

let n = 0;
const id = () => {
  n += 1;
  return `5a5a5a5a-0000-4000-8000-${String(n).padStart(12, '0')}`;
};

async function world(opts: { traded?: string; connected?: boolean } = {}) {
  const hl = exchange(opts);
  const server = http.createServer(userVenueHandler(hl.venue, { chainId: HL_TESTNET_WALLET_CHAIN_ID, deposit: null }));
  servers.push(server);
  await new Promise<void>((up) => server.listen(0, '127.0.0.1', up));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const asked: string[] = [];
  const stepUp: StepUpCheck = {
    async require(req) {
      asked.push(req.requestId);
      if (!req.approvalId) throw new StepUpCheckError('confirm first', 'identity.step_up_required');
      return { stepUpEventId: 'step-up-test', consumedAt: null, replayed: false };
    },
  };
  const wallets = new MemoryWalletConnectionGate();
  if (opts.connected ?? true) wallets.connect(USER, owner);
  const store = new InMemoryAgentAccountStore();
  const accounts = new AgentAccounts({
    door: new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl, timeoutMs: 2000 }),
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp,
      builder: { address: '0x00000000000000000000000000000000000000b1', feeBps: parseAmount('1') },
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-PERP'])),
      slippageCapBps: null,
      closeSlippageBps: 1000,
      walletConnection: wallets,
      now: () => new Date(NOW),
    }),
    store,
    stepUp,
    values: parseAgentAccountValues({
      TRADE_AGENT_ACCOUNT_CEILING: '500',
      TRADE_AGENT_ACCOUNT_ASSET: 'USDC',
      TRADE_AGENT_KEY_SEED: 'intafaced unit TEST agent key seed',
      TRADE_AGENT_MAX_ORDER_NOTIONAL: '100',
      TRADE_AGENT_MAX_LEVERAGE: '5',
      TRADE_AGENT_MAX_DAILY_LOSS: '100',
    }),
    freeze: new MemoryFreezeRead(),
    now: () => new Date(NOW),
  });
  const create = (accountId = id(), stepUpApprovalId: string | null = 'approval-1') =>
    accounts.create(principal, { accountId, owner, asset: 'USDC', cap: '200', fund: '150', stepUpApprovalId });
  const signAll = async (view: AgentAccountView) => {
    const steps: string[] = [];
    let v = view;
    for (let i = 0; v.next && i < 5; i += 1) {
      steps.push(v.next.step);
      v = await accounts.submit(principal, v.accountId, v.next.actionKey, await sign(v.next.prepared));
    }
    return { view: v, steps };
  };
  /** An account made while names still had 22 characters, which the exchange never opened. */
  const madeBefore = async (accountId = id()) => {
    const name = `assistant-${accountId.replace(/-/g, '').slice(-12)}`;
    const record = { userId: USER, accountId, venueId: hl.venue.venue.id, owner, subAccount: null, name, asset: 'USDC' };
    const terms = { cap: parseAmount('200'), limits: NO_LIMITS, agentAddress: '0x00000000000000000000000000000000000000dd' };
    const fundAmount = parseAmount('150');
    const createdAt = new Date(NOW - 60_000);
    await store.insertOnce(
      { ...record, ...terms, fundAmount, status: 'opening', createdAt, openedAt: null, closedAt: null },
      { userId: USER, accountId, moveId: accountId, direction: 'into_sub_account', amount: fundAmount, state: 'pending', createdAt },
    );
    return { accountId, name };
  };
  return { hl, asked, wallets, store, accounts, create, signAll, madeBefore };
}

describe('an assistant account on Hyperliquid (#16960)', () => {
  it('opens under a name the exchange takes, takes its limits, and closes again', async () => {
    const w = await world();
    const first = await w.create();
    expect(first.held).toBeNull();
    expect(first.name.length).toBeLessThanOrEqual(SUB_ACCOUNT_NAME_MAX_LENGTH);
    const opened = await w.signAll(first);
    expect(opened.steps).toEqual(['open_sub_account', 'approve_agent', 'move_in']);
    expect(opened.view).toMatchObject({ status: 'open', subAccount: SUB, name: first.name });
    expect(w.hl.subs).toEqual([{ name: first.name, subAccountUser: SUB }]);

    const limited = await w.accounts.setLimits(principal, first.accountId, { maxOrderNotional: '50', maxLeverage: '2' });
    expect(limited.limits).toMatchObject({ maxOrderNotional: parseAmount('50'), maxLeverage: '2' });

    const back = await w.accounts.withdraw(principal, first.accountId, { moveId: id(), amount: '150' });
    const moved = await w.signAll(back);
    expect(moved.steps).toEqual(['move_out']);
    expect(formatAmount(moved.view.netFunding)).toBe('0');
    expect(await w.accounts.close(principal, first.accountId)).toMatchObject({ status: 'closed' });
  });

  it('says what the exchange counts and asks for, before the person confirms, when the wallet has traded too little', async () => {
    const w = await world({ traded: '40.5' });
    await expect(w.create(id(), null)).rejects.toMatchObject({
      code: 'agents.account_venue_volume',
      status: 409,
      detail: { needed: '100000', traded: '40.5' },
      message: expect.stringMatching(/has traded at least 100,000 USD there, and it counts 40\.5 USD for this one\. Nothing was made$/),
    });
    expect(w.asked).toEqual([]);
    expect(await w.accounts.list(principal)).toEqual([]);
    expect(w.hl.actions).toEqual([]);
  });

  it.each([
    ['40.5', false],
    ['99999.99', false],
    ['100000', true],
  ])('answers, before anything is asked of the person, the rule and that the exchange counts %s for this wallet', async (traded, met) => {
    const w = await world({ traded });
    expect((await w.accounts.terms()).subAccountVolume).toBe('100000');
    expect(await w.accounts.openingFor(principal, owner.toUpperCase().replace('0X', '0x'))).toEqual({
      volumeRule: { needed: '100000', traded, met },
    });
    expect(w.asked).toEqual([]);
    expect(w.hl.actions).toEqual([]);
  });

  // Catches: anybody signed in reading through us what the exchange counts for a wallet that isn't theirs.
  it('answers the rule only for a wallet that is linked to the person, and only to the person', async () => {
    const w = await world({ traded: '40.5', connected: false });
    await expect(w.accounts.openingFor(principal, owner)).rejects.toMatchObject({ code: 'trade.wallet_connection_none' });
    w.wallets.connect(USER, owner);
    await expect(w.accounts.openingFor({ ...principal, kid: 'k-1' }, owner)).rejects.toMatchObject({ code: 'scope.interactive_only' });
    await expect(w.accounts.openingFor(principal, undefined)).rejects.toMatchObject({ code: 'agents.account_request_invalid' });
  });

  it('asks for no volume where the next account takes an empty sub-account that is already open', async () => {
    const w = await world({ traded: '40.5' });
    const { accountId } = await w.madeBefore();
    await w.store.update(USER, accountId, { subAccount: SUB, status: 'abandoned', closedAt: new Date(NOW) });
    w.hl.subs.push({ name: 'left', subAccountUser: SUB });
    expect(await w.accounts.openingFor(principal, owner)).toEqual({ volumeRule: null });
  });

  it('refuses a wallet that is not connected before the person confirms, and makes nothing', async () => {
    const w = await world({ connected: false });
    await expect(w.create(id(), null)).rejects.toMatchObject({ code: 'trade.wallet_connection_none' });
    expect(w.asked).toEqual([]);
    expect(await w.accounts.list(principal)).toEqual([]);
  });

  it('an account the exchange refuses to open shows why beside the others, can be left, and a new one opens', async () => {
    const w = await world();
    const stuck = await w.madeBefore();
    const good = (await w.signAll(await w.create())).view;
    const listed = await w.accounts.list(principal);
    expect(listed.map((a) => [a.accountId, a.status])).toEqual([
      [stuck.accountId, 'opening'],
      [good.accountId, 'open'],
    ]);
    expect(listed[0]).toMatchObject({
      name: stuck.name,
      next: null,
      held: { code: 'trade.venue.venue_rejected', message: expect.stringContaining('at most 16 characters') },
    });
    expect(await w.accounts.abandon(principal, stuck.accountId)).toMatchObject({ status: 'abandoned', held: null });
    expect((await w.accounts.list(principal)).map((a) => a.accountId)).toEqual([good.accountId]);
  });

  it('an account whose wallet connection ended goes on where it was once the wallet is connected again', async () => {
    const w = await world();
    const made = await w.create();
    w.wallets.disconnect(USER, owner);
    expect(await w.accounts.list(principal)).toMatchObject([
      { accountId: made.accountId, status: 'opening', next: null, held: { code: 'trade.wallet_connection_none' } },
    ]);
    w.wallets.connect(USER, owner);
    const [again] = await w.accounts.list(principal);
    expect(again).toMatchObject({ held: null, next: { step: 'open_sub_account' } });
    expect((await w.signAll(again!)).view.status).toBe('open');
  });

  it('a move the exchange cannot take is refused and stands in the way of nothing', async () => {
    const w = await world();
    const { accountId } = (await w.signAll(await w.create())).view;
    await expect(w.accounts.withdraw(principal, accountId, { moveId: id(), amount: '1.0000001' })).rejects.toThrow(
      /at most 6 decimal places/,
    );
    const back = await w.signAll(await w.accounts.withdraw(principal, accountId, { moveId: id(), amount: '150' }));
    expect(back.steps).toEqual(['move_out']);
    expect(await w.accounts.close(principal, accountId)).toMatchObject({ status: 'closed' });
  });

  it('an account that is open under a longer name from before keeps it, and moves, limits and closing work', async () => {
    const w = await world();
    const { accountId, name } = await w.madeBefore();
    await w.store.update(USER, accountId, { subAccount: SUB, status: 'open', openedAt: new Date(NOW) });
    await w.store.settleMove(USER, accountId, 'refused');
    const funded = await w.signAll(await w.accounts.fund(principal, accountId, { moveId: id(), amount: '100' }));
    expect(funded.view).toMatchObject({ status: 'open', name, held: null });
    expect(await w.accounts.setLimits(principal, accountId, { maxLeverage: '3' })).toMatchObject({ limits: { maxLeverage: '3' } });
    await w.signAll(await w.accounts.withdraw(principal, accountId, { moveId: id(), amount: '100' }));
    expect(await w.accounts.close(principal, accountId)).toMatchObject({ status: 'closed', name });
  });

  it('never opens under a name one of the person’s sub-accounts already has', async () => {
    const w = await world();
    const accountId = id();
    w.hl.subs.push({ name: `assistant-${accountId.slice(-6)}`, subAccountUser: '0x00000000000000000000000000000000000000cc' });
    await expect(w.create(accountId, null)).rejects.toMatchObject({ code: 'agents.account_name_taken' });
    expect(w.asked).toEqual([]);
  });
});
