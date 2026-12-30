import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import type { Address, Hex } from 'viem';
import { COW } from '../../src/chain/network.js';
import { fundingCall, scheduleId, startCalls, type PlanParams } from '../../src/cow/plan.js';
import { scanOnce } from '../../src/chain/scanner.js';
import type { Sql } from '../../src/store/db.js';
import { orderViews } from '../../src/store/views.js';
import { answer, eth, invalidate, MemoryDesk, migrated, USDC, usdc, WETH } from './desk.js';
import { accountOf, MemoryChain, uidOnChain } from './memory-chain.js';

/** What happens just before a page reads how far our copy goes. The scanner's own reads are not held up by it. */
const before = vi.hoisted((): { cursor: (() => Promise<void>) | null } => ({ cursor: null }));
vi.mock('../../src/chain/scanner.js', async (original) => {
  const scanner = await original<typeof import('../../src/chain/scanner.js')>();
  const readCursor: typeof scanner.readCursor = async (db) => {
    const first = before.cursor;
    before.cursor = null;
    await first?.();
    return scanner.readCursor(db);
  };
  return { ...scanner, readCursor };
});

/** What happens with ordinary nodes, that answer late, twice, or not at all. */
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
  chain.give(WETH, WALLET, eth(5));
  desk.setPrice(2_000);
  chain.mine(3);
  await desk.empty();
  await desk.settle();
});

interface Stop {
  id: Hex;
  params: PlanParams;
  schedule: Hex;
}
/** A stop, sent and not looked at yet. */
async function placed(trigger = '1800'): Promise<Stop> {
  const from = chain.newest;
  const { steps, planId: id } = await desk.stop({ wallet: WALLET, sellAmount: '1', trigger, slippageBps: 300, validForSeconds: 86_400 });
  for (const s of steps) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
  const created = (await chain.events(from + 1n, chain.newest)).find((e) => e.kind === 'created');
  if (created?.kind !== 'created') throw new Error('no order');
  return {
    id,
    params: created.params,
    schedule: scheduleId({ funder: WALLET, handler: created.params.handler, account: ACCOUNT, salt: created.params.salt }),
  };
}
/** A repeated order of one part, which begins in twenty minutes and stays open for an hour. */
async function weekly() {
  chain.give(USDC, WALLET, usdc(100));
  const firstAt = Number(chain.time) + 1_200;
  const terms = { wallet: WALLET, sellPerPart: '100', parts: 1, everySeconds: 7_200, openForSeconds: 3_600, toleranceBps: 100 };
  return { ...(await desk.repeat({ ...terms, firstAt, leastPerPart: null })), endsAt: firstAt + 3_600 };
}

async function uidOf({ params }: Stop): Promise<Hex> {
  const asked = await chain.ask(ACCOUNT, params);
  if (asked.at !== 'order') throw new Error(asked.reason);
  return uidOnChain(asked.order, ACCOUNT);
}
const blocks = (count: number): void => {
  for (let i = 0; i < count; i++) chain.goTo(chain.time + 12);
};

// Catches: a transaction that does nothing, for which the wallet still pays the network.
it('asks for nothing when an order is ended already', async () => {
  const { id } = await placed();
  await desk.settle();
  const { steps } = await desk.end(WALLET, id);
  expect(steps.length).toBeGreaterThan(0);
  for (const s of steps) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
  await desk.settle();
  expect((await desk.end(WALLET, id)).steps).toEqual([]);
});

