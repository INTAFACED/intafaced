import { expect, inject } from 'vitest';
import { copyOf } from './database.js';
import { usdc, World, type Person, type TestFirm } from './world.js';

/**
 * The real server process is killed at a named point, a new one takes over on the same database, and the payments are counted in the
 * token's own transfers on the chain. Whoever was waiting for an answer asks again, as a person or program would.
 *
 * Most of the time a test waits: for blocks, for a server that starts, for a delivery that is tried again. So they run side by side, and each
 * has a database, a network, a firm's server and servers of its own.
 */
export async function inAWorldOfItsOwn(name: string, test: (w: World) => Promise<void>): Promise<void> {
  const { url, drop } = await copyOf(inject('ready')!);
  const w = await World.create(url, {}, true);
  try {
    // While a server is waited for, the chain goes only as fast as that server reads (`stopped`). On a slow computer it would fall behind the
    // clock, and with a newest block that is two minutes old the desk rightly sends nothing. So it begins a quarter of an hour ahead.
    await w.chain.client.increaseTime({ seconds: 900 });
    await w.chain.client.mine({ blocks: 1 });
    await test(w);
  } catch (err) {
    // A server that stands still at its stop point holds its locks. What a test that failed has left is kept.
    await w.tidy();
    process.stdout.write(`KEPT: ${await w.keep(name)}\n`);
    throw err;
  } finally {
    await w.stop();
    await drop();
  }
}

/** Fewer where the network is only a pretend one: there the short run looks whether anything is broken at all. */
export const SHORT = process.env.PAYOUT_DESK_TEST_CHAIN === 'pretend';

/** By the token's own transfers and balances: who of these did not get exactly their amount, once. */
export async function whoGotWrong(w: World, people: readonly Person[]): Promise<string[]> {
  const received = await w.received();
  const wrong: string[] = [];
  for (const p of people) {
    const got = received.get(p.address.toLowerCase()) ?? [];
    const holds = await w.balance(p.address);
    if (got.length !== 1 || got[0] !== usdc(p.amount) || holds !== usdc(p.amount))
      wrong.push(`${p.name} should have ${p.amount} once, got ${got.length} payments and holds ${holds}`);
  }
  return wrong;
}

/** Everybody in these lists got exactly their amount, once, and the firm paid each list once. */
export async function everybodyPaidOnce(w: World, firm: TestFirm, lists: ReadonlyArray<readonly Person[]>): Promise<void> {
  expect(await whoGotWrong(w, lists.flat())).toEqual([]);
  const sums = lists.map((l) => l.reduce((all, p) => all + usdc(p.amount), 0n));
  const byValue = (a: bigint, b: bigint) => (a < b ? -1 : 1);
  expect((await w.takenFrom(firm)).sort(byValue)).toEqual(sums.sort(byValue));
  expect(await w.balance(w.chain.contract)).toBe(0n);
}
