import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/savings-contract';
import { PRACTICE_POOL_ABI } from '@intafaced/savings-pool';
import { encodeFunctionData, erc20Abi, getAbiItem, toFunctionSelector } from 'viem';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { count } from '../src/book.js';
import type { PersonRow } from '../src/db.js';
import { countedOnce, pictureOf, purseOf } from '../src/holding.js';
import { USD } from './support/chain.js';
import { Line } from './support/line.js';
import { units, until, usd, World, type Human } from './support/world.js';

/** What the wallet has free, what is on its way out and what can still leave are added up by whoever shows it. Each dollar is in one of the three. */
let w: World, line: Line;
beforeAll(async () => {
  w = await World.create();
  line = await Line.to(w.chain.url);
  w.env.SAVINGS_RPC_URL = line.url;
  await w.start();
});
afterAll(async () => {
  await w?.stop();
  line?.end();
});
afterEach(() => line.clear());
const asks = (who: Human, need: string) => w.ok(who, call.SAVINGS_FILL, { body: { id: randomUUID(), need } });
const told = async (who: Human) => {
  const { free, coming, savings, moves } = await w.see(who);
  return { free, coming, can: savings?.canLeaveNow, isSending: moves.some((one) => one.state === 'sending') };
};
/**
 * So many rounds of ours as it takes until the network has moved it. What our books show is still of the block before. The network says that it has what we
 * sent before it has made the block, and one round more than it takes would read that block into our books.
 */
const lands = async (who: Human, round: () => Promise<void>): Promise<void> => {
  for (let i = 0; i < 20 && (await w.has(who)) === 0n; i++) {
    await round();
    await until('what was sent to be in a block', () => w.chain.waiting(), { good: (count) => count === 0, everyMs: 20 });
  }
  expect(await w.has(who)).toBe(usd(250));
};

// Catches: the lowest amount offered to everybody, because the network was asked about blocks that aren't there yet and said no. And thousands offered to
// somebody who only moved their money to trading or into savings, so that none of it ever earns.
it('offers to keep as cash what they paid in two weeks, in whole tens, and not what they moved', async () => {
  const [spends, quiet, saved] = [await w.person({ dollars: 1_000 }), await w.person({ dollars: 1_000 }), await w.saver(1_000, '0')];
  expect([await w.pay(spends, '200'), await w.pay(spends, '133.5')]).toEqual([true, true]);
  const toTrading = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [`0x${'7d'.repeat(20)}`, usd(500)] });
  await w.chain.as(spends.wallet, USD, toTrading);
  const paid = await w.chain.read.getBlockNumber();
  const seen = await w.look(quiet, 'the payments to be seen', ({ asOf }) => asOf !== null && BigInt(asOf.block) >= paid);
  expect([seen.offers.keep, (await w.see(spends)).offers.keep]).toEqual(['100', '340']);
  // What went into savings was no payment either. It remembers for a while what it offered, and after a start it works it out again.
  await w.pause();
  await w.start();
  expect((await w.switchOff(saved)).offers.keep).toBe('100');
});

