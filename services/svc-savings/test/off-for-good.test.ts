import * as call from '@intafaced/savings-contract';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { beginOf, Line, only } from './support/line.js';
import { units, until, usd, World, type Human } from './support/world.js';

/** Switched off or on another level, nothing they wanted before holds or moves their money: not a block that is taken back, nor something we had begun and never sent. */
let w: World, line: Line;
beforeAll(async () => {
  w = await World.create();
  line = await Line.to(w.chain.url);
  w.env.SAVINGS_RPC_URL = line.url;
});
afterAll(async () => {
  await w?.stop();
  line?.end();
});
afterEach(async () => {
  line.clear();
  await w.chain.automine(true);
});
/** Long before the time of what was going in is over. */
const SOON = 20;
const isOver = (who: Human, dollars: number) =>
  w.look(
    who,
    'it to be off, and all of it free',
    (seen) => seen.state === 'off' && units(seen.free ?? '0') >= usd(dollars) - 1n && !seen.moves.some((move) => move.state === 'sending'),
    SOON,
  );

// Catches: "on its way into your savings" for minutes after they switched it off, and money that nobody can spend meanwhile.
it('the block that it went in with is taken back after they switched it off: it is over at once', async () => {
  await w.start();
  const ada = await w.person({ dollars: 1_000 });
  await w.look(ada, 'the pool to be there', (seen) => seen.rate !== null && seen.rate.poolLent !== '0');
  await w.switchOn(ada, { keep: '200' });
  await w.settled(ada);
  await w.chain.finish();
  await w.look(ada, 'the first one to be final', (seen) => seen.moves.every((move) => move.final));
  await w.chain.mint(ada.wallet.address, usd(400));
  await w.settled(ada, (inside) => inside > usd(1_100));
  await w.roundsByHand(async (round) => {
    const { toSign } = await w.ok(ada, call.SAVINGS_OFF);
    await w.ok(ada, call.SAVINGS_OFF_SIGN, { body: { signature: (await w.signed(ada, toSign))[0]?.signature } });
    await w.chain.replace(1);
    await round();
  });
  await isOver(ada, 1_400);
  expect(await w.has(ada)).toBeGreaterThanOrEqual(usd(1_400) - 1n);
  await w.pause();
});

// Catches: the same, when the power was cut between our note that it was sent and the sending.
it('the power was cut just before it was sent, and they switch it off: it is free at once', async () => {
  await w.start();
  const ben = await w.saver(1_000);
  await w.chain.finish();
  await w.look(ben, 'the first one to be final', (seen) => seen.moves.every((move) => move.final));
  await w.pause();
  await w.chain.mint(ben.wallet.address, usd(400));
  expect(await (await w.untilPowerCut('written')).gone).toBe('SIGKILL');
  // It is about to try once more. Until they have switched it off nothing gets through.
  const stop = line.stopAt('eth_estimateGas', beginOf('putIn'), ...only(ben, usd(400)));
  await w.start();
  await w.ok(ben, call.SAVINGS_OFF);
  stop.goOn();
  await isOver(ben, 1_400);
  expect(await w.runs(ben, 'in')).toBe(1);
  expect(await w.pay(ben, '1399')).toBe(true);
  await w.pause();
});

// Catches: money that goes in by what they wanted before, over the most that they have just set and from under what they keep ready.
it('the power was cut just before it was sent, and they keep more ready and let less go in: it never goes', async () => {
  await w.start();
  const cyd = await w.saver(1_000);
  await w.chain.finish();
  await w.look(cyd, 'the first one to be final', (seen) => seen.moves.every((move) => move.final));
  await w.pause();
  await w.chain.mint(cyd.wallet.address, usd(400));
  expect(await (await w.untilPowerCut('written')).gone).toBe('SIGKILL');
  const stop = line.stopAt('eth_estimateGas', beginOf('putIn'), ...only(cyd, usd(400)));
  await w.start();
  await w.switchOn(cyd, { keep: '600', most: '800' });
  stop.goOn();
  await w.look(cyd, 'all of it to be free', (seen) => seen.free === '600' && !seen.moves.some((move) => move.state === 'sending'), SOON);
  await w.rounds(cyd);
  // Nor does anything come out meanwhile, because the wallet looked short of it.
  expect([await w.runs(cyd, 'in'), await w.runs(cyd, 'out'), await w.has(cyd)]).toEqual([1, 0, usd(600)]);
  expect(await w.pay(cyd, '600')).toBe(true);
  await w.pause();
});

// Catches: savings that were switched on again and go off because another tab only wanted to sign the end of the ones before, and an end that is asked for
// again after it was signed, or never reaches the network.
it('switched off without a signature, the end can be signed later, once, and ends nothing that is on', async () => {
  await w.start();
  const dot = await w.saver(1_000);
  const signature = async (toSign: readonly call.ToSign[]) => ({ body: { signature: (await w.signed(dot, toSign))[0]?.signature } });
  expect((await w.ok(dot, call.SAVINGS_OFF_WORDS)).toSign).toEqual([]);
  await w.ok(dot, call.SAVINGS_OFF);
  await w.look(dot, 'it to be off, and not signed', (seen) => seen.state === 'off' && seen.canSignStop);
  const before = await w.ok(dot, call.SAVINGS_OFF_WORDS);
  expect(before.toSign.map(({ part }) => part)).toEqual(['stop']);

  await w.switchOn(dot, { keep: '200' });
  await w.settled(dot);
  expect(await w.ok(dot, call.SAVINGS_OFF_WORDS)).toMatchObject({ toSign: [], overview: { state: 'on' } });
  expect(await w.no(dot, call.SAVINGS_OFF_SIGN, await signature(before.toSign))).toBe('409 savings.not_on');
  expect((await w.see(dot)).state).toBe('on');

  const { toSign } = await w.ok(dot, call.SAVINGS_OFF);
  const later = await w.ok(dot, call.SAVINGS_OFF_WORDS);
  expect(later.toSign).toEqual(toSign);
  // Its answer got lost, or another tab had the same words.
  for (let i = 0; i < 2; i++)
    expect(await w.ok(dot, call.SAVINGS_OFF_SIGN, await signature(later.toSign))).toMatchObject({ canSignStop: false });
  expect((await w.ok(dot, call.SAVINGS_OFF_WORDS)).toSign).toEqual([]);
  await w.look(dot, 'all of it to be back', (seen) => seen.state === 'off' && !seen.canSignStop);
  const ended = async (): Promise<boolean> => {
    const network = w.running?.app.network;
    if (!network) throw new Error('nothing runs');
    return (
      (await network.lowest(network.savings, dot.wallet.address, (await network.head()).newest)) >
      BigInt(String(toSign[0]?.typedData.message.number))
    );
  };
  await until('the network to know the end', ended, { good: (is) => is, seconds: 45 });
  await w.pause();
});
