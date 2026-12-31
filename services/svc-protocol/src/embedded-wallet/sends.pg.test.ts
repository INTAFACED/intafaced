import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { applyMigrations, assertTestDatabase, postgresAvailable } from '@intafaced/db';
import { createDb } from '@intafaced/db/drizzle';
import { pad, type Address, type Hex } from 'viem';
import { MemorySendStore, OPEN_MS, PostgresSendStore, type Over, type Press, type SendStore, type Signed } from './sends.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced:intafaced@127.0.0.1:5432/intafaced_test';
const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
if (!(await postgresAvailable(URL))) throw new Error('postgres unavailable');
const db = createDb({ url: URL, schema: 'protocol', max: 4 }, {});
const [ALICE, BOB]: [Address, Address] = [`0x${'Aa'.repeat(20)}`, `0x${'Bb'.repeat(20)}`];
const [X, Y] = [pad('0x77'), pad('0x78')] as [Hex, Hex];
const CHAIN = 84532;
const press = (over: Partial<Press> = {}): Press => ({ id: randomUUID(), wallet: ALICE, chainId: CHAIN, nonce: 1, call: X, ...over });
const signed = (n: number, over: Partial<Signed> = {}): Signed => ({
  hash: pad(`0x${n.toString(16)}`),
  nonce: 1,
  call: X,
  to: '0x3333333333333333333333333333333333333333',
  maxFeePerGas: 2n ** 200n + 1n,
  maxPriorityFeePerGas: 0n,
  urgent: false,
  ...over,
});
/** Unless a test says otherwise, what went in before is over. */
const handIn = (store: SendStore, of: Pick<Press, 'wallet' | 'chainId'>, id: string, one: Signed, over: Over = () => true) =>
  store.handIn(of, id, one, over);
