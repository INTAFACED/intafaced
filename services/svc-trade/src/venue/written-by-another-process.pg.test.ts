import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, resolveTestDatabaseUrl, type TestDatabase } from '@intafaced/db';
import { parseAmount, ZERO } from '@intafaced/ledger-client/money';
import { SqlRecurringStore } from '../recurring/store.js';
import { SqlAutoTopUpStore } from './auto-top-up-store.js';
import { SqlCoolDownStore } from './cool-down-store.js';
import { SqlDailyLossLimitStore } from './daily-loss-limit-store.js';
import { SqlEntryExitStore } from './entry-exit-store.js';
import { SqlPlanStore } from './own-agent-plan-store.js';
import { SqlProfitLockStore } from './profit-lock-store.js';
import { SqlEngineProtectionStore } from './protection-store.js';
import { SqlRiskAlertStore } from './risk-alerts-store.js';
import { SqlSpotConditionalStore } from './spot-conditional-store.js';
import { SqlVenueAlgoStore } from './venue-algo-store.js';

const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const a = parseAmount;
const NOW = new Date();
const later = (ms: number) => new Date(NOW.getTime() + ms);
const VENUE = 'test-venue-sim';
const WHO = { userId: '11111111-1111-4111-8111-1111111111f1', venueId: VENUE, owner: `0x${'1'.repeat(40)}` };
const AGENT = `0x${'2'.repeat(40)}`;
const COLD = `0x${'3'.repeat(40)}`;
const created = { createdAt: NOW, updatedAt: NOW };
const nothingYet = { failure: null, cancelReason: null, firedAt: null, createdAt: NOW };

const twap = {
  ...WHO,
  id: randomUUID(),
  clientKey: 'twap',
  kind: 'twap',
  symbol: 'BTC-USDC',
  side: 'buy',
  totalQty: a('2'),
  durationMs: 60_000,
  sliceIntervalMs: 30_000,
  lotSize: a('1'),
  plan: [a('1'), a('1')],
  nextSlice: 0,
  limitPrice: null,
  triggerPrice: null,
  triggerAbove: null,
  triggeredAt: null,
  agentAddress: AGENT,
  region: 'DE',
  status: 'active',
  failure: null,
  ...created,
} as const;
const exit = {
  ...WHO,
  id: randomUUID(),
  clientKey: 'exit',
  entryKey: 'entry',
  symbol: 'BTC-PERP',
  kind: 'stop_loss',
  side: 'sell',
  triggerPrice: a('90'),
  triggerSource: 'mark',
  region: 'DE',
  status: 'waiting',
  unprotected: ZERO,
  failure: null,
  createdAt: NOW,
} as const;
const lock = { ...WHO, id: randomUUID(), asset: 'USDC', target: a('100'), share: a('50'), coldWallet: COLD, weekFrom: NOW };
const alertSetting = { ...WHO, id: randomUUID(), symbol: 'BTC-PERP', marginLevel: a('10'), ratioLevel: null, at: NOW };
const plan = {
  userId: WHO.userId,
  agentId: randomUUID(),
  planId: randomUUID(),
  rules: { kind: 'dca', base: 'BTC', amount: '10', every: 'daily' },
  region: 'DE',
  status: 'ready',
  state: { n: 0 },
  rev: 0,
  nextAt: null,
  lastCode: null,
  createdAt: NOW,
  startedAt: null,
  stoppedAt: null,
} as const;

/** `look` is what a running process repeats; `write` is what a person's request does in another one. */
type Case = readonly [what: string, look: (sql: Sql) => () => Promise<readonly unknown[]>, write: (sql: Sql) => Promise<unknown>];

