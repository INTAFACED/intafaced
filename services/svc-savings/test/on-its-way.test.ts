import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/savings-contract';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { Line } from './support/line.js';
import { units, usd, World, type Human } from './support/world.js';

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
/** So many rounds of ours as it takes until the network has moved it. What our books show is still of the block before. */
const lands = async (who: Human, round: () => Promise<void>): Promise<void> => {
  for (let i = 0; i < 20 && (await w.has(who)) === 0n; i++) await round();
  expect(await w.has(who)).toBe(usd(250));
};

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
