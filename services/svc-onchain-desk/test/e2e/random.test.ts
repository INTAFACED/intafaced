import { appendFileSync } from 'node:fs';
import type { Step, WalletView } from '@intafaced/onchain-desk-contract';
import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { parseAbi, toHex, type Address, type Hex, maxUint256 } from 'viem';
import { COW } from '../../src/chain/network.js';
import { Chain } from '../../src/chain/chain.js';
import { SETTLEMENT_ABI } from '../../src/cow/abi.js';
import { digestInUid, onTheWire, orderUid } from '../../src/cow/order.js';
import {
  encodeRepeat,
  fundingCall,
  planId,
  removeCall,
  scheduleId,
  startCalls,
  throughAccount,
  type PlanParams,
} from '../../src/cow/plan.js';
import { USDC, WETH } from '../support/local-chain.js';
import { eth, usdc, World, type Customer } from '../support/world.js';
import { storySeeds } from '../../../../tooling/vitest/seeds.mjs';
import { ABOUT } from '../support/failed.js';

/**
 * Several orders of one wallet share its order account while everything happens in a random order: strangers fetch the money, solvers
 * fill with and without fetching it, prices jump and break, blocks are replaced, another app uses the same account, the customer
 * stops and withdraws and sends some of it late, and in some runs our server dies. The judge is the chain, never our own tables:
 *
 * - nothing the customer sends for us takes money from an order that still needs it
 * - in the end everything that waited is home, to the last unit
 * - what the page says about each order is what the chain says
 *
 * RUNS sets how many, SEED where to begin, RUNS_LOG a file for one line about each. A failure names its seed: SEED=<it> RUNS=1 repeats it.
 */
const RUNS = Number(process.env.RUNS ?? 10);
const SEEDS = storySeeds({ count: RUNS, from: process.env.SEED, failed: [133892868, 948058384, 383868492], about: ABOUT });
const STEPS = 26;
const FUNDED = parseAbi(['function funded(bytes32 id, bytes32 digest) view returns (bool)']);

let w: World;
let chain: Chain;
let thief: Customer;
beforeAll(async () => {
  w = await World.create(inject('postgres'));
  chain = new Chain(w.chain.url, 1_000);
  thief = await w.customer();
});
afterAll(() => w?.stop());

/** The same numbers for the same seed. */
function numbers(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const whole = (low: number, high: number) => low + Math.floor(next() * (high - low + 1));
  return { next, whole, one: <T>(list: readonly T[]): T | undefined => list[whole(0, list.length - 1)] };
}

interface Order {
  readonly id: Hex;
  readonly schedule: Hex;
  readonly params: PlanParams;
  readonly ours: boolean;
}
/** One order as CoW knows it: a part of a repeated order, or a stop. */
interface Seen {
  readonly by: Order;
  readonly uid: Hex;
  readonly token: Address;
  readonly units: bigint;
  readonly validTo: number;
}

class Run {
  private readonly orders: Order[] = [];
  private readonly seen = new Map<Hex, Seen>();
  private readonly late: Step[][] = [];
  private gifts = { [USDC.address]: 0n, [WETH.address]: 0n };
  private snapshot: Hex | null = null;
  private view!: WalletView;
  private price = 2_000;
  readonly log: string[] = [];
  private c!: Customer;
  private account!: Address;
  private held = 0n;

  constructor(private readonly r: ReturnType<typeof numbers>) {}

  /** Notes which order each of them gives now, as CoW's contract says. */
  private async look(): Promise<void> {
    for (const by of this.orders) {
      const asked = await chain.ask(this.account, by.params).catch(() => null);
      const order = asked?.at === 'order' ? onTheWire(asked.order) : null;
      if (order === null) continue;
      const uid = orderUid(order, this.account);
      this.seen.set(uid, { by, uid, token: order.sellToken as Address, units: BigInt(order.sellAmount), validTo: order.validTo });
    }
  }

