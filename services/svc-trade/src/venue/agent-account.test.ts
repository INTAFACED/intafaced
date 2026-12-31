import { subAccountTransferAssetOf } from '@intafaced/venue-contracts';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, afterEach, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { ACTION_APPROVAL_CONSUME_FAILED } from '@intafaced/contracts/action-approval-client';
import { bindCustomerStepUp } from '@intafaced/contracts/customer-step-up';
import { createStepUpCheck, StepUpCheckError } from '@intafaced/contracts/step-up-check';
import type { ActionApproval, StepUpApprovalConsumer, StepUpCheck, StepUpCheckRequest } from '@intafaced/contracts';
import { agentLimitsStepUpFields, type AgentLimitValues } from '@intafaced/contracts/agent-limits-step-up';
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

  // Catches: a person who confirms an assistant's account on practice money, which has one account for each person, and is refused only at the
  // signature; and an account made on another exchange that keeps their whole list from being read. The venue itself says neither in a schema.
  it('makes no account where the venue has one for each person, before the confirmation is spent, and still lists after a change of exchange', async () => {
    const real = await door.venue();
    let now = { ...real.venue };
    vi.spyOn(door, 'venue').mockResolvedValue(new Proxy(real, { get: (t, p, r) => (p === 'venue' ? now : Reflect.get(t, p, r)) }));
    const made = await create200();
    now = { ...real.venue, id: 'practice', practice: true };
    expect(await accounts.terms()).toMatchObject({ onlyOwnAccount: true });
    const asked = su.calls.length;
    await expect(create200()).rejects.toMatchObject({ code: 'agents.account_venue_no_sub_accounts' });
    expect(su.calls).toHaveLength(asked);
    expect(await accounts.list(principal)).toEqual([]);
    now = { ...real.venue };
    expect((await accounts.list(principal)).map((one) => one.accountId)).toEqual([made.accountId]);
  });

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

  describe('J-agents-21 #3: a rejected later signature leaves an empty sub-account, and the next agent account takes it (project-state#4671)', () => {
    async function rejectAfterOpening(): Promise<AgentAccountView> {
      const first = await create200();
      expect(first.next?.step).toBe('open_sub_account');
      const opened = await accounts.submit(principal, first.accountId, first.next!.actionKey, await sign(first.next!.prepared));
      expect(opened.subAccount).not.toBeNull();
      expect(opened.next?.step).toBe('approve_agent');
      return accounts.abandon(principal, first.accountId);
    }

    // Catches: a reused sub-account lost to every later account once its second account is abandoned too, so the next one opens a new sub-account; nothing else rejects twice in a row.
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

  it.each(['before the door', 'before it is stored'] as const)(
    'moves no money into an account that was given up, and gives none up while its money is being signed for (%s)',
    async (when) => {
      // Catches: "abandoned", and a moment later the money lies in an account that nothing names any more.
      let v = await create200();
      while (v.next && v.next.step !== 'move_in')
        v = await accounts.submit(principal, v.accountId, v.next.actionKey, await sign(v.next.prepared));
      const { accountId } = v;
      const key = v.next!.actionKey;
      const signature = await sign(v.next!.prepared);
      const said: unknown[] = [];
      const once = async () => {
        if (said.length === 0) said.push(await accounts.abandon(principal, accountId).catch((error: unknown) => error));
      };
      if (when === 'before the door') {
        const submit = door.submit.bind(door);
        vi.spyOn(door, 'submit').mockImplementationOnce(async (...asked) => (await once(), submit(...asked)));
      } else {
        const signOnce = actions.signOnce.bind(actions);
        vi.spyOn(actions, 'signOnce').mockImplementationOnce(async (...asked) => (await once(), signOnce(...asked)));
      }
      const after = await accounts.submit(principal, accountId, key, signature);
      const there = (await sim.transfer(main(), v.next!.prepared.nonce)).value;
      if (when === 'before the door') {
        expect([after.status, there]).toEqual(['abandoned', null]);
      } else {
        expect(said).toMatchObject([{ code: 'agents.account_action_signed' }]);
        expect(after.status).toBe('open');
        expect(there).not.toBeNull();
      }
    },
  );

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

  describe('changing the limits of an open agent account', () => {
    /** Identity as it answers a consume: an approval holds one payload, and only the request that spent it reads it again. */
    function identity() {
      const held = new Map<string, { payloadHash: string; usedBy: string | null }>();
      const state = { asked: 0, before: async () => {} };
      const approvals: StepUpApprovalConsumer = {
        async consume(input) {
          state.asked += 1;
          await state.before();
          const row = held.get(input.approvalId);
          const refuse = (code: string) =>
            Object.assign(new Error(`identity refused consume (412) [action_approval.${code}]`), { code: ACTION_APPROVAL_CONSUME_FAILED });
          if (!row) throw refuse('not_found');
          if (row.usedBy !== null && row.usedBy !== input.requestId) throw refuse('consumed');
          if (row.payloadHash !== input.payloadHash) throw refuse('payload_mismatch');
          const again = row.usedBy !== null;
          row.usedBy = input.requestId ?? '';
          return {
            approvalId: input.approvalId,
            actionType: input.targetId,
            targetService: input.targetService,
            targetId: input.targetId,
            status: 'CONSUMED',
            kind: 'same_person',
            requesterId: input.principalUserId,
            approverId: input.principalUserId,
            ...(again ? { consumption: 'already_consumed_by_this_request' } : {}),
          } as ActionApproval;
        },
      };
      /** The person's confirmation of one change, bound by the same door the app's request goes through. */
      const confirm = (accountId: string, from: AgentLimitValues, to: AgentLimitValues): string => {
        const bound = bindCustomerStepUp(USER, {
          scope: 'trade.step_up.venue.agentLimits',
          purpose: 'venue.agentLimits',
          target: accountId,
          fields: agentLimitsStepUpFields(accountId, from, to),
        });
        if (!bound.ok) throw new Error(bound.code);
        const approvalId = `approval-${held.size + 1}`;
        held.set(approvalId, { payloadHash: bound.payloadHash, usedBy: null });
        return approvalId;
      };
      return { check: createStepUpCheck({ service: 'svc-trade', approvals }), confirm, state };
    }

    let ident: ReturnType<typeof identity>;
    let store: InMemoryAgentAccountStore;
    let account: string;
    const STANDS = { cap: '200', maxOrderNotional: '50', maxLeverage: '2', maxDailyLoss: '25' };
    const REQUIRED = { code: 'identity.step_up_required' };

    beforeEach(async () => {
      ident = identity();
      store = new InMemoryAgentAccountStore();
      const deps = { door, store, values: VALUES, freeze: new MemoryFreezeRead(), now: () => new Date(TEST_NOW_MS) };
      accounts = new AgentAccounts({ ...deps, stepUp: su.check });
      account = (await signAll(await create200())).accountId;
      accounts = new AgentAccounts({ ...deps, stepUp: ident.check });
      const { cap: _cap, ...limits } = STANDS;
      await accounts.setLimits(principal, account, limits);
    });

    const stands = async () => {
      const a = (await store.find(USER, account))!;
      const { maxOrderNotional, maxLeverage, maxDailyLoss } = a.limits;
      return {
        cap: formatAmount(a.cap),
        maxOrderNotional: formatAmount(maxOrderNotional!),
        maxLeverage: String(maxLeverage),
        maxDailyLoss: formatAmount(maxDailyLoss!),
      };
    };
    const change = (to: { cap: string } | Record<string, string>, stepUpApprovalId?: string) =>
      'cap' in to
        ? accounts.setCap(principal, account, { ...to, stepUpApprovalId })
        : accounts.setLimits(principal, account, { ...to, stepUpApprovalId });

    // Catches: a tighter limit that waits for a confirmation, or a first one taken for a looser one; types can't see which way a value moves.
    it('a tighter limit, the same one again and the first one set are written without asking identity', async () => {
      expect(await stands()).toEqual(STANDS);
      await change({ maxOrderNotional: '50.0' });
      await change({ cap: '150' });
      await change({ maxOrderNotional: '10', maxLeverage: '1', maxDailyLoss: '5' });
      expect(await stands()).toEqual({ cap: '150', maxOrderNotional: '10', maxLeverage: '1', maxDailyLoss: '5' });
      expect(ident.state.asked).toBe(0);
    });

    // Catches: a limit made looser with no confirmation, or with one given for another value, limit or account; no type ties an approval to the change it was given for.
    it.each([
      [{ cap: '300' }, { cap: '301' }],
      [{ maxOrderNotional: '60' }, { maxOrderNotional: '61' }],
      [{ maxLeverage: '3' }, { maxLeverage: '4' }],
      [{ maxDailyLoss: '30' }, { maxDailyLoss: '31' }],
      [
        { maxOrderNotional: '10', maxDailyLoss: '30' },
        { maxOrderNotional: '20', maxDailyLoss: '30' },
      ],
    ])('a looser %j needs the confirmation of exactly that change, also beside a tighter one', async (to, other) => {
      const [limit] = Object.keys(to) as Array<keyof typeof STANDS>;
      await expect(change(to)).rejects.toMatchObject(REQUIRED);
      for (const wrong of [
        ident.confirm(account, STANDS, other),
        ident.confirm(account, { ...STANDS, [limit!]: '1' }, to),
        ident.confirm(id(), STANDS, to),
        ident.confirm(account, STANDS, { maxLeverage: '5' }),
        'approval-never-given',
      ])
        await expect(change(to, wrong), wrong).rejects.toMatchObject(REQUIRED);
      expect(await stands()).toEqual(STANDS);
      await change(to, ident.confirm(account, STANDS, to));
      expect(await stands()).toEqual({ ...STANDS, ...to });
    });

    // Catches: identity answering a spent approval again to the same request, so an old confirmation undoes a later tightening; the check's own type calls that answer a success.
    it('a confirmation counts once: after the limit is tightened again it is refused', async () => {
      const once = ident.confirm(account, STANDS, { maxDailyLoss: '30' });
      await change({ maxDailyLoss: '30' }, once);
      await change({ maxDailyLoss: '25' });
      await expect(change({ maxDailyLoss: '30' }, once)).rejects.toMatchObject(REQUIRED);
      expect(await stands()).toEqual(STANDS);
    });

    // Catches: a change judged on the value read before another one was written, so it lands looser than what stands; each request alone looks right.
    it('two changes at once are judged on what stands when each is written', async () => {
      const results = await Promise.allSettled([change({ maxDailyLoss: '5' }), change({ maxDailyLoss: '20' })]);
      expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
      expect(results[1]).toMatchObject({ reason: REQUIRED });
      expect((await stands()).maxDailyLoss).toBe('5');

      const from = { ...STANDS, maxDailyLoss: '5' };
      const both = await Promise.allSettled([
        change({ maxDailyLoss: '30' }, ident.confirm(account, from, { maxDailyLoss: '30' })),
        change({ maxDailyLoss: '40' }, ident.confirm(account, from, { maxDailyLoss: '40' })),
      ]);
      expect(both.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
      expect((await stands()).maxDailyLoss).toBe('30');
    });

    // Catches: a tighter limit held up while identity is slow to answer for a looser one, or that looser one written over it; it only shows when identity is slow.
    it('a tighter limit never waits for a confirmation under way, and that confirmation no longer fits', async () => {
      let answer = () => {};
      const slow = new Promise<void>((resolve) => (answer = resolve));
      ident.state.before = () => slow;
      const looser = change({ maxDailyLoss: '30' }, ident.confirm(account, STANDS, { maxDailyLoss: '30' }));
      const refused = expect(looser).rejects.toMatchObject(REQUIRED);
      await vi.waitFor(() => expect(ident.state.asked).toBe(1));
      await change({ maxDailyLoss: '5' });
      expect((await stands()).maxDailyLoss).toBe('5');
      answer();
      await refused;
      expect((await stands()).maxDailyLoss).toBe('5');
    });

    // Catches: a key's caller, with or without a confirmation of the person's, reaching the limits it is held to.
    it("an API key changes no limit, not even with the person's own confirmation", async () => {
      const byKey = { ...principal, kid: 'k1' } as Principal;
      const stepUpApprovalId = ident.confirm(account, STANDS, { maxDailyLoss: '30' });
      for (const maxDailyLoss of ['5', '30'])
        await expect(accounts.setLimits(byKey, account, { maxDailyLoss, stepUpApprovalId })).rejects.toMatchObject({
          code: 'scope.interactive_only',
        });
      await expect(accounts.setCap(byKey, account, { cap: '100', stepUpApprovalId })).rejects.toMatchObject({
        code: 'scope.interactive_only',
      });
      expect(await stands()).toEqual(STANDS);
    });
  });
});
