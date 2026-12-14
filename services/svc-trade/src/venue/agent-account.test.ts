import { subAccountTransferAssetOf } from '@intafaced/venue-contracts';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, afterEach, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { StepUpCheckError, type StepUpCheck, type StepUpCheckRequest } from '@intafaced/contracts';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import type { PreparedVenueAction, UserVenueAccount } from '@intafaced/venue-contracts';
import { startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { AgentAccounts, parseAgentAccountValues, type AgentAccountView } from './agent-account.js';
import { InMemoryAgentAccountStore } from './agent-account-store.js';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111c1';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333c3',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(TEST_NOW_MS + 600_000),
} as Principal;

const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade agent account')));
const owner = key.address.toLowerCase();
async function sign(prepared: PreparedVenueAction) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: owner };
}

const VALUES = parseAgentAccountValues({
  TRADE_AGENT_ACCOUNT_CEILING: '500',
  TRADE_AGENT_ACCOUNT_ASSET: 'USDC',
  TRADE_AGENT_KEY_SEED: 'intafaced unit TEST agent key seed',
  TRADE_AGENT_MAX_ORDER_NOTIONAL: '100',
  TRADE_AGENT_WORST_PRICE_BPS: '200',
  TRADE_AGENT_MARKETS: 'BTC-USDC,BTC-PERP',
  TRADE_AGENT_MAX_LEVERAGE: '5',
  TRADE_AGENT_MAX_DAILY_LOSS: '100',
});

function stepUp() {
  const calls: StepUpCheckRequest[] = [];
  const check: StepUpCheck = {
    async require(req) {
      calls.push(req);
      if (!req.approvalId) throw new StepUpCheckError('confirm first', 'identity.step_up_required');
      return { stepUpEventId: 'step-up-test', consumedAt: null, replayed: false };
    },
  };
  return { check, calls };
}

let n = 0;
const id = () => {
  n += 1;
  return `5a5a5a5a-0000-4000-8000-${String(n).padStart(12, '0')}`;
};