  /** How much of what running orders have paid for is missing from the account. */
  private async missing(): Promise<Record<string, bigint>> {
    const now = await w.chain.now();
    const needs: Record<string, bigint> = { [USDC.address]: 0n, [WETH.address]: 0n };
    for (const s of this.seen.values()) {
      if (s.validTo < now || (await chain.filled(s.uid)).at !== 'nothing' || !(await chain.planAgreed(this.account, s.by.id))) continue;
      const args = [s.by.schedule, digestInUid(s.uid)] as const;
      if (await w.chain.client.readContract({ address: COW.poller.address, abi: FUNDED, functionName: 'funded', args }))
        needs[s.token]! += s.units;
    }
    for (const token of [USDC, WETH]) {
      const short = needs[token.address]! - (await this.c.units(token, this.account));
      needs[token.address] = short > 0n ? short : 0n;
    }
    return needs;
  }

  /** The customer sends what we drafted, now or long after. It may fail; it may not cost another order its money. */
  private async sends(steps: readonly Step[], what: string): Promise<void> {
    await this.look();
    const before = await this.missing();
    const ended: string[] = [];
    for (const step of steps) ended.push((await this.c.send(step.to, step.data)).status);
    const after = await this.missing();
    this.log.push(`${what}: ${ended.join(', ') || 'nothing to send'}`);
    for (const token of [USDC, WETH])
      expect(after[token.address]! <= before[token.address]!, `${what} took money that an order needs`).toBe(true);
  }

  private async draft<T extends { steps: Step[] }>(path: string, body: object): Promise<T | null> {
    const answer = await w.call<T>('POST', path, body);
    if (answer.status === 200) return answer.body;
    // Whatever the state, it is an answer of ours, not a fault.
    expect(answer.status, `${path}: ${JSON.stringify(answer.body)}`).toBeLessThan(500);
    this.log.push(`${path.slice(0, 20)}: ${answer.body.error?.code}`);
    return null;
  }
  /** As the page does: waits until the last transaction is counted. */
  private async settled(): Promise<void> {
    await w.settled();
  }

  private async place(): Promise<void> {
    await this.settled();
    const { r, c } = this;
    const stop = r.next() < 0.4;
    const every = r.whole(2, 5) * 300;
    const body = stop
      ? {
          wallet: c.address,
          sellToken: WETH.address,
          buyToken: USDC.address,
          sellAmount: `0.${r.whole(1, 5)}`,
          trigger: String(r.whole(Math.floor(this.price * 0.8), this.price - 5)),
          slippageBps: 1_000,
          validForSeconds: r.whole(1, 3) * 3_600,
        }
      : {
          wallet: c.address,
          sellToken: USDC.address,
          buyToken: WETH.address,
          // Few amounts and few times, so that orders are often alike.
          sellPerPart: String(r.whole(1, 3) * 50),
          parts: r.whole(1, 4),
          everySeconds: every,
          openForSeconds: Math.min(every, 900),
          toleranceBps: 300,
          firstAt: (await w.chain.now()) + r.whole(40, 200),
          leastPerPart: null,
        };
    const draft = await this.draft<{ planId: Hex; steps: Step[] }>(`/v1/plans/${stop ? 'stop' : 'repeat'}`, body);
    if (draft === null) return;
    await this.sends(draft.steps, `places a ${stop ? 'stop' : 'repeated order'} ${JSON.stringify(body).slice(120, 330)}`);
    const [event] = (
      await chain.events(
        (await w.chain.client.getBlockNumber({ cacheTime: 0 })) - 3n,
        await w.chain.client.getBlockNumber({ cacheTime: 0 }),
      )
    ).filter((e) => e.kind === 'created' && planId(e.params) === draft.planId);
    if (event?.kind !== 'created') return;
    const { params } = event;
    this.orders.push({
      id: draft.planId,
      params,
      ours: true,
      schedule: scheduleId({ funder: c.address, handler: params.handler, account: this.account, salt: params.salt }),
    });
  }

