import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import type { Address, Hex } from 'viem';
import { startCalls } from '../../src/cow/plan.js';
import { actingOf, endActing } from '../../src/domain/acting.js';
import type { Sql } from '../../src/store/db.js';
import { eth, foreign, MemoryDesk, migrated, USDC, usdc, WETH } from './desk.js';
import { accountOf, MemoryChain } from './memory-chain.js';

/** The switch that stops everything: what it is told about a wallet, and one transaction that ends all of it. */
const WALLET: Address = '0x00000000000000000000000000000000000a11ce';
const ACCOUNT = accountOf(WALLET);
const PERSON = '11111111-1111-4111-8111-111111111111';
const DAY = 86_400;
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
  chain.give(WETH, WALLET, eth(5));
  chain.give(USDC, WALLET, usdc(5_000));
  desk.setPrice(2_000);
  chain.mine(3);
  await desk.empty();
  await sql`TRUNCATE wallet_owners`;
  await sql`INSERT INTO wallet_owners (wallet, person, signed_at) VALUES (${WALLET}, ${PERSON}, 1)`;
  await desk.settle();
});

const send = async (steps: readonly { to: string; data: string }[]) => {
  for (const s of steps) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
  await desk.settle();
};
async function repeats(parts = 3): Promise<Hex> {
  const { steps, planId } = await desk.repeat({
    wallet: WALLET,
    sellPerPart: '100',
    parts,
    everySeconds: DAY,
    openForSeconds: 3_600,
    toleranceBps: 100,
    firstAt: null,
    leastPerPart: null,
  });
  await send(steps);
  return planId;
}
async function stops(): Promise<Hex> {
  const { steps, planId } = await desk.stop({
    wallet: WALLET,
    sellAmount: '1',
    trigger: '1800',
    slippageBps: 300,
    validForSeconds: 30 * DAY,
  });
  await send(steps);
  return planId;
}
const acting = () => actingOf(desk.app, PERSON);
const allowed = (of = USDC) => chain.allowance(of.address, { owner: WALLET, spender: '0xd8088f0d57dB91AC6404FB3a9723A890100a6bB3' });

describe('the switch that stops everything', () => {
  // Catches: "everything is off" while the wallet goes on buying, or a stop that protects ended along with it.
  it('names every repeated order, ends all of them with one transaction, and leaves the stop', async () => {
    const all = [await repeats(), await repeats(5), await repeats()];
    const stop = await stops();
    const before = await acting();
    expect(before).toMatchObject({ isOff: false, wallets: [{ known: true, elsewhere: [], stays: [{ id: stop, why: 'protects' }] }] });
    expect(before.wallets[0]!.runs.map((r) => r.id).sort()).toEqual([...all].sort());

    const { ends, steps, tidy } = await endActing(desk.app, WALLET, {});
    expect([...ends].sort()).toEqual([...all].sort());
    expect(steps).toHaveLength(1);
    const at = chain.newest;
    await send(steps);
    expect(await acting()).toMatchObject({ isOff: true, wallets: [{ known: true, runs: [], settled: false, stays: [{ id: stop }] }] });
    for (const id of all) expect(await chain.planAgreed(ACCOUNT, id)).toBe(false);
    expect(await chain.planAgreed(ACCOUNT, stop)).toBe(true);

    // The network takes that back: they run again, and it says so. The same steps are made anew.
    chain.rewind(at);
    await desk.settle();
    expect(await acting()).toMatchObject({ isOff: false });
    await send((await endActing(desk.app, WALLET, {})).steps);
    await desk.pass(1_000, 60);
    expect(await acting()).toMatchObject({ isOff: true, wallets: [{ settled: true }] });

    // Without what is only tidying up, nothing is bought. With it, CoW may take nothing any more for them.
    await desk.pass(3 * DAY, 1_800);
    expect(await chain.balance(USDC.address, WALLET)).toBe(usdc(5_000));
    expect(desk.book.ever.size).toBe(0);
    expect(await allowed()).toBe(usdc(1_100));
    await send(tidy);
    expect(await allowed()).toBe(0n);
    expect(await allowed(WETH)).toBe(eth(1));

    desk.setPrice(1_790);
    await desk.pass(120);
    expect(desk.book.held.size, 'the stop is offered as before').toBe(1);
    expect(await endActing(desk.app, WALLET, {})).toEqual({ ends: [], steps: [], tidy: [] });
  });

  it('more than fit into one transaction end in two, and then none is left', async () => {
    for (let i = 0; i < 41; i++) await repeats(1);
    const { ends, steps } = await endActing(desk.app, WALLET, {});
    expect([ends.length, steps.length]).toEqual([41, 2]);
    await send(steps);
    expect(await acting()).toMatchObject({ isOff: true });
  });

  it('is never off while it can’t be read, while we are behind, or for an order that another app made', async () => {
    await repeats();
    chain.nodes = ['still'];
    chain.standStill();
    for (let i = 0; i < 400; i++) chain.goTo(chain.time + 12);
    chain.nodes = [];
    expect(await acting()).toMatchObject({ isOff: false, wallets: [{ known: false }] });
    await desk.settle();
    await send((await endActing(desk.app, WALLET, {})).steps);
    expect(await acting()).toMatchObject({ isOff: true });

    const params = foreign('another feed', { wallet: WALLET, stranger: ACCOUNT }, chain.time, 1n);
    const calls = startCalls({ params, epoch: 0n, wallet: WALLET, account: ACCOUNT, sellToken: WETH.address, allow: null });
    expect(desk.asAccount(WALLET, calls).ok).toBe(true);
    await desk.settle();
    const seen = await acting();
    expect(seen).toMatchObject({ isOff: false, wallets: [{ runs: [], elsewhere: [expect.any(String)] }] });
    expect((await endActing(desk.app, WALLET, {})).steps).toEqual([]);
    const { ends, steps } = await endActing(desk.app, WALLET, { elsewhere: true });
    expect(ends).toEqual(seen.wallets[0]!.elsewhere);
    await send(steps);
    expect(await acting()).toMatchObject({ isOff: true });
  });

  it('names nobody else’s', async () => {
    await repeats();
    expect(await actingOf(desk.app, '22222222-2222-4222-8222-222222222222')).toEqual({ isOff: true, wallets: [] });
  });
});