describe('4: a node that forgets what the contracts knew, as an ordinary one does after about 25 minutes', () => {
  it('leaves the page usable while we catch up: what we had read, up to when, and how to end everything without us', async () => {
    chain.keepsState = 128;
    const stop = await placed();
    await desk.settle();
    const old = await placed('1700');
    await desk.settle();
    for (const s of (await desk.end(WALLET, old.id)).steps) chain.send(WALLET, s.to, s.data);
    await desk.settle();
    const before = await desk.view(WALLET);
    expect(before).toMatchObject({ late: false, balances: [{}, { planApproval: 'right' }] });
    blocks(450);

    const view = await desk.view(WALLET);
    expect(view).toMatchObject({ late: true, asOf: before.asOf, balances: [] });
    expect(view.plans.find((p) => p.id === stop.id)).toMatchObject({ state: 'active', canStop: true });
    expect(view.plans.find((p) => p.id === old.id)).toMatchObject({
      state: 'stopped',
      note: expect.stringContaining('as far as we have read'),
    });
    // The steps that need nobody of ours still end it.
    for (const s of view.withoutUs.end) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
    expect(await chain.planAgreed(ACCOUNT, stop.id)).toBe(false);
    // Nothing is made on such a picture.
    expect(await answer(desk.approvals(WALLET))).toBe('onchain_desk.still_counting');
    await desk.settle();
    expect(await desk.view(WALLET)).toMatchObject({ late: false, balances: [{}, { token: WETH.address }] });
  });

  it('does not say that a stop ran out when nobody can be asked whether it sold', async () => {
    const stop = await placed();
    await desk.settle();
    chain.keepsState = 128;
    desk.setPrice(1_790);
    // It sells, and that trade was left out of what we read.
    expect(chain.settle(await uidOf(stop), ACCOUNT, stop.params, stop.schedule)).toBe(true);
    await desk.settle();
    await sql`DELETE FROM fills`;
    await sql`UPDATE scan_cursor SET block_time = block_time + 90000`;
    blocks(450);
    const plan = (await desk.view(WALLET)).plans.find((p) => p.id === stop.id);
    expect(plan).toMatchObject({ parts: [{ state: 'open' }], note: expect.stringContaining('We cannot tell yet whether it traded') });
  });

  it('that does not answer at all: a customer whose orders we have still gets the page', async () => {
    const stop = await placed();
    await desk.settle();
    const off = () => Promise.reject(new Error('no such block'));
    Object.assign(chain, { latest: off, accountOf: off });
    expect(await desk.view(WALLET)).toMatchObject({
      late: true,
      account: expect.stringMatching(new RegExp(ACCOUNT, 'i')),
      plans: [{ id: stop.id }],
    });
    expect(await answer(desk.view('0x00000000000000000000000000000000000000bb'))).toBe('onchain_desk.chain_unavailable');
  });
});

describe('a trade that is written down while the page is being read', () => {
  it('is never shown without its amounts', async () => {
    const stop = await placed();
    await desk.settle();
    desk.setPrice(1_790);
    const uid = await uidOf(stop);
    // For the page a signed order is a row with this number, whoever signed it.
    await sql`INSERT INTO app_data (hash, document) VALUES ('0x01', '{}')`;
    await sql`
      INSERT INTO signed_orders (uid, wallet, kind, sell_token, buy_token, sell_units, buy_units, valid_to, app_data, signature, state)
      VALUES (${uid}, ${WALLET}, 'limit', ${WETH.address}, ${USDC.address}, ${eth(1).toString()}, ${usdc(1_700).toString()},
              ${(chain.time + 86_400).toString()}, '0x01', '0x', 'open')`;
    await desk.settle();
    expect(chain.settle(uid, ACCOUNT, stop.params, stop.schedule)).toBe(true);

    before.cursor = desk.settle;
    expect(await orderViews(desk.app, { uid })).toMatchObject([{ state: 'open', fill: null }]);
    expect(before.cursor).toBeNull();
    expect(await orderViews(desk.app, { uid })).toMatchObject([{ state: 'filled', fill: { sold: '1' } }]);
  });
});

