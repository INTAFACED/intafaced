import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { WaitDraft } from '@intafaced/contracts/alert-wait';
import type { Watch } from '@intafaced/contracts/alert-watch';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, expect, it, describe, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { PostgresAlertStore } from './store.js';
import { PostgresWatchRuleStore } from './watch-rules.js';
import { PostgresAlertWebhookStore } from './webhook.js';

const folder = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const url = process.env.TEST_DATABASE_URL?.trim();
const at = (seconds: number) => new Date(Date.parse('2026-12-13T00:00:00.000Z') + seconds * 1_000);
const USER = 'wait-pg';
const WAIT: WaitDraft = {
  sentence: 'if btc closes the hour below 44k, close half',
  frame: '1h',
  plan: { do: 'close', symbol: 'BTC-PERP', side: 'long', percent: 50 },
  owner: '0x1111111111111111111111111111111111111111',
  held: '0.25',
};

let db: TestDatabase;
beforeAll(async () => {
  if (!url) throw new Error('TEST_DATABASE_URL is required (database name must end with _test)');
  const migrations = readdirSync(folder)
    .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
    .sort()
    .map((name) => readFileSync(join(folder, name), 'utf8'));
  db = await createTestDatabase({ service: 'notify', url, migrations });
});
afterAll(() => db?.drop());

// Catches: the SQL losing the plan, ending an order before its last candle is judged, asking twice, or giving one order to two devices that say yes at
// the same moment.
it('Postgres keeps a waiting order until it is settled once, and gives it to one try', async () => {
  const store = new PostgresAlertStore(db.sql);
  const input = {
    userId: USER,
    marketId: 'BTC-PERP',
    marketKind: 'venue',
    direction: 'below',
    condition: 'less_than',
    targetPrice: '44000',
  } as const;
  const made = await store.create({ ...input, wait: WAIT, expiresAt: at(60) });
  const plain = await store.create({ ...input, expiresAt: at(60) });
  expect(made.wait).toEqual(WAIT);
  expect(plain.wait ?? null).toBeNull();

  await store.judgedTo(made.id, at(30));
  await store.judgedTo(made.id, at(20));
  await store.judgedTo(plain.id, at(30));
  expect((await store.get(USER, made.id))?.checkedAt).toEqual(at(30));
  expect((await store.get(USER, plain.id))?.checkedAt).toBeNull();

  await store.expireDue(at(61));
  expect((await store.get(USER, plain.id))?.status).toBe('expired');
  expect((await store.get(USER, made.id))?.status).toBe('active');
  expect(await store.answerWait(USER, made.id, { answer: 'opened', by: 'early' })).toMatchObject({ row: { wait: WAIT }, changed: false });

  const fired = { price: '43999.5', at: at(50).toISOString(), late: null };
  expect(await store.settleWait(made.id, { status: 'fired', fired, at: at(61), owed: true })).toMatchObject({
    status: 'active',
    fireCount: 0,
    firedAt: at(61),
  });
  expect(await store.settleWait(made.id, { status: 'fired', fired, at: at(64), owed: false })).toMatchObject({
    status: 'fired',
    fireCount: 1,
    firedAt: at(61),
    wait: { ...WAIT, fired },
  });
  expect(await store.settleWait(made.id, { status: 'expired', unread: null })).toBeNull();
  const tries = ['a', 'b', 'c', 'd'];
  const took = await Promise.all(tries.map((by) => store.answerWait(USER, made.id, { answer: 'opened', by })));
  expect(took.filter((one) => one?.changed)).toHaveLength(1);
  const first = tries[took.findIndex((one) => one?.changed)]!;
  expect((await store.get(USER, made.id))?.wait).toMatchObject({ answer: 'opened', by: first });
  expect((await store.answerWait(USER, made.id, { answer: 'passed', by: null }))?.changed).toBe(false);
  for (const by of tries.filter((one) => one !== first)) expect((await store.giveBackWait(USER, made.id, by))?.wait?.answer).toBe('opened');
  expect((await store.giveBackWait(USER, made.id, first))?.wait).toEqual({ ...WAIT, fired });
  expect((await store.answerWait(USER, made.id, { answer: 'passed', by: null }))?.row.wait?.answer).toBe('passed');
  expect((await store.answerWait(USER, made.id, { answer: 'opened', by: 'late' }))?.changed).toBe(false);
  expect(await store.answerWait('someone-else', made.id, { answer: 'opened', by: 'a' })).toBeNull();
  expect(await store.answerWait(USER, plain.id, { answer: 'opened', by: 'a' })).toBeNull();
});

// Catches: the SQL passing over an order that asks or was stopped when we change exchange, or giving one that ended with the old exchange to a try.
it('Postgres ends every open waiting order of another exchange, and gives out none that ended', async () => {
  const store = new PostgresAlertStore(db.sql);
  const make = (sentence: string) =>
    store.create({
      userId: USER,
      marketId: 'BTC-PERP',
      marketKind: 'venue',
      direction: 'below',
      condition: 'less_than',
      targetPrice: '44000',
      wait: { ...WAIT, sentence, venue: 'before' },
      expiresAt: at(9_000),
    });
  const [waits, stopped, asks, answered] = [await make('waits'), await make('stopped'), await make('asks'), await make('answered')];
  await store.setStopped(USER, stopped.id, true, at(100));
  const fired = { price: '43999.5', at: at(100).toISOString(), late: null };
  for (const { id } of [asks, answered]) await store.settleWait(id, { status: 'fired', fired, at: at(100), owed: false });
  await store.answerWait(USER, answered.id, { answer: 'opened', by: 'a' });

  const open = await store.openWaits(at(200));
  expect(open.map((one) => [one.wait.sentence, one.wait.venue]).sort()).toEqual([
    ['asks', 'before'],
    ['stopped', 'before'],
    ['waits', 'before'],
  ]);
  for (const { id } of [waits, stopped, asks])
    expect(await store.settleWait(id, { status: 'moved', at: at(200) })).toMatchObject({
      status: 'expired',
      wait: { moved: at(200).toISOString() },
    });
  expect(await store.settleWait(answered.id, { status: 'moved', at: at(200) })).toBeNull();
  expect(await store.openWaits(at(200))).toEqual([]);
  expect((await store.answerWait(USER, asks.id, { answer: 'opened', by: 'b' }))?.changed).toBe(false);
});

