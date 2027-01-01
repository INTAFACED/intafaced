import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Hex } from 'viem';
import { applyMigrations, assertTestDatabase, postgresAvailable } from '@intafaced/db';
import { createDb } from '@intafaced/db/drizzle';
import { postgresSendNotes, type OneSend } from './sends.js';
import { memorySendNotes } from './sends.testkit.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced:intafaced@127.0.0.1:5432/intafaced_test';
const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
if (!(await postgresAvailable(URL))) throw new Error('postgres unavailable');
const db = createDb({ url: URL, schema: 'protocol', max: 4 }, {});
const SIGNERS = ['a', 'b'].map((one) => `0x${one.repeat(38)}5E` as const);
const [mine, other] = SIGNERS.map((signer) => ({ chainId: 84_532, signer })) as [
  { chainId: number; signer: Hex },
  { chainId: number; signer: Hex },
];
const cleanup = () => db.sql`DELETE FROM protocol.main_key_sends WHERE signer = ANY (${SIGNERS.map((one) => one.toLowerCase())})`;
beforeAll(async () => {
  await assertTestDatabase(db.sql, 'svc-protocol sends.pg.test');
  await applyMigrations(db.sql, { schema: 'protocol', dir: drizzle, log: () => undefined });
});
beforeEach(async () => void (await cleanup()));
afterAll(async () => {
  await cleanup();
  await db.close();
});

const word = (n: number): Hex => `0x${n.toString(16).padStart(64, '0')}`;
/** `call`: what it does. `at`: its number. */
const one = (id: number, at: number, call: number, urgent = false): OneSend => ({
  hash: word(id),
  nonce: at,
  call: word(call),
  maxFeePerGas: 10n ** 30n + 7n,
  maxPriorityFeePerGas: 1n,
  urgent,
});
const none = () => false;

// The random stories and the stories on a chain go over the list in memory. It has to say the same as the table.
describe.each([
  ['the table', () => postgresSendNotes(db.sql)],
  ['the list of the tests', memorySendNotes],
])('what a main key handed in, by %s', (_, make) => {
  // Catches: the same payment under two numbers, both of which the network can still take.
  it('refuses the same call under another number, lower or higher, until the first is over', async () => {
    const notes = make();
    expect(await notes.note(mine, one(1, 1, 500), none)).toBe('new');
    expect([await notes.note(mine, one(2, 0, 500), none), await notes.note(mine, one(3, 2, 500), none)]).toEqual(['twin', 'twin']);
    // With its own number only one of the two can go in. Another call, another key and another network have nothing to do with it.
    expect(await notes.note(mine, one(4, 1, 500), none)).toBe('new');
    expect(await notes.note(mine, one(5, 0, 7), none)).toBe('new');
    expect(await notes.note(other, one(2, 0, 500), none)).toBe('new');
    expect(await notes.note({ ...mine, chainId: 1 }, one(2, 0, 500), none)).toBe('new');
    expect((await notes.from(mine, 0)).map(({ hash }) => Number(hash))).toEqual([1, 4, 5]);
    expect((await notes.from(mine, 1)).map(({ hash }) => Number(hash))).toEqual([1, 4]);
    expect(await notes.note(mine, one(6, 2, 500), ({ nonce }) => nonce === 1)).toBe('new');
  });
  it('takes the same one again, and none again that a stop took the place of', async () => {
    const notes = make();
    await notes.note(mine, one(1, 0, 500), none);
    expect(await notes.note(mine, one(1, 0, 500), none)).toBe('again');
    expect(await notes.note(mine, one(2, 0, 9, true), none)).toBe('new');
    expect(await notes.note(mine, one(1, 0, 500), none)).toBe('gave way');
    expect(await notes.note(mine, one(2, 0, 9, true), none)).toBe('again');
    // Pressed once more after the stop, it is a new one with that number.
    expect(await notes.note(mine, one(3, 0, 500), none)).toBe('new');
    // A stop asks nobody, whatever else does the same.
    expect(await notes.note(mine, one(4, 1, 9, true), none)).toBe('new');
  });
  it('keeps the fees whole, marks what paid too little, and forgets what never went', async () => {
    const notes = make();
    await notes.note(mine, one(1, 3, 500), none);
    await notes.tooLow(mine, word(1));
    expect(await notes.from(mine, 3)).toEqual([{ ...one(1, 3, 500), tooLow: true }]);
    await notes.forget(other, word(1));
    expect(await notes.from(mine, 0)).toHaveLength(1);
    await notes.forget(mine, word(1));
    expect(await notes.from(mine, 0)).toEqual([]);
  });
  // Catches: a payment that one of two devices handed in, forgotten because the other one was turned away, and then paid once more under the next number.
  it('forgets none that came more than once', async () => {
    const notes = make();
    await notes.note(mine, one(1, 0, 500), none);
    await notes.note(mine, one(1, 0, 500), none);
    await notes.forget(mine, word(1));
    expect(await notes.from(mine, 0)).toHaveLength(1);
    expect(await notes.note(mine, one(2, 1, 500), none)).toBe('twin');
  });
  // Catches: one that a freeze turned away on both devices, let out later as if it had been judged, beside one like it whose block was taken back since.
  it('forgets one of which every try was turned away, and judges it anew', async () => {
    const notes = make();
    await notes.note(mine, one(1, 0, 500), none);
    await Promise.all([notes.note(mine, one(2, 1, 500), () => true), notes.note(mine, one(2, 1, 500), () => true)]);
    await Promise.all([notes.forget(mine, word(2)), notes.forget(mine, word(2))]);
    expect(await notes.from(mine, 1)).toEqual([]);
    expect(await notes.note(mine, one(2, 1, 500), none)).toBe('twin');
  });
});

// Catches: two devices at the same moment, each of which is told that nothing like it is out.
it('lets one of two through that come at the same moment', async () => {
  const [a, b] = [postgresSendNotes(db.sql), postgresSendNotes(db.sql)];
  for (let n = 0; n < 10; n += 1) {
    await cleanup();
    const said = await Promise.all([a.note(mine, one(1, 0, 500), none), b.note(mine, one(2, 1, 500), none)]);
    expect(said.toSorted()).toEqual(['new', 'twin']);
  }
});
