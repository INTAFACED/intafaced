import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/savings-contract';
import { PRACTICE_POOL_ABI } from '@intafaced/savings-pool';
import { encodeFunctionData, maxUint256, parseAbi, type Hex } from 'viem';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { USD } from './support/chain.js';
import { beginOf, Line, only } from './support/line.js';
import { units, until, usd, World, type Human } from './support/world.js';

/** What was handed to the network is over only once nothing can bring it back, whatever its clock says and however often somebody asks. */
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
afterEach(async () => {
  line.clear();
  await w.chain.automine(true);
});
const asks = async (who: Human, need: string): Promise<string> => {
  const id = randomUUID();
  await w.ok(who, call.SAVINGS_FILL, { body: { id, need } });
  return id;
};
const became = (who: Human, id: string) =>
  until('it to be known what became of it', () => w.ok(who, call.SAVINGS_FILL_READ, { at: { id } }), {
    good: (one) => one.state !== 'coming',
  });

// Catches: one block with a wrong time that ends what is still on its way, so that the next try brings the same money out a second time.
it('a block with a wrong time ends nothing for good: asked again, it comes out once', async () => {
  const ada = await w.saver(1_000, '0');
  await w.chain.automine(false);
  const first = await asks(ada, '500');
  await w.lastMove(ada, 'it to be sent', (move) => move.sent_tx !== null);
  line.ahead = 3_600n;
  expect(await became(ada, first)).toMatchObject({ state: 'not_there', move: { why: 'ran_out', final: false } });
  line.ahead = 0n;
  const second = await asks(ada, '500');
  await until('both to be with the network', () => w.chain.waiting(), { good: (count) => count >= 2 });
  await w.chain.automine(true);
  await w.chain.mine(1);
  expect(await became(ada, second)).toMatchObject({ state: 'there' });
  await w.chain.finish();
  await w.settled(ada);
  expect(await w.runs(ada, 'out')).toBe(1);
  expect(await w.has(ada)).toBe(usd(500));
});

// Catches: "on its way" for minutes about something that the pool has turned down, and then the wrong reason.
it('the pool runs dry in the very moment it is sent: it says so at once, and the next one comes out once', async () => {
  const ben = await w.saver(1_000, '0');
  const stop = line.stopAt('eth_sendRawTransaction', beginOf('bringBack'));
  const id = await asks(ben, '400');
  await stop.here;
  await w.practice(ben, 'dry');
  await until('the pool to be empty', () => w.cash(ben), { good: (cash) => cash === 0n });
  stop.goOn();
  expect(await became(ben, id)).toMatchObject({ state: 'not_there', move: { why: 'pool_short' } });
  await w.practice(ben, 'calm');
  await w.look(ben, 'the pool to have cash', (seen) => units(seen.savings?.canLeaveNow ?? '0') > usd(900));
  expect(await w.fill(ben, '400')).toMatchObject({ state: 'there' });
  expect(await w.runs(ben, 'out')).toBe(1);
  expect(await w.has(ben)).toBe(usd(400));
});

// Catches: savings that can't be left because something is still going in, and money that nobody can spend meanwhile.
it('switched off while something is about to go in: it stays in the wallet, free at once, and all the rest comes back', async () => {
  const cid = await w.saver(1_000);
  const stop = line.stopAt('eth_estimateGas', beginOf('putIn'), ...only(cid, usd(400)));
  const began = Date.now();
  await w.chain.mint(cid.wallet.address, usd(400));
  await stop.here;
  const isLaidAside = async () => (await w.money.forSavings(cid.key)).some((at) => at >= began);
  expect(await isLaidAside()).toBe(true);
  const { overview } = await w.ok(cid, call.SAVINGS_OFF);
  expect(overview.moves.some((move) => move.way === 'in' && move.state === 'sending')).toBe(false);
  expect(overview.free).toBe('600');
  expect(await isLaidAside()).toBe(false);
  stop.goOn();
  await w.look(cid, 'all of it to be back', (seen) => seen.state === 'off');
  expect(await w.has(cid)).toBeGreaterThanOrEqual(usd(1_400) - 1n);
  expect(await w.runs(cid, 'in')).toBe(1);
});
it('switched off while something is going in already: what is inside doesn’t wait for it, and that comes back as well', async () => {
  const dan = await w.saver(1_000);
  const stop = line.stopAt('eth_sendRawTransaction', beginOf('putIn'), ...only(dan, usd(400)));
  await w.chain.mint(dan.wallet.address, usd(400));
  await stop.here;
  await w.chain.automine(false);
  stop.goOn();
  await w.ok(dan, call.SAVINGS_OFF);
  await w.lastMove(dan, 'the rest to be on its way back', (move) => move.way === 'out' && move.sent_tx !== null);
  await w.chain.automine(true);
  await w.chain.mine(1);
  await w.look(dan, 'all of it to be back', (seen) => seen.state === 'off');
  expect(await w.has(dan)).toBeGreaterThanOrEqual(usd(1_400) - 1n);
});

