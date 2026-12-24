import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, resolveTestDatabaseUrl, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PostgresAlertStore } from './store.js';
import { PostgresWatchRuleStore } from './watch-rules.js';
import { PostgresAlertWebhookStore } from './webhook.js';

const folder = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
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

// Catches: a process that remembers "no alerts" and so leaves an alert, or its message, waiting that another process has just written.
describe('an alert another process wrote is seen at the next look, on Postgres', () => {
  let db: TestDatabase;
  let otherAlerts: PostgresAlertStore;
  beforeAll(async () => {
    const url = resolveTestDatabaseUrl(undefined, 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test');
    const migrations = readdirSync(folder)
      .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
      .sort()
      .map((name) => readFileSync(join(folder, name), 'utf8'));
    db = await createTestDatabase({ service: 'notify', url, migrations });
    vi.resetModules(); // a second copy of the module, with a memory of its own, as another process has
    otherAlerts = new (await import('./store.js')).PostgresAlertStore(db.sql);
  });
  afterAll(() => db?.drop());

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
