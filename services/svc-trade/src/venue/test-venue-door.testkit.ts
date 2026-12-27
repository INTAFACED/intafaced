import http from 'node:http';
import { vi } from 'vitest';
import { isHex, keccak256, toHex } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type { StepUpCheck } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import type {
  PlaceUserOrderIntent,
  PreparedVenueAction,
  UserVenue,
  VenueIntent,
  VenueRefusal,
  VenueSignature,
  VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import { HYPERLIQUID_NOT_OFFERED } from '@intafaced/venue-hyperliquid';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { ActionGuards } from './action-guard.js';
import { InMemoryPositionOpenings } from './position-openings.js';
import { UserVenueDoor, type BuilderFeeValue, type DoorCaller, type UserVenueDoorDeps } from './user-venue-door.js';

const a = parseAmount;
const START = Date.parse('2026-12-13T00:00:00.000Z');
const USER = '11111111-1111-4111-8111-1111111e0917';
const BUILDER: BuilderFeeValue = { address: '0x00000000000000000000000000000000000000b9', feeBps: a('1') };
const noStepUp: StepUpCheck = { require: async () => ({ stepUpEventId: 'unused', consumedAt: null, replayed: false }) };
const principal: Principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333e0917',
  fam: '44444444-4444-4444-8444-4444444e0917',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(START + 600_000),
};

type Wire = 'through' | 'answer lost' | 'never arrives';

interface AskedOfTheDoor {
  readonly as?: PrivateKeyAccount;
  readonly guard?: unknown;
  readonly reviewedAt?: string;
  readonly acceptedRiskTier?: number | null;
}

const lost: VenueSubmitOutcome = { definite: false, reason: 'timeout' };

export function ethPerp(clientOrderKey: string, over: Partial<PlaceUserOrderIntent> = {}): PlaceUserOrderIntent {
  return {
    kind: 'place_order',
    symbol: 'ETH-PERP',
    side: 'buy',
    type: 'limit',
    amount: a('0.1'),
    price: a('2000'),
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey,
    builderFee: null,
    ...over,
  };
}

/** The makers' resting orders only stand in the book for a test to trade against, so they go in unsigned: signing and checking them took most of its time. */
export const seedTestVenueUnsigned = (sim: TestVenueSimulator) =>
  seedTestVenue(sim, {
    act: async (venue, name, intent) => {
      const owner = privateKeyToAccount(keccak256(toHex(`intafaced TEST venue maker ${name}`))).address.toLowerCase();
      const outcome = venue.testApplyUnsigned(
        { venueId: venue.venue.id, owner, subAccount: null },
        { role: 'owner', address: owner },
        intent,
      );
      if (!outcome.definite || !outcome.accepted) throw new Error(`TEST seed: ${name} ${intent.kind} was not accepted`);
    },
  });

export class TestVenueDoor {
  readonly principal = principal;
  readonly wallet = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet venue door')));
  readonly agent = privateKeyToAccount(keccak256(toHex('intafaced TEST agent venue door')));
  readonly owner = this.wallet.address.toLowerCase();
  readonly store = new InMemoryPreparedActionStore();
  readonly guards = new ActionGuards({ seed: 'TEST seed for account addresses', openings: new InMemoryPositionOpenings() });
  wire: Wire = 'through';
  sends = 0;
  clock = START;

  private constructor(
    private readonly server: http.Server,
    readonly sim: TestVenueSimulator,
    private readonly url: string,
  ) {}

  static async start({ bothModes = false } = {}): Promise<TestVenueDoor> {
    vi.useFakeTimers({ toFake: ['Date'], now: START });
    const { server, sim, url } = await startTestVenueServer({
      host: '127.0.0.1',
      port: 0,
      appEnv: 'test',
      chainId: 84532,
      ordersPerAction: 10,
      cancelsPerAction: 20,
      mergesSameId: false,
      ...(bothModes ? { positionModes: ['one_way', 'hedge'] } : { realVenue: HYPERLIQUID_NOT_OFFERED }),
    });
    await seedTestVenueUnsigned(sim);
    const kit = new TestVenueDoor(server, sim, url);
    sim.deposit(kit.account, 'USDC', a('100000'), 'deposit:test:venue-door');
    await kit.onVenue({ kind: 'approve_agent', agentAddress: kit.agent.address.toLowerCase(), agentName: 'door', validUntil: null });
    await kit.onVenue({ kind: 'approve_builder_fee', builder: BUILDER.address, maxFeeBps: a('1') });
    await kit.onVenue({ kind: 'update_leverage', symbol: 'ETH-PERP', leverageBps: 50_000, marginMode: 'isolated' });
    return kit;
  }

