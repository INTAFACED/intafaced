import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FINAL_AFTER } from './support/chain.js';
import { nodesBefore, type Nodes } from './support/nodes.js';
import { until, usd, World } from './support/world.js';

/** How a node is asked what is in a wallet: `balanceOf(address)`. */
const BALANCE = '0x70a08231';

let w: World;
let nodes: Nodes;
beforeAll(async () => {
  w = await World.create();
  nodes = await nodesBefore(w.chain.url);
  w.env.GET_PAID_RPC_URL = nodes.url;
  await w.start();
});
afterAll(async () => {
  await w.stop();
  nodes.stop();
});

/** The service goes on asking, whatever it is told. */
const asksAgain = (times: number) => {
  const before = nodes.heads;
  return until('the service to ask again', () => nodes.heads, { good: (n) => n >= before + times });
};

describe('several nodes behind one address', () => {
  it('a paid week and its next signed week wait for matching block times', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week' });
    const sam = await w.stranger(150);
    const id = await w.buy(sam, offer.code);
    await w.join(sam, id);
    await w.until('the paid week', sam, id, (p) => p.state === 'on');
    const before = w.app.head?.time ?? 0n;
    for (const times of [1, 8]) {
      nodes.early = times;
      try {
        await asksAgain(times * 2 + 4);
        expect(nodes.early).toBe(0);
        expect(w.app.head?.time).toBeLessThan(before + 86_400n);
        const purchase = await w.read(sam, id);
        expect(purchase.seat?.state).toBe('in');
        expect(purchase.payments[1]?.state).toBe('planned');
      } finally {
        nodes.early = 0;
      }
    }
    await w.wait(7n * 86_400n + 60n);
    await w.until('the following week', sam, id, (p) => p.payments[1]?.state === 'arrived');
    expect(await w.balance(maya)).toBe(usd(100));
  });

  it('a payment that is gone from the chain is never certain, however long one of them still shows it', async () => {
    const maya = await w.person('maya');
    const offer = await w.offer(maya);
    const sam = await w.stranger(50);
    await w.chain.finish();
    const id = await w.buy(sam, offer.code);
    await w.until('it to be there', sam, id, (p) => p.payments[0]?.state === 'arrived');
    await w.rounds(2);
    nodes.stuck = true;
    await w.chain.replace(FINAL_AFTER / 2);
    expect(await w.balance(maya)).toBe(0n);
    await w.finish();
    await w.rounds(3);
    expect((await w.read(sam, id)).payments[0]?.state).toBe('arrived');
    // The other node answers again. What was signed goes out once more, and arrives once.
    nodes.stuck = false;
    await until('it to arrive', () => w.balance(maya), { good: (has) => has === usd(50) });
    await w.finish();
    await w.until('it to be certain', sam, id, (p) => p.payments[0]?.state === 'paid');
    expect(await w.chain.transfers(sam.wallet.address, maya.wallet.address)).toEqual([usd(50)]);
  });

  it('one that is behind says nothing about now, and takes nothing back that is there', async () => {
    const maya = await w.person('maya');
    const offer = await w.offer(maya);
    const sam = await w.stranger(50);
    const id = await w.buy(sam, offer.code);
    await w.until('it to be there', sam, id, (p) => p.payments[0]?.state === 'arrived');
    await w.wait(3_600n);
    const { time, final } = w.app.head ?? {};
    nodes.behind = 3;
    // A round that had begun before may still end well.
    await asksAgain(4);
    const { sawAt } = w.app;
    await asksAgain(6);
    // It has said nothing about now, and nothing that was known is unknown.
    expect(w.app).toMatchObject({ sawAt, head: { time, final } });
    expect((await w.read(sam, id)).payments[0]?.state).toBe('arrived');
    nodes.behind = 0;
    await w.finish();
    await w.until('it to be certain', sam, id, (p) => p.payments[0]?.state === 'paid');
    expect(await w.balance(maya)).toBe(usd(50));
  });

  it('a branch that takes another one’s place brings its own time, and whoever buys then is charged then', async () => {
    const maya = await w.person('maya');
    const offer = await w.offer(maya);
    await w.wait(7n * 86_400n);
    const { time = 0n } = w.app.head ?? {};
    // The week was in the blocks that are gone.
    await w.chain.replace(FINAL_AFTER / 2);
    const { timestamp } = await w.chain.read.getBlock();
    await until('the service to see its time', () => w.app.head?.time ?? 0n, {
      good: (now) => (timestamp < time ? now < time : now >= time),
    });
    const { offer: club } = await w.club(maya, { every: 'week' });
    const [sam, kim] = await Promise.all([w.stranger(50), w.stranger(50)]);
    const [once, week] = await Promise.all([w.buy(sam, offer.code), w.buy(kim, club.code)]);
    await w.join(kim, week);
    await w.until('one payment', sam, once, (p) => p.payments[0]?.state === 'arrived');
    await w.until('the first week', kim, week, (p) => p.payments[0]?.state === 'arrived');
  });

  it('a yes counts for the days that were read, and never for others that took their place meanwhile', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week' });
    const paidUntil = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const { members } = await w.ok(maya, call.MEMBERS_BRING, { params: { id: offer.id }, body: { people: [{ name: '@tom', paidUntil }] } });
    const invite = members[0]?.invite ?? '';
    const tom = await w.stranger(500);
    const opens = async () => {
      const id = randomUUID();
      const body = { id, wallet: tom.wallet.address, invite };
      return { id, ...(await w.ok(tom, call.OPEN_BUYS_CREATE, { params: { code: offer.code }, body })) };
    };
    // The day they had paid for is over, so what they pay for begins when they open it.
    await w.wait(31n * 86_400n);
    const first = await opens();
    const body = await w.signed(tom.wallet, first.toSign);
    await w.wait(60n);
    const held = nodes.hold(BALANCE);
    const yes = w.no(tom, call.OPEN_BUY_SIGN, { params: { id: first.id }, body });
    await held.asked;
    const second = await opens();
    expect(second.toSign[0]?.id).toBe(first.toSign[0]?.id);
    held.go();
    expect(await yes).toBe('404 get_paid.not_found');
    expect((await w.read(tom, second.id)).state).toBe('to_sign');
    await w.sign(tom, second.id, second.toSign);
    await w.join(tom, second.id);
    await w.until('the first week', tom, second.id, (p) => p.payments[0]?.state === 'arrived');
    expect(await w.balance(maya)).toBe(usd(50));
  });

  it('the same money promised twice arrives once, and nobody is told before that it has', async () => {
    const maya = await w.person('maya');
    const offer = await w.offer(maya);
    const sam = await w.stranger(50);
    // It is signed here and on its way out. In that moment the whole wallet goes to somebody else.
    const held = nodes.hold('eth_sendRawTransaction');
    const id = await w.buy(sam, offer.code);
    await held.asked;
    await w.chain.empty(sam.wallet.address);
    const said: string[] = [];
    const looks = async () => {
      const now = await w.read(sam, id);
      said.push(`${now.state} ${now.payments[0]?.state}`);
      return now;
    };
    await looks();
    held.go();
    await until('the wallet to be short', looks, { good: (p) => p.payments[0]?.why === 'money' });
    await w.rounds(3);
    await looks();
    expect(said.filter((s) => !/^going (sending|held)$/.test(s))).toEqual([]);
    expect([await w.balance(maya), (await w.ok(maya, call.MORNING_READ)).came]).toEqual([0n, []]);
    await w.chain.mint(sam.wallet.address, usd(50));
    await until('it to go by itself', () => w.balance(maya), { good: (has) => has === usd(50) });
    await w.rounds(3);
    expect(await w.chain.transfers(sam.wallet.address, maya.wallet.address)).toEqual([usd(50)]);
  });
});
