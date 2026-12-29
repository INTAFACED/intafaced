import { describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { TRPCError } from '@intafaced/contracts/trpc';
import type { Context } from '@intafaced/contracts/trpc';
import { add, parseAmount, ZERO } from '@intafaced/ledger-client/money';
import { partial } from '@intafaced/service-kit/testing';
import { PracticeStore, PracticeVenue } from '@intafaced/venue-practice';
import { LENT_LOOKS, Lookers } from './account-copy.js';
import { replayRouter, type ReplayDoor } from './replay.js';

const VISITOR_A = '11111111-1111-4111-8111-1111111111a1';
const VISITOR_B = '22222222-2222-4222-8222-2222222222b2';
const OWNER_A = '0x1111111111111111111111111111111111111111';

function makePrincipal(userId: string): Principal {
  return partial<Principal>({ userId, scopes: ['trade:read', 'trade:write'], tier: 'basic' });
}

function makeCaller(
  door: ReplayDoor | null,
  opts: { readonly lookers?: Lookers; readonly callerIp?: string; readonly principal?: Principal | null } = {},
) {
  const { lookers = new Lookers(), callerIp = '203.0.113.10', principal = null } = opts;
  const ctx: Context = partial<Context>({ principal, service: null, region: 'XX', requestId: 'r', callerIp });
  return replayRouter(door, lookers).createCaller(ctx);
}

type Venue = Awaited<ReturnType<ReplayDoor['venue']>>;

function makeDoor(venue: PracticeVenue, instead: Partial<Venue> = {}): ReplayDoor {
  const connected = partial<Venue>({
    venue: venue.venue,
    replayScenarios: () => venue.replayScenarios(),
    replayScenario: (scope, id) => venue.replayScenario(scope, id),
    replayFromAddress: (scope, from) => venue.replayFromAddress(scope, from),
    replayLookup: (scope, req) => venue.replayLookup(scope, req),
    replayOwnAccount: (scope, account, req) => venue.replayOwnAccount(scope, account, req),
    replayRun: (scope, req) => venue.replayRun(scope, req),
    ...instead,
  });
  return partial<ReplayDoor>({
    venue: async () => connected,
    account: async (owner) => ({ venueId: venue.venue.id, owner: owner.toLowerCase(), subAccount: null }),
    perpetualFees: async () => ({ feeBps: parseAmount('0.5'), markets: [] }),
  });
}

function makePracticeVenue(): { readonly venue: PracticeVenue; readonly close: () => void } {
  const store = new PracticeStore(':memory:');
  const venue = new PracticeVenue({
    id: 'intafaced-practice',
    displayName: 'Practice',
    appEnv: 'test',
    chainId: 421614,
    deposit: null,
    clock: () => new Date('2026-12-25T00:00:00.000Z'),
    store,
    markets: [],
    history: {
      candles: async () => [],
      candlesSoFar: async ({ endMs }) => ({ rows: [], wholeToMs: endMs }),
      fundingHistory: async () => [],
      wideBook: async ({ coin }) => ({ coin, timeMs: 0, bids: [], asks: [] }),
    },
    start: parseAmount('10000'),
    addresses: null,
  });
  return { venue, close: () => store.close() };
}

describe('svc-trade replayRouter', () => {
  // Catches: missing decimal string conversion or broken cent sum when crossing svc-trade's tRPC boundary.
  it('lists scenarios, hides post-T0 candles before run, and reconciles receipts to the exact cent', async () => {
    const { venue, close } = makePracticeVenue();
    try {
      const caller = makeCaller(makeDoor(venue));

      const listed = await caller.scenarios({});
      expect(listed.scenarios.length).toBeGreaterThanOrEqual(2);
      const first = listed.scenarios[0];
      expect(first).toBeDefined();
      if (!first) return;

      const loaded = await caller.scenario({ visitor: VISITOR_A, scenarioId: first.id });
      expect(loaded.scenario.id).toBe(first.id);
      expect(loaded.scenario.leadCandles.length).toBeGreaterThan(0);
      expect('revealedCandles' in loaded.scenario).toBe(false);
      // What each market charges crosses with it, so the desk doesn't fall back on the account's own rate for gold or a stock.
      expect(loaded.scenario.markets[0]).toMatchObject({ makerFeeBps: '1.5', takerFeeBps: '4.5' });

      // Whether every order that stood then is told gets to the app too: without it, a missing stop would read as none.
      const partly = makeDoor(venue, {
        replayScenario: async (scope, id) => {
          const answer = await venue.replayScenario(scope, id);
          return {
            ...answer,
            value: answer.value && {
              ...answer.value,
              ordersWhole: false,
              markets: answer.value.markets.map((m) => ({ ...m, platformFeeBps: parseAmount('0.5') })),
            },
          };
        },
      });
      const { scenario: told } = await makeCaller(partly).scenario({ visitor: VISITOR_A, scenarioId: first.id });
      expect(told.ordersWhole).toBe(false);
      expect(told.markets[0]?.platformFeeBps).toBe('0.5');

      // Identical decisions always yield identical $0.00 receipts across tRPC
      const same = await caller.run({ visitor: VISITOR_A, scenarioId: first.id, decisionB: null, decisionA: null });
      expect(same.identical).toBe(true);
      expect(same.difference).toBe('0');
      expect(same.differenceCents).toBe('0');

      // Setting a protective stop at 49,050 beats doing nothing and sums to the exact cent
      const withStop = await caller.run({
        visitor: VISITOR_A,
        scenarioId: first.id,
        decisionB: {
          kind: 'protect',
          symbol: 'BTC-PERP',
          stopAction: 'set',
          stopPrice: '49050',
          targetAction: 'keep',
          targetPrice: null,
        },
      });
      expect(withStop.identical).toBe(false);
      expect(parseAmount(withStop.difference) > ZERO).toBe(true);
      const sumCents = withStop.receipt.reduce((s, line) => add(s, parseAmount(line.cents)), ZERO);
      expect(sumCents).toBe(parseAmount(withStop.differenceCents));
    } finally {
      close();
    }
  });

  // Catches: public network abuse bypassing rate limit, or unknown scenario returning 500 instead of NOT_FOUND.
  it('rate-limits address lookups per network and refuses unknown scenarios or missing venues cleanly', async () => {
    const { venue, close } = makePracticeVenue();
    try {
      const lookers = new Lookers(() => 1_700_000_000_000);
      const caller = makeCaller(makeDoor(venue), { lookers, callerIp: '198.51.100.7' });

      await expect(caller.scenario({ visitor: VISITOR_B, scenarioId: 'addr-does-not-exist' })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      } satisfies Partial<TRPCError>);

      // Exhaust the 10/min rate limit from one IP
      for (let i = 0; i < 10; i += 1) {
        const res = await caller.fromAddress({ visitor: VISITOR_A, address: 'not-valid' });
        expect(res.ok).toBe(false);
        if (!res.ok) expect(res.failure).toBe('no_answer');
      }
      const blocked = await caller.fromAddress({ visitor: VISITOR_A, address: '0x2222222222222222222222222222222222222222' });
      expect(blocked.ok).toBe(false);
      if (!blocked.ok) expect(blocked.failure).toBe('too_often');

      // Async replay.lookup respects the same per-network rate limit, polls cleanly, and refuses invalid address+book combos.
      const rateLimitedLookup = await caller.lookup({
        visitor: VISITOR_A,
        address: '0x2222222222222222222222222222222222222222',
      });
      expect(rateLimitedLookup.lookup?.state).toBe('failed');
      expect(rateLimitedLookup.lookup?.outcome?.ok).toBe(false);
      if (rateLimitedLookup.lookup?.outcome && !rateLimitedLookup.lookup.outcome.ok) {
        expect(rateLimitedLookup.lookup.outcome.failure).toBe('too_often');
      }
      expect((await caller.lookup({ visitor: VISITOR_B })).lookup).toBeNull();
      await expect(
        caller.lookup({ visitor: VISITOR_B, address: '0x2222222222222222222222222222222222222222', book: 'b1' }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' } satisfies Partial<TRPCError>);

      const offline = makeCaller(null);
      await expect(offline.scenarios({})).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' } satisfies Partial<TRPCError>);
    } finally {
      close();
    }
  });

  // Catches: "Too many lookups from this network" over an account that we lend ourselves, after a few people behind one connection had looked at it.
  it('counts a lent account apart from pasted addresses, and still stops a flood', async () => {
    const { venue, close } = makePracticeVenue();
    try {
      const now = () => 1_700_000_000_000,
        ctx: Context = partial<Context>({ principal: null, service: null, region: 'XX', requestId: 'r', callerIp: '198.51.100.7' }),
        caller = replayRouter(makeDoor(venue), new Lookers(now), new Lookers(now, LENT_LOOKS)).createCaller(ctx),
        lent = async () => (await caller.lookup({ visitor: VISITOR_A, book: '1766570000000-1' })).lookup?.outcome,
        pasted = async () => (await caller.lookup({ visitor: VISITOR_B, address: 'not-valid' })).lookup?.outcome,
        tooOften = { ok: false, failure: 'too_often' };
      for (let i = 0; i < 10; i += 1) expect(await pasted()).not.toMatchObject(tooOften);
      expect(await pasted()).toMatchObject(tooOften);
      for (let i = 0; i < 60; i += 1) expect(await lent()).not.toMatchObject(tooOften);
      expect(await lent()).toMatchObject(tooOften);
    } finally {
      close();
    }
  });

  // Catches: unauthenticated access to replay.own, or cross-user scenario leakage even if a visitor UUID matches.
  it('requires sign-in for replay.own and isolates own-account scenarios strictly by userId', async () => {
    const { venue, close } = makePracticeVenue();
    try {
      const door = makeDoor(venue);
      const anon = makeCaller(door);
      const userA = makeCaller(door, { callerIp: '203.0.113.11', principal: makePrincipal('user-a') });
      const userB = makeCaller(door, { callerIp: '203.0.113.12', principal: makePrincipal('user-b') });

      await expect(anon.own({ visitor: VISITOR_A, owner: OWNER_A, start: true })).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      } satisfies Partial<TRPCError>);

      await expect(userA.own({ visitor: VISITOR_A, owner: OWNER_A, start: true, cancel: true })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      } satisfies Partial<TRPCError>);

      // Fresh play account returns honest one-sentence guidance rather than querying public Hyperliquid
      const res = await userA.own({ visitor: VISITOR_A, owner: OWNER_A, start: true });
      expect(res.lookup?.state).toBe('failed');
      expect(res.lookup?.outcome?.ok).toBe(false);
      if (res.lookup?.outcome && !res.lookup.outcome.ok) {
        expect(res.lookup.outcome.failure).toBe('nothing_there');
        expect(res.lookup.outcome.words).toContain('ten complete minutes');
      }

      // User B polling with User A's exact visitor UUID never sees User A's lookup
      const pollB = await userB.own({ visitor: VISITOR_A, owner: OWNER_A });
      expect(pollB.lookup).toBeNull();
    } finally {
      close();
    }
  });

  // Catches: trade accepted without start:true, invalid openedAt/closedAt accepted, or an older venue ignoring `trade` and returning another window.
  it('validates trade on replay.own and refuses an older venue that answers without tradeScoped', async () => {
    const { venue, close } = makePracticeVenue();
    try {
      const door = makeDoor(venue);
      const user = makeCaller(door, { callerIp: '203.0.113.13', principal: makePrincipal('user-trade') });
      const sampleTrade = { symbol: 'ETH-PERP', openedAt: 1_766_599_200_000, closedAt: 1_766_599_800_000 };

      await expect(user.own({ visitor: VISITOR_A, owner: OWNER_A, trade: sampleTrade })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      } satisfies Partial<TRPCError>);

      await expect(
        user.own({
          visitor: VISITOR_A,
          owner: OWNER_A,
          start: true,
          trade: { symbol: 'ETH-PERP', openedAt: 1_766_599_800_000, closedAt: 1_766_599_200_000 },
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' } satisfies Partial<TRPCError>);

      // Simulate an older test-venue that ignores `req.trade` and returns an unscoped whole-account scenario asynchronously
      const builtIn = (await venue.replayScenarios()).value[0];
      expect(builtIn).toBeDefined();
      if (!builtIn) return;
      const sampleScenario = (await venue.replayScenario('visitor:init', builtIn.id)).value;
      expect(sampleScenario).not.toBeNull();
      if (!sampleScenario) return;

      let pollCount = 0;
      const legacyVenue = partial<Venue>({
        venue: venue.venue,
        replayOwnAccount: async (_scope, _account, req) => {
          if (req.kind === 'start') {
            // Our part goes along, so that a simulated fill is charged what the same real order is.
            expect(req.fees).toEqual({ feeBps: parseAmount('0.5'), markets: [] });
            return {
              venueId: venue.venue.id,
              asOf: new Date(),
              reportedAt: null,
              value: { id: 'legacy-job-1', state: 'reading', ahead: 0, phase: 'Reading…', outcome: null },
            };
          }
          pollCount += 1;
          return {
            venueId: venue.venue.id,
            asOf: new Date(),
            reportedAt: null,
            value: {
              id: 'legacy-job-1',
              state: 'done',
              ahead: 0,
              phase: 'Ready',
              // Older venue omits `tradeScoped: true`!
              outcome: { ok: true, scenario: sampleScenario },
            },
          };
        },
      });
      const legacyDoor = partial<ReplayDoor>({
        venue: async () => legacyVenue,
        account: async (owner) => ({ venueId: venue.venue.id, owner: owner.toLowerCase(), subAccount: null }),
        perpetualFees: async () => ({ feeBps: parseAmount('0.5'), markets: [] }),
      });
      const legacyUser = makeCaller(legacyDoor, { callerIp: '203.0.113.14', principal: makePrincipal('user-legacy') });

      const started = await legacyUser.own({ visitor: VISITOR_A, owner: OWNER_A, start: true, trade: sampleTrade });
      expect(started.lookup?.state).toBe('reading');
      await expect(legacyUser.own({ visitor: VISITOR_A, owner: OWNER_A })).rejects.toMatchObject({
        code: 'SERVICE_UNAVAILABLE',
      } satisfies Partial<TRPCError>);
      expect(pollCount).toBe(1);
    } finally {
      close();
    }
  });
});
