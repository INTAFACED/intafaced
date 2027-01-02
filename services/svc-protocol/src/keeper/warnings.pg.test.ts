import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getAddress, type Address } from 'viem';
import { applyMigrations, assertTestDatabase, postgresAvailable } from '@intafaced/db';
import { createDb } from '@intafaced/db/drizzle';
import { postgresFollowStore } from './warnings.pg.js';
import { postgresOwnAccounts } from './own-account.js';
import { postgresVouchStore } from './vouch.pg.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced:intafaced@127.0.0.1:5432/intafaced_test';
const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
if (!(await postgresAvailable(URL))) throw new Error('postgres unavailable');
const db = createDb({ url: URL, schema: 'protocol', max: 2 }, {});
const ALICE = '77777777-7777-4777-8777-7777777770a1';
const BOB = '77777777-7777-4777-8777-7777777770b2';
const CHAIN = 84_532;
const at = (n: number): Address => getAddress(`0x${n.toString(16).padStart(40, 'a')}`);

describe('who follows which protected account (Postgres)', () => {
  const store = postgresFollowStore(db.sql);
  const cleanup = async () => {
    await db.sql`DELETE FROM protocol.followed_accounts WHERE user_id IN (${ALICE}, ${BOB})`;
  };
  beforeAll(async () => {
    await assertTestDatabase(db.sql, 'svc-protocol warnings.pg.test');
    await applyMigrations(db.sql, { schema: 'protocol', dir: drizzle, log: () => undefined });
    await cleanup();
  });
  afterAll(async () => {
    await cleanup();
    await db.sql`DELETE FROM protocol.recovery_signatures WHERE account = ${at(77)}`;
    await db.close();
  });

  // Catches: an account that counts as somebody's own at once, or still does after they took it off their list, or without ever having been on it.
  it('knows by which key an account is their own a day after it was noted, for as long as it is on their list', async () => {
    const own = postgresOwnAccounts(db.sql);
    const [key, place] = [at(11).toLowerCase(), { userId: ALICE, chainId: CHAIN, account: at(1) }];
    const add = (n: number) => store.add({ userId: ALICE, chainId: CHAIN, account: at(n), seenBlock: 1n, sinceBlock: 1n, key: at(11) }, 1);
    const age = (hours: number) => db.sql`
      UPDATE protocol.followed_accounts SET own_since = now() - make_interval(hours => ${hours}) WHERE user_id = ${ALICE} AND own_key IS NOT NULL`;
    const noted = async () => (await store.of(ALICE)).find((one) => one.account === at(1))?.own;
    await own.note(place, at(11));
    expect([await add(1), await add(2)]).toEqual([true, false]);
    // Followed for a month and noted today is noted today.
    await db.sql`UPDATE protocol.followed_accounts SET created_at = now() - interval '30 days' WHERE user_id = ${ALICE}`;
    expect([await noted(), await own.keyOf(place)]).toEqual([null, null]);
    await own.note(place, at(11));
    // The list was full, so the other one is nowhere.
    await own.note({ ...place, account: at(2) }, at(11));
    expect([await noted(), await own.keyOf(place)]).toEqual([at(11), null]);
    expect((await store.on(CHAIN)).find((one) => one.userId === ALICE)?.own).toBe(at(11));
    await age(23);
    expect(await own.keyOf(place)).toBeNull();
    await age(24);
    // Noted again it stays as old as it was. The address is asked for in small letters.
    await own.note(place, at(11));
    expect(await own.keyOf({ ...place, account: at(1).toLowerCase() })).toBe(key);
    for (const other of [{ account: at(2) }, { userId: BOB }, { chainId: CHAIN + 1 }])
      expect(await own.keyOf({ ...place, ...other })).toBeNull();
    // Another key begins anew, and so does whatever comes back onto the list.
    await own.note(place, at(12));
    expect([await noted(), await own.keyOf(place)]).toEqual([at(12), null]);
    // Forgotten while another key owned it, it begins anew too, and nobody else's is touched.
    await age(24);
    await own.forget({ ...place, userId: BOB }, at(12));
    await own.forget(place, at(11));
    expect(await own.keyOf(place)).toBe(at(12).toLowerCase());
    // Only what really ended is counted, or a word that has to be new would go out under an old name.
    const ended = async () => (await store.of(ALICE)).map((one) => one.ownEnded);
    expect(await ended()).toEqual([0]);
    await own.forget(place, at(12));
    await own.forget(place, at(12));
    expect([await noted(), await own.keyOf(place), await ended()]).toEqual([null, null, [1]]);
    await own.note(place, at(12));
    expect((await store.on(CHAIN)).find((one) => one.userId === ALICE)).toMatchObject({ own: at(12), ownWas: at(12), ownEnded: 1 });
    expect(await own.keyOf(place)).toBeNull();
    await age(24);
    await store.remove(place);
    expect(await own.keyOf(place)).toBeNull();
    await add(1);
    expect([await noted(), await own.keyOf(place)]).toEqual([null, null]);
    await cleanup();
  });

  it('keeps one signature of each guardian for one recovery, and stops one guardian at the most', async () => {
    const vouches = postgresVouchStore(db.sql);
    const asked = (deadline: number, newOwner = at(5), overrules = false) => ({
      chainId: CHAIN,
      account: at(77),
      newOwner,
      overrules,
      claim: '18446744073709551615',
      deadline,
    });
    const soon = Math.floor(Date.now() / 1000) + 3_600;
    const add = (deadline: number, signature: `0x${string}`) => vouches.add(asked(deadline), { signer: at(6), signature }, 2);
    expect([await add(soon, '0xaa'), await add(soon, '0xbb'), await add(soon + 1, '0xcc'), await add(soon + 2, '0xdd')]).toEqual([
      true,
      true,
      true,
      false,
    ]);
    // Full, and the one that is there can still be signed anew.
    expect(await add(soon, '0xee')).toBe(true);
    expect(await vouches.of(asked(soon))).toEqual([{ signer: at(6), signature: '0xee' }]);
    expect(await vouches.of(asked(soon, at(8)))).toEqual([]);
    // Whoever holds that key finds what they asked again, once for however many signed, and only while it counts.
    await vouches.add(asked(soon), { signer: at(66), signature: '0x01' }, 2);
    const again = { account: at(77), overrules: false };
    expect(await vouches.asking(CHAIN, at(5), soon - 1)).toEqual([soon + 1, soon].map((deadline) => ({ ...again, deadline })));
    expect(await vouches.asking(CHAIN, at(5), soon)).toEqual([{ ...again, deadline: soon + 1 }]);
    expect(await vouches.asking(CHAIN, at(8), 0)).toEqual([]);
    expect(await vouches.asking(1, at(5), 0)).toEqual([]);
    expect(await vouches.of({ ...asked(soon), claim: '1' })).toEqual([]);
    // Whether the main key can stop it is part of what was signed: neither kind is shown as the other, and each has a row of its own.
    expect(await vouches.of(asked(soon, at(5), true))).toEqual([]);
    const both = [false, true].map((overrules) => asked(soon, at(7), overrules));
    for (const [i, one] of both.entries()) expect(await vouches.add(one, { signer: at(9), signature: `0x0${i}` }, 2)).toBe(true);
    expect(await Promise.all(both.map((one) => vouches.of(one)))).toEqual([
      [{ signer: at(9), signature: '0x00' }],
      [{ signer: at(9), signature: '0x01' }],
    ]);
  });

  it('keeps each person’s own list, follows once, and stops at the most', async () => {
    const add = (userId: string, n: number) =>
      store.add({ userId, chainId: CHAIN, account: at(n), seenBlock: 10n, sinceBlock: BigInt(n), key: null }, 2);
    expect([await add(ALICE, 1), await add(ALICE, 1), await add(ALICE, 2), await add(ALICE, 3), await add(BOB, 1)]).toEqual([
      true,
      true,
      true,
      false,
      true,
    ]);
    // Full, and still true for one that is there already.
    expect(await add(ALICE, 2)).toBe(true);
    expect((await store.of(ALICE)).map((row) => row.account)).toEqual([at(1), at(2)]);
    expect((await store.of(BOB)).map((row) => row.account)).toEqual([at(1)]);
    // Whoever came later knows of the account since later: its history is read from the earliest.
    await db.sql`UPDATE protocol.followed_accounts SET since_block = 99 WHERE user_id = ${BOB}`;
    expect([await store.since(CHAIN, at(1)), await store.since(CHAIN, at(9))]).toEqual([1n, null]);
  });

  it('moves on only those who were told, never back, and removes only the one that is named', async () => {
    const alice = await store.of(ALICE);
    await store.told(alice, 9_007_199_254_740_993n);
    await store.told(alice, 50n);
    expect((await store.of(ALICE)).map((row) => row.seenBlock)).toEqual([9_007_199_254_740_993n, 9_007_199_254_740_993n]);
    expect((await store.of(BOB)).map((row) => row.seenBlock)).toEqual([10n]);
    await store.saidSilence(alice[0]!, 'silence:1:50');
    expect((await store.of(ALICE)).map((row) => row.silenceSaid)).toEqual(['silence:1:50', null]);
    expect((await store.on(CHAIN)).filter((row) => row.userId === ALICE || row.userId === BOB)).toHaveLength(3);
    await store.remove(alice[0]!);
    expect((await store.of(ALICE)).map((row) => row.account)).toEqual([at(2)]);
    expect(await store.of(BOB)).toHaveLength(1);
  });

  // Catches: the old key forgotten when a new one is shown, so that whoever lost it hears nothing once the claim for the new one is stopped.
  it('keeps the newest five keys a person showed, each once', async () => {
    const add = (key: Address | null) => store.add({ userId: BOB, chainId: CHAIN, account: at(5), seenBlock: 10n, sinceBlock: 1n, key }, 9);
    const keys = async () => (await store.of(BOB)).find((one) => one.account === at(5))?.keys;
    await add(null);
    expect(await keys()).toEqual([]);
    for (const n of [31, 32, 31, 33]) await add(at(n));
    await add(null);
    expect(await keys()).toEqual([at(32), at(31), at(33)]);
    for (const n of [34, 35, 36]) await add(at(n));
    expect(await keys()).toEqual([at(31), at(33), at(34), at(35), at(36)]);
  });

  // Catches: a key of somebody else's that comes to stand with the person's real account, with no way to be rid of it. Which of them names it is for the
  // chain to say, so nothing is handed on here.
  it('hands nothing on that was shown for an account that goes, and adds a key to one that is on the list without a room for more', async () => {
    const add = (userId: string, n: number, key: Address | null, chainId = CHAIN) =>
      store.add({ userId, chainId, account: at(n), seenBlock: 10n, sinceBlock: 1n, key }, 20);
    for (const n of [41, 42]) await add(ALICE, 6, at(n));
    for (const n of [51, 42, 52, 53]) await add(ALICE, 7, at(n));
    await add(ALICE, 8, null);
    await add(ALICE, 7, null, 1);
    await add(BOB, 6, null);
    const [gone] = (await store.of(ALICE)).filter((one) => one.account === at(6));
    await store.remove(gone!);
    const keys = async (who: string, n: number, chainId = CHAIN) =>
      (await store.of(who)).find((one) => one.account === at(n) && one.chainId === chainId)?.keys;
    expect(await keys(ALICE, 6)).toBeUndefined();
    expect(await keys(ALICE, 7)).toEqual([at(51), at(42), at(52), at(53)]);
    expect(await keys(ALICE, 8)).toEqual([]);
    expect([await keys(ALICE, 7, 1), await keys(BOB, 6)]).toEqual([[], []]);
    const only = (n: number) =>
      store.add({ userId: ALICE, chainId: CHAIN, account: at(n), seenBlock: 10n, sinceBlock: 1n, key: at(41) }, 0);
    expect([await only(8), await only(6)]).toEqual([true, false]);
    expect([await keys(ALICE, 8), await keys(ALICE, 6)]).toEqual([[at(41)], undefined]);
  });
});
