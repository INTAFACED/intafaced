import { beforeEach, describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { CONTRACT_PROCEDURES } from '@intafaced/contracts/procedure-registry';
import type { Context } from '@intafaced/contracts/trpc';
import { parseAmount } from '@intafaced/ledger-client/money';
import { partial } from '@intafaced/service-kit/testing';
import { RecurringBuys } from '../recurring/recurring-buys.js';
import { recurringRouter } from '../recurring/router.js';
import { InMemoryRecurringStore } from '../recurring/store.js';
import type { UserVenue, UserVenueAgent, UserVenueMarket, UserVenuePosition } from '@intafaced/venue-contracts';
import { VenueCoolDowns } from './cool-down.js';
import { coolDownRouter } from './cool-down-router.js';
import type { CoolDownRecord, CoolDownStore } from './cool-down-store.js';
import { VenueDailyLossLimits } from './daily-loss-limit.js';
import { InMemoryDailyLossLimitStore } from './daily-loss-limit-store.js';
import { dailyLossRouter } from './daily-loss-router.js';
import { VenueRiskAlerts } from './risk-alerts.js';
import { riskAlertsRouter } from './risk-alerts-router.js';
import { InMemoryRiskAlertStore } from './risk-alerts-store.js';
import { VenueTradeLimits } from './trade-limit.js';
import { tradeLimitRouter } from './trade-limit-router.js';
import type { TradeLimitRecord, TradeLimitStore } from './trade-limit-store.js';
import type { UserVenueDoor } from './user-venue-door.js';

const USER = '11111111-1111-4111-8111-1111111111d7';
const owner = '0x1111111111111111111111111111111111111111';
const symbol = 'BTC-PERP';
const RULE = '44444444-4444-4444-8444-4444444444d7';
const person: Principal = {
  sub: USER,
  userId: USER,
  sid: '22222222-2222-4222-8222-2222222222d7',
  scopes: ['trade:read', 'trade:write'],
  tier: 'full',
  mfa: false,
  expiresAt: new Date('2099-01-01T00:00:00Z'),
};
const KEY = { ...person, kid: '33333333-3333-4333-8333-3333333333d7' };
const context = (principal: Principal): Context => ({ principal, service: null, region: 'DE', requestId: 'r' });
const LOOSER = {
  code: 'FORBIDDEN',
  message: 'An API key can make this stricter, not looser. Change this in the app.',
  cause: { code: 'scope.interactive_only' },
};

function desk() {
  let at = Date.parse('2026-12-24T14:00:00Z');
  const now = () => new Date(at);
  const agents: UserVenueAgent[] = [];
  const account = { venueId: 'venue:test', owner, subAccount: null };
  const read = { venueId: 'venue:test', asOf: now() };
  const venue = partial<UserVenue>({
    venue: partial<UserVenue['venue']>({ id: 'venue:test', displayName: 'TEST venue', agentValidityMaxMs: 90 * 86_400_000 }),
    agents: async () => ({ ...read, value: agents }),
    markets: async () => ({ ...read, value: [partial<UserVenueMarket>({ symbol, kind: 'perpetual', quoteAsset: 'USDC' })] }),
    positions: async () => ({
      ...read,
      value: [
        partial<UserVenuePosition>({
          symbol,
          marginMode: 'isolated',
          size: parseAmount('1'),
          margin: parseAmount('500'),
          unrealisedPnl: parseAmount('0'),
        }),
      ],
    }),
    fills: async () => ({ ...read, value: [] }),
  });
  const door = partial<UserVenueDoor>({ account: async () => account, venue: async () => venue });
  let limit: TradeLimitRecord | null = null;
  let pause: CoolDownRecord | null = null;
  const limits = partial<TradeLimitStore>({ get: async () => limit, update: async (_key, fn) => (limit = fn(limit)) });
  const pauses = partial<CoolDownStore>({ get: async () => pause, update: async (_key, fn) => (pause = fn(pause)) });
  const rules = new InMemoryRecurringStore();
  const recurring = new RecurringBuys({
    door,
    store: rules,
    verification: () => ({ mode: 'off', level: null }),
    keySeed: 'TEST seed for a recurring buy',
    liveTier: async () => 'full',
    freeze: null,
    now,
  });
  const agentAddress = recurring.agentKey(USER, owner).address.toLowerCase();
  agents.push(partial<UserVenueAgent>({ name: 'recurring-buys', address: agentAddress, validUntil: null }));
  /** Only the person begins one, so it stands already. */
  const begun = rules.insertOnce({
    ruleId: RULE,
    userId: USER,
    clientRequestId: 'recurring-0001',
    requestHash: '',
    venueId: 'venue:test',
    owner,
    agentAddress,
    region: 'DE',
    quoteAsset: 'USDC',
    basket: [{ symbol: 'BTC/USDC', baseAsset: 'BTC', weightPct: parseAmount('100'), lowestPrice: null, highestPrice: null }],
    amount: parseAmount('20'),
    frequency: 'daily',
    maxInvestment: parseAmount('200'),
    status: 'paused',
    statusReason: null,
    nextRunAt: null,
    createdAt: now(),
    updatedAt: now(),
  });
  const routers = {
    recurring: recurringRouter(recurring),
    loss: dailyLossRouter(new VenueDailyLossLimits({ door, store: new InMemoryDailyLossLimitStore(), now })),
    limit: tradeLimitRouter(new VenueTradeLimits({ door, store: limits, now })),
    pause: coolDownRouter(new VenueCoolDowns({ door, store: pauses, now })),
    alerts: riskAlertsRouter(new VenueRiskAlerts({ door, store: new InMemoryRiskAlertStore(), notices: { publish: async () => {} }, now })),
  };
  const as = (principal: Principal) => ({
    recurring: routers.recurring.createCaller(context(principal)),
    loss: routers.loss.createCaller(context(principal)),
    limit: routers.limit.createCaller(context(principal)),
    pause: routers.pause.createCaller(context(principal)),
    alerts: routers.alerts.createCaller(context(principal)),
  });
  return { begun, person: as(person), key: as(KEY), later: (ms: number) => void (at += ms) };
}

type Desk = ReturnType<typeof desk>;
type Hand = Desk['person'];
type Ask = (hand: Hand) => Promise<unknown>;
interface Rule {
  readonly first: Ask;
  readonly stricter: Ask;
  readonly looser: Readonly<Record<string, Ask>>;
  readonly read: Ask;
}

const loss = (limit: string, mode: 'advisory' | 'blocking' = 'blocking') => ({ owner, limit, mode });
const caps = (perHour: number | null, perDay: number | null, mode: 'advisory' | 'blocking' = 'blocking') => ({
  owner,
  perHour,
  perDay,
  mode,
});
const rest = (minutes: number, mode: 'advisory' | 'blocking' = 'blocking') => ({ owner, minutes, mode });
const warn = (marginLevel: string | null, ratioLevel: string | null) => ({ owner, symbol, marginLevel, ratioLevel });

const buys = (amount: string, maxInvestment: string | null) => ({ ruleId: RULE, amount, maxInvestment });

const RULES: Readonly<Record<string, Rule>> = {
  'trade.bots.recurring.update': {
    first: (h) => h.recurring.update(buys('10', '100')),
    stricter: (h) => h.recurring.update(buys('9', '90')),
    looser: {
      'more each time': (h) => h.recurring.update(buys('10.01', '100')),
      'more in all': (h) => h.recurring.update(buys('10', '100.01')),
      'no end to it': (h) => h.recurring.update(buys('10', null)),
      'nothing said about the most': (h) => h.recurring.update({ ruleId: RULE, amount: '10' }),
    },
    read: (h) => h.recurring.get({ ruleId: RULE }),
  },
  'trade.dailyLoss.set': {
    first: (h) => h.loss.set(loss('100')),
    stricter: (h) => h.loss.set(loss('50')),
    looser: {
      'a higher limit': (h) => h.loss.set(loss('100.01')),
      'only a warning': (h) => h.loss.set(loss('100', 'advisory')),
      'nothing said about the mode': (h) => h.loss.set({ owner, limit: '90' }),
    },
    read: (h) => h.loss.get({ owner }),
  },
  'trade.dailyLoss.setForTomorrow': {
    first: (h) => h.loss.set(loss('100')),
    stricter: (h) => h.loss.setForTomorrow(loss('50')),
    looser: {
      'a higher limit': (h) => h.loss.setForTomorrow(loss('200')),
      'only a warning': (h) => h.loss.setForTomorrow(loss('100', 'advisory')),
    },
    read: (h) => h.loss.get({ owner }),
  },
  'trade.tradeLimit.set': {
    first: (h) => h.limit.set(caps(3, 10)),
    stricter: (h) => h.limit.set(caps(2, 10)),
    looser: {
      'more in an hour': (h) => h.limit.set(caps(4, 10)),
      'more in a day': (h) => h.limit.set(caps(3, 11)),
      'no limit for an hour': (h) => h.limit.set(caps(null, 10)),
      'only a warning': (h) => h.limit.set(caps(3, 10, 'advisory')),
    },
    read: (h) => h.limit.get({ owner }),
  },
  'trade.coolDown.set': {
    first: (h) => h.pause.set(rest(30)),
    stricter: (h) => h.pause.set(rest(60)),
    looser: {
      'a shorter pause': (h) => h.pause.set(rest(29)),
      'only a warning': (h) => h.pause.set(rest(30, 'advisory')),
    },
    read: (h) => h.pause.get({ owner }),
  },
  // Asking for less leaves the longer one: there is nothing to refuse.
  'trade.coolDown.hold': {
    first: (h) => h.pause.hold({ owner, until: '2026-12-24T20:00:00.000Z' }),
    stricter: (h) => h.pause.hold({ owner, until: '2026-12-24T22:00:00.000Z' }),
    looser: {},
    read: (h) => h.pause.get({ owner }),
  },
  'trade.riskAlerts.set': {
    first: (h) => h.alerts.set(warn('100', '50')),
    stricter: (h) => h.alerts.set(warn('100', '50')),
    looser: {
      'a later warning': (h) => h.alerts.set(warn('99', '50')),
      'no warning': (h) => h.alerts.set(warn(null, null)),
      'one that rings now and is silent then': (h) => h.alerts.set(warn('10000', '50')),
      'a later margin call': (h) => h.alerts.set(warn('100', '60')),
    },
    read: (h) => h.alerts.get({ owner, symbol }),
  },
};

describe("a program's key and the person's own limits", () => {
  let d: Desk;
  beforeEach(async () => {
    d = desk();
    await d.begun;
  });

  // Catches: a call that says it compares, and that nobody proved.
  it('are proven here for every call that can loosen as well as tighten', () => {
    const says = CONTRACT_PROCEDURES.filter(
      (r) => r.service === 'svc-trade' && r.access.caller === 'scope' && r.access.keys === 'only_tighter',
    );
    expect(Object.keys(RULES).sort()).toEqual(says.map((r) => r.name).sort());
  });

  const cases = Object.entries(RULES);
  it.each(cases)('%s: a key may set one where there is none, and make it stricter', async (_name, rule) => {
    await rule.first(d.key);
    await rule.stricter(d.key);
  });

  it.each(cases.flatMap(([name, rule]) => Object.entries(rule.looser).map(([what, ask]) => [name, what, rule, ask] as const)))(
    '%s: no key gets %s, and the person does',
    async (_name, _what, rule, ask) => {
      await rule.first(d.person);
      const stood = await rule.read(d.person);
      await expect(ask(d.key)).rejects.toMatchObject(LOOSER);
      expect(await rule.read(d.person)).toEqual(stood);
      await ask(d.person);
      expect(await rule.read(d.person)).not.toEqual(stood);
    },
  );

  it('coolDown.hold: a key that asks for less leaves the longer one', async () => {
    const until = '2026-12-24T20:00:00.000Z';
    await d.person.pause.hold({ owner, until });
    expect(await d.key.pause.hold({ owner, until: '2026-12-24T15:00:00.000Z' })).toEqual({ until });
  });

  // Catches: a key that says today's limit again, and with it takes away the stricter one that begins tomorrow.
  it('keeps the stricter limit that the person chose for tomorrow', async () => {
    await d.person.loss.set(loss('500'));
    await d.person.loss.setForTomorrow(loss('100'));
    await expect(d.key.loss.set(loss('500'))).rejects.toMatchObject(LOOSER);
    await expect(d.key.loss.setForTomorrow(loss('300'))).rejects.toMatchObject(LOOSER);
    expect((await d.person.loss.get({ owner })).pending?.terms).toEqual({ mode: 'blocking', limit: '100' });
    await d.key.loss.set(loss('80'));
    expect((await d.person.loss.get({ owner })).active).toEqual({ mode: 'blocking', limit: '80' });
  });

  // Catches: measuring against a limit that is over, once the looser one that the person waited for has begun.
  it('measures against the limit that stands by now', async () => {
    await d.person.loss.set(loss('100'));
    await d.person.loss.set(loss('500'));
    await expect(d.key.loss.set(loss('300'))).rejects.toMatchObject(LOOSER);
    d.later(24 * 60 * 60 * 1000);
    await expect(d.key.loss.set(loss('501'))).rejects.toMatchObject(LOOSER);
    expect((await d.key.loss.set(loss('300'))).active).toEqual({ mode: 'blocking', limit: '300' });
  });

  it('lets a key take back a loosening that still waits', async () => {
    await d.person.pause.set(rest(30));
    await d.person.pause.off({ owner });
    expect((await d.person.pause.get({ owner })).pending?.terms).toBeNull();
    await d.key.pause.set(rest(30));
    expect((await d.person.pause.get({ owner })).pending).toBeNull();
  });

  it('switches nothing off for a key, and does for the person', async () => {
    await d.person.loss.set(loss('100'));
    await d.person.limit.set(caps(3, 10));
    await d.person.pause.set(rest(30));
    await d.person.alerts.set(warn('100', '50'));
    const off: readonly Ask[] = [
      (h) => h.loss.off({ owner }),
      (h) => h.limit.off({ owner }),
      (h) => h.pause.off({ owner }),
      (h) => h.alerts.off({ owner, symbol }),
    ];
    for (const ask of off) {
      await expect(ask(d.key)).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'An API key cannot do this. Change this in the app.' });
      await ask(d.person);
    }
  });
});