describe('a stop whose price is too old', () => {
  const noteOf = async (id: Hex) => (await desk.view(WALLET)).plans.find((p) => p.id === id)?.note;
  // Catches: somebody relies on a stop that sells nothing, and nobody tells them, neither then nor afterwards.
  it('says so as long as it is so, and from when to when it was once it works again', async () => {
    desk.setPrice(2_000);
    const priced = chain.time;
    const { id } = await placed();
    await desk.settle();
    expect(await noteOf(id)).toBeNull();
    const last = chain.time;
    chain.goTo(priced + 7_000);
    await desk.settle();
    expect(await noteOf(id)).toBeNull();
    chain.goTo(last + 9_000);
    await desk.settle();
    expect(await noteOf(id)).toMatch(/^There is no price now that is new enough to go by, so this stop cannot sell/);
    desk.setPrice(1_900);
    const again = chain.time;
    await desk.settle();
    const minute = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 16).replace('T', ' ');
    const note = await noteOf(id);
    expect(note).toBe(
      `This stop works again. From ${minute(priced + 7_200)} UTC to ${minute(again)} UTC there was no price new enough to go by, so it could not sell.`,
    );
    // One that was placed after that has nothing to say.
    const later = await placed('1700');
    await desk.settle();
    expect(await noteOf(later.id)).toBeNull();
    expect(await noteOf(id)).toBe(note);
  });

  // Catches: a stop that sells nothing for want of a price, while its page names another reason, or none, because of what else is short.
  it('says so first where something else is in its way too, and each stop says it', async () => {
    desk.setPrice(2_000);
    const first = await placed();
    await desk.settle();
    const stops = [first, await placed('1700')];
    await desk.settle();
    const notes = () => Promise.all(stops.map((s) => noteOf(s.id)));
    desk.approve(WETH, WALLET, eth(1));
    await desk.settle();
    const short = await notes();
    for (const note of short) expect(note).toMatch(/^CoW Protocol may take 1 WETH, and your running orders need 2\./);
    chain.goTo(chain.time + 9_000);
    await desk.settle();
    for (const [i, note] of (await notes()).entries()) {
      expect(note).toMatch(/^There is no price now that is new enough to go by, so this stop cannot sell/);
      expect(note).toContain(short[i]);
    }
    // That a price is there again is no news as long as something else is in the way.
    desk.setPrice(1_900);
    await desk.settle();
    expect(await notes()).toEqual(short);
  });
});

describe('7: we are a little behind', () => {
  it.each([12, 3])('%s blocks: the page says that orders may be missing, and advises no lower approval', async (count) => {
    const stop = await placed();
    blocks(count);
    const view = await desk.view(WALLET);
    expect(view).toMatchObject({ late: true, plans: [], balances: [{}, { allowedForPlans: '1', planApproval: 'unknown' }] });
    await desk.settle();
    expect(await desk.view(WALLET)).toMatchObject({ late: false, plans: [{ id: stop.id }], balances: [{}, { planApproval: 'right' }] });
  });

  it('an order in the newest block: we are up to date, and still nothing is advised', async () => {
    await placed();
    const view = await desk.view(WALLET);
    expect(view.balances[1]).toMatchObject({ allowedForPlans: '1', planApproval: 'unknown' });
  });

  it('with every order read, an approval that nothing uses is still named', async () => {
    desk.approve(WETH, WALLET, eth(2));
    await desk.settle();
    expect((await desk.view(WALLET)).balances[1]).toMatchObject({ planApproval: 'high' });
  });
});

