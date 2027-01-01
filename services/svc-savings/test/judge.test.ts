import { randomUUID } from 'node:crypto';
import { lowerHex } from '@intafaced/feature-kit';
import * as call from '@intafaced/savings-contract';
import { PRACTICE_POOL_ABI } from '@intafaced/savings-pool';
import { encodeFunctionData } from 'viem';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Judge, toldOf, type Told } from './support/judge.js';
import { beginOf, Line, only } from './support/line.js';
import { SHOP, until, usd, World, type Human } from './support/world.js';

/** The judge of the stories is judged here: something is wrong that the page and the pool agree on, and it has to say so. */
let w: World, judge: Judge, line: Line;
beforeAll(async () => {
  w = await World.create();
  line = await Line.to(w.chain.url);
  w.env.SAVINGS_RPC_URL = line.url;
  await w.start();
  if (w.running === null) throw new Error('nothing runs');
  judge = new Judge(w, w.running.app.network.savings, line);
});
afterAll(async () => {
  await w?.stop();
  line?.end();
});
const says = async (told: Told): Promise<string[]> => judge.always(told, await w.see(told.who));

// Catches: a judge that is content when the page says $0 and the pool says $0, while what was put in belongs to somebody else.
it('what went in and is no longer theirs is missed', async () => {
  const ann = await w.saver(500, '100');
  const told = toldOf(ann);
  expect(await says(told)).toEqual([]);
  const [, pool] = (await w.see(ann)).at;
  const at = { address: lowerHex(pool ?? ''), abi: PRACTICE_POOL_ABI } as const;
  const shares = await w.chain.read.readContract({ ...at, functionName: 'balanceOf', args: [ann.wallet.address] });
  const gives = async (part: bigint, left: string) => {
    await w.chain.as(ann.wallet, at.address, encodeFunctionData({ ...at, functionName: 'transfer', args: [SHOP, part] }));
    const { number } = await w.chain.read.getBlock();
    await w.look(ann, 'the page to know it', (seen) => seen.asOf !== null && BigInt(seen.asOf.block) >= number);
    expect(await says(told)).toEqual([`${shares} shares went in and didn't come back, and ${left} are theirs`]);
  };
  await gives(1n, String(shares - 1n));
  await gives(shares - 1n, '0');
});

// Catches: a judge that looks only at whether something is inside in the end, and not at what went in and came back after "off".
it('what goes in after they were told that it is off is no secret', async () => {
  const bea = await w.saver(500, '100');
  const told = toldOf(bea);
  told.off.push({ at: Date.now() - 60_000, to: Date.now() });
  const once = await says(told);
  expect(once).toHaveLength(1);
  expect(once[0]).toMatch(/^something was sent in \d+ ms after they were told that it is off$/);
  // What went in before, or once they had switched it on again, is as they wanted it.
  told.off.splice(0, 1, { at: Date.now(), to: null }, { at: Date.now() - 60_000, to: Date.now() - 59_000 });
  expect(await says(told)).toEqual([]);
});

// Catches: a judge that looks away once the account is open again.
it('what goes in or comes back by itself right after they opened their account is no secret', async () => {
  const dee = await w.saver(500, '100');
  const told = toldOf(dee);
  told.quiet.push({ at: Date.now() - 60_000, to: Date.now() });
  const said = await says(told);
  expect(said).toHaveLength(1);
  expect(said[0]).toMatch(/^something was sent in by itself \d+ ms after they opened the account again$/);
  told.quiet.splice(0, 1, { at: Date.now() - 120_000, to: Date.now() - 60_000 });
  expect(await says(told)).toEqual([]);
});