  /** The customer uses another app with the same order account. We don't read its orders: they have too many parts. */
  private async elsewhere(): Promise<void> {
    if (this.orders.some((o) => !o.ours)) return;
    const { c, account } = this;
    const params: PlanParams = {
      handler: w.chain.repeatOrder,
      salt: toHex(this.r.whole(1, 1e9), { size: 32 }),
      staticInput: encodeRepeat({
        sellToken: USDC.address,
        buyToken: WETH.address,
        receiver: c.address,
        sellPerPart: usdc(50),
        leastPerPart: 0n,
        parts: 1_001,
        firstAt: (await w.chain.now()) + 200,
        every: 900,
        openFor: 900,
        toleranceBps: 300,
        appData: toHex(1n, { size: 32 }),
      }),
    };
    const calls = startCalls({ params, epoch: 0n, wallet: c.address, account, sellToken: USDC.address, allow: maxUint256 });
    await c.send(COW.accounts.address, throughAccount(calls));
    this.orders.push({
      id: planId(params),
      params,
      ours: false,
      schedule: scheduleId({ funder: c.address, handler: params.handler, account, salt: params.salt }),
    });
    this.log.push('another app places an order from the same account');
  }

  private async act(): Promise<void> {
    const { r, c } = this;
    const at = r.next();
    if (at < 0.12) return this.place();
    if (at < 0.15) return this.elsewhere();
    if (at < 0.32) {
      const order = r.one(this.orders);
      if (order) this.log.push(`a stranger fetches: ${(await thief.send(COW.poller.address, fundingCall(order.schedule))).status}`);
      return;
    }
    if (at < 0.6) {
      const open = w.cow.heldFor(this.account).filter((h) => h.status === 'open');
      const held = r.one(open);
      if (!held) return;
      const bare = r.next() < 0.4;
      const { toUser } = await w.cow.offer(held);
      const tx = await w.cow.settle(held, toUser, bare ? { hooks: [] } : {});
      if (tx !== null) held.status = 'fulfilled';
      this.log.push(`a solver fills ${held.uid.slice(0, 10)} ${bare ? 'without fetching' : 'with fetching'}: ${tx !== null}`);
      return;
    }
    if (at < 0.76) {
      const seconds = r.whole(30, 600);
      await w.chain.goTo((await w.chain.now()) + seconds);
      await w.chain.setPrice(this.price);
      // Our relay looks at the new minute.
      await w.rounds(1);
      this.log.push(`${seconds} seconds pass`);
      return;
    }
    if (at < 0.83) {
      this.price = r.whole(1_500, 2_300);
      if (r.next() < 0.3) {
        await w.chain.send(WETH.feed, 'push', [r.next() < 0.5 ? 0n : -5n]);
        await w.rounds(1);
      }
      await w.chain.setPrice(this.price);
      this.log.push(`the price is ${this.price}`);
      return;
    }
    if (at < 0.9) {
      await this.settled();
      const order = r.one(this.orders.filter((o) => o.ours));
      const draft = order && (await this.draft(`/v1/plans/${order.id}/stop`, { wallet: c.address }));
      if (draft) return this.nowOrLate(draft.steps, `stops ${order.id.slice(0, 8)}`);
      return;
    }
    if (at < 0.95) {
      await this.settled();
      const draft = await this.draft(`/v1/wallets/${c.address}/withdrawal`, {});
      if (draft) await this.nowOrLate(draft.steps, 'withdraws');
      return;
    }
    if (at < 0.98) {
      const token = r.next() < 0.5 ? USDC : WETH;
      const units = token === USDC ? usdc(r.whole(1, 100)) : eth(0.1);
      await w.chain.give(this.account, token.address, units);
      this.gifts[token.address]! += units;
      this.log.push(`${units} ${token.symbol} fall into the account`);
      return;
    }
    const steps = this.late.shift();
    if (steps) await this.sends(steps, 'sends an old one');
  }

  private async nowOrLate(steps: Step[], what: string): Promise<void> {
    if (this.r.next() < 0.5) return this.sends(steps, what);
    this.late.push(steps);
    this.log.push(`${what}, and signs later`);
  }

  /** Everything since the last snapshot is replaced by empty blocks. */
  private async rewrite(): Promise<void> {
    if (this.snapshot === null) return;
    await w.chain.client.revert({ id: this.snapshot });
    this.snapshot = null;
    await w.chain.client.setNextBlockTimestamp({ timestamp: BigInt((await w.chain.now()) + this.r.whole(2, 60)) });
    await w.chain.client.mine({ blocks: 60 });
    // The money that fell into the account since then is gone as well.
    this.gifts = this.giftsThen;
    for (const held of w.cow.heldFor(this.account))
      if (held.status === 'fulfilled' && (await w.cow.filled(held.uid)) === 0n) held.status = 'open';
    this.log.push('the chain replaces its last blocks');
  }
  private giftsThen = { ...this.gifts };

