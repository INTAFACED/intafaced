import { lowerHex } from '@intafaced/feature-kit';
import { PRACTICE_POOL_ABI } from '@intafaced/savings-pool';
import { encodeFunctionData } from 'viem';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Judge, toldOf, type Told } from './support/judge.js';
import { Line } from './support/line.js';
import { SHOP, World } from './support/world.js';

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
