import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createTestDatabase, resolveTestDatabaseUrl, type TestDatabase } from '@intafaced/db';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { InMemoryAutoTopUpStore, SqlAutoTopUpStore, type AutoTopUpStore } from './auto-top-up-store.js';

const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const a = parseAmount;
const at = new Date('2026-12-25T00:00:00.000Z');
const WHO = { userId: '11111111-1111-4111-8111-1111111111f7', venueId: 'test-venue-sim', owner: `0x${'1'.repeat(40)}` };
let db: TestDatabase;
beforeAll(async () => {
  const url = resolveTestDatabaseUrl(undefined, 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test');
  const migrations = readdirSync(drizzle)
    .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
    .sort()
    .map((f) => readFileSync(join(drizzle, f), 'utf8'));
  db = await createTestDatabase({ service: 'trade', url, migrations });
});
afterAll(() => db?.drop());

/** Two trades, one of them topped up, off and on again. After each step: the total, and what was used of it. */
async function story(store: AutoTopUpStore): Promise<string[]> {
  const said: string[] = [];
  const say = async () => {
    const one = (await store.permission(WHO.userId, WHO.venueId, WHO.owner))!;
    said.push(`${formatAmount(one.cap)} / ${formatAmount(await store.used(one))}`);
  };
  const save = async (symbol: string, cap: string) => {
    const one = await store.save({ ...WHO, id: randomUUID(), symbol, triggerLevel: a('10'), amountEach: a('0.1'), cap: a(cap), at });
    await store.coverCaps(WHO);
    await say();
    return one;
  };
  const topUp = async (settingId: string, state: 'added' | 'refused' | null) => {
    await store.setArmed(settingId, true, at);
    const { kind } = await store.claim({ settingId, marginAt: a('9'), changeKeyOf: (n) => `margin:${settingId}:auto:${n}`, at });
    const last = (await store.adds(settingId)).at(-1)!;
    if (kind === 'claimed' && state) await store.settle({ settingId, sequence: last.sequence, state, refusal: null, at });
    await store.coverCaps(WHO);
    await say();
  };
  await store.createPermissionOnce({ ...WHO, agentAddress: `0x${'2'.repeat(40)}`, asset: 'USDC', cap: a('0.2'), createdAt: at });
  const btc = await save('BTC-PERP', '0.2');
  await topUp(btc.id, 'added');
  await topUp(btc.id, 'refused');
  await topUp(btc.id, null);
  await topUp(btc.id, 'added');
  const eth = await save('ETH-PERP', '0.300000000000000001');
  await store.turnOff(btc.id, at);
  await save('BTC-PERP', '0.1');
  await store.turnOff(eth.id, at);
  await topUp(btc.id, 'added');
  return said;
}

// Catches: the database counts the total another way than the tests above it do, so a person's top-ups stop early or go past what they agreed to.
it('the total that the caps add up to is the same in the database', async () => {
  const [here, there] = [await story(new InMemoryAutoTopUpStore()), await story(new SqlAutoTopUpStore(db.sql))];
  expect(there).toEqual(here);
  expect(here).toEqual([
    '0.2 / 0',
    '0.2 / 0.1',
    '0.2 / 0.1',
    '0.2 / 0.2',
    '0.2 / 0.2',
    '0.500000000000000001 / 0.2',
    '0.600000000000000001 / 0.2',
    '0.600000000000000001 / 0.3',
  ]);
});
