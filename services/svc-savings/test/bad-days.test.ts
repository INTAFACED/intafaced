import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/savings-contract';
import { lowerHex } from '@intafaced/feature-kit';
import { parseAbi } from 'viem';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { USD } from './support/chain.js';
import { units, until, usd, World } from './support/world.js';

/** The two days nobody hopes for: the pool has lent out everything, or a loan is lost. */
const BALANCE = parseAbi(['function balanceOf(address owner) view returns (uint256)']);
let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterAll(() => w?.stop());

// Catches: a number that promises more than the pool can pay, and a "no" that doesn't say why.
it('when the pool runs short the number goes down at once and says why, and comes back with the cash', async () => {
  const ben = await w.person({ dollars: 500 });
  await w.switchOn(ben, { keep: '100' });
  await w.settled(ben);
  await w.practice(ben, 'dry');
  const dry = await w.look(ben, 'the pool to be dry', (seen) => seen.savings?.canLeaveNow === '0');
  expect(dry).toMatchObject({ practiceDay: 'dry', savings: { why: 'lent_out' } });
  expect(units(dry.savings?.worth ?? '0')).toBeGreaterThanOrEqual(usd(400) - 1n);
  const before = await w.has(ben);
  expect(await w.no(ben, call.SAVINGS_FILL, { body: { id: randomUUID(), need: '150' } })).toBe('409 savings.pool_short');
  expect(await w.no(ben, call.SAVINGS_FILL, { body: { id: randomUUID(), need: '5000' } })).toBe('409 savings.not_enough');
  // What the cash covers goes on as ever.
  expect(await w.fill(ben, '100')).toMatchObject({ state: 'enough', move: null });
  expect(await w.has(ben)).toBe(before);
  // Switched off on such a day it stays theirs, and comes by itself once the pool has it again.
  await w.ok(ben, call.SAVINGS_OFF);
  expect(await w.see(ben)).toMatchObject({ state: 'stopping', savings: { canLeaveNow: '0', why: 'lent_out' } });
  await w.practice(ben, 'calm');
  await w.look(ben, 'it to come back', (seen) => seen.state === 'off');
  expect(await w.has(ben)).toBeGreaterThanOrEqual(usd(500) - 1n);
});

// Catches: money that nobody can bring back for minutes, because the pool's borrower waits for something that the network has forgotten.
it('the network forgets what the borrower gave back: it gives it back again, and the money comes home', async () => {
  const ida = await w.saver(500, '0');
  await w.practice(ida, 'dry');
  await w.look(ida, 'the pool to be dry', (seen) => seen.savings?.canLeaveNow === '0');
  await w.chain.automine(false);
  await w.practice(ida, 'calm');
  await until('the borrower to give it back', () => w.chain.waiting(), { good: (count) => count >= 2 });
  await w.chain.forget();
  await w.chain.automine(true);
  await w.chain.mine(1);
  await until('the pool to have it again', () => w.see(ida), {
    good: (seen) => units(seen.savings?.canLeaveNow ?? '0') >= usd(499),
    seconds: 12,
  });
});

// Catches: a pool with nothing in it but the person's own dollars, which then are lent out again and again and never all come home.
it('the network takes back all but the pool itself: what belongs in it is put there again', async () => {
  const { read, replace, mine } = w.chain;
  const lou = await w.person({ dollars: 500 });
  const isWhole = (seen: call.Overview) => units(seen.rate?.poolHas ?? '0') >= usd(99_000) && Number(seen.rate?.percent) > 3;
  const { at } = await w.look(lou, 'the pool to be whole', isWhole);
  const address = lowerHex(at[1] ?? '');
  const newest = (await read.getBlock()).number;
  let made = newest;
  while ((await read.getCode({ address, blockNumber: made - 1n })) !== undefined) made--;
  expect(newest).toBeGreaterThan(made);
  await replace(Number(newest - made));
  await mine(1);
  expect(await read.getCode({ address })).toBeDefined();
  expect(await read.readContract({ address: USD, abi: BALANCE, functionName: 'balanceOf', args: [address] })).toBe(0n);
  await w.look(lou, 'the pool to be whole again', (seen) => isWhole(seen) && seen.asOf !== null && BigInt(seen.asOf.block) > made);
  await until(
    'the dollars to be in it',
    () => read.readContract({ address: USD, abi: BALANCE, functionName: 'balanceOf', args: [address] }),
    {
      good: (has) => has >= usd(30_000),
    },
  );
});

// Catches: a loss that is hidden or called something else, and an account that stops adding up after one.
it('a lost loan is shown as less, below zero and with its day, and the sums still agree', async () => {
  const cid = await w.person({ dollars: 1_100 });
  await w.switchOn(cid, { keep: '100' });
  await w.settled(cid);
  await w.practice(cid, 'loss');
  const seen = await w.look(cid, 'the loss', (now) => (now.savings?.earned ?? '').startsWith('-') && now.savings?.lostAt !== null);
  const { worth, earned } = seen.savings ?? { worth: '0', earned: '0' };
  // A twentieth of two thirds.
  expect(units(earned ?? '0')).toBeLessThan(-usd(30));
  expect(units(earned ?? '0')).toBeGreaterThan(-usd(36));
  expect(units(worth)).toBe(usd(1_000) + units(earned ?? '0'));
  await w.ok(cid, call.SAVINGS_OFF);
  const over = await w.look(cid, 'it to be off', (now) => now.state === 'off');
  expect(await w.has(cid)).toBe(usd(1_100) + units(over.savings?.earned ?? '0'));
});
