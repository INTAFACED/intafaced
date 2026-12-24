import { readdirSync, readFileSync } from 'node:fs';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInstrumentStepUp } from './instrument-step-up.js';
import { createReleaseStepUp } from './release-step-up.js';
import { createTakeStepUp } from './take-step-up.js';

const ID = '11111111-1111-4111-8111-111111111111';
const SIGNED_IN = { userId: ID, sessionId: '55555555-5555-4555-8555-555555555555', viaApiKey: false };
const API_KEY = { ...SIGNED_IN, viaApiKey: true };
const TAKE = { tradeId: ID, offerId: ID, amount: '10', method: 'bank' };

const drizzle = new URL('../drizzle/', import.meta.url);
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(new URL(f, drizzle), 'utf8'));

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase({ service: 'p2p', url: process.env.TEST_DATABASE_URL, migrations });
}, 120_000);
afterAll(async () => db?.drop());

function doors(skip: boolean) {
  const deps = {
    sql: db.sql,
    approvals: { consume: () => Promise.reject(new Error('identity was asked')) },
    skip,
  };
  const [take, release, instrument] = [createTakeStepUp(deps), createReleaseStepUp(deps), createInstrumentStepUp(deps)];
  return {
    windows: [take.window, release.window],
    ask: [
      (caller: typeof SIGNED_IN, id?: string) => take.assertConfirmed(caller, TAKE, id),
      (caller: typeof SIGNED_IN, id?: string) => release.assertConfirmed(caller, ID, id),
      (caller: typeof SIGNED_IN, id?: string) =>
        instrument.assertConfirmed(caller, { instrumentId: ID, change: 'remove', details: undefined, approvalId: id }),
    ],
  };
}

describe('the beta with TEST money asks for no second confirmation (project-state decision PR #5589)', () => {
  it('taking, releasing and a payment-method change pass without one, and the app is told that nothing is left to confirm', async () => {
    const { ask, windows } = doors(true);
    for (const door of ask) await expect(door(SIGNED_IN)).resolves.toBeUndefined();
    for (const window of windows) expect((await window(SIGNED_IN)).confirmedUntil!.getTime()).toBeGreaterThan(Date.now() + 60_000);
  });

  it('a confirmation that was sent is still checked, and an API key still cannot do any of them', async () => {
    for (const door of doors(true).ask) {
      await expect(door(SIGNED_IN, 'made-up')).rejects.toMatchObject({ code: 'p2p.step_up_unverifiable' });
      await expect(door(API_KEY)).rejects.toMatchObject({ code: 'auth.step_up_required' });
    }
  });

  it('anywhere else each of them asks', async () => {
    const { ask, windows } = doors(false);
    for (const door of ask) await expect(door(SIGNED_IN)).rejects.toMatchObject({ code: 'auth.step_up_required' });
    for (const window of windows) expect(await window(SIGNED_IN)).toEqual({ confirmedUntil: null });
  });
});