describe('7: money that waits', () => {
  // Catches: money that a stopped order left behind, kept back by another order of the same coin that needs none of it.
  it('comes home while another order of that coin goes on, and what that one has fetched stays', async () => {
    const stopped = await placed('1800');
    await desk.settle();
    const goesOn = await placed('1750');
    await desk.settle();
    const fetches = (order: Stop) => chain.send(ACCOUNT, COW.poller.address, fundingCall(order.schedule)).ok;
    desk.setPrice(1_790);
    chain.goTo(chain.time + 12);
    expect(fetches(stopped)).toBe(true);
    await desk.settle();
    expect((await desk.view(WALLET)).balances[1]).toMatchObject({ account: '1', home: 'order', free: '0' });
    for (const s of (await desk.end(WALLET, stopped.id)).steps) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
    await desk.settle();
    expect((await desk.view(WALLET)).balances[1]).toMatchObject({ account: '1', home: 'free', free: '1' });

    // Now the other one fetches too. Just the first one's money comes, and that order can still trade.
    desk.setPrice(1_740);
    chain.goTo(chain.time + 12);
    const early = (await desk.home(WALLET)).steps[0]!;
    expect(fetches(goesOn)).toBe(true);
    expect(chain.send(WALLET, early.to, early.data).ok, 'drafted before the other one fetched').toBe(false);
    await desk.settle();
    expect((await desk.view(WALLET)).balances[1]).toMatchObject({ account: '2', home: 'free', free: '1' });
    for (const s of (await desk.home(WALLET)).steps) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
    expect(await chain.balance(WETH.address, ACCOUNT)).toBe(eth(1));
    await desk.settle();
    expect(await desk.view(WALLET)).toMatchObject({ balances: [{}, { account: '1', home: 'order', free: '0' }] });
    expect(await answer(desk.home(WALLET))).toBe('onchain_desk.nothing_waiting');
    expect(chain.settle(await uidOf(goesOn), ACCOUNT, goesOn.params, goesOn.schedule)).toBe(true);
  });

  // Catches: a transaction drafted long ago that takes what an order has fetched since, because the amount happens to be the same again.
  it('each draft counts once, also when the account holds just as much again', async () => {
    const stopped = await placed('1800');
    await desk.settle();
    const goesOn = await placed('1750');
    const fetches = (order: Stop) => chain.send(ACCOUNT, COW.poller.address, fundingCall(order.schedule)).ok;
    desk.setPrice(1_790);
    chain.goTo(chain.time + 12);
    expect(fetches(stopped)).toBe(true);
    await desk.settle();
    for (const s of (await desk.end(WALLET, stopped.id)).steps) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
    await desk.settle();
    const [old, now] = [(await desk.home(WALLET)).steps[0]!, (await desk.home(WALLET)).steps[0]!];
    expect(chain.send(WALLET, now.to, now.data).ok).toBe(true);
    desk.setPrice(1_740);
    chain.goTo(chain.time + 12);
    expect(fetches(goesOn)).toBe(true);
    expect(await chain.balance(WETH.address, ACCOUNT)).toBe(eth(1));
    expect(chain.send(WALLET, old.to, old.data).ok).toBe(false);
    expect(chain.settle(await uidOf(goesOn), ACCOUNT, goesOn.params, goesOn.schedule)).toBe(true);
  });

  // Catches: the same, when no other draft came between: one order sells what waited, and another fetches just as much.
  it('nor does an old draft take what an order fetched after another one sold what waited', async () => {
    const sells = await placed('1800');
    await desk.settle();
    const fetches = await placed('1750');
    chain.give(WETH, ACCOUNT, eth(1));
    await desk.settle();
    const old = (await desk.home(WALLET)).steps[0]!;
    desk.setPrice(1_740);
    chain.goTo(chain.time + 12);
    expect(chain.settle(await uidOf(sells), ACCOUNT, sells.params, null)).toBe(true);
    expect(chain.send(ACCOUNT, COW.poller.address, fundingCall(fetches.schedule)).ok).toBe(true);
    expect(await chain.balance(WETH.address, ACCOUNT)).toBe(eth(1));
    expect(chain.send(WALLET, old.to, old.data).ok).toBe(false);
    expect(chain.settle(await uidOf(fetches), ACCOUNT, fetches.params, fetches.schedule)).toBe(true);
  });

  it('is free only once the sale is final', async () => {
    const stop = await placed();
    chain.give(WETH, ACCOUNT, eth(0.5));
    desk.setPrice(1_790);
    expect(chain.settle(await uidOf(stop), ACCOUNT, stop.params, stop.schedule)).toBe(true);
    await desk.settle();
    expect(await desk.view(WALLET)).toMatchObject({ plans: [{ state: 'settling' }], balances: [{}, { account: '0.5', home: 'order' }] });
    expect(await answer(desk.home(WALLET))).toBe('onchain_desk.nothing_waiting');
    await desk.pass(1_000, 60);
    expect(await desk.view(WALLET)).toMatchObject({ plans: [{ state: 'finished' }], balances: [{}, { home: 'free' }] });
    expect(typeof (await answer(desk.home(WALLET)))).toBe('object');
  });

  it('is free only once the cancelling is final, or when the order is stopped', async () => {
    const first = await placed();
    await desk.settle();
    const second = await placed('1750');
    chain.give(WETH, ACCOUNT, eth(0.5));
    desk.setPrice(1_740);
    for (const stop of [first, second]) expect(desk.asAccount(WALLET, [invalidate(await uidOf(stop))]).ok).toBe(true);
    await desk.settle();
    expect((await desk.view(WALLET)).balances[1]).toMatchObject({ home: 'order' });
    for (const s of (await desk.end(WALLET, first.id)).steps) chain.send(WALLET, s.to, s.data);
    await desk.settle();
    expect((await desk.view(WALLET)).balances[1]).toMatchObject({ home: 'order' });
    await desk.pass(1_000, 60);
    expect((await desk.view(WALLET)).balances[1]).toMatchObject({ home: 'free' });
  });
});

