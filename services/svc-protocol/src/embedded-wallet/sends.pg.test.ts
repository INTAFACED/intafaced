import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { applyMigrations, assertTestDatabase, postgresAvailable } from '@intafaced/db';
import { createDb } from '@intafaced/db/drizzle';
import { pad, type Address, type Hex } from 'viem';
import { MemorySendStore, OPEN_MS, PostgresSendStore, type HandedIn, type Press, type SendStore } from './sends.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced:intafaced@127.0.0.1:5432/intafaced_test';
const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
if (!(await postgresAvailable(URL))) throw new Error('postgres unavailable');
const db = createDb({ url: URL, schema: 'protocol', max: 4 }, {});
const [ALICE, BOB]: [Address, Address] = [`0x${'Aa'.repeat(20)}`, `0x${'Bb'.repeat(20)}`];
const START = new Date('1999-11-01T00:00:00.000Z').getTime();
const [X, Y] = [pad('0x77'), pad('0x78')] as [Hex, Hex];
const CHAIN = 84532;
const at = (ms = 0) => new Date(START + ms);
const press = (over: Partial<Press> = {}): Press => ({ id: randomUUID(), wallet: ALICE, chainId: CHAIN, nonce: 1, call: X, ...over });
const signed = (n: number, over: Partial<HandedIn> = {}): HandedIn => ({
  hash: pad(`0x${n.toString(16)}`),
  nonce: 1,
  call: X,
  to: '0x3333333333333333333333333333333333333333',
  maxFeePerGas: 2n ** 200n + 1n,
  maxPriorityFeePerGas: 0n,
  at: at(n),
  ...over,
});

