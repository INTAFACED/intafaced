import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client/money';
import { createTradeDatabase } from '../trade-database.testkit.js';
import { SqlRiskAlertStore, type RiskAlertSetting } from './risk-alerts-store.js';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTradeDatabase();
}, 120_000);
afterAll(async () => db?.drop(), 30_000);

// Catches: a warning about a trade in danger that a refused change has already rewritten in the database.
it('leaves a standing warning as it was when its change is refused', async () => {
  const store = new SqlRiskAlertStore(db.sql);
  const at = new Date('2026-12-24T14:00:00Z');
  const position = { userId: randomUUID(), venueId: 'venue:test', owner: '0x1111111111111111111111111111111111111111', symbol: 'BTC-PERP' };
  const save = (level: string, allow: (had: RiskAlertSetting | null) => void) =>
    store.save({ id: randomUUID(), ...position, marginLevel: parseAmount(level), ratioLevel: null, at }, allow);
  const seen: (RiskAlertSetting | null)[] = [];
  const first = await save('100', (had) => void seen.push(had));
  await expect(
    save('10', (had) => {
      seen.push(had);
      throw new Error('refused');
    }),
  ).rejects.toThrow('refused');
  expect(seen).toEqual([null, first]);
  expect(await store.setting(position)).toEqual(first);
});