// Catches: $250 told twice, once in the wallet and once as still to come, because the wallet is read at a newer block than our books.
it('is on its way until it lies in the wallet, and never both', async () => {
  const ada = await w.saver(500, '0');
  await w.roundsByHand(async (round) => {
    await asks(ada, '250');
    expect(await told(ada)).toEqual({ free: '0', coming: '250', can: '250', isSending: true });
    await lands(ada, round);
    expect(await told(ada)).toEqual({ free: '250', coming: '0', can: '250', isSending: true });
    await round();
    expect(await told(ada)).toEqual({ free: '250', coming: '0', can: '250', isSending: false });
  });
});
// Catches: the same when it comes in between the two questions, and money that is in neither of them then.
it('is told once too when it comes in the middle of the answer', async () => {
  for (const isWalletRead of [false, true]) {
    const ben = await w.saver(500, '0');
    await w.roundsByHand(async (round) => {
      await asks(ben, '250');
      // The network is asked what has come, then the wallet is read, then the network is asked again. Each time by its newest block.
      const first = line.stopAt('eth_getBlockByNumber', 'latest');
      const its = told(ben);
      await first.here;
      const second = isWalletRead ? line.stopAt('eth_getBlockByNumber', 'latest') : first;
      if (isWalletRead) first.goOn();
      await second.here;
      await lands(ben, round);
      second.goOn();
      expect(await its).toEqual({ free: '250', coming: '0', can: '250', isSending: true });
    });
  }
});
// Catches: $250 taken off what can leave twice, because it was read as of the next block, where it is out already, and our books still have it on its way.
it('takes it off once too when the network answers by the block that it is just making', async () => {
  const dan = await w.saver(500, '0');
  await w.roundsByHand(async (round) => {
    await asks(dan, '250');
    const pays = toFunctionSelector(getAbiItem({ abi: PRACTICE_POOL_ABI, name: 'maxWithdraw' }));
    const position = line.stopAt('eth_call', pays, dan.wallet.address);
    const its = told(dan);
    await position.here;
    await lands(dan, round);
    position.goOn('asOfNow');
    expect(await its).toEqual({ free: '250', coming: '0', can: '250', isSending: true });
  });
});
// Catches: $250 told twice, still in savings and in the wallet already, because our books moved on between two questions to them, each time we tried.
it('is never told by books of two moments', async () => {
  const eva = await w.saver(500, '0');
  await w.roundsByHand(async (round) => {
    await asks(eva, '250');
    const app = w.running?.app;
    if (app === undefined) throw new Error('nothing runs');
    const [row] = await app.sql<PersonRow[]>`SELECT * FROM people WHERE user_id = ${eva.id}`;
    if (!row) throw new Error('no savings account');
    const before = await purseOf(app, row);
    if (!before) throw new Error('no wallet balance');
    expect(before.has).toBe(0n);
    let times = 0;
    const movesOn = async (): Promise<void> => {
      times++;
      // Two blocks with nothing in them, and then the one in which it lands.
      await (times < 3 ? w.chain.mine(1) : times === 3 ? lands(eva, round) : undefined);
      await count(app);
    };
    const sql = new Proxy(app.sql, {
      apply(target, self, args: Parameters<typeof app.sql>) {
        const ask = (): unknown => Reflect.apply(target, self, args);
        return String(args[0]).includes('SELECT m.*') ? movesOn().then(ask) : ask();
      },
    });
    expect(row && (await pictureOf({ ...app, sql }, row))).toBeNull();
    expect(times).toBe(3);
    expect(await told(eva)).toEqual({ free: '250', coming: '0', can: '250', isSending: false });

    // Catches: the old wallet read and the block that recorded the withdrawal have the
    // same timestamp. The first read must not hide the money once it is no longer pending.
    const after = await pictureOf(app, row);
    if (!after) throw new Error('no savings balance');
    expect(after.has).toBe(usd(250));
    expect(after.going).toHaveLength(0);
    const sameSecond = { ...before, at: after.head.newest.time };
    const counted = await countedOnce(app, after, sameSecond);
    expect(counted).toMatchObject({ purse: { has: usd(250), free: usd(250) }, coming: 0n });
  });
});
it('adds up to the same in every answer while it comes out by itself', async () => {
  const cem = await w.saver(500, '0');
  const seen = new Set<string>();
  await asks(cem, '250');
  for (let isOver = false; !isOver;) {
    const { free, coming, can, isSending } = await told(cem);
    const all = [free, coming, can].map((one) => units(one ?? '0')).reduce((sum, one) => sum + one, 0n);
    expect([free, coming, can, all]).toEqual([free, coming, can, usd(500)]);
    seen.add(`${free} ${coming}`);
    isOver = !isSending;
  }
  expect([...seen].at(-1)).toBe('250 0');
});