  async stop(): Promise<void> {
    vi.useRealTimers();
    await new Promise<void>((resolve) => {
      this.server.closeAllConnections();
      this.server.close(() => resolve());
    });
  }

  get account() {
    return { venueId: this.sim.venue.id, owner: this.owner, subAccount: null };
  }

  setClock(at: number): void {
    this.clock = at;
    vi.setSystemTime(at);
  }

  door(over: Partial<UserVenueDoorDeps> = {}): UserVenueDoor {
    return new UserVenueDoor({
      connect: () => this.connect(),
      appEnv: 'test',
      store: this.store,
      stepUp: noStepUp,
      builder: BUILDER,
      now: () => new Date(this.clock),
      listings: new StoreVenueRoutingGate(listedTestStore(['ETH-PERP', 'BTC-USDC'])),
      slippageCapBps: 50,
      closeSlippageBps: 1000,
      guards: this.guards,
      ...over,
    });
  }

  async connect(): Promise<UserVenue> {
    const venue = await HttpUserVenue.connect({ baseUrl: this.url, timeoutMs: 5000 });
    return new Proxy(venue, {
      get: (target, prop) => {
        if (prop === 'submit')
          return async (prepared: PreparedVenueAction, signature: VenueSignature) => {
            this.sends += 1;
            if (this.wire === 'never arrives') return lost;
            const answered = await target.submit(prepared, signature);
            return this.wire === 'answer lost' ? lost : answered;
          };
        const value: unknown = Reflect.get(target, prop);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  }

  async connectWith({ riskTier, refusal }: { readonly riskTier?: number; readonly refusal?: VenueRefusal }): Promise<UserVenue> {
    const venue = await this.connect();
    const preview: UserVenue['preview'] = async (account, order) => {
      const read = await venue.preview(account, order);
      if (refusal) return { ...read, value: { ...read.value, refusal } };
      const { perpetual } = read.value;
      if (riskTier === undefined) return read;
      const tier = { current: 1, projected: riskTier, maxLeverageBps: 50_000, maintenanceRate: a('0.05'), confirmRequired: true };
      return { ...read, value: { ...read.value, perpetual: perpetual && { ...perpetual, riskTier: tier } } };
    };
    return new Proxy(venue, { get: (target, prop) => (prop === 'preview' ? preview : Reflect.get(target, prop)) });
  }

  async sign(prepared: PreparedVenueAction, as: PrivateKeyAccount = this.agent): Promise<VenueSignature> {
    if (!isHex(prepared.digest)) throw new Error(`no digest to sign: ${prepared.digest}`);
    const signature = await as.sign({ hash: prepared.digest });
    return { digest: prepared.digest, signature, signedBy: as.address.toLowerCase() };
  }

  async onVenue(intent: VenueIntent): Promise<void> {
    const prepared = await this.sim.prepare(this.account, { role: 'owner', address: this.owner }, intent);
    const outcome = await this.sim.submit(prepared, await this.sign(prepared, this.wallet));
    if (!outcome.definite || !outcome.accepted) throw new Error(`the TEST venue refused ${intent.kind}: ${JSON.stringify(outcome)}`);
  }

  prepare(
    door: UserVenueDoor,
    intent: VenueIntent,
    { as = this.agent, requestDeadline, guard, reviewedAt, acceptedRiskTier, ...caller }: DoorCaller & AskedOfTheDoor = {},
  ) {
    const signer = { role: as === this.agent ? 'agent' : 'owner', address: as.address.toLowerCase() } as const;
    return door.prepare(principal, { owner: this.owner, signer, intent, requestDeadline, guard, reviewedAt, acceptedRiskTier }, caller);
  }

  async send(door: UserVenueDoor, intent: VenueIntent, caller: DoorCaller = {}): Promise<VenueSubmitOutcome> {
    const { actionKey, prepared } = await this.prepare(door, intent, caller);
    return (await door.submit(principal, actionKey, await this.sign(prepared), caller)).outcome;
  }

  async positions(): Promise<string[]> {
    return (await this.sim.positions(this.account)).value.filter((p) => p.size !== 0n).map((p) => `${p.side} ${p.size}`);
  }
}