  /** What the page says about each order, against the chain. */
  private async truth(): Promise<void> {
    await this.look();
    await this.settled();
    this.view = await this.c.view();
    const now = await w.chain.now();
    for (const order of this.orders.filter((o) => o.ours)) {
      const agreed = await chain.planAgreed(this.account, order.id);
      const shown = this.view.plans.find((p) => p.id === order.id);
      const parts = [...this.seen.values()].filter((s) => s.by === order);
      const traded = await Promise.all(parts.map((s) => chain.filled(s.uid)));
      const filled = traded.filter((x) => x.at === 'traded').length;
      if (!shown) {
        expect(agreed, `${order.id} runs and is not shown`).toBe(false);
        continue;
      }
      expect(shown.partsFilled, `${order.id}: parts filled`).toBe(filled);
      // Something is left to trade: a part whose time is not up, and that no trade has the end of.
      const left = shown.parts.filter((p) => p.to >= now && !parts.some((s, i) => s.validTo === p.to && traded[i]!.at !== 'nothing'));
      const canTrade = agreed && left.length > 0;
      if (canTrade) expect(shown.state, `${order.id} can trade`).toBe('active');
      if (shown.state === 'active') expect(agreed, `${order.id} is shown as running`).toBe(true);
    }
    const missing = await this.missing();
    for (const plan of this.view.plans.filter((p) => p.state === 'active' && p.parts.some((x) => x.funded && x.state === 'open'))) {
      if (missing[plan.sellToken]! > 0n && !plan.note?.includes('cannot trade'))
        this.log.push(
          'SEEN ' +
            JSON.stringify(
              {
                missing,
                seen: await Promise.all(
                  [...this.seen.values()].map(async (x) => ({
                    by: x.by.id,
                    token: x.token,
                    units: x.units,
                    validTo: x.validTo,
                    filled: await chain.filled(x.uid),
                    agreed: await chain.planAgreed(this.account, x.by.id),
                    funded: await w.chain.client.readContract({
                      address: COW.poller.address,
                      abi: FUNDED,
                      functionName: 'funded',
                      args: [x.by.schedule, digestInUid(x.uid)],
                    }),
                  })),
                ),
                holds: [await this.c.units(USDC, this.account), await this.c.units(WETH, this.account)],
                view: this.view,
                now: await w.chain.now(),
                again: await this.c.view(),
              },
              (_, v: unknown) => (typeof v === 'bigint' ? String(v) : v),
            ),
        );
      if (missing[plan.sellToken]! > 0n)
        expect(plan.note, `${plan.id} has lost its money and the page does not say so`).toContain('cannot trade');
    }
  }

  async go(): Promise<void> {
    const { r } = this;
    this.c = await w.customer({ usdc: 2_000, weth: 5 });
    this.account = await this.c.orderAccount();
    const start = { [USDC.address]: await this.c.units(USDC), [WETH.address]: await this.c.units(WETH) };
    this.held = await w.chain.client.getBlockNumber({ cacheTime: 0 });
    await w.chain.setPrice(this.price);
    await this.place();
    await this.place();
    await w.chain.goTo((await w.chain.now()) + 200);
    await w.chain.setPrice(this.price);
    const middle = r.whole(4, STEPS - 3);
    const rewrites = r.next() < 0.25;
    for (let i = 0; i < STEPS; i++) {
      if (rewrites && i === middle - 2) {
        this.snapshot = await w.chain.client.snapshot();
        this.giftsThen = { ...this.gifts };
      }
      await this.act();
      await this.look();
      if (rewrites && i === middle) await this.rewrite();
      if (i === middle) await this.truth();
    }
    for (const steps of this.late.splice(0)) await this.sends(steps, 'sends the last old one');
    await this.truth();
    await this.home(r.next() < 0.3);
    await this.sum(start);
  }