// Catches: "for your payment" about money that went out by itself before, to fill up what stays ready, and landed late under the number of the payment. Two
// that were both sent for the payment are two.
it('what went out by itself before they asked says so, also when it lands late', async () => {
  const cal = await w.saver(500, '100');
  const told = toldOf(cal);
  await w.chain.automine(false);
  // What fills up their level can be sent as soon as the payment is promised. Held back until that is in a block, it never lands in the same one.
  const stop = line.stopAt('eth_estimateGas', beginOf('bringBack'), ...only(cal, usd(80)));
  const paid = w.pay(cal, '80');
  await until('the payment to wait', () => w.chain.waiting(), { good: (count) => count > 0 });
  await w.chain.mine(1);
  expect(await paid).toBe(true);
  stop.goOn();
  const sent = () => line.handed.filter((one) => one.way === 'out' && lowerHex(one.who) === lowerHex(cal.wallet.address));
  await until('what stays ready to be on its way', () => sent().length, { good: (count) => count === 1 });
  // A wrong time in the newest block: it is given up, and can still land.
  line.ahead = 600n;
  await w.look(cal, 'it to be given up', (seen) => seen.moves.some((move) => move.way === 'out' && move.state === 'not_done'));
  line.ahead = 0n;
  const moves = new Set<string>();
  told.came.push({ moves, alone: true });
  const first = await w.ok(cal, call.SAVINGS_FILL, { body: { id: randomUUID(), need: '100' } });
  moves.add(first.move?.id ?? '');
  await w.chain.automine(true);
  await w.chain.mine(1);
  await w.look(cal, 'it to land', (seen) =>
    seen.moves.some((move) => move.id === first.move?.id && move.transaction?.hash === sent()[0]?.tx),
  );
  const second = await w.fill(cal, '300');
  expect(second.state).toBe('there');
  moves.add(second.move?.id ?? '');
  expect(moves.size).toBe(2);
  const seen = await w.see(cal);
  const by = (id = '') => seen.moves.find((move) => move.id === id)?.because;
  expect([by(first.move?.id), by(second.move?.id)]).toEqual(['level', 'payment']);
  expect(await judge.always(told, seen)).toEqual([]);
  const both = seen.moves.map((move) => (moves.has(move.id) ? { ...move, because: 'payment' as const } : move));
  expect(await judge.always(told, { ...seen, moves: both })).toEqual([
    'money came back twice for one payment, which they had been told no about before',
  ]);
});

// Catches: promised money that stays inside after the network took back the block in which it came out, and a red story of which nobody can say whether the
// pool lost the money or we left it there.
it('promised, and its block is taken back: it comes out again and is paid, and after a loss exactly that loss is missing', async () => {
  const [gus, pia] = [await w.saver(1_000), await w.saver(1_000)];
  const fills = async (who: Human) => {
    const order = await w.order();
    expect(await w.fill(who, '999.99', { pays: order })).toMatchObject({ state: 'there' });
    expect(await w.takes(who, '999.99', order)).toBeNull();
    const told = toldOf(who);
    told.paid.set(order.nonce, { amount: '999.99', diesAt: order.diesAt });
    const missing = async () => {
      const is = await judge.missing(told, await w.see(who));
      if (is === null) throw new Error('nobody can say what is missing');
      return is;
    };
    return { told, missing, fetch: () => w.collect(who, '999.99', order) };
  };
  const [his, hers] = [await fills(gus), await fills(pia)];
  const isAbout = (units: bigint, is: bigint) => {
    expect(units).toBeGreaterThanOrEqual(is - 10n);
    expect(units).toBeLessThanOrEqual(is + 10n);
  };
  const cent = usd(0.01);
  isAbout((await his.missing()).misses, -cent);
  await w.roundsByHand(async (round) => {
    const first = (await judge.went(his.told)).find(({ way }) => way === 'out')?.block ?? 0n;
    await w.chain.replace(Number((await w.chain.read.getBlock()).number - first) + 1);
    expect([await w.has(gus), await w.has(pia)]).toEqual([usd(200), usd(200)]);
    // What was on its way is handed in again only later. Until then it is inside.
    await w.chain.forget();
    await Promise.all([gus, pia].map((who) => w.sendsAgainIn(who, 60)));
    await w.ok(gus, call.SAVINGS_TRY, { body: { what: 'loss' } });
    await round();
  });
  await w.look(gus, 'the loss', ({ savings }) => savings !== null && savings.lostAt !== null);
  // As in the story of 31 December.
  await expect(his.fetch()).rejects.toThrow('balance');
  const { misses, lost } = await his.missing();
  // A twentieth of two thirds of 800.
  isAbout(lost / 1_000_000n, 26n);
  isAbout(misses, lost - cent);
  // Her pool lost nothing.
  isAbout((await hers.missing()).misses, -cent);
  await w.sendsAgainIn(pia, -60);
  await until('hers to be there again', () => w.has(pia), { good: (has) => has >= usd(999.99) });
  await hers.fetch();
  expect(await hers.missing()).toMatchObject({ lost: 0n });
});
