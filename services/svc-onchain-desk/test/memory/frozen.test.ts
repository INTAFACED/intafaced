import { FreezeUnanswered, patiently } from '@intafaced/feature-kit';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import type { Address, Hex } from 'viem';
import { actingOf, endActing } from '../../src/domain/acting.js';
import { begin } from '../../src/domain/begun.js';
import { readOrder } from '../../src/domain/orders.js';
import type { Sql } from '../../src/store/db.js';
import { answer, eth, MemoryDesk, migrated, PERSON, USDC, usdc, WETH } from './desk.js';
import { MemoryChain } from './memory-chain.js';

/** Somebody pressed "Freeze everything": nothing of theirs goes out any more that could spend, and everything can still be ended. */
const WALLET = PERSON.address.toLowerCase() as Address;
const OWNER = '11111111-1111-4111-8111-111111111111';
const [HOUR, DAY] = [3_600, 86_400];
let sql: Sql;
let chain: MemoryChain;
let desk: MemoryDesk;
beforeAll(async () => {
  sql = await migrated(inject('postgres'));
});
afterAll(() => sql?.end());
beforeEach(async () => {
  chain = new MemoryChain(BigInt(Math.floor(Date.now() / 1000)));
  desk = new MemoryDesk(chain, sql);
  chain.people.add(WALLET);
  chain.give(USDC, WALLET, usdc(1_000));
  chain.give(WETH, WALLET, eth(5));
  desk.setPrice(2_000);
  chain.mine(3);
  await desk.empty();
  await sql`TRUNCATE wallet_owners`;
  await sql`INSERT INTO wallet_owners (wallet, person, signed_at) VALUES (${WALLET}, ${OWNER}, 1)`;
  await desk.settle();
});

const buys = (seconds = HOUR) => desk.sign({ sell: USDC, buy: WETH, amount: '100', atLeast: '0.049', seconds });
const repeat = { wallet: WALLET, sellPerPart: '100', parts: 3, everySeconds: DAY, openForSeconds: HOUR };
const repeats = () => desk.repeat({ ...repeat, toleranceBps: 100, firstAt: null, leastPerPart: null });
const stops = () => desk.stop({ wallet: WALLET, sellAmount: '1', trigger: '1800', slippageBps: 300, validForSeconds: 30 * DAY });
const send = async ({ steps }: { steps: readonly { to: string; data: string }[] }) => {
  for (const s of steps) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
  await desk.settle();
};
const read = (uid: string) => readOrder(desk.app, uid);
const freeze = () => desk.identity.frozen.add(OWNER);
const thaw = () => desk.identity.frozen.delete(OWNER);
/** Frozen, or nobody can say so: neither lets anything out. */
const HELD = [
  ['onchain_desk.frozen', () => freeze(), () => thaw()],
  ['onchain_desk.freeze_unknown', () => (desk.identity.silent = true), () => (desk.identity.silent = false)],
] as const;

