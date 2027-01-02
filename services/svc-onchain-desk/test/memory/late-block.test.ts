import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import type { Address, Hex } from 'viem';
import { askDoubtful, scanOnce } from '../../src/chain/scanner.js';
import { COW } from '../../src/chain/network.js';
import { planId, removeCall, revokeCall, scheduleId, throughAccount, type PlanParams } from '../../src/cow/plan.js';
import type { Sql } from '../../src/store/db.js';
import { eth, MemoryDesk, migrated, USDC, usdc, WETH } from './desk.js';
import { accountOf, MemoryChain, uidOnChain } from './memory-chain.js';

/** A block that nobody could show completely is told after all, and by then more has happened that only makes sense with it. */
const WALLET: Address = '0x00000000000000000000000000000000000a11ce';
const ACCOUNT = accountOf(WALLET);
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
  chain.give(USDC, WALLET, usdc(1_000));
  chain.give(WETH, WALLET, eth(5));
  desk.setPrice(2_000);
  chain.mine(3);
  await desk.empty();
  await desk.settle();
});

interface Made {
  readonly id: Hex;
  readonly params: PlanParams;
  readonly schedule: Hex;
  /** The block that it stands in. */
  readonly block: bigint;
}
/** A weekly buy of two parts, in a block that the node leaves out or shows. Returns once we have read past it. */
async function weekly(sellPerPart: string, isShown: boolean): Promise<Made> {
  const before = chain.newest;
  const { steps } = await desk.repeat({
    wallet: WALLET,
    sellPerPart,
    parts: 2,
    firstAt: Number(chain.time) + 1_200,
    everySeconds: 7_200,
    openForSeconds: 3_600,
    toleranceBps: 100,
    leastPerPart: null,
  });
  for (const s of steps) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
  const created = (await chain.events(before + 1n, chain.newest)).find((e) => e.kind === 'created');
  if (created?.kind !== 'created') throw new Error('no order');
  if (!isShown) for (let n = before + 1n; n <= chain.newest; n++) chain.leftOut.set(chain.block_(n)!.hash, Infinity);
  chain.mine(20);
  for (let i = 0; i < 4; i++) await desk.scan();
  const { params, block } = created;
  return {
    id: planId(params),
    params,
    block,
    schedule: scheduleId({ funder: WALLET, handler: params.handler, account: ACCOUNT, salt: params.salt }),
  };
}
async function weeklyLeftOut(): Promise<Made> {
  const made = await weekly('100', false);
  expect((await desk.view(WALLET)).plans).toEqual([]);
  return made;
}
async function settles({ params, schedule }: Made): Promise<void> {
  const asked = await chain.ask(ACCOUNT, params);
  if (asked.at !== 'order') throw new Error(asked.reason);
  expect(chain.settle(uidOnChain(asked.order, ACCOUNT), ACCOUNT, params, schedule)).toBe(true);
}
/** Its next part is paid for and trades, passed on by somebody else. We look at every block. */
async function partTrades(plan: Made, after: number): Promise<void> {
  chain.goTo(chain.time + after);
  desk.setPrice(2_000);
  await settles(plan);
  chain.mine(30);
  for (let i = 0; i < 4; i++) await desk.scan();
}
const told = async () => {
  chain.leftOut.clear();
  await sql`UPDATE doubtful_blocks SET next_ask_at = now()`;
};
const counted = async () => {
  const [row] = await sql<{ fundings: number; units: string; fills: number; sold: string }[]>`
    SELECT (SELECT count(*)::int FROM fundings) AS fundings, (SELECT COALESCE(sum(units), 0)::text FROM fundings) AS units,
           (SELECT count(*)::int FROM fills) AS fills, (SELECT COALESCE(sum(sold), 0)::text FROM fills) AS sold`;
  return row;
};
const once = { fundings: 1, units: String(usdc(100)), fills: 1, sold: String(usdc(100)) };
const restarted = (): void => void (desk = new MemoryDesk(chain, sql));