// Catches: "stopped for good" while the network can still take the stopping back, and then the order sells after all.
describe('an order that was stopped', () => {
  it('is over only when that stands in a final block, and runs on when the network takes it back', async () => {
    const stop = await placed();
    await desk.pass(1_000, 60);
    const ends = async () => {
      for (const s of (await desk.end(WALLET, stop.id)).steps) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
      await desk.settle();
    };
    expect((await desk.view(WALLET)).plans).toMatchObject([{ state: 'active', settled: false }]);
    const before = chain.newest;
    await ends();
    expect((await desk.view(WALLET)).plans).toMatchObject([
      { state: 'stopped', settled: false, note: expect.stringContaining('not in a final block yet') },
    ]);
    chain.rewind(before);
    await desk.settle();
    expect((await desk.view(WALLET)).plans).toMatchObject([{ state: 'active', settled: false }]);
    await ends();
    await desk.pass(1_000, 60);
    expect((await desk.view(WALLET)).plans).toMatchObject([{ state: 'stopped', settled: true, note: null }]);
  });

  // Catches: a repeated order called over because one of its numbers was cancelled. When blocks from before a part are replaced by others with
  // another price, the part has a second number that can trade.
  it('and a repeated one only when no order that its part can give is left', async () => {
    const { steps, planId, firstAt } = await weekly();
    for (const s of steps) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
    chain.goTo(firstAt - 200);
    await desk.scan();
    const before = chain.newest;
    chain.goTo(firstAt + 10);
    await desk.pass(60);
    const [first] = desk.book.held.keys();
    const plan = async () => (await desk.view(WALLET)).plans.find((p) => p.id === planId);
    // The blocks since then are replaced by others, in which the price moved before the part began.
    chain.rewind(before, true);
    desk.setPrice(1_900);
    chain.goTo(firstAt + 200);
    expect(desk.asAccount(WALLET, [invalidate(first as Hex)]).ok).toBe(true);
    await desk.scan();
    // Even before the second one was passed on, and also once the cancelling is final.
    expect(await plan()).toMatchObject({ state: 'active', settled: false });
    await desk.pass(1_000, 60);
    expect(await plan()).toMatchObject({ state: 'active', settled: false });
    expect(desk.book.held.size).toBe(2);
    const second = [...desk.book.held.keys()].find((uid) => uid !== first)!;
    expect(desk.asAccount(WALLET, [invalidate(second)]).ok).toBe(true);
    await desk.settle();
    expect(await plan()).toMatchObject({
      state: 'stopped',
      settled: false,
      canStop: true,
      note: expect.stringContaining('not in a final block yet'),
    });
    await desk.pass(1_000, 60);
    expect(await plan()).toMatchObject({
      state: 'stopped',
      settled: true,
      canStop: true,
      note: expect.stringContaining('nothing more of it can trade'),
    });
  });

  it('or that sold, or whose time ran out, is over only then as well', async () => {
    const sold = await placed();
    await desk.settle();
    await placed('1700');
    await desk.pass(1_000, 60);
    chain.give(WETH, ACCOUNT, eth(1));
    desk.setPrice(1_790);
    expect(chain.settle(await uidOf(sold), ACCOUNT, sold.params, sold.schedule)).toBe(true);
    desk.setPrice(2_000);
    await desk.settle();
    const of = async (id: Hex) => (await desk.view(WALLET)).plans.find((p) => p.id === id);
    expect(await of(sold.id)).toMatchObject({ state: 'settling', settled: false });
    await desk.pass(1_000, 60);
    expect(await of(sold.id)).toMatchObject({ state: 'finished', settled: true });
    const ran = (await desk.view(WALLET)).plans.find((p) => p.id !== sold.id)!;
    expect(ran).toMatchObject({ state: 'active', settled: false });
    chain.goTo(ran.endsAt + 5);
    await desk.settle();
    expect(await of(ran.id as Hex)).toMatchObject({ state: 'finished', settled: false });
    await desk.pass(1_000, 60);
    expect(await of(ran.id as Hex)).toMatchObject({ state: 'finished', settled: true });
  });
});