  /** Everything ends and comes home: with our server, or without it. */
  private async home(dead: boolean): Promise<void> {
    const { c } = this;
    // The other app ends its own order.
    for (const order of this.orders.filter((o) => !o.ours)) await c.send(COW.accounts.address, throughAccount([removeCall(order.id)]));
    if (dead) {
      await this.settled();
      const { withoutUs } = await c.view();
      await w.kill();
      this.log.push('our server dies');
      await c.do(withoutUs.end);
      for (const s of this.seen.values()) {
        const held = w.cow.orders.get(s.uid);
        if (held?.status !== 'open') continue;
        expect(await w.cow.settle(held, (await w.cow.offer(held)).toUser), 'an ended order still trades').toBeNull();
      }
      for (const { token, to, before, after } of withoutUs.home) {
        const units = await w.cow.balance(token as Address, this.account);
        if (units > 0n) expect((await c.send(to, `${before}${toHex(units, { size: 32 }).slice(2)}${after}`)).status).toBe('success');
      }
    } else {
      for (const plan of (await this.settled(), await c.view()).plans.filter((p) => p.canStop))
        await c.do((await w.ok<{ steps: Step[] }>('POST', `/v1/plans/${plan.id}/stop`, { wallet: c.address })).steps);
      await this.settled();
      const home = () => w.call<{ steps: Step[] }>('POST', `/v1/wallets/${c.address}/withdrawal`, {});
      let answer = await home();
      // Strangers and solvers go on meanwhile, so it may say "still being counted" once more. The page asks again then, and so do we, for a while.
      await w.until('it to be counted', async () => {
        if (answer.body.error?.code === 'onchain_desk.still_counting') answer = await home();
        return answer.body.error?.code !== 'onchain_desk.still_counting';
      });
      if (answer.status === 200) await c.do(answer.body.steps);
      else expect(answer.body.error?.code, JSON.stringify(answer.body)).toBe('onchain_desk.nothing_waiting');
    }
    for (const token of [USDC, WETH]) expect(await c.units(token, this.account), `${token.symbol} left in the account`).toBe(0n);
  }

  /** What the customer has is what they had, less what was sold, plus what was bought and what fell from the sky. */
  private async sum(start: Record<string, bigint>): Promise<void> {
    const expected: Record<string, bigint> = {};
    for (const token of [USDC, WETH]) expected[token.address.toLowerCase()] = start[token.address]! + this.gifts[token.address]!;
    const trades = await w.chain.client.getLogs({
      address: COW.settlement.address,
      event: SETTLEMENT_ABI[0],
      args: { owner: this.account },
      fromBlock: this.held,
      toBlock: 'latest',
    });
    for (const { args } of trades) {
      expected[args.sellToken!.toLowerCase()]! -= args.sellAmount!;
      expected[args.buyToken!.toLowerCase()]! += args.buyAmount!;
    }
    for (const token of [USDC, WETH])
      expect(await this.c.units(token), `${token.symbol} in the wallet`).toBe(expected[token.address.toLowerCase()]);
    this.log.push(`${trades.length} trades`);
  }
}

it(
  `${SEEDS.length} random runs, the last from seed ${SEEDS.at(-RUNS)}`,
  async () => {
    let trades = 0;
    // Ten runs bring about 15 trades, and once it was 3 (#20430). Then more of them are played, and each has to hold as well.
    for (let i = 0; i < SEEDS.length || (trades <= SEEDS.length / 2 && i < 3 * SEEDS.length); i++) {
      const seed = SEEDS[i] ?? SEEDS.at(-1)! + i;
      if (w.processes.size === 0) await w.start();
      w.cow.solving = false;
      const run = new Run(numbers(seed));
      try {
        await run.go();
      } catch (err) {
        throw new Error(`seed ${seed}: ${(err as Error).message}\n${run.log.join('\n')}`, { cause: err });
      }
      trades += Number(/(\d+) trades/.exec(run.log.at(-1)!)![1]);
      const line = `seed ${seed} held: ${run.log.length} events, ${run.log.at(-1)}${run.log.includes('our server dies') ? ', server dead' : ''}`;
      if (process.env.RUNS_LOG)
        appendFileSync(
          process.env.RUNS_LOG,
          `${line}
`,
        );
    }
    // Runs in which nothing trades prove nothing.
    expect(trades).toBeGreaterThan(SEEDS.length / 2);
  },
  SEEDS.length * 60_000,
);