const pending: Over = () => false;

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
  /** `later`: so much time goes by. In the database that is the same as everything there being so much older. */
  type Later = (ms: number) => Promise<void>;
  const both = (name: string, work: (store: SendStore, later: Later) => Promise<void>) => {
    it(`${name} (Postgres)`, () =>
      work(new PostgresSendStore(db.sql), async (ms) => {
        const by = db.sql`${ms} * interval '1 millisecond'`;
        await db.sql`UPDATE protocol.wallet_sends SET opened_at = opened_at - ${by}, handed_in_at = handed_in_at - ${by}, closed_at = closed_at - ${by}`;
      }));
    it(`${name} (memory)`, () => {
      let more = 0;
      return work(new MemorySendStore(() => Date.now() + more), async (ms) => void (more += ms));
    });
  };
  const hashes = async (store: SendStore, over: Partial<Press> = {}, from = 0) =>
    (await store.handedIn(press(over), from)).map(({ hash }) => hash);

  // Catches: one that goes in after its owner was told that it wasn't sent.
  both('goes in only while it is open', async (store) => {
    const [mine, unknown] = [press(), press()];
    expect(await handIn(store, mine, mine.id, signed(1)), 'nobody pressed').toBe('closed');
    await store.open(mine);
    expect(await handIn(store, mine, unknown.id, signed(1))).toBe('closed');
    expect(await store.close(mine)).toEqual({ isOut: false });
    expect(await handIn(store, mine, mine.id, signed(1))).toBe('closed');
    expect(await hashes(store)).toEqual([]);

    const again = press();
    await store.open(again);
    expect(await handIn(store, again, again.id, signed(1))).toBe('handed in');
    expect(await store.close(again)).toEqual({ isOut: true });
    expect(await store.close(press()), 'the same payment, pressed elsewhere').toEqual({ isOut: true });
    expect(await store.close(press({ call: Y }))).toEqual({ isOut: false });
    expect(await store.close({ ...press(), call: null })).toEqual({ isOut: true });
    expect(await hashes(store)).toEqual([signed(1).hash]);
  });

  // Catches: a request that comes twice or late and opens what somebody was already told is closed.
  both('what is closed stays closed, whoever asks for it again and whenever', async (store, later) => {
    const [closed, never, turned, pushed] = [press(), press(), press({ nonce: 2 }), press({ nonce: 3 })];
    expect(await store.open(closed)).toBe('open');
    expect(await store.open(closed), 'the same request once more').toBe('open');
    expect(await store.close(press()), 'the same payment, closed from another device').toEqual({ isOut: false });
    expect(await store.close(never), 'it was never seen here').toEqual({ isOut: false });
    await store.open(turned);
    await handIn(store, turned, turned.id, signed(2, { nonce: 2 }));
    await store.neverWent(turned, signed(2).hash);
    await store.open(pushed);
    await store.open(press({ nonce: 3, call: Y }));
    await later(3 * 86_400_000);
    await store.open(press({ nonce: 9 }));
    for (const one of [closed, never, turned, pushed]) {
      expect(await store.open(one)).toBe('closed');
      expect(await handIn(store, one, one.id, signed(1, { nonce: one.nonce }))).toBe('closed');
    }
    expect(await hashes(store)).toEqual([]);
    // Of another wallet the same id is another press.
    expect(await store.open({ ...closed, wallet: BOB })).toBe('open');
  });

  // Catches: a page that couldn't read what somebody pressed, and ends what another tab has open.
  both('who can’t say what it does closes only its own, and hears of everything that can still go in', async (store, later) => {
    const [mine, other] = [press({ call: Y }), press()];
    await store.open(other);
    expect(await store.close({ ...mine, call: null })).toEqual({ isOut: true });
    expect(await store.open(mine)).toBe('closed');
    await later(OPEN_MS);
    expect(await store.close({ ...press(), call: null }), 'too old to go in').toEqual({ isOut: false });
    const again = press();
    await store.open(again);
    expect(await store.close({ ...press(), call: null })).toEqual({ isOut: true });
    expect(await handIn(store, again, again.id, signed(1))).toBe('handed in');
  });

  // Catches: another transaction than the one that was pressed, or one of another wallet or network.
  both('takes nothing but what was pressed', async (store) => {
    const mine = press();
    await store.open(mine);
    for (const other of [signed(1, { nonce: 2 }), signed(1, { call: Y })]) expect(await handIn(store, mine, mine.id, other)).toBe('closed');
    expect(await handIn(store, { wallet: BOB, chainId: CHAIN }, mine.id, signed(1))).toBe('closed');
    expect(await handIn(store, { wallet: ALICE, chainId: 11155111 }, mine.id, signed(1))).toBe('closed');
    expect(await store.close(press({ wallet: BOB }))).toEqual({ isOut: false });
    expect(await handIn(store, mine, mine.id, signed(1))).toBe('handed in');
    expect([await hashes(store, { wallet: BOB }), await hashes(store, { chainId: 11155111 })]).toEqual([[], []]);
    // It is spent now: a second one needs a press of its own.
    expect(await handIn(store, mine, mine.id, signed(2))).toBe('closed');
  });

  // Catches: two devices with one number, each of which could still send.
  both('of each number the last press is the only open one', async (store) => {
    const [first, second, next] = [press(), press({ call: Y }), press({ nonce: 2 })];
    await store.open(first);
    await store.open(next);
    await store.open(second);
    expect(await handIn(store, first, first.id, signed(1))).toBe('closed');
    expect(await handIn(store, second, second.id, signed(1, { call: Y }))).toBe('handed in');
    expect(await handIn(store, next, next.id, signed(2, { nonce: 2 }))).toBe('handed in');
    // What was handed in is never closed by a later press, and opening it again changes nothing.
    await store.open(press());
    await store.open(second);
    expect(await hashes(store)).toEqual([signed(2).hash, signed(1).hash]);
  });

  both('a press that is too old doesn’t go in', async (store, later) => {
    const [late, just] = [press(), press({ nonce: 2 })];
    await store.open(late);
    await later(60_000);
    await store.open(just);
    await later(OPEN_MS - 60_000);
    expect(await handIn(store, late, late.id, signed(1))).toBe('closed');
    expect(await handIn(store, just, just.id, signed(2, { nonce: 2 }))).toBe('handed in');
    await later(5_000);
    const [{ agoMs } = { agoMs: -1 }] = await store.handedIn(just, 0);
    expect(agoMs).toBeGreaterThanOrEqual(5_000);
    expect(agoMs).toBeLessThan(65_000);
  });

  // Catches: "it isn't out" from the first of two tries of the same one, while the second one got there.
  both('one that the node turned down is closed, unless it went in twice', async (store) => {
    for (const tries of [1, 2]) {
      const mine = press({ nonce: tries });
      const one = signed(tries, { nonce: tries });
      await store.open(mine);
      for (let n = 0; n < tries; n += 1) expect(await handIn(store, mine, n ? randomUUID() : mine.id, one)).toBe('handed in');
      await store.neverWent(mine, one.hash);
      expect(await store.close(mine)).toEqual({ isOut: tries === 2 });
      expect(await handIn(store, mine, mine.id, one)).toBe(tries === 2 ? 'handed in' : 'closed');
    }
  });

  // Catches: a list that ends early, so that an older one of the same number isn't in it, and amounts that lose their last figures.
  both('tells everything from a number on, newest first and exact', async (store, later) => {
    for (let n = 1; n <= 60; n += 1) {
      const mine = press({ nonce: n % 30 });
      await store.open(mine);
      await handIn(store, mine, mine.id, signed(n, { nonce: n % 30 }));
      await later(1_000);
    }
    await store.open(press({ nonce: 40 }));
    expect(await hashes(store)).toEqual(Array.from({ length: 60 }, (_, n) => signed(60 - n).hash));
    expect(await store.handedIn(press(), 29)).toEqual(
      [signed(59, { nonce: 29 }), signed(29, { nonce: 29 })].map((one) => ({ ...one, agoMs: expect.any(Number) })),
    );
  });

  // Catches: the same payment once more under another number while the first can still go in.
  both('the same thing goes in under one number until that one is over', async (store) => {
    const presses = [1, 2, 3, 4].map((nonce) => press({ nonce }));
    for (const one of presses) await store.open(one);
    const [first, lower, higher, else_] = presses as [Press, Press, Press, Press];
    expect(await handIn(store, higher, higher.id, signed(3, { nonce: 3 }), pending)).toBe('handed in');
    expect(await handIn(store, lower, lower.id, signed(2, { nonce: 2 }), pending)).toBe('twin');
    expect(await handIn(store, else_, else_.id, signed(4, { nonce: 4 }), pending)).toBe('twin');
    expect(await store.close(lower), 'nothing was written of it').toEqual({ isOut: false });
    expect(await handIn(store, higher, randomUUID(), signed(3, { nonce: 3 }), pending), 'the very same one').toBe('handed in');
    expect(await handIn(store, first, first.id, signed(1), (nonce) => nonce === 3)).toBe('handed in');
  });

  // Catches: a stop that hears "closed" because a payment was opened after it, and a payment that pushes a stop out.
  both('something urgent takes its number, and gives it to nobody for a while', async (store, later) => {
    const [payment, stop, other] = [press(), press({ call: Y }), press()];
    await store.open(payment);
    const urgent = signed(2, { call: Y, urgent: true });
    expect(await handIn(store, stop, stop.id, urgent, pending)).toBe('handed in');
    expect(await handIn(store, payment, payment.id, signed(1), pending)).toBe('gave way');
    expect(await handIn(store, stop, stop.id, signed(3, { call: Y, urgent: true, nonce: 7 }), pending), 'its press is spent').toBe(
      'closed',
    );
    expect(await handIn(store, stop, randomUUID(), signed(3, { call: Y, urgent: true, nonce: 7 }), pending)).toBe('handed in');
    expect((await store.handedIn(stop, 0)).map((one) => one.urgent)).toEqual([true, true]);
    await later(6 * 60_000);
    await store.open(other);
    expect(await handIn(store, other, other.id, signed(4), pending)).toBe('handed in');
    expect(await handIn(store, stop, randomUUID(), urgent, pending)).toBe('handed in');
  });
  both('what went in before something urgent doesn’t come again in its place', async (store, later) => {
    const payment = press();
    await store.open(payment);
    expect(await handIn(store, payment, payment.id, signed(1), pending)).toBe('handed in');
    await later(1_000);
    expect(await handIn(store, payment, randomUUID(), signed(2, { call: Y, urgent: true }), pending)).toBe('handed in');
    await later(3_600_000);
    expect(await handIn(store, payment, payment.id, signed(1), pending)).toBe('gave way');
  });

  it('of two devices that hand in the same thing at once under two numbers, one does', async () => {
    const store = new PostgresSendStore(db.sql);
    for (let n = 1; n <= 20; n += 1) {
      const call = pad(`0x${(1000 + n).toString(16)}`);
      const two = [press({ nonce: 2 * n, call }), press({ nonce: 2 * n + 1, call })];
      for (const one of two) await store.open(one);
      const said = await Promise.all(
        two.map((one, i) => handIn(store, one, one.id, signed(2 * n + i, { nonce: one.nonce, call }), pending)),
      );
      expect(said.sort()).toEqual(['handed in', 'twin']);
    }
  });

  // Catches: both at the same moment, each without seeing the other.
  it('of handing in and closing at once exactly one wins', async () => {
    const store = new PostgresSendStore(db.sql);
    const wins = new Set<string>();
    for (let n = 1; n <= 40; n += 1) {
      const mine = press({ nonce: n });
      await store.open(mine);
      const one = signed(n, { nonce: n });
      const [is, said] =
        n % 2
          ? await Promise.all([handIn(store, mine, mine.id, one), store.close(mine)])
          : await Promise.all([store.close(mine), handIn(store, mine, mine.id, one)]).then(([closed, handed]) => [handed, closed] as const);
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
      await Promise.all(all.map((one) => store.open(one)));
      const went = [];
      for (const [n, one] of all.entries()) went.push(await handIn(store, one, one.id, signed(nonce * 10 + n, { nonce })));
      expect(went.filter((is) => is === 'handed in')).toHaveLength(1);
    }
  });
});