describe('every press that sends from a made wallet (Postgres, and the same in memory)', () => {
  const cleanup = () => db.sql`DELETE FROM protocol.wallet_sends WHERE wallet IN (${ALICE.toLowerCase()}, ${BOB.toLowerCase()})`;
  beforeAll(async () => {
    await assertTestDatabase(db.sql, 'svc-protocol sends.pg.test');
    await applyMigrations(db.sql, { schema: 'protocol', dir: drizzle, log: () => undefined });
  });
  beforeEach(async () => void (await cleanup()));
  afterAll(async () => {
    await cleanup();
    await db.close();
  });
  const both = (name: string, work: (store: SendStore) => Promise<void>) =>
    it.each([
      ['Postgres', () => new PostgresSendStore(db.sql)],
      ['memory', () => new MemorySendStore()],
    ] as const)(`${name} (%s)`, (_, make) => work(make()));
  const hashes = async (store: SendStore, over: Partial<Press> = {}, from = 0) =>
    (await store.handedIn(press(over), from)).map(({ hash }) => hash);

  // Catches: one that goes in after its owner was told that it wasn't sent.
  both('goes in only while it is open', async (store) => {
    const [mine, unknown] = [press(), press()];
    expect(await store.handIn(mine, mine.id, signed(1)), 'nobody pressed').toBe('closed');
    await store.open(mine, at());
    expect(await store.handIn(mine, unknown.id, signed(1))).toBe('closed');
    expect(await store.close(mine)).toEqual({ isOut: false });
    expect(await store.handIn(mine, mine.id, signed(1))).toBe('closed');
    expect(await hashes(store)).toEqual([]);

    const again = press();
    await store.open(again, at());
    expect(await store.handIn(again, again.id, signed(1))).toBe('handed in');
    expect(await store.close(again)).toEqual({ isOut: true });
    expect(await store.close(press()), 'the same payment, pressed elsewhere').toEqual({ isOut: true });
    expect(await store.close(press({ call: Y }))).toEqual({ isOut: false });
    expect(await store.close({ ...press(), call: null })).toEqual({ isOut: true });
    expect(await hashes(store)).toEqual([signed(1).hash]);
  });

  // Catches: another transaction than the one that was pressed, or one of another wallet or network.
  both('takes nothing but what was pressed', async (store) => {
    const mine = press();
    await store.open(mine, at());
    for (const other of [signed(1, { nonce: 2 }), signed(1, { call: Y })]) expect(await store.handIn(mine, mine.id, other)).toBe('closed');
    expect(await store.handIn({ wallet: BOB, chainId: CHAIN }, mine.id, signed(1))).toBe('closed');
    expect(await store.handIn({ wallet: ALICE, chainId: 11155111 }, mine.id, signed(1))).toBe('closed');
    expect(await store.close(press({ wallet: BOB }))).toEqual({ isOut: false });
    expect(await store.handIn(mine, mine.id, signed(1))).toBe('handed in');
    expect([await hashes(store, { wallet: BOB }), await hashes(store, { chainId: 11155111 })]).toEqual([[], []]);
    // It is spent now: a second one needs a press of its own.
    expect(await store.handIn(mine, mine.id, signed(2))).toBe('closed');
  });

  // Catches: two devices with one number, each of which could still send.
  both('of each number the last press is the only open one', async (store) => {
    const [first, second, next] = [press(), press({ call: Y }), press({ nonce: 2 })];
    await store.open(first, at());
    await store.open(next, at());
    await store.open(second, at());
    expect(await store.handIn(first, first.id, signed(1))).toBe('closed');
    expect(await store.handIn(second, second.id, signed(1, { call: Y }))).toBe('handed in');
    expect(await store.handIn(next, next.id, signed(2, { nonce: 2 }))).toBe('handed in');
    // What was handed in is never closed by a later press, and opening it again changes nothing.
    await store.open(press(), at());
    await store.open(second, at());
    expect(await hashes(store)).toEqual([signed(2).hash, signed(1).hash]);
  });

  both('a press that is too old doesn’t go in', async (store) => {
    const [late, just] = [press(), press({ nonce: 2 })];
    await store.open(late, at());
    await store.open(just, at(1));
    expect(await store.handIn(late, late.id, signed(1, { at: at(OPEN_MS) }))).toBe('closed');
    expect(await store.handIn(just, just.id, signed(2, { nonce: 2, at: at(OPEN_MS) }))).toBe('handed in');
  });

  // Catches: "it isn't out" from the first of two tries of the same one, while the second one got there.
  both('one that the node turned down is closed, unless it went in twice', async (store) => {
    for (const tries of [1, 2]) {
      const mine = press({ nonce: tries });
      const one = signed(tries, { nonce: tries });
      await store.open(mine, at());
      for (let n = 0; n < tries; n += 1) expect(await store.handIn(mine, n ? randomUUID() : mine.id, one)).toBe('handed in');
      await store.neverWent(mine, one.hash);
      expect(await store.close(mine)).toEqual({ isOut: tries === 2 });
      expect(await store.handIn(mine, mine.id, one)).toBe(tries === 2 ? 'handed in' : 'closed');
    }
  });

  // Catches: a list that ends early, so that an older one of the same number isn't in it, and amounts that lose their last figures.
  both('tells everything from a number on, newest first and exact', async (store) => {
    for (let n = 1; n <= 60; n += 1) {
      const mine = press({ nonce: n % 30 });
      await store.open(mine, at(n));
      await store.handIn(mine, mine.id, signed(n, { nonce: n % 30 }));
    }
    await store.open(press({ nonce: 40 }), at());
    expect(await hashes(store)).toEqual(Array.from({ length: 60 }, (_, n) => signed(60 - n).hash));
    expect(await store.handedIn(press(), 29)).toEqual([signed(59, { nonce: 29 }), signed(29, { nonce: 29 })]);
  });

  // Catches: both at the same moment, each without seeing the other.
  it('of handing in and closing at once exactly one wins', async () => {
    const store = new PostgresSendStore(db.sql);
    const wins = new Set<string>();
    for (let n = 1; n <= 40; n += 1) {
      const mine = press({ nonce: n });
      await store.open(mine, at());
      const one = signed(n, { nonce: n });
      const [is, said] =
        n % 2
          ? await Promise.all([store.handIn(mine, mine.id, one), store.close(mine)])
          : await Promise.all([store.close(mine), store.handIn(mine, mine.id, one)]).then(([closed, handed]) => [handed, closed] as const);
      expect(said).toEqual({ isOut: is === 'handed in' });
      wins.add(is);
    }
    expect(wins.size, 'both happened').toBe(2);
  });

  // Catches: a press that fails because another device pressed in the same moment.
  it('of many presses at once each is answered, and one stays open', async () => {
    const store = new PostgresSendStore(db.sql);
    for (let nonce = 1; nonce <= 10; nonce += 1) {
      const all = Array.from({ length: 4 }, () => press({ nonce }));
      await Promise.all(all.map((one) => store.open(one, at())));
      const went = [];
      for (const [n, one] of all.entries()) went.push(await store.handIn(one, one.id, signed(nonce * 10 + n, { nonce })));
      expect(went.filter((is) => is === 'handed in')).toHaveLength(1);
    }
  });
});