// Catches: a permit that is over before the network ever sees it, because its last block was hours ago.
it('switched on when the network has rested for hours: the yes still counts', async () => {
  const eve = await w.person({ dollars: 1_000 });
  await w.look(eve, 'the pool to be there', (seen) => seen.rate !== null && seen.rate.poolLent !== '0');
  line.ahead = -7_200n;
  await until('the old block to be seen', () => w.see(eve), {
    good: (seen) => seen.asOf !== null && Date.parse(seen.asOf.at) < Date.now() - 3_600_000,
  });
  const { id, toSign } = await w.ok(eve, call.SAVINGS_WORDS, { body: { id: randomUUID(), keep: '200' } });
  line.ahead = 0n;
  await w.ok(eve, call.SAVINGS_SIGN, { at: { id }, body: { signatures: await w.signed(eve, toSign) } });
  await w.look(eve, 'it to be on', (seen) => seen.state === 'on');
  await w.settled(eve);
});

const TOKEN = parseAbi([
  'function approve(address spender, uint256 amount) returns (bool)',
  'function transfer(address to, uint256 amount) returns (bool)',
]);
// Catches: shares that come by hand at one price and go at another, and count as something the savings have earned.
it('shares that came by hand and went by hand don’t make a gain out of a loss', async () => {
  const [fay, gus] = [await w.person({ dollars: 2_000 }), await w.person({ dollars: 2_000 })];
  await w.look(fay, 'the pool to be there', (seen) => seen.rate !== null && seen.rate.poolLent !== '0');
  const { pool } = await w.own(fay);
  const at = (functionName: 'deposit' | 'mint' | 'redeem', amount: bigint, who: Human): Hex => {
    const me = who.wallet.address;
    return functionName === 'redeem'
      ? encodeFunctionData({ abi: PRACTICE_POOL_ABI, functionName, args: [amount, me, me] })
      : encodeFunctionData({ abi: PRACTICE_POOL_ABI, functionName, args: [amount, me] });
  };
  const gives = (to: Human, shares: bigint): Hex =>
    encodeFunctionData({ abi: TOKEN, functionName: 'transfer', args: [to.wallet.address, shares] });
  const may = encodeFunctionData({ abi: TOKEN, functionName: 'approve', args: [pool, maxUint256] });
  await w.chain.as(gus.wallet, USD, may);
  await w.chain.as(gus.wallet, pool, at('deposit', usd(1_000), gus));
  const shares = await w.chain.read.readContract({
    address: pool,
    abi: PRACTICE_POOL_ABI,
    functionName: 'balanceOf',
    args: [gus.wallet.address],
  });
  await w.chain.as(gus.wallet, pool, gives(fay, shares));
  await w.chain.as(fay.wallet, pool, at('redeem', shares, fay));
  await w.practice(fay, 'loss');
  await w.chain.as(fay.wallet, USD, may);
  await w.look(fay, 'the loan to be lost', () => true);
  await until(
    'the loan to be lost',
    () => w.chain.read.readContract({ address: pool, abi: PRACTICE_POOL_ABI, functionName: 'loansLost' }),
    {
      good: (lost) => lost > 0n,
    },
  );
  await w.chain.as(fay.wallet, pool, at('mint', shares, fay));
  await w.chain.as(fay.wallet, pool, gives(gus, shares));
  const block = await w.chain.read.getBlockNumber();
  const seen = await w.look(fay, 'all of it to be counted', (now) => BigInt(now.asOf?.block ?? 0) >= block);
  expect(seen.savings).toMatchObject({ worth: '0', earned: null });
  expect(units(seen.savings?.takenOut ?? '0')).toBeGreaterThan(units(seen.savings?.putIn ?? '0'));
});

// Catches: savings that are away for more than a minute at each restart, because the line of somebody who was just being answered stays open.
it('ends as soon as the last one has their answer', async () => {
  const uma = await w.person({ dollars: 100 });
  await w.see(uma);
  const stop = line.stopAt('eth_call', uma.wallet.address);
  const asked = w.see(uma);
  await stop.here;
  const { url } = w;
  const ended = w.pause();
  const isAway = () =>
    fetch(`${url}/health`, { headers: { connection: 'close' } }).then(
      (one) => !one.ok,
      () => true,
    );
  await until('it to take nobody new', isAway, { good: (is) => is });
  stop.goOn();
  expect(await asked).toMatchObject({ free: '100' });
  const from = Date.now();
  await ended;
  expect(Date.now() - from).toBeLessThan(20_000);
  await w.start();
});