// Catches: "over for good", and an hour later "active", because the way it was ended leaves no event and no node could be asked.
describe('an order that was said to be over for good, when no node can be asked any more', () => {
  const nobodyKnows = (): void => {
    chain.keepsState = 128;
    blocks(450);
  };

  it('is still over, also when it was ended without us', async () => {
    const stop = await placed();
    await desk.settle();
    const { withoutUs } = await desk.view(WALLET);
    for (const s of withoutUs.end) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
    await desk.pass(1_000, 60);
    expect((await desk.view(WALLET)).plans).toMatchObject([{ id: stop.id, state: 'stopped', settled: true }]);
    nobodyKnows();
    expect(await desk.view(WALLET)).toMatchObject({ late: true, balances: [], plans: [{ id: stop.id, state: 'stopped' }] });
  });

  it('runs when its owner made the same one again', async () => {
    const stop = await placed();
    await desk.settle();
    for (const s of (await desk.end(WALLET, stop.id)).steps) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
    await desk.pass(1_000, 60);
    expect((await desk.view(WALLET)).plans).toMatchObject([{ state: 'stopped', settled: true }]);
    const again = { params: stop.params, epoch: 1n, wallet: WALLET, account: ACCOUNT, sellToken: WETH.address, allow: eth(1) };
    expect(desk.asAccount(WALLET, startCalls(again)).ok).toBe(true);
    await desk.settle();
    expect((await desk.view(WALLET)).plans).toMatchObject([{ state: 'active', settled: false }]);
    nobodyKnows();
    expect(await desk.view(WALLET)).toMatchObject({ late: true, plans: [{ id: stop.id, state: 'active' }] });
  });
});

describe('2: one of our nodes stands still for a quarter of an hour', () => {
  // Catches: the clock of a node that stands still, by which an order that is over had not begun.
  it('an order whose time is over stays over, whichever node answers', async () => {
    const { steps, planId, endsAt } = await weekly();
    for (const s of steps) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
    await desk.settle();
    chain.standStill();
    chain.goTo(endsAt + 5);
    await desk.pass(1_200, 60);
    const plan = async () => (await desk.view(WALLET)).plans.find((p) => p.id === planId);
    expect(await plan()).toMatchObject({ state: 'finished', settled: true });
    chain.nodes = ['still', 'fine', 'fine', 'fine'];
    for (let i = 0; i < 4; i++) expect(await plan()).toMatchObject({ state: 'finished', settled: true, parts: [{ state: 'missed' }] });
  });

  it('a stop whose price has fallen is offered in the first round, whichever node answers', async () => {
    for (let round = 0; round < 15; round++) {
      const stop = await placed();
      await desk.settle();
      chain.standStill();
      for (let i = 0; i < 15; i++) chain.goTo(chain.time + 60);
      desk.setPrice(1_790);
      await desk.settle();
      const uid = await uidOf(stop);
      chain.nodes = ['fine', 'still'];
      // The first question may go to the one that stands still. After a good answer it can't take us back.
      for (let i = 0; i < 40 && !desk.book.held.has(uid); i++) await desk.pass(1, 1);
      expect(desk.book.held.has(uid)).toBe(true);
      chain.nodes = ['still', 'still', 'still', 'fine'];
      desk.book.held.clear();
      let rounds = 0;
      for (; rounds < 70 && !desk.book.held.has(uid); rounds++) await desk.pass(2, 2);
      // It is offered again every minute, and only a round without any newer block may be lost.
      expect(rounds).toBeLessThan(70);
      chain.nodes = [];
      for (const s of (await desk.end(WALLET, stop.id)).steps) chain.send(WALLET, s.to, s.data);
      desk.setPrice(2_000);
      await desk.settle();
    }
  });

  it('a stop that was cancelled on the chain is never offered again', async () => {
    const stop = await placed();
    desk.setPrice(1_790);
    await desk.pass(60);
    const uid = await uidOf(stop);
    expect(desk.book.held.has(uid)).toBe(true);
    chain.standStill();
    expect(desk.asAccount(WALLET, [invalidate(uid)]).ok).toBe(true);
    await desk.pass(60);
    desk.book.held.clear();
    chain.nodes = ['fine', 'still'];
    await desk.pass(900, 20);
    expect(desk.book.held.has(uid)).toBe(false);
  });
});