describe('the agent account on the TEST venue', () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  const main = (): UserVenueAccount => ({ venueId: sim.venue.id, owner, subAccount: null });
  const usdc = async (account: UserVenueAccount) => (await sim.balances(account)).value.find((b) => b.asset === 'USDC')?.total ?? a('0');

  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
    const { seedTestVenue } = await import('@intafaced/venue-sim');
    await seedTestVenue(sim);
    sim.deposit(main(), 'USDC', a('1000'), 'deposit:test:agent-account:1');
  });
  afterAll(
    async () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  let accounts: AgentAccounts;
  let door: UserVenueDoor;
  let actions: InMemoryPreparedActionStore;
  let su: ReturnType<typeof stepUp>;
  function build(values = VALUES) {
    actions = new InMemoryPreparedActionStore();
    su = stepUp();
    door = new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }),
      appEnv: 'test',
      store: actions,
      stepUp: su.check,
      builder: { address: '0x00000000000000000000000000000000000000b1', feeBps: a('1') },
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
      slippageCapBps: 50,
      closeSlippageBps: 1000,
      now: () => new Date(TEST_NOW_MS),
    });
    accounts = new AgentAccounts({
      door,
      store: new InMemoryAgentAccountStore(),
      stepUp: su.check,
      values,
      freeze: new MemoryFreezeRead(),
      now: () => new Date(TEST_NOW_MS),
    });
  }
  let topUps = 0;
  beforeEach(() => {
    build();
    topUps += 1;
    sim.deposit(main(), 'USDC', a('1000'), `deposit:test:agent-account:top-up:${topUps}`);
  });

  async function signAll(view: AgentAccountView): Promise<AgentAccountView> {
    let v = view;
    for (let i = 0; v.next && i < 5; i += 1)
      v = await accounts.submit(principal, v.accountId, v.next.actionKey, await sign(v.next.prepared));
    return v;
  }
  const create200 = (accountId = id()) =>
    accounts.create(principal, { accountId, owner, asset: 'USDC', cap: '200', fund: '150', stepUpApprovalId: 'approval-1' });

  it("#3: a venue that does not declare its agent permission's reach is read as reaching the person's other accounts", async () => {
    const undeclared = () =>
      HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }).then(
        (real) =>
          new Proxy(real, {
            get: (t, p, r) => (p === 'venue' ? { ...real.venue, agentPermissionReach: undefined } : Reflect.get(t, p, r)),
          }),
      );
    door = new UserVenueDoor({
      connect: undeclared,
      appEnv: 'test',
      store: actions,
      stepUp: su.check,
      builder: { address: '0x00000000000000000000000000000000000000b1', feeBps: a('1') },
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
      slippageCapBps: null,
      closeSlippageBps: 1000,
      now: () => new Date(TEST_NOW_MS),
    });
    accounts = new AgentAccounts({
      door,
      store: new InMemoryAgentAccountStore(),
      stepUp: su.check,
      values: VALUES,
      freeze: new MemoryFreezeRead(),
      now: () => new Date(TEST_NOW_MS),
    });
    expect((await accounts.terms()).agentPermission).toEqual({ venue: sim.venue.displayName, reach: 'owner_accounts' });
    expect((await create200()).agentPermission.reach).toBe('owner_accounts');
  });

  it("#3: the move in names the venue's own asset where it declares one (Hyperliquid: USDC-PERP); the cap stays in USDC", async () => {
    const perpOnly = () =>
      HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }).then(
        (real) =>
          new Proxy(real, {
            get: (t, p, r) => (p === 'venue' ? { ...real.venue, subAccountTransferAssets: { USDC: 'USDC-PERP' } } : Reflect.get(t, p, r)),
          }),
      );
    door = new UserVenueDoor({
      connect: perpOnly,
      appEnv: 'test',
      store: actions,
      stepUp: su.check,
      builder: { address: '0x00000000000000000000000000000000000000b1', feeBps: a('1') },
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
      slippageCapBps: null,
      closeSlippageBps: 1000,
      now: () => new Date(TEST_NOW_MS),
    });
    accounts = new AgentAccounts({
      door,
      store: new InMemoryAgentAccountStore(),
      stepUp: su.check,
      values: VALUES,
      freeze: new MemoryFreezeRead(),
      now: () => new Date(TEST_NOW_MS),
    });
    const accountId = id();
    let v = await create200(accountId);
    for (let i = 0; v.next && v.next.step !== 'move_in' && i < 3; i += 1) {
      v = await accounts.submit(principal, accountId, v.next.actionKey, await sign(v.next.prepared));
    }
    expect(v.next?.step).toBe('move_in');
    expect(v.next?.prepared.intent).toMatchObject({ kind: 'sub_account_transfer', asset: 'USDC-PERP', direction: 'into_sub_account' });
    expect(v.asset).toBe('USDC');
    expect(formatAmount(v.room)).toBe('50');
  });

  it('#3: terms still answer when the venue cannot be read, with the reach not known', async () => {
    door = new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: 'http://127.0.0.1:1', timeoutMs: 500 }),
      appEnv: 'test',
      store: actions,
      stepUp: su.check,
      builder: { address: '0x00000000000000000000000000000000000000b1', feeBps: a('1') },
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
      slippageCapBps: null,
      closeSlippageBps: 1000,
      now: () => new Date(TEST_NOW_MS),
    });
    accounts = new AgentAccounts({
      door,
      store: new InMemoryAgentAccountStore(),
      stepUp: su.check,
      values: VALUES,
      freeze: new MemoryFreezeRead(),
      now: () => new Date(TEST_NOW_MS),
    });
    const terms = await accounts.terms();
    expect(terms.agentPermission).toBeNull();
    expect(terms.ceiling).not.toBeNull();
  });

  describe('J-agents-21 #3: a rejected later signature leaves an empty sub-account, and the next agent account takes it (project-state#4671)', () => {
    async function rejectAfterOpening(): Promise<AgentAccountView> {
      const first = await create200();
      expect(first.next?.step).toBe('open_sub_account');
      const opened = await accounts.submit(principal, first.accountId, first.next!.actionKey, await sign(first.next!.prepared));
      expect(opened.subAccount).not.toBeNull();
      expect(opened.next?.step).toBe('approve_agent');
      return accounts.abandon(principal, first.accountId);
    }

    // Catches: a new agent account opening a second venue sub-account while an empty one is left over from a rejected signature; types and the TEST venue's own checks see two valid sub-accounts, so only a count of the venue's sub-accounts shows it.
    it('the next agent account on the same wallet opens no second sub-account: it takes the empty one and opens fully', async () => {
      const left = await rejectAfterOpening();
      expect(left).toMatchObject({ status: 'abandoned' });
      const sub = left.subAccount!;
      expect((await accounts.list(principal)).map((v) => v.accountId)).toContain(left.accountId);
      const subsAfterReject = (await sim.subAccounts(main())).value;

      const next = await create200();
      expect(next.subAccount).toBe(sub);
      expect(next.name).toBe(left.name);
      expect(next.next?.step).toBe('approve_agent');
      const done = await signAll(next);
      expect(done).toMatchObject({ status: 'open', subAccount: sub });
      expect(await usdc({ venueId: sim.venue.id, owner, subAccount: sub })).toBe(a('150'));
      expect((await sim.subAccounts(main())).value).toEqual(subsAfterReject);
      const listed = await accounts.list(principal);
      expect(listed.map((v) => v.accountId)).not.toContain(left.accountId);
      expect(listed.filter((v) => v.subAccount === sub).map((v) => v.accountId)).toEqual([done.accountId]);
    });

    // Catches: a reused sub-account lost to every later account once its second account is abandoned too, so the next one opens a new sub-account; nothing else rejects twice in a row.
    it('rejecting again on the taken sub-account leaves it for the account after: rejections never pile sub-accounts up', async () => {
      const left = await rejectAfterOpening();
      const subsAfterReject = (await sim.subAccounts(main())).value;
      const second = await create200();
      expect(second.subAccount).toBe(left.subAccount);
      const again = await accounts.abandon(principal, second.accountId);
      expect(again).toMatchObject({ status: 'abandoned', subAccount: left.subAccount });
      const third = await create200();
      expect(third.subAccount).toBe(left.subAccount);
      expect((await sim.subAccounts(main())).value).toEqual(subsAfterReject);
    });

    // Catches: a new agent account taking a left-over sub-account that holds the person's money, so its cap no longer bounds what the assistant can trade with; types see an abandoned account with a sub-account either way.
    it('a left-over sub-account the venue reports holding money is never taken: the next account opens its own', async () => {
      const left = await rejectAfterOpening();
      sim.deposit(
        { venueId: sim.venue.id, owner, subAccount: left.subAccount },
        'USDC',
        a('5'),
        `deposit:test:agent-account:leftover:${left.accountId}`,
      );
      const next = await create200();
      expect(next.subAccount).toBeNull();
      expect(next.next?.step).toBe('open_sub_account');
      expect((await accounts.list(principal)).find((v) => v.accountId === left.accountId)?.subAccount).toBe(left.subAccount);
    });
  });

  describe("the person's own sub-account (J-portfolio-04 #2)", () => {
    const createOwn = (name: string) =>
      door.prepare(principal, {
        owner,
        signer: { role: 'owner', address: owner },
        intent: { kind: 'create_sub_account', name, subAccountKey: `own:sub-account:${owner}:${name}` },
      });
    const moveOwn = (
      subAccount: string,
      amount: string,
      moveKey: string,
      direction: 'into_sub_account' | 'out_of_sub_account' = 'into_sub_account',
    ) =>
      door.prepare(principal, {
        owner,
        signer: { role: 'owner', address: owner },
        intent: {
          kind: 'sub_account_transfer',
          subAccount,
          direction,
          asset: subAccountTransferAssetOf({}, 'USDC'),
          amount: a(amount),
          moveKey,
        },
      });
    async function openOwn(name: string): Promise<string> {
      const asked = await createOwn(name);
      const sent = await door.submit(principal, asked.actionKey, await sign(asked.prepared));
      expect(sent.outcome).toMatchObject({ definite: true, accepted: true });
      return (sent.outcome as { venueRef: string }).venueRef;
    }

    it('opens one and moves into and out of it, each signed by the wallet on the main account; the venue records the move with its time', async () => {
      const name = `TEST own ${id()}`;
      const asked = await createOwn(name);
      expect((await createOwn(name)).reused).toBe(true);
      const sent = await door.submit(principal, asked.actionKey, await sign(asked.prepared));
      const sub = (sent.outcome as { venueRef: string }).venueRef;
      expect((await sim.subAccounts(main())).value).toContainEqual({ subAccount: sub, name });
      const subAccount = (): UserVenueAccount => ({ venueId: sim.venue.id, owner, subAccount: sub });
      const before = await usdc(main());
      const moveKey = `own:move:${owner}:${id()}`;
      const into = await moveOwn(sub, '120', moveKey);
      const moved = await door.submit(principal, into.actionKey, await sign(into.prepared));
      expect(moved.outcome).toMatchObject({ definite: true, accepted: true });
      expect(await usdc(main())).toBe(before - a('120'));
      expect(await usdc(subAccount())).toBe(a('120'));
      const record = (await sim.transfer(main(), into.prepared.nonce)).value!;
      expect(record).toMatchObject({ subAccount: sub, direction: 'into_sub_account', asset: 'USDC', amount: a('120'), status: 'done' });
      expect(record.settledAt).toBeInstanceOf(Date);
      await door.submit(principal, into.actionKey, await sign(into.prepared));
      expect(await usdc(subAccount())).toBe(a('120'));
      const out = await moveOwn(sub, '20', `own:move:${owner}:${id()}`, 'out_of_sub_account');
      await door.submit(principal, out.actionKey, await sign(out.prepared));
      expect(await usdc(subAccount())).toBe(a('100'));
      expect(await usdc(main())).toBe(before - a('100'));
    });

    it("refuses a move under an own key into an agent account's sub-account, before anything is stored or signed", async () => {
      const v = await signAll(await create200());
      const agentSub = v.subAccount!;
      const moveKey = `own:move:${owner}:${id()}`;
      await expect(moveOwn(agentSub, '10', moveKey)).rejects.toMatchObject({ code: 'trade.venue_sub_account_not_own' });
      expect(await actions.find(USER, moveKey)).toBeNull();
      await expect(moveOwn('0x00000000000000000000000000000000000000ab', '10', `own:move:${owner}:${id()}`)).rejects.toMatchObject({
        code: 'trade.venue_sub_account_not_own',
      });
    });

    it("refuses a position move into or out of an agent account's sub-account, before anything is stored or signed (J-derivatives-05 #7)", async () => {
      const v = await signAll(await create200());
      const movePosition = (subAccount: string, direction: 'into_sub_account' | 'out_of_sub_account', moveKey: string) =>
        door.prepare(principal, {
          owner,
          signer: { role: 'owner', address: owner },
          intent: { kind: 'move_position', subAccount, direction, symbol: 'BTC-PERP', moveKey },
        });
      for (const direction of ['into_sub_account', 'out_of_sub_account'] as const) {
        const moveKey = `position-move:${owner}:${id()}`;
        await expect(movePosition(v.subAccount!, direction, moveKey)).rejects.toMatchObject({ code: 'trade.venue_sub_account_not_own' });
        expect(await actions.find(USER, moveKey)).toBeNull();
      }
      const own = await openOwn(`TEST own ${id()}`);
      await expect(movePosition(own, 'into_sub_account', `position-move:${owner}:${id()}`)).rejects.toMatchObject({
        refusal: { code: 'not_offered', detail: `${sim.venue.displayName} moves no open position between accounts` },
      });
    });

    it('a sub-account opened as your own but whose answer was lost is read back by its name, and a move into it goes on', async () => {
      const name = `TEST lost ${id()}`;
      const asked = await createOwn(name);
      sim.switches.loseAnswers = 1;
      const sent = await door.submit(principal, asked.actionKey, await sign(asked.prepared));
      expect(sent.outcome.definite).toBe(false);
      const sub = (await sim.subAccounts(main())).value.find((s) => s.name === name)!.subAccount;
      const into = await moveOwn(sub, '5', `own:move:${owner}:${id()}`);
      expect(into.prepared.intent).toMatchObject({ kind: 'sub_account_transfer', subAccount: sub });
    });

    it('an own key is for those two actions only, and a sub-account action under any other key is still refused', async () => {
      await expect(
        door.prepare(principal, {
          owner,
          signer: { role: 'owner', address: owner },
          intent: { kind: 'approve_agent', agentAddress: '0x00000000000000000000000000000000000000e2', agentName: 'x', validUntil: null },
          actionKey: `own:move:${owner}:${id()}`,
        }),
      ).rejects.toMatchObject({ code: 'trade.venue_own_key_misused' });
      const sub = await openOwn(`TEST other ${id()}`);
      await expect(moveOwn(sub, '1', `own:sub-account:${owner}:wrong`)).rejects.toMatchObject({ code: 'trade.venue_agent_account_only' });
      await expect(moveOwn(sub, '1', `move:${owner}:${id()}`)).rejects.toMatchObject({ code: 'trade.venue_agent_account_only' });
    });
  });
});