describe.each(HELD)('while it is held: %s', (code, hold, release) => {
  // Catches: a new order for somebody who froze everything, or a permission given for one that is refused after it.
  it('nothing new is taken, and it is said before any permission is asked for', async () => {
    const starts = () => [
      answer(buys()),
      answer(repeats()),
      answer(stops()),
      answer(
        begin(desk.app, WALLET, {
          id: `0x${'22'.repeat(32)}`,
          kind: 'repeat',
          sellToken: USDC.address,
          buyToken: WETH.address,
          sellAmount: '50',
          parts: 2,
          everySeconds: DAY,
          price: null,
          validForSeconds: HOUR,
          endsAt: chain.time + DAY,
          opens: false,
        }),
      ),
    ];
    hold();
    for (const said of starts()) expect(await said).toBe(code);
    expect(await sql`SELECT 1 FROM signed_orders UNION ALL SELECT 1 FROM begun`).toHaveLength(0);
    release();
    for (const said of starts()) expect(await said).not.toBe(code);
  });

  // Catches: an order that was signed before it and taken after it, because only the draft was asked about.
  it('an order drafted before isn’t taken', async () => {
    const said = await answer(
      desk.sign({ sell: USDC, buy: WETH, amount: '100', atLeast: '0.049', seconds: HOUR, before: async () => void hold() }),
    );
    expect(said).toBe(code);
    await desk.settle();
    expect(desk.book.signed.size).toBe(0);
  });

  // Catches: what lies with us, signed, going to those who trade it after its owner froze everything.
  it('an order that waits with us isn’t handed over, and goes on after it', async () => {
    const { uid } = await buys();
    hold();
    await desk.pass(600);
    expect(desk.book.signed.size).toBe(0);
    expect(await read(uid)).toMatchObject({ state: 'stored', note: expect.stringContaining('waits here') });
    release();
    await desk.pass(60);
    expect(desk.book.signed.size).toBe(1);
    expect(await read(uid)).toMatchObject({ state: 'open' });
  });

  it('it can be called back all the same, and then never goes out', async () => {
    const { uid } = await buys();
    hold();
    await desk.pass(60);
    await desk.callBack(uid as Hex);
    for (let i = 0; i < 4; i++) await desk.hand();
    expect(await read(uid)).toMatchObject({ state: 'cancelled' });
    release();
    await desk.pass(600);
    expect(desk.book.signed.size).toBe(0);
  });

  // Catches: a swap from yesterday that trades the moment somebody opens their account again.
  it('one whose time passed meanwhile never goes out', async () => {
    const { uid } = await buys(600);
    hold();
    await desk.pass(HOUR, 60);
    release();
    await desk.pass(HOUR, 60);
    expect(desk.book.signed.size).toBe(0);
    expect(await read(uid)).toMatchObject({ state: 'expired' });
  });

  // Catches: the next part of a repeated order bought for a frozen account, or the missed ones all at once after it.
  it('no part of a repeated order is offered, and the ones it missed don’t come later', async () => {
    await send(await repeats());
    /** With a price that is always new: without one no part can trade, frozen or not. */
    const live = async (seconds: number) => {
      for (const end = chain.time + seconds; chain.time < end;) {
        desk.setPrice(2_000);
        await desk.pass(Math.min(1_800, end - chain.time), 600);
      }
    };
    await live(HOUR);
    expect(desk.book.ever.size, 'the first part, before it').toBe(1);
    hold();
    await live(DAY + HOUR);
    expect(desk.book.ever.size).toBe(1);
    release();
    await live(12 * HOUR);
    expect(desk.book.ever.size, 'the second one is over').toBe(1);
    await live(12 * HOUR);
    expect(desk.book.ever.size, 'the third one, at its own time').toBe(2);
  });

  // Catches: somebody who froze everything and then lost what their stop would have saved.
  it('a stop that sells into dollars sells all the same, and nobody is asked about it', async () => {
    await send(await stops());
    hold();
    const asked: string[] = [];
    desk.identity.asked = (person) => void asked.push(person);
    desk.setPrice(1_790);
    await desk.pass(120);
    expect(desk.book.held.size).toBe(1);
    expect(asked).toEqual([]);
  });

  it('what still acts is named, and ends with one signature', async () => {
    const { planId } = await repeats().then(async (made) => (await send(made), made));
    hold();
    expect(await actingOf(desk.app, OWNER)).toMatchObject({ isOff: false, wallets: [{ runs: [{ id: planId }] }] });
    await send(await endActing(desk.app, WALLET, {}));
    expect(await actingOf(desk.app, OWNER)).toMatchObject({ isOff: true });
  });

  // Catches: a freeze that hides what lies in the wallet (#21266). It stops what goes out, and never what its owner sees.
  it('what lies in the wallet is shown as before, and after it as well', async () => {
    await buys();
    await send(await repeats());
    const shows = async () => {
      const { late, balances, orders, plans } = await desk.view(WALLET);
      return { late, holds: balances.map((b) => [b.token, b.wallet]), orders: orders.length, plans: plans.length };
    };
    const before = await shows();
    expect(before).toMatchObject({ late: false, orders: 1, plans: 1 });
    expect(before.holds).toEqual([
      [USDC.address, '1000'],
      [WETH.address, '5'],
    ]);
    hold();
    await desk.settle();
    expect(await shows()).toEqual(before);
    release();
    await desk.settle();
    expect(await shows()).toEqual(before);
  });
});

// Catches: one person's freeze that stops everybody, or an account asked about that isn't the owner's.
it('holds nothing of anybody else', async () => {
  desk.identity.frozen.add('22222222-2222-4222-8222-222222222222');
  const { uid } = await buys();
  await desk.settle();
  expect(await read(uid)).toMatchObject({ state: 'open' });
});

// Catches: every order waiting two seconds behind the one before it while svc-identity hangs, and a stop behind all of them; and one account that
// is gone, whose quick "not found" holds up everybody.
it('asks one that hangs only now and then, and goes on asking one that answers', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  let asked = 0;
  const silentFor = (ms: number) =>
    patiently({
      frozen: async () => {
        asked += 1;
        vi.setSystemTime(Date.now() + ms);
        throw new FreezeUnanswered('silent');
      },
    });
  for (const [ms, times] of [
    [1_100, 1],
    [0, 5],
  ] as const) {
    asked = 0;
    const reader = silentFor(ms);
    for (let i = 0; i < 5; i++) await expect(reader.frozen(OWNER)).rejects.toThrow(FreezeUnanswered);
    expect(asked).toBe(times);
    vi.setSystemTime(Date.now() + 5_000);
    await expect(reader.frozen(OWNER)).rejects.toThrow(FreezeUnanswered);
    expect(asked, 'after a few seconds').toBe(times + 1);
  }
  vi.useRealTimers();
});