describe('1: a node that has a block and leaves out what was reported in it', () => {
  it('once, in the middle of a stretch: the order is there all the same', async () => {
    const from = chain.newest;
    const stop = await placed();
    blocks(15);
    for (let n = from + 1n; n <= chain.newest; n++) chain.leftOut.set(chain.block_(n)!.hash, 1);
    await desk.scan();
    await desk.scan();
    expect(await desk.view(WALLET)).toMatchObject({ late: false, plans: [{ id: stop.id, state: 'active' }] });
  });

  it('in the newest blocks: nothing is advised and nothing is made while that may be so', async () => {
    Object.assign(desk.app.settings, { logsAgainMs: 60_000 });
    await placed();
    const { hash } = chain.block_(chain.newest)!;
    chain.leftOut.set(hash, 5);
    expect((await desk.view(WALLET)).balances[1]).toMatchObject({ planApproval: 'unknown' });
    expect(await answer(desk.approvals(WALLET))).toBe('onchain_desk.still_counting');
  });
});

it('6: a first look at a node that is behind its own final block begins nowhere, and the next one does', async () => {
  await sql`TRUNCATE scan_cursor, scan_checkpoints`;
  blocks(100);
  const { latest } = chain;
  const early = chain.block_(20n)!;
  chain.latest = async () => early;
  await scanOnce(desk.app, 60n);
  expect(await sql`SELECT * FROM scan_cursor`).toHaveLength(0);
  chain.latest = latest;
  await scanOnce(desk.app, 60n);
  expect(await sql`SELECT * FROM scan_cursor`).toHaveLength(1);
});

it('3: what a person does after a node on a dead branch, as README.md says: with these tables empty everything is read anew', async () => {
  const [sold, open] = [await placed(), (await desk.settle(), await placed('1500'))];
  desk.setPrice(1_790);
  expect(chain.settle(await uidOf(sold), ACCOUNT, sold.params, sold.schedule)).toBe(true);
  await desk.pass(1_000, 60);
  await desk.settle();
  const before = await desk.view(WALLET);
  expect(before.plans.map((p) => p.state).sort()).toEqual(['active', 'finished']);
  expect(before.plans.map((p) => p.id)).toContain(open.id);
  await sql`TRUNCATE scan_cursor, scan_checkpoints, plans, elsewhere, schedules, fundings, fills, invalidated`;
  // The final block is asked for once a minute.
  await desk.pass(130);
  await desk.settle();
  const { plans, balances, late } = await desk.view(WALLET);
  expect({ plans, balances, late }).toEqual({ plans: before.plans, balances: before.balances, late: false });
});