// Catches: a part that was paid for and traded, shown as missed for good, so that its owner buys it a second time.
describe('what came after a block that was told late', () => {
  it.each([false, true])('is there to the cent, and once. The service starts again in between: %s', async (again) => {
    const plan = await weeklyLeftOut();
    await partTrades(plan, 1_300);
    if (again) restarted();
    await told();
    for (let i = 0; i < 3; i++) await desk.scan();
    expect(await counted()).toEqual(once);
    // Its time is over, so a part without a trade would read "missed".
    chain.goTo(chain.time + 4_000);
    await desk.settle();
    expect((await desk.view(WALLET)).plans).toMatchObject([
      { id: plan.id, parts: [{ state: 'filled', funded: true, fill: { sold: '100' } }, { state: 'upcoming' }] },
    ]);
    // And read again from there it stays one.
    await sql`UPDATE doubtful_blocks SET next_ask_at = now()`;
    for (let i = 0; i < 3; i++) await desk.scan();
    expect(await counted()).toEqual(once);
  });

  it('is there as well when the service stops right after it was told', async () => {
    const plan = await weeklyLeftOut();
    await partTrades(plan, 1_300);
    await told();
    const { latest } = chain;
    chain.latest = async () => {
      throw new Error('it stops here');
    };
    await askDoubtful(desk.app).catch(() => undefined);
    chain.latest = latest;
    // Nothing is said to be missing in between: what is counted ends where we go on from.
    expect((await desk.view(WALLET)).plans.flatMap((p) => p.parts.map((x) => x.state))).not.toContain('missed');
    restarted();
    for (let i = 0; i < 3; i++) await desk.scan();
    expect(await counted()).toEqual(once);
  });

  it('is there when the plan was ended meanwhile too', async () => {
    const plan = await weeklyLeftOut();
    await partTrades(plan, 1_300);
    const { epoch } = await chain.schedule(plan.schedule);
    const calls = [removeCall(plan.id), revokeCall(plan.params, { epoch, wallet: WALLET, account: ACCOUNT })];
    expect(chain.send(WALLET, COW.accounts.address, throughAccount(calls)).ok).toBe(true);
    chain.mine(30);
    for (let i = 0; i < 4; i++) await desk.scan();
    await told();
    for (let i = 0; i < 3; i++) await desk.scan();
    expect(await counted()).toEqual(once);
    expect(await sql`SELECT revoked_block IS NOT NULL AS revoked FROM schedules`).toEqual([{ revoked: true }]);
  });

  // Catches: a block forgotten because nobody could tell everything in it for longer than we keep the others.
  it('is there after longer than we keep blocks', async () => {
    const plan = await weeklyLeftOut();
    await partTrades(plan, 1_300);
    chain.mine(20_100);
    for (let i = 0; i < 2; i++) await desk.scan();
    await told();
    for (let i = 0; i < 3; i++) await desk.scan();
    expect(await counted()).toEqual(once);
  }, 300_000);

  // Catches: a desk that has to ask for blocks again which nobody has any more, and then stands still.
  it('is there although nobody has the blocks after it any more, and the desk reads on', async () => {
    const plan = await weeklyLeftOut();
    await partTrades(plan, 1_300);
    const at = chain.newest;
    const { eventsIn, block_, headers } = chain;
    const gone = (n: bigint) => n > plan.block && n < at - 5n;
    Object.assign(chain, {
      eventsIn: async (b: { hash: Hex; number: bigint }) => {
        if (gone(b.number)) throw new Error('no such block');
        return eventsIn(b);
      },
      block_: (which: bigint | Hex) => {
        const block = block_(which);
        return block && gone(block.number) ? null : block;
      },
      headers: async (numbers: readonly bigint[]) => (await headers(numbers)).map((h) => (h && gone(h.number) ? null : h)),
    });
    await told();
    chain.mine(5);
    for (let i = 0; i < 3; i++) await desk.scan();
    expect(await counted()).toEqual(once);
    const [row] = await sql<{ n: bigint }[]>`SELECT block_number AS n FROM scan_cursor`;
    expect(row!.n).toBeGreaterThanOrEqual(chain.newest - 1n);
    expect(await sql`SELECT 1 FROM later_events`).toHaveLength(0);
  });

  // Catches: a trade of a block that was replaced, which stays for good or counts beside the one that took its place.
  it.each([false, true])('follows the chain when it replaced a block just before. The part trades again: %s', async (again) => {
    const plan = await weekly('100', true);
    await weekly('50', false);
    chain.goTo(chain.time + 1_300);
    desk.setPrice(2_000);
    const before = chain.newest;
    await settles(plan);
    chain.mine(5);
    for (let i = 0; i < 4; i++) await desk.scan();
    expect(await counted()).toEqual(once);
    // The other line is still shorter than ours.
    chain.rewind(before);
    if (again) await settles(plan);
    await told();
    await desk.scan();
    chain.mine(30);
    for (let i = 0; i < 4; i++) await desk.scan();
    expect(await counted()).toEqual(again ? once : { fundings: 0, units: '0', fills: 0, sold: '0' });
  });

  // Catches: the same with the part that only the late block explains: what we kept of a dead line counted after all.
  it.each([false, true])('keeps nothing of a line that was replaced. The part trades again: %s', async (again) => {
    const plan = await weeklyLeftOut();
    chain.goTo(chain.time + 1_300);
    desk.setPrice(2_000);
    const before = chain.newest;
    await settles(plan);
    chain.mine(5);
    for (let i = 0; i < 4; i++) await desk.scan();
    chain.rewind(before);
    if (again) await settles(plan);
    chain.mine(30);
    for (let i = 0; i < 4; i++) await desk.scan();
    await told();
    for (let i = 0; i < 3; i++) await desk.scan();
    expect(await counted()).toEqual(again ? once : { fundings: 0, units: '0', fills: 0, sold: '0' });
  });
});

// Catches: a start that stops halfway and can never read on.
it('a first start that stops halfway starts anew', async () => {
  await sql`TRUNCATE scan_cursor, scan_checkpoints`;
  await sql`ALTER TABLE scan_checkpoints ADD CONSTRAINT stops_here CHECK (false) NOT VALID`;
  await scanOnce(desk.app, 0n).catch(() => undefined);
  await sql`ALTER TABLE scan_checkpoints DROP CONSTRAINT stops_here`;
  restarted();
  await desk.settle();
  const [row] = await sql<{ n: bigint }[]>`SELECT block_number AS n FROM scan_cursor`;
  expect(row!.n).toBeGreaterThanOrEqual(chain.newest - 1n);
});