// Catches: a process that remembers "no alerts" and so leaves an alert, or its message, waiting that another process has just written.
describe('an alert another process wrote is seen at the next look, on Postgres', () => {
  const USER = 'other-process';
  const NOW = new Date();
  const later = (ms: number) => new Date(NOW.getTime() + ms);
  const alert = {
    userId: USER,
    marketId: 'BTC-PERP',
    marketKind: 'venue',
    direction: 'below',
    condition: 'less_than',
    targetPrice: '44000',
  } as const;

  let otherAlerts: PostgresAlertStore;
  beforeAll(async () => {
    await db.sql`TRUNCATE notify.price_alerts, notify.watchlist_alerts, notify.alert_webhook_deliveries CASCADE`;
    vi.resetModules(); // a second copy of the module, with a memory of its own, as another process has
    otherAlerts = new (await import('./store.js')).PostgresAlertStore(db.sql);
  });

  it('a price alert', async () => {
    const store = new PostgresAlertStore(db.sql);
    expect(await store.activeMarkets('venue')).toEqual([]);
    await otherAlerts.create(alert);
    expect(await store.activeMarkets('venue')).toEqual(['BTC-PERP']);
  });

  it('an alert that runs out', async () => {
    const store = new PostgresAlertStore(db.sql);
    expect(await store.expireDue(NOW)).toBe(0);
    await otherAlerts.create({ ...alert, expiresAt: later(-1_000) });
    expect(await store.expireDue(NOW)).toBe(1);
  });

  it('an order that waits for a price', async () => {
    const store = new PostgresAlertStore(db.sql);
    expect(await store.openWaits(NOW)).toEqual([]);
    const plan = { do: 'close', symbol: 'BTC-PERP', side: 'long', percent: 50 } as const;
    const wait = { sentence: 'below 44k, close half', frame: '1h', plan, owner: `0x${'1'.repeat(40)}`, held: '0.25' } as const;
    await otherAlerts.create({ ...alert, wait, expiresAt: later(60_000) });
    expect(await store.openWaits(NOW)).toHaveLength(1);
  });

  it('a watched list', async () => {
    const store = new PostgresWatchRuleStore(db.sql);
    expect(await store.active()).toEqual([]);
    const rule = {
      userId: USER,
      listId: randomUUID(),
      listName: 'Mine',
      direction: 'below',
      targetPrice: '1',
      markets: ['BTC-PERP'],
    } as const;
    await new PostgresWatchRuleStore(db.sql).create({ ...rule, condition: 'less_than' }, [], 10, NOW);
    expect(await store.active()).toHaveLength(1);
  });

  it('a message to somebody’s own address', async () => {
    const store = new PostgresAlertWebhookStore(db.sql);
    expect(await store.claimDue(NOW, 10, later(1_000))).toEqual([]);
    const sent = { alertId: randomUUID(), seq: 1, userId: USER, url: 'https://example.com/hook', body: {}, at: NOW };
    await new PostgresAlertWebhookStore(db.sql).enqueue(sent);
    expect(await store.claimDue(NOW, 10, later(1_000))).toHaveLength(1);
  });
});

// Catches: the SQL losing a condition, a price look taking an alert on a study for a price, or a kind and a condition that don't belong together.
it('Postgres keeps an alert on a study, apart from the prices, and judges it on from where it was', async () => {
  const store = new PostgresAlertStore(db.sql);
  const watch: Watch = {
    what: { is: 'study', id: 'rsi', set: [14], line: 0 },
    way: 'below',
    than: { is: 'level', value: '30' },
    frame: '1h',
    on: 'close',
  };
  const input = {
    userId: 'watch-pg',
    marketId: 'WATCH-PERP',
    marketKind: 'venue',
    direction: 'below',
    condition: 'crossing_down',
  } as const;
  const made = await store.create({ ...input, kind: 'watch', targetPrice: '3000', watch });
  expect(made.watch).toEqual(watch);
  expect((await store.activeWatches()).filter((one) => one.userId === 'watch-pg')).toEqual([made]);
  expect(await store.activeMarkets('venue')).not.toContain('WATCH-PERP');
  expect(await store.listActiveByMarket('WATCH-PERP', 'venue')).toEqual([]);
  await store.judgedTo(made.id, at(30));
  await store.judgedTo(made.id, at(20));
  expect((await store.get('watch-pg', made.id))?.checkedAt).toEqual(at(30));
  await expect(db.sql`UPDATE notify.price_alerts SET watch = NULL WHERE id = ${made.id}`).rejects.toThrow('price_alerts_kind_ck');
  await store.markFired('watch-pg', made.id, at(40));
  expect((await store.activeWatches()).filter((one) => one.userId === 'watch-pg')).toEqual([]);
});