const cases: readonly Case[] = [
  [
    'an armed stop',
    (sql) => {
      const store = new SqlEngineProtectionStore(sql);
      return () => store.live();
    },
    (sql) =>
      new SqlEngineProtectionStore(sql).createOnce({
        ...WHO,
        id: randomUUID(),
        clientKey: 'stop',
        symbol: 'BTC-PERP',
        kind: 'stop_market',
        side: 'sell',
        quantity: a('1'),
        triggerSource: 'mark',
        triggerPrice: a('90'),
        trailingDistance: null,
        bestPrice: null,
        agentAddress: AGENT,
        region: 'DE',
        status: 'armed',
        ...nothingYet,
      }),
  ],
  [
    'the stop that waits for its entry',
    (sql) => {
      const store = new SqlEntryExitStore(sql);
      return () => store.waiting();
    },
    (sql) => new SqlEntryExitStore(sql).createOnce(exit),
  ],
  [
    'a stop that could not be set and was not told yet',
    (sql) => {
      const store = new SqlEntryExitStore(sql);
      return () => store.untoldFailures();
    },
    async (sql) => {
      const store = new SqlEntryExitStore(sql);
      const row = await store.createOnce({ ...exit, id: randomUUID(), clientKey: 'exit-failed' });
      await store.end(row.id, NOW, { status: 'failed', failure: 'refused' });
    },
  ],
  [
    'a waiting spot order',
    (sql) => {
      const store = new SqlSpotConditionalStore(sql);
      return () => store.live();
    },
    (sql) =>
      new SqlSpotConditionalStore(sql).createOnce({
        ...WHO,
        id: randomUUID(),
        clientKey: 'spot',
        kind: 'stop_market',
        symbol: 'BTC-USDC',
        side: 'sell',
        quantity: a('1'),
        triggerPrice: a('90'),
        limitPrice: null,
        takeProfitPrice: null,
        entryPrice: null,
        entryTif: null,
        closePrice: null,
        exitQuantity: null,
        expireAt: null,
        agentAddress: AGENT,
        region: 'DE',
        status: 'armed',
        ...nothingYet,
      }),
  ],
  [
    'an order sent in parts',
    (sql) => {
      const store = new SqlVenueAlgoStore(sql);
      return () => store.live();
    },
    (sql) => new SqlVenueAlgoStore(sql).createOnce(twap),
  ],
  [
    'a daily loss limit',
    (sql) => {
      const store = new SqlDailyLossLimitStore(sql);
      return () => store.blocking(VENUE, NOW);
    },
    (sql) =>
      new SqlDailyLossLimitStore(sql).update(WHO, () => ({
        ...WHO,
        asset: 'USDC',
        active: { mode: 'blocking', limit: a('500') },
        pending: null,
        ...created,
      })),
  ],
  [
    'a cool-down',
    (sql) => {
      const store = new SqlCoolDownStore(sql);
      return () => store.holding(VENUE, NOW);
    },
    (sql) => new SqlCoolDownStore(sql).update(WHO, () => ({ ...WHO, active: null, pending: null, heldUntil: later(60_000), ...created })),
  ],
  [
    'a profit lock',
    (sql) => {
      const store = new SqlProfitLockStore(sql);
      return () => store.all();
    },
    (sql) => new SqlProfitLockStore(sql).save({ ...lock, at: NOW }),
  ],
  [
    'a profit lock offer that was not told yet',
    (sql) => {
      const store = new SqlProfitLockStore(sql);
      return () => store.unpublished(10);
    },
    (sql) =>
      new SqlProfitLockStore(sql).claimOffer({
        offerKey: 'offer',
        lockId: lock.id,
        userId: WHO.userId,
        weekFrom: NOW,
        asset: 'USDC',
        profit: a('200'),
        target: a('100'),
        share: a('50'),
        amount: a('50'),
        coldWallet: COLD,
        withdrawalKey: 'withdrawal',
        createdAt: NOW,
      }),
  ],
  [
    'an automatic margin top-up',
    (sql) => {
      const store = new SqlAutoTopUpStore(sql);
      return () => store.enabled();
    },
    (sql) =>
      new SqlAutoTopUpStore(sql).save({
        ...WHO,
        id: randomUUID(),
        symbol: 'BTC-PERP',
        triggerLevel: a('10'),
        amountEach: a('5'),
        cap: a('20'),
        at: NOW,
      }),
  ],
  [
    'a risk alert somebody asked for',
    (sql) => {
      const store = new SqlRiskAlertStore(sql);
      return () => store.enabled();
    },
    (sql) => new SqlRiskAlertStore(sql).save(alertSetting),
  ],
  [
    'a risk alert that was not told yet',
    (sql) => {
      const store = new SqlRiskAlertStore(sql);
      return () => store.unpublished(10);
    },
    (sql) =>
      new SqlRiskAlertStore(sql).claim({
        settingId: alertSetting.id,
        kind: 'margin',
        asset: 'USDC',
        level: a('10'),
        marginWithResult: a('9'),
        maintenance: null,
        marginRatio: null,
        asked: null,
        alertKeyOf: (n) => `alert:${n}`,
        at: NOW,
      }),
  ],
  [
    'a recurring buy',
    (sql) => {
      const store = new SqlRecurringStore(sql);
      return () => store.live();
    },
    (sql) =>
      new SqlRecurringStore(sql).insertOnce({
        ...WHO,
        ruleId: randomUUID(),
        clientRequestId: 'recurring',
        requestHash: 'hash',
        agentAddress: AGENT,
        region: 'DE',
        quoteAsset: 'USDC',
        basket: [{ symbol: 'BTC-USDC', baseAsset: 'BTC', weightPct: a('100'), lowestPrice: null, highestPrice: null }],
        amount: a('10'),
        frequency: 'daily',
        maxInvestment: null,
        status: 'active',
        statusReason: null,
        nextRunAt: NOW,
        ...created,
      }),
  ],
  [
    "an agent's plan that is due",
    (sql) => {
      const store = new SqlPlanStore(sql);
      return () => store.due(NOW);
    },
    async (sql) => {
      const store = new SqlPlanStore(sql);
      const ready = await store.put(plan);
      if (!ready) throw new Error('the plan was not stored');
      await store.swap(ready, { status: 'running', nextAt: NOW, startedAt: NOW });
    },
  ],
];

// Catches: a process that remembers "nothing there" and so leaves a stop, a limit, an order or an alert unseen that another process has just written.
describe('what another process wrote is seen at the next look, on Postgres', () => {
  let db: TestDatabase;
  let other: Sql;
  beforeAll(async () => {
    const url = resolveTestDatabaseUrl(undefined, 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test');
    db = await createTestDatabase({ service: 'trade', url, migrations });
    other = postgres(db.url, { max: 2, onnotice: () => undefined });
  });
  afterAll(async () => {
    await other?.end({ timeout: 2 });
    await db?.drop();
  });

  it.each(cases)('%s', async (_what, look, write) => {
    const again = look(db.sql);
    expect(await again()).toEqual([]);
    expect(await again()).toEqual([]);
    await write(other);
    expect(await again()).toHaveLength(1);
  });
});
