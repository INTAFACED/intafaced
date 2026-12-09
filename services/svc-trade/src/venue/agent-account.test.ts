import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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

// J-agents-21 #1 #3 #4 #5 #13 #14 at the service, against the TEST venue simulator over loopback HTTP (every figure is
// TEST). The person's wallet is a fixed TEST key signing the venue's own EIP-712 payloads.

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111c1';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333c3',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(Date.now() + 600_000),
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
      // Set so perpetual market opens are allowed under the slippage cap rule (J-derivatives-02 #5).
      slippageCapBps: 50,
      closeSlippageBps: 1000,
      now: () => new Date(),
    });
    accounts = new AgentAccounts({
      door,
      store: new InMemoryAgentAccountStore(),
      stepUp: su.check,
      values,
      freeze: new MemoryFreezeRead(),
      now: () => new Date(),
    });
  }
  let topUps = 0;
  beforeEach(() => {
    build();
    // Every test funds its own accounts from the same TEST wallet: a fresh TEST 1000 USDC each time.
    topUps += 1;
    sim.deposit(main(), 'USDC', a('1000'), `deposit:test:agent-account:top-up:${topUps}`);
  });

  /** Sign and send every action the account asks for, as the person's wallet, until nothing is next. */
  async function signAll(view: AgentAccountView): Promise<AgentAccountView> {
    let v = view;
    for (let i = 0; v.next && i < 5; i += 1)
      v = await accounts.submit(principal, v.accountId, v.next.actionKey, await sign(v.next.prepared));
    return v;
  }
  const create200 = (accountId = id()) =>
    accounts.create(principal, { accountId, owner, asset: 'USDC', cap: '200', fund: '150', stepUpApprovalId: 'approval-1' });

  it("#3: the move in names the venue's own asset where it declares one (Hyperliquid: USDC-PERP); the cap stays in USDC", async () => {
    // Hyperliquid's adapter moves only its perpetual account's USDC, `USDC-PERP`, between a main account and a
    // sub-account, and refuses `USDC` not_offered before signing: the first move must name what the venue declares.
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
      now: () => new Date(),
    });
    accounts = new AgentAccounts({
      door,
      store: new InMemoryAgentAccountStore(),
      stepUp: su.check,
      values: VALUES,
      freeze: new MemoryFreezeRead(),
      now: () => new Date(),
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
        intent: { kind: 'sub_account_transfer', subAccount, direction, asset: 'USDC', amount: a(amount), moveKey },
      });
    async function openOwn(name: string): Promise<string> {
      const asked = await createOwn(name);
      const sent = await door.submit(principal, asked.actionKey, await sign(asked.prepared));
      expect(sent.outcome).toMatchObject({ definite: true, accepted: true });
      return (sent.outcome as { venueRef: string }).venueRef;
    }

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
      // A sub-account opened as the person's own passes that check: the venue is then asked, and this one moves no position.
      const own = await openOwn(`TEST own ${id()}`);
      await expect(movePosition(own, 'into_sub_account', `position-move:${owner}:${id()}`)).rejects.toMatchObject({
        refusal: { code: 'not_offered', detail: `${sim.venue.displayName} moves no open position between accounts` },
      });
    });
  });
});