describe('the network replaces the blocks of ten minutes, and the new ones are younger by their own time', () => {
  // The real network never goes back so far. A test chain does, and after that nothing may cling to a block that is gone.
  async function replaced(blocksAfter: number, seconds: number, work: () => void | Promise<void>): Promise<void> {
    const from = Number(chain.newest);
    await work();
    chain.rewind(BigInt(from), true);
    chain.mine(blocksAfter, seconds);
  }

  it('a stop whose sale is gone is offered again within minutes', async () => {
    const stop = await placed();
    desk.setPrice(1_790);
    await desk.pass(60);
    const uid = await uidOf(stop);
    expect(desk.book.held.has(uid)).toBe(true);
    await replaced(40, 2, async () => {
      expect(chain.settle(uid, ACCOUNT, stop.params, stop.schedule)).toBe(true);
      await desk.pass(600, 60);
    });
    desk.book.held.clear();
    await desk.pass(300, 20);
    expect(desk.book.held.has(uid)).toBe(true);
  });

  it('the page says that we are catching up, and shows balances again when we have', async () => {
    const stop = await placed();
    await desk.settle();
    desk.setPrice(1_790);
    await desk.pass(60);
    const uid = await uidOf(stop);
    await replaced(40, 2, async () => {
      expect(chain.settle(uid, ACCOUNT, stop.params, stop.schedule)).toBe(true);
      await desk.pass(600, 60);
    });
    await desk.scan();
    // Forty blocks are more than the page walks for one question.
    expect(await desk.view(WALLET)).toMatchObject({ late: true, balances: [] });
    await desk.scan();
    expect(await desk.view(WALLET)).toMatchObject({ late: false, plans: [{ state: 'active' }] });
  });
});

describe('we count on while somebody looks at the page', () => {
  it.each([1, 25])(
    'an order that is counted at that very moment, %s blocks after the last look, is never shown as stopped',
    async (count) => {
      const stop = await placed();
      blocks(count);
      // The position we had counted to is read first. Then the order is counted, and only then the orders are read.
      const { accountOf: ask } = chain;
      chain.accountOf = async (wallet) => {
        chain.accountOf = ask;
        await desk.scan();
        return ask(wallet);
      };
      const { plans } = await desk.view(WALLET);
      for (const p of plans) expect(p).toMatchObject({ id: stop.id, state: 'active' });
      expect(await desk.view(WALLET)).toMatchObject({ plans: [{ id: stop.id, state: 'active' }] });
    },
  );
});

describe('an order that is due goes out within a few rounds', () => {
  const due = async (): Promise<Hex> => {
    const stop = await placed();
    await desk.settle();
    desk.setPrice(1_790);
    return uidOf(stop);
  };
  const rounds = async (uid: Hex): Promise<number> => {
    for (let i = 1; i <= 10; i++) {
      await desk.pass(12, 12);
      if (desk.book.held.has(uid)) return i;
    }
    return Infinity;
  };

  it('after a restart, a minute or two hours later, and also while everything since then is still to be counted', async () => {
    for (const away of [0, 5, 90, 600]) {
      desk.book.held.clear();
      const uid = await due();
      blocks(away);
      if (away > 0) desk.setPrice(1_790);
      desk.restart();
      // The relay alone, before one more block is counted.
      await desk.relay.tick();
      await desk.relay.quiet();
      expect(desk.book.held.has(uid), `${away} blocks later`).toBe(true);
      desk.setPrice(2_000);
      for (let i = 0; i < 12; i++) await desk.settle();
      for (const plan of (await desk.view(WALLET)).plans.filter((p) => p.canStop))
        for (const s of (await desk.end(WALLET, plan.id)).steps) chain.send(WALLET, s.to, s.data);
      await desk.settle();
    }
  });

  it.each([
    ['the network goes on in time', false, 1],
    ['the network goes on in time and we start anew', false, 1],
    ['a test chain is set back in time', true, 40],
  ])('after replaced blocks: %s', async (what, clockToo, longer) => {
    const uid = await due();
    await desk.pass(24, 12);
    expect(desk.book.held.has(uid)).toBe(true);
    const from = chain.newest;
    await desk.pass(120, 12);
    chain.rewind(from, clockToo);
    chain.mine(12 + longer, 2);
    if (what.includes('anew')) desk.restart();
    desk.book.held.clear();
    // It was offered a moment ago, and is offered again a minute after that at the latest.
    expect(await rounds(uid)).toBeLessThanOrEqual(6);
  });
});
