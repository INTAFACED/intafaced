import { appendFileSync } from 'node:fs';
import type { Step } from '@intafaced/onchain-desk-contract';
import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { maxUint256, parseUnits, toHex, type Address, type Hex } from 'viem';
import { readCursor } from '../../src/chain/scanner.js';
import { COW, tokenAt, type Token } from '../../src/chain/network.js';
import { digestInUid, KIND_SELL } from '../../src/cow/order.js';
import {
  fundingCall,
  planId,
  readTerms,
  removeCall,
  revokeCall,
  scheduleId,
  startCalls,
  throughAccount,
  type PlanParams,
} from '../../src/cow/plan.js';
import { readOrder } from '../../src/domain/orders.js';
import { Refusal } from '../../src/errors.js';
import { toUnits } from '../../src/money.js';
import type { Sql } from '../../src/store/db.js';
import { OLDEST_COPY } from '../../src/store/views.js';
import { answer, eth, FOREIGN, foreign, invalidate, LIMITS, MemoryDesk, migrated, PERSON, USDC, usdc, WETH } from './desk.js';
import { lies, type Heard } from './liar.js';
import { accountOf, MemoryChain, uidOnChain } from './memory-chain.js';
import { storySeeds } from '../../../../tooling/vitest/seeds.mjs';
import { ABOUT, FAILED, OLDER } from '../support/failed.js';

/**
 * The same story as `test/e2e/random.test.ts`, on a chain in memory, so that thousands of runs take minutes. Several orders of one wallet
 * share its account while everything happens in a random order. After each thing the customer sends, and at the end, the chain is the
 * judge. RUNS sets how many, SEED where to begin.
 */
const RUNS = Number(process.env.RUNS ?? 60);
const SEEDS = storySeeds({ count: RUNS, from: process.env.SEED, failed: FAILED, about: ABOUT });
const STEPS = 45;
/** Each chain starts now: the desk holds a chain that stands behind the clock for one that gives old answers. */
const freshChain = () => new MemoryChain(BigInt(Math.floor(Date.now() / 1000)));
/** It signs for itself, so it has swaps and limit orders beside its repeated ones and its stops. */
const WALLET = PERSON.address.toLowerCase() as Address;
const STRANGER: Address = '0x0000000000000000000000000000000000000bad';

let sql: Sql;
beforeAll(async () => {
  sql = await migrated(inject('postgres'));
});
afterAll(() => sql?.end());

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

/** An amount on the page, which may be nothing. */
const toUnits0 = (token: Token, text: string): bigint => (text === '0' ? 0n : toUnits(token, text));

interface Order {
  readonly id: Hex;
  readonly schedule: Hex;
  readonly params: PlanParams;
  readonly ours: boolean;
}

class Run {
  readonly log: string[] = [];
  trades = 0;
  private readonly chain = freshChain();
  private readonly desk: MemoryDesk;
  private readonly account = accountOf(WALLET);
  private readonly orders: Order[] = [];
  /** Every order at CoW that one of them has given so far. */
  private readonly seen = new Map<Hex, { by: Order; token: Token; units: bigint; whole: bigint; validTo: number }>();
  private late: { steps: Step[]; what: string }[] = [];
  /** What our own service drafted lately. A false one may bring any of it back. */
  private readonly older: Step[] = [];
  private price = 2_000;

  constructor(
    private readonly r: ReturnType<typeof numbers>,
    heard: Heard,
    /** Decides alone about what is done between the steps of a story, so a story that is kept by its seed stays the same. Null: nothing is. */
    private readonly between: ReturnType<typeof numbers> | null = null,
    /** Decides in the same way whether the network replaces blocks around such a trade, the last one that we counted among them. */
    private readonly swaps: ReturnType<typeof numbers> | null = null,
  ) {
    const desk = new MemoryDesk(this.chain, sql);
    this.desk = desk;
    this.chain.people.add(WALLET);
    desk.heard = async (made) => {
      await lies(made, { chain: this.chain, holds: desk.holds.bind(desk), older: this.older, r, heard, times: 4 });
      this.older.unshift(...made.steps);
      this.older.length = Math.min(this.older.length, 12);
    };
  }

  private async look(): Promise<void> {
    for (const by of this.orders) {
      const asked = await this.chain.ask(this.account, by.params);
      if (asked.at !== 'order') continue;
      const { order } = asked;
      this.seen.set(uidOnChain(order, this.account), {
        by,
        token: tokenAt(order.sellToken)!,
        units: order.sellAmount,
        whole: order.kind === KIND_SELL ? order.sellAmount : order.buyAmount,
        validTo: order.validTo,
      });
    }
  }
  /** How much of an order can still trade. */
  private async left(uid: Hex): Promise<bigint> {
    const filled = await this.chain.filled(uid);
    const { whole } = this.seen.get(uid)!;
    return filled.at === 'cancelled' ? 0n : filled.at === 'traded' ? whole - filled.units : whole;
  }
  private agreed = (o: Order): Promise<boolean> => this.chain.planAgreed(this.account, o.id);

  /** How much of what running orders have paid for is missing from the account. */
  private async missing(token: Token): Promise<bigint> {
    let needs = 0n;
    for (const [uid, s] of this.seen) {
      if (
        s.token !== token ||
        s.validTo < this.chain.time ||
        !(await this.agreed(s.by)) ||
        !this.chain.isFunded(s.by.schedule, digestInUid(uid))
      )
        continue;
      needs += (s.units * (await this.left(uid))) / s.whole;
    }
    const short = needs - (await this.chain.balance(token.address, this.account));
    return short > 0n ? short : 0n;
  }

  /** As the page does: each step only while it still holds. It may stop after any of them, and may be sent long after. */
  private async sends(steps: readonly Step[], what: string, refuseFrom = steps.length): Promise<number> {
    await this.look();
    const before = [await this.missing(USDC), await this.missing(WETH)];
    let sent = 0;
    for (const step of steps) {
      if (sent >= refuseFrom || !(await this.desk.holds(step))) break;
      if (!this.chain.send(WALLET, step.to, step.data).ok) break;
      sent++;
    }
    const after = [await this.missing(USDC), await this.missing(WETH)];
    this.log.push(`${what}: ${sent} of ${steps.length} sent`);
    for (const i of [0, 1]) expect(after[i]! <= before[i]!, `${what} took money that an order needs`).toBe(true);
    return sent;
  }
  private async nowOrLate(steps: Step[], what: string): Promise<void> {
    if (this.r.next() < 0.6) return void (await this.sends(steps, what));
    this.late.push({ steps, what });
    this.log.push(`${what}, signs later`);
  }

  /**
   * What was signed long ago. The page looks only whether CoW may still take what it might then. So a permission can be given again for an order that has
   * traded meanwhile, and no order says whose that is. One that is given at once is held to what the orders need, as before.
   */
  private async sendsLate({ steps, what }: { steps: readonly Step[]; what: string }, when: string): Promise<void> {
    const before = [await this.forOrders(USDC), await this.forOrders(WETH)];
    await this.sends(steps, `${what}, ${when}`);
    for (const [i, token] of [USDC, WETH].entries()) {
      const may = await this.forOrders(token);
      if (may > before[i]! && may > (await this.signedNeeds(token))) this.muddled.add(token);
    }
  }

  private async place(): Promise<void> {
    const { r, chain, desk } = this;
    await desk.settle();
    const stop = r.next() < 0.45;
    const every = r.whole(2, 5) * 300;
    const draft = await answer<{ planId: Hex; steps: Step[] }>(
      stop
        ? desk.stop({
            wallet: WALLET,
            sellAmount: `0.${r.whole(1, 4)}`,
            trigger: String(r.whole(Math.floor(this.price * 0.8), this.price - 5)),
            slippageBps: 1_000,
            validForSeconds: r.whole(1, 4) * 3_600,
          })
        : desk.repeat({
            wallet: WALLET,
            sellPerPart: String(r.whole(1, 3) * 50),
            parts: r.whole(1, 4),
            everySeconds: every,
            openForSeconds: Math.min(every, 900),
            toleranceBps: 300,
            firstAt: chain.time + r.whole(30, 300),
            leastPerPart: null,
          }),
    );
    if (typeof draft === 'string') {
      // Those of every other block come after all. The number decides, so that a story kept by its seed asks for no other numbers.
      const open = [...chain.leftOut].filter(([hash, times]) => times > 0 && chain.header(hash).number % 2n === 0n);
      if (draft === 'onchain_desk.still_counting') await this.shown(open.map(([hash]) => hash));
      return void this.log.push(`placing: ${draft}`);
    }
    const from = (await chain.latest()).number;
    // Sometimes the customer refuses a step, and what stands then must do no harm.
    const refuse = r.next() < 0.2 ? r.whole(0, 1) : draft.steps.length;
    await this.sends(draft.steps, `places a ${stop ? 'stop' : 'repeated order'} ${draft.planId.slice(0, 8)}`, refuse);
    this.note(await chain.events(from + 1n, (await chain.latest()).number));
    // Now and then no node tells of it for a while. The page doesn't call it counted then (`desk.view` looks), and nobody can place it a second time.
    const { hash, number } = await chain.latest();
    if (number % 8n !== 0n || !(await chain.eventsIn({ hash })).some((e) => e.kind === 'created')) return;
    chain.leftOut.set(hash, Infinity);
    chain.mine(4);
    for (let i = 0; i < 3; i++) {
      await desk.scan();
      await desk.view(WALLET);
    }
    const small = { wallet: WALLET, sellPerPart: '50', parts: 1, everySeconds: 600, openForSeconds: 600 };
    const again = desk.repeat({ ...small, toleranceBps: 300, firstAt: chain.time + 60, leastPerPart: null });
    expect(await answer(again), 'an order while the last one is in a block that nobody shows').toBe('onchain_desk.still_counting');
    this.log.push('no node told of it for a while');
    await this.shown([hash]);
  }
  /** What was left out in these blocks is told after all. */
  private async shown(hashes: readonly Hex[]): Promise<void> {
    for (const hash of hashes) this.chain.leftOut.delete(hash);
    await this.desk.app.sql`UPDATE doubtful_blocks SET next_ask_at = now()`;
    await this.desk.scan();
  }
  private note(events: Awaited<ReturnType<MemoryChain['events']>>, ours = true): void {
    for (const e of events) {
      if (e.kind !== 'created' || e.account !== this.account || this.orders.some((o) => o.id === planId(e.params))) continue;
      this.orders.push({
        id: planId(e.params),
        params: e.params,
        ours,
        schedule: scheduleId({ funder: WALLET, handler: e.params.handler, account: this.account, salt: e.params.salt }),
      });
    }
  }

  /** Another app, or a person by hand, uses the same account for something that this desk could not have made. */
  private async elsewhere(): Promise<void> {
    if (this.orders.filter((o) => !o.ours).length > 1) return;
    const { chain, r } = this;
    const kind = r.one(FOREIGN)!;
    const params = foreign(kind, { wallet: WALLET, stranger: STRANGER }, chain.time, BigInt(r.whole(1, 1e9)), this.price - r.whole(5, 100));
    const from = (await chain.latest()).number;
    const sellToken = kind === 'many parts' || kind === 'absurd tolerance' ? USDC.address : WETH.address;
    this.desk.asAccount(WALLET, startCalls({ params, epoch: 0n, wallet: WALLET, account: this.account, sellToken, allow: maxUint256 }));
    this.note(await chain.events(from + 1n, (await chain.latest()).number), false);
    this.log.push(`an order made elsewhere: ${kind} ${planId(params).slice(0, 8)}`);
  }

  /** What another app was allowed ends in a one, and no order here does. So nobody has to remember whose it is. */
  private readonly theirs = (allowed: bigint): boolean => allowed % 10n === 1n;
  private readonly forOrders = (token: Token): Promise<bigint> =>
    this.desk.chain.allowance(token.address, { owner: WALLET, spender: COW.vaultRelayer.address });
  /** A permission of ours that no order came for, or that the network took back: then nobody can tell whose the rest is, and it is left alone. */
  private readonly muddled = new Set<Token>();
  /** Signed orders that traded without any node ever telling. */
  private readonly untold = new Set<Hex>();
  private async otherApp(): Promise<void> {
    const token = this.r.next() < 0.5 ? USDC : WETH;
    const units = (token === USDC ? usdc(this.r.whole(1, 900)) : eth(this.r.whole(1, 3))) + 1n;
    this.desk.approve(token, WALLET, units, COW.vaultRelayer.address);
    this.log.push(`another app may take ${units} ${token.symbol}`);
  }

  /** What the signed orders of one coin can still take, as the contract says it: now, or at a block. */
  private async signedNeeds(token: Token, at?: Hex): Promise<bigint> {
    let needs = 0n;
    for (const [uid, { order }] of this.desk.signed)
      if (order.sellToken.toLowerCase() === token.address.toLowerCase() && (await this.maySell(uid, order.validTo, at)))
        needs += BigInt(order.sellAmount);
    return needs;
  }
  private maySell = async (uid: Hex, validTo: number, at?: Hex): Promise<boolean> =>
    validTo >= Number(at ? this.chain.header(at).time : this.chain.time) && (await this.chain.filled(uid, at)).at === 'nothing';

  /** A swap or a limit order. The book may take it, turn it down or say nothing, and has the signature in each case. */
  private async signed(): Promise<void> {
    const { r, chain, desk } = this;
    const at = r.next();
    const [uid] = r.one([...desk.signed]) ?? [];
    if (at < 0.45 || uid === undefined) {
      await desk.settle();
      desk.book.mood = r.one(['takes', 'takes', 'refuses', 'silent'] as const) ?? 'takes';
      const selling = r.next() < 0.5;
      const [sell, buy] = selling ? [WETH, USDC] : [USDC, WETH];
      const amount = selling ? `0.${r.whole(1, 9)}` : String(r.whole(1, 6) * 50);
      const worth = selling ? Number(amount) * this.price : Number(amount) / this.price;
      const seconds = r.one([90, 900, 7_200, 86_400]) ?? 900;
      const [before, open] = [await this.forOrders(sell), await this.signedNeeds(sell)];
      const made = await answer(desk.sign({ sell, buy, amount, atLeast: (worth * 0.97).toFixed(6), seconds }));
      const after = await this.forOrders(sell);
      if (typeof made === 'string' && after !== before) this.muddled.add(sell);
      if (this.theirs(before) && before >= open && after !== before)
        expect(after, `${sell.symbol}: what another app may take is still there beside the new order`).toBe(
          before + parseUnits(amount, sell.decimals),
        );
      if (r.next() < 0.6) await desk.settle();
      if (r.next() < 0.6) desk.book.mood = 'takes';
      if (typeof made === 'string') return void this.log.push(`signing: ${made}`);
      this.log.push(`signs ${made.uid.slice(0, 8)}, ${amount} ${sell.symbol} for ${seconds} seconds`);
      // None of them trades on the permission of another.
      const may = await chain.allowance(sell.address, { owner: WALLET, spender: COW.vaultRelayer.address });
      expect(may >= (await this.signedNeeds(sell)), `${sell.symbol}: what CoW may take is enough for every signed order`).toBe(true);
      return;
    }
    const name = uid.slice(0, 8);
    if (at < 0.65) {
      // Any of them, also one that was turned down, called back or never answered.
      const shown = r.one([...desk.book.signed]);
      if (!shown) return;
      const done = chain.settleSigned(shown[1].order, shown[1].owner);
      if (done) this.trades++;
      return void this.log.push(`somebody fills the signed ${shown[0].slice(0, 8)}: ${done}`);
    }
    await desk.settle();
    if (at < 0.8) {
      const done = await answer(desk.callBack(uid));
      return void this.log.push(`calls back ${name}: ${typeof done === 'string' ? done : done.state}`);
    }
    const draft = await answer(desk.ruledOut(uid));
    if (typeof draft !== 'string') return this.nowOrLate(draft.steps, `rules out ${name}`);
    const { order } = desk.signed.get(uid)!;
    expect(await this.maySell(uid, order.validTo), `${name} can trade and its owner is told ${draft}`).toBe(false);
  }
  /** What the page says about each signed order, against the chain. */
  private async signedTruth(sold: ReadonlySet<string>): Promise<void> {
    const { chain, desk } = this;
    for (const [uid, { order }] of desk.signed) {
      const shown = await answer(readOrder(desk.app, uid));
      const may = await this.maySell(uid, order.validTo);
      const name = `the signed ${uid.slice(0, 8)}`;
      if (typeof shown === 'string') {
        expect(may, `${name} can trade and is not known`).toBe(false);
        continue;
      }
      const { at } = await chain.filled(uid);
      // One that traded, of which no node tells, and that its owner ruled out after that: the contract has forgotten the trade, so nobody can know of it.
      if (!(this.untold.has(uid) && at === 'cancelled')) expect(shown.state === 'filled', `${name} is ${shown.state}`).toBe(sold.has(uid));
      const open = shown.state === 'stored' || shown.state === 'open';
      expect(open || shown.mayStillTrade, `${name}, ${shown.state}: whether it can still trade`).toBe(may);
      if (at === 'cancelled' && !sold.has(uid)) expect(shown.state, name).toBe('cancelled');
      if (may) expect(shown.settled, `${name} was said to be over for good`).toBe(false);
    }
  }

  /**
   * What the page says at this very moment, before anything newer is counted. The contract is the judge, whatever we did about an order: one that was called
   * back or turned down trades like any other, and what is over takes nothing any more. An answer is of the newest block. Only where blocks were replaced
   * under our copy, or it is far behind, it is of the last one that was counted, and is then held against that very block, its time as well.
   */
  private async signedNow(): Promise<void> {
    const { chain, desk } = this;
    const view = await desk.view(WALLET);
    // How far we have read. The answer itself may name an earlier block: the last one before one that nobody could show completely.
    const read = await readCursor(desk.app.sql);
    const [counted] = read ? await chain.headers([read.number]) : [];
    const newest = (counted?.hash === read?.hash || view.countedHash === (await chain.latest()).hash) && view.balances.length > 0;
    const { hash, time } = chain.header(newest || !read ? (await chain.latest()).hash : read.hash);
    const sold = chain.soldBy(hash);
    // An ordinary node has forgotten what the contract knew at so old a block. Then only a trade that was reported is known, and the rest may still trade.
    const forgotten = !newest && chain.time - Number(time) > OLDEST_COPY;
    for (const shown of view.orders) {
      const uid = shown.uid as Hex;
      const { at: says } = await chain.filled(uid, hash);
      const at = says === 'cancelled' && sold.has(uid) ? 'traded' : says;
      const over = shown.validTo < Number(time);
      const name = `the signed ${shown.uid.slice(0, 8)}, ${over ? 'over' : 'not over'}${newest ? '' : ' at our block'}`;
      const takes = shown.state === 'stored' || shown.state === 'open' || shown.mayStillTrade;
      if (forgotten && takes) {
        expect(shown.settled, `${name}, of which nobody can be asked`).toBe(false);
        continue;
      }
      // One of which no node told, ruled out after it had traded: the contract has forgotten the trade, so nobody can know of it.
      if (!(says === 'cancelled' && this.untold.has(uid)))
        expect(shown.state === 'filled', `${name}, is ${shown.state}, and the contract says ${at}`).toBe(at === 'traded');
      expect(takes, `${name}, ${shown.state}: whether it can still trade`).toBe(at === 'nothing' && !over);
      if (takes) expect(shown.settled, `${name} was said to be over for good`).toBe(false);
    }
    for (const { token: address, neededForOrders } of forgotten ? [] : view.balances) {
      const token = address.toLowerCase() === USDC.address.toLowerCase() ? USDC : WETH;
      expect(toUnits0(token, neededForOrders), `${token.symbol}: what the signed orders need now`).toBe(
        await this.signedNeeds(token, hash),
      );
    }
  }
  /** Whoever has a signature uses it in its last seconds. Then the network rests or runs on, and a node may never tell of it. */
  private async lastSeconds(b: ReturnType<typeof numbers>): Promise<void> {
    const { chain, desk } = this;
    const open: { uid: Hex; order: (typeof desk.signed extends Map<Hex, infer O> ? O : never)['order']; owner: Address }[] = [];
    for (const [uid, { order, owner }] of desk.book.signed) if (await this.maySell(uid, order.validTo)) open.push({ uid, order, owner });
    // One that is over soon, where there is one: what is said before and after its end is what matters here.
    const soon = open.filter(({ order }) => order.validTo - chain.time < 1_200);
    const it = b.one(soon.length > 0 ? soon : open);
    if (it && b.next() < 0.5) {
      desk.book.mood = 'takes';
      await answer(desk.callBack(it.uid));
      await desk.scan();
    }
    const swapped = this.swaps !== null && this.swaps.next() < 0.3;
    if (swapped && this.swaps.next() < 0.7) this.replaces(this.swaps.whole(1, 5));
    if (it && b.next() < 0.7 && chain.settleSigned(it.order, it.owner)) {
      this.trades++;
      const untold = b.next() < 0.5;
      if (untold) {
        chain.leftOut.set((await chain.latest()).hash, Infinity);
        this.untold.add(it.uid);
        // Without its report nobody can tell any more whose the rest of the permission is.
        this.muddled.add(USDC).add(WETH);
      }
      this.log.push(`somebody fills the signed ${it.uid.slice(0, 8)} in its last seconds${untold ? ', and no node tells' : ''}`);
      await this.signedNow();
    }
    const ends = it ? it.order.validTo - chain.time : 0;
    const seconds = b.next() < 0.5 && ends > 0 && ends < 1_200 ? ends + 1 : 1_200;
    chain.goTo(chain.time + seconds);
    await this.signedNow();
    this.log.push(`nothing for ${seconds} seconds, and then a block`);
    if (swapped && this.swaps.next() < 0.5) {
      this.replaces(this.swaps.whole(1, 5));
      await this.signedNow();
    }
    if (b.next() < 0.5) await desk.scan();
    await this.signedNow();
    desk.setPrice(this.price);
    if (!swapped) return;
    // The new blocks are more than the old ones were, and then all of them are counted.
    chain.mine(12);
    for (let i = 0; i < 4; i++) await desk.scan();
    await this.signedNow();
  }
  /** Not in a final block, so the network may still put others there. */
  private replaces(blocks: number): void {
    const { chain } = this;
    if (chain.newest - BigInt(blocks) < chain.finalNumber || chain.newest <= BigInt(blocks) + 2n) return;
    chain.rewind(chain.newest - BigInt(blocks));
    this.muddled.add(USDC).add(WETH);
    this.log.push(`the chain replaces its last ${blocks} blocks by one`);
  }

  private fill(uid: Hex, bare: boolean): boolean {
    const s = this.seen.get(uid);
    // Up to a third at a time, where the order allows it.
    const part = s && s.whole / BigInt(this.r.whole(1, 3));
    const done = s !== undefined && this.chain.settle(uid, this.account, s.by.params, bare ? null : s.by.schedule, part);
    if (done) this.trades++;
    return done;
  }

  private async act(): Promise<void> {
    const { r, chain, desk } = this;
    if (r.next() < 0.18) return this.signed();
    const at = r.next();
    if (at < 0.13) return this.place();
    if (at < 0.16) return this.elsewhere();
    if (at < 0.28) {
      const order = r.one(this.orders);
      if (order)
        this.log.push(
          `a stranger fetches ${order.id.slice(0, 8)}: ${chain.send(STRANGER, COW.poller.address, fundingCall(order.schedule)).ok}`,
        );
      return;
    }
    if (at < 0.46) {
      const open: Hex[] = [];
      for (const [uid, s] of this.seen)
        if ((desk.book.held.has(uid) || !s.by.ours) && s.validTo >= chain.time && (await this.left(uid)) > 0n) open.push(uid);
      const uid = r.one(open);
      const bare = r.next() < 0.4;
      if (uid) this.log.push(`a solver fills ${uid.slice(0, 8)}${bare ? ' without fetching' : ''}: ${this.fill(uid, bare)}`);
      return;
    }
    if (at < 0.64) {
      const seconds = r.whole(30, 700);
      await desk.pass(seconds, 60);
      desk.setPrice(this.price);
      await desk.pass(20);
      return void this.log.push(`${seconds} seconds pass`);
    }
    if (at < 0.72) {
      if (r.next() < 0.35) {
        chain.push(WETH, r.next() < 0.5 ? 0n : -5n);
        await desk.pass(30);
      }
      this.price = r.whole(1_500, 2_300);
      desk.setPrice(this.price);
      return void this.log.push(`the price is ${this.price}`);
    }
    if (at < 0.8) {
      await desk.settle();
      const order = r.one(this.orders.filter((o) => o.ours));
      const draft = order && (await answer(desk.end(WALLET, order.id)));
      if (draft && typeof draft !== 'string') await this.nowOrLate(draft.steps, `stops ${order.id.slice(0, 8)}`);
      return;
    }
    if (at < 0.85) {
      await desk.settle();
      const draft = await answer(desk.home(WALLET));
      if (typeof draft !== 'string') await this.nowOrLate(draft.steps, 'brings money home');
      return;
    }
    if (at < 0.89) {
      await desk.settle();
      const view = await desk.view(WALLET);
      const sets = view.late ? undefined : r.one([...desk.raises(view), ...desk.cuts(view)]);
      if (sets && r.next() < 0.5) return void (await this.nowOrLate([sets], 'allows just what is needed'));
      if (r.next() < 0.3) return this.otherApp();
      const draft = await answer(desk.approvals(WALLET));
      if (typeof draft === 'string') return;
      for (const token of [USDC, WETH])
        if (this.theirs(await this.forOrders(token)) && (await this.forOrders(token)) >= (await this.signedNeeds(token)))
          expect(
            draft.steps.some((s) => s.to === token.address && s.data.includes(COW.vaultRelayer.address.slice(2).toLowerCase())),
            `${token.symbol}: what another app may need is left alone`,
          ).toBe(false);
      await this.nowOrLate(draft.steps, 'takes away what nothing needs');
      return;
    }
    if (at < 0.905) {
      // The owner cancels one order on the chain. Its number is known once it was offered.
      const uid = r.one([...this.seen].filter(([u, s]) => desk.book.ever.has(u) || !s.by.ours).map(([u]) => u));
      if (uid) this.log.push(`the owner cancels ${uid.slice(0, 8)} on the chain: ${desk.asAccount(WALLET, [invalidate(uid)]).ok}`);
      return;
    }
    if (at < 0.91) {
      chain.finality = r.one(['fine', 'fails', 'newest', 'branch'] as const)!;
      return void this.log.push(`the final block: ${chain.finality}`);
    }
    if (at < 0.92) {
      const token = r.next() < 0.5 ? USDC : WETH;
      chain.give(token, this.account, token === USDC ? usdc(r.whole(1, 100)) : eth(0.1));
      return void this.log.push(`${token.symbol} falls into the account`);
    }
    if (at < 0.93) {
      // Somebody ends everything by hand, as without our site.
      const { withoutUs } = await desk.view(WALLET);
      await this.sends(r.next() < 0.5 ? withoutUs.end : [withoutUs.end[1]!], 'ends things by hand');
      return;
    }
    if (at < 0.95) {
      desk.restart();
      if (r.next() < 0.5) desk.book.held.clear();
      return void this.log.push('our process starts again');
    }
    if (at < 0.975) {
      const head = (await chain.latest()).number;
      const back = BigInt(r.whole(1, 25));
      // What is final is never replaced.
      if (head <= back + 2n || head - back < chain.finalNumber) return;
      chain.rewind(head - back);
      chain.mine(r.whole(1, 30));
      // The desk's cursor may stand on a block that is gone.
      for (let i = 0; i < 4; i++) await desk.scan();
      this.muddled.add(USDC).add(WETH);
      return void this.log.push(`the chain replaces ${back} blocks`);
    }
    if (r.next() < 0.45) {
      // For a while our address has several nodes, and each question goes to one of them. Now and then blocks are replaced meanwhile.
      chain.nodes = r
        .one([
          ['fine', 'still'],
          ['fine', 'behind'],
          ['fine', 'branch'],
          ['fine', 'still', 'behind', 'branch'],
        ] as const)!
        .slice();
      chain.standStill();
      const seconds = r.whole(100, 1_500);
      await desk.pass(Math.round(seconds / 2), 60);
      this.muddled.add(USDC).add(WETH);
      if (r.next() < 0.4 && chain.newest > 6n) chain.rewind(chain.newest - BigInt(r.whole(1, 4)));
      desk.setPrice(this.price);
      await this.neverTooEarly();
      await desk.pass(Math.round(seconds / 2), 60);
      await this.neverTooEarly();
      chain.nodes = [];
      return void this.log.push(`several nodes for ${seconds} seconds`);
    }
    const old = this.late.shift();
    if (old) {
      await this.sendsLate(old, 'late');
      this.note(await chain.events(0n, (await chain.latest()).number));
    }
  }

  /** Orders that were said to be over for good. */
  private readonly forGood = new Set<string>();
  /** Whoever answers: a trade is said for good only when it is in a final block of the chain, and until then the order can be stopped. */
  private async neverTooEarly(): Promise<void> {
    const { chain, desk } = this;
    const view = await desk.view(WALLET).catch((err: unknown) => {
      if (err instanceof Refusal) return null;
      throw err;
    });
    const nodes = chain.nodes;
    chain.nodes = [];
    const trades = new Map((await chain.events(0n, chain.newest)).flatMap((e) => (e.kind === 'trade' ? [[e.tx, e.block] as const] : [])));
    for (const plan of view?.plans ?? []) {
      for (const { fill } of plan.parts)
        if (fill?.settled)
          expect(trades.get(fill.transaction as Hex) ?? 2n ** 60n, `${plan.id}: a trade said for good`).toBeLessThanOrEqual(
            chain.finalNumber,
          );
      // What was said for good stays so, whatever the network replaces after that and whichever node answers.
      const over = plan.state === 'stopped' || plan.state === 'finished';
      if (plan.settled) this.forGood.add(plan.id);
      // When no node can be asked whether an old part traded, that is what it says. Nothing of it runs.
      const unsure = !plan.settled && plan.note?.startsWith('We cannot tell yet') === true;
      if (this.forGood.has(plan.id) && !unsure) expect(over, `${plan.id}, ${plan.state}, was said to be over for good`).toBe(true);
      if (plan.state === 'settling' && (await chain.planAgreed(this.account, plan.id as Hex)))
        expect(plan.canStop, `${plan.id} can trade again`).toBe(true);
    }
    chain.nodes = nodes;
  }

  /** What the page says about each order and approval, against the chain. */
  private async truth(): Promise<void> {
    const { chain, desk } = this;
    await this.look();
    await desk.settle();
    // We count some blocks behind the newest, so what runs out in just these seconds is asked about a moment later.
    while ([...desk.signed.values()].some(({ order }) => Math.abs(order.validTo - chain.time) < 30)) {
      chain.goTo(chain.time + 31);
      await desk.settle();
    }
    await this.look();
    await this.neverTooEarly();
    let view = await desk.view(WALLET);
    // A part that ended a second ago is still open until a counted block is past its end. The next blocks must settle that.
    if (view.plans.some((p) => p.parts.some((x) => x.to < chain.time && x.state === 'open'))) {
      await desk.settle();
      view = await desk.view(WALLET);
    }
    const now = chain.time;
    const needs = new Map([USDC, WETH].map((t) => [t, 0n]));
    const sold = new Set((await chain.events(0n, (await chain.latest()).number)).flatMap((e) => (e.kind === 'trade' ? [e.uid] : [])));
    await this.signedTruth(sold);
    for (const order of this.orders.filter((o) => o.ours)) {
      const agreed = await this.agreed(order);
      const shown = view.plans.find((p) => p.id === order.id);
      const parts = [...this.seen].filter(([, s]) => s.by === order);
      const filled = await Promise.all(parts.map(([uid]) => chain.filled(uid)));
      // The contract forgets that an order traded when its owner cancels it afterwards. The trade itself stays.
      const traded = parts.map(([uid]) => sold.has(uid));
      // A part is cancelled when every order it has given is. The chain can give it another one when blocks were replaced.
      const cancelled = (to: number) => {
        const of = filled.filter((_, i) => parts[i]![1].validTo === to);
        return of.length > 0 && of.every((f) => f.at === 'cancelled') && !parts.some(([uid, s]) => s.validTo === to && sold.has(uid));
      };
      if (!shown) {
        expect(agreed, `${order.id} runs and is not shown`).toBe(false);
        continue;
      }
      expect(shown.partsFilled, `${order.id}: parts filled`).toBe(traded.filter(Boolean).length);
      for (const p of shown.parts) if (cancelled(p.to)) expect(p.state, `${order.id}: a part that its owner cancelled`).toBe('cancelled');
      const left = shown.parts.filter((p) => p.to >= now && !cancelled(p.to) && !parts.some(([, s], i) => s.validTo === p.to && traded[i]));
      if (left.length === 0) expect(shown.state, `${order.id} has nothing left to trade`).not.toBe('active');
      if (agreed && left.length > 0) expect(shown.state, `${order.id} can trade`).toBe('active');
      if (shown.state === 'active') expect(agreed, `${order.id} is shown as running`).toBe(true);

      const terms = readTerms(order.params, [LIMITS])!;
      const token = tokenAt(terms.sellToken)!;
      const units = terms.kind === 'stop' ? terms.sellAmount : terms.sellPerPart;
      const may = await chain.allowance(token.address, { owner: this.account, spender: COW.vaultRelayer.address });
      const fetches = (await chain.schedule(order.schedule)).wallet !== null;
      if (agreed && fetches && may >= units) {
        const open = left.filter((p) => !parts.some(([uid, s]) => s.validTo === p.to && chain.isFunded(order.schedule, digestInUid(uid))));
        needs.set(token, needs.get(token)! + units * BigInt(open.length));
      }
    }
    // Whatever this desk could not have made is shown as that, blocks the money, and is never called ours.
    for (const order of this.orders.filter((o) => !o.ours)) {
      expect(
        view.elsewhere.some((e) => e.id === order.id),
        `${order.id}, made elsewhere, is shown`,
      ).toBe(await this.agreed(order));
      expect(
        view.plans.some((p) => p.id === order.id),
        `${order.id}, made elsewhere, is shown as ours`,
      ).toBe(false);
    }
    if (view.elsewhere.length > 0) {
      for (const b of view.balances) expect(b.home, 'money that an order from elsewhere may need').not.toBe('free');
      expect(typeof (await answer(desk.home(WALLET)))).toBe('string');
    }
    for (const [i, token] of [USDC, WETH].entries()) {
      const allowed = await chain.allowance(token.address, { owner: WALLET, spender: COW.poller.address });
      const { planApproval, accountApproval, neededFromAccount } = view.balances[i]!;
      const ofAccount = await chain.allowance(token.address, { owner: this.account, spender: COW.vaultRelayer.address });
      const inAccount = toUnits0(token, neededFromAccount);
      if (accountApproval === 'right') expect(ofAccount, `${token.symbol}: the account's own approval`).toBe(inAccount);
      if (accountApproval === 'low') expect(ofAccount < inAccount).toBe(true);
      if (this.orders.every((o) => o.ours)) expect(ofAccount < 1n << 255n, 'an approval without a limit').toBe(true);
      const is = allowed < needs.get(token)! ? 'low' : allowed === needs.get(token)! ? 'right' : 'high';
      const inWallet = await chain.balance(token.address, WALLET);
      const signed = await this.signedNeeds(token);
      const { neededForOrders, orderApproval } = view.balances[i]!;
      expect(toUnits0(token, neededForOrders), `${token.symbol}: what the signed orders need`).toBe(signed);
      const forOrders = await chain.allowance(token.address, { owner: WALLET, spender: COW.vaultRelayer.address });
      const [how, says] = [
        orderApproval === 'short' ? 'right' : orderApproval,
        `${token.symbol}: CoW may take ${forOrders}, signed ${signed}`,
      ];
      if (forOrders <= signed) expect(how, says).toBe(forOrders < signed ? 'low' : 'right');
      else if (this.theirs(forOrders)) expect(how, says).toBe('shared');
      else if (this.muddled.has(token)) expect(['high', 'shared'], says).toContain(how);
      else expect(how, says).toBe('high');
      if (planApproval === 'short' || orderApproval === 'short')
        expect(inWallet < needs.get(token)! + signed, 'the wallet holds enough').toBe(true);
      expect(
        planApproval === 'shared' ? 'high' : planApproval === 'short' ? 'right' : planApproval,
        `${token.symbol}: CoW may take ${allowed}, needed ${needs.get(token)}`,
      ).toBe(is);
      if ((await this.missing(token)) > 0n)
        for (const plan of view.plans.filter(
          (p) => p.state === 'active' && p.sellToken === token.address && p.parts.some((x) => x.funded && x.state === 'open'),
        ))
          expect(plan.note, `${plan.id} has lost its money and the page does not say so`).toContain('cannot trade');
    }
  }

  /** Whatever happened before: an order that can trade now is with CoW within ten minutes. */
  private async offered(): Promise<void> {
    const { chain, desk } = this;
    if (this.r.next() < 0.5) chain.finality = 'fine';
    desk.setPrice(1_400);
    await desk.pass(120);
    desk.setPrice(1_400);
    await desk.pass(600);
    await this.look();
    for (const [uid, s] of this.seen) {
      if (!s.by.ours || s.validTo < chain.time || (await this.left(uid)) === 0n) continue;
      if ((await chain.schedule(s.by.schedule)).wallet === null) continue;
      const asked = await chain.ask(this.account, s.by.params);
      const now = asked.at === 'order' && uidOnChain(asked.order, this.account) === uid;
      if (now)
        expect(desk.book.held.has(uid), `${uid.slice(0, 10)} of ${s.by.id.slice(0, 8)} can trade, and CoW does not know it`).toBe(true);
    }
  }

  async go(): Promise<void> {
    const { chain, desk, r } = this;
    chain.give(USDC, WALLET, usdc(3_000));
    chain.give(WETH, WALLET, eth(5));
    desk.setPrice(this.price);
    chain.mine(3);
    await desk.empty();
    await this.place();
    await this.place();
    for (let i = 0; i < STEPS; i++) {
      await this.act();
      if (this.between && this.between.next() < 0.15) await this.lastSeconds(this.between);
      await this.look();
      if (i % 15 === 14) await this.truth();
    }
    for (const old of this.late) await this.sendsLate(old, 'last');
    this.note(await chain.events(0n, (await chain.latest()).number));
    await this.truth();
    await this.offered();

    // What was made elsewhere is ended here or there. Then everything comes home, with our service or without it.
    for (const o of this.orders.filter((x) => !x.ours)) {
      await desk.settle();
      if ((await this.agreed(o)) && r.next() < 0.6) {
        for (const step of (await desk.end(WALLET, o.id)).steps) expect(chain.send(WALLET, step.to, step.data).ok).toBe(true);
        expect(await this.agreed(o), `${o.id} was stopped here`).toBe(false);
        continue;
      }
      const { epoch, wallet } = await chain.schedule(o.schedule);
      const calls =
        wallet === null ? [removeCall(o.id)] : [removeCall(o.id), revokeCall(o.params, { epoch, wallet: WALLET, account: this.account })];
      expect(chain.send(WALLET, COW.accounts.address, throughAccount(calls)).ok).toBe(true);
    }
    await desk.settle();
    if (r.next() < 0.3) {
      const { withoutUs } = await desk.view(WALLET);
      for (const step of withoutUs.end) chain.send(WALLET, step.to, step.data);
      for (const uid of this.seen.keys()) expect(this.fill(uid, r.next() < 0.5), 'an ended order still trades').toBe(false);
      for (const { order, owner } of desk.signed.values())
        expect(chain.settleSigned(order, owner), 'a signed order still trades').toBe(false);
      for (const { token, to, before, after } of withoutUs.home) {
        const units = await chain.balance(token as Address, this.account);
        if (units > 0n) expect(chain.send(WALLET, to, `${before}${toHex(units, { size: 32 }).slice(2)}${after}`).ok).toBe(true);
      }
      this.log.push('ends without us');
    } else {
      for (const plan of (await desk.view(WALLET)).plans.filter((p) => p.canStop)) {
        for (const step of (await desk.end(WALLET, plan.id)).steps) expect(chain.send(WALLET, step.to, step.data).ok).toBe(true);
        await desk.settle();
      }
      const draft = await answer(desk.home(WALLET));
      if (typeof draft === 'string') expect(draft).toBe('onchain_desk.nothing_waiting');
      else expect(chain.send(WALLET, draft.steps[0]!.to, draft.steps[0]!.data).ok).toBe(true);
      await desk.settle();
      for (const [uid, { order, owner }] of desk.signed) {
        if (await this.maySell(uid, order.validTo))
          for (const step of (await desk.ruledOut(uid)).steps) expect(chain.send(WALLET, step.to, step.data).ok).toBe(true);
        expect(chain.settleSigned(order, owner), 'a signed order that was ruled out still trades').toBe(false);
      }
      await desk.settle();
      for (const step of (await desk.approvals(WALLET)).steps) chain.send(WALLET, step.to, step.data);
      await desk.settle();
      for (const step of desk.cuts(await desk.view(WALLET))) chain.send(WALLET, step.to, step.data);
      for (const token of [USDC, WETH]) {
        expect(
          await chain.allowance(token.address, { owner: WALLET, spender: COW.vaultRelayer.address }),
          `${token.symbol}: an approval for signed orders is left`,
        ).toBe(0n);
        expect(
          await chain.allowance(token.address, { owner: WALLET, spender: COW.poller.address }),
          `${token.symbol}: an approval is left`,
        ).toBe(0n);
        if (this.orders.every((o) => o.ours))
          expect(
            await chain.allowance(token.address, { owner: this.account, spender: COW.vaultRelayer.address }),
            `${token.symbol}: the account's is left`,
          ).toBe(0n);
      }
    }
    for (const token of [USDC, WETH])
      expect(await chain.balance(token.address, this.account), `${token.symbol} left in the account`).toBe(0n);
  }
}

it(
  `${SEEDS.length} random runs, the last from seed ${SEEDS.at(-RUNS)}`,
  async () => {
    let trades = 0;
    const heard: Heard = { told: 0, passed: 0 };
    for (const seed of SEEDS) {
      const run = new Run(numbers(seed), heard, numbers(~seed), OLDER.includes(seed) ? null : numbers(seed ^ 0x5bd1e995));
      try {
        await run.go();
      } catch (err) {
        throw new Error(`seed ${seed}: ${(err as Error).message}\n${run.log.join('\n')}`, { cause: err });
      }
      trades += run.trades;
    }
    // Runs in which nothing trades prove nothing.
    if (process.env.RUNS_LOG)
      appendFileSync(
        process.env.RUNS_LOG,
        `memory: ${SEEDS.length} runs, the last from seed ${SEEDS.at(-RUNS)}, ${trades} trades, ${heard.told} false drafts, ${heard.passed} of them harmless and let through
`,
      );
    // Only that the runs do trade: how often is chance, and 60 runs once had 59.
    expect(trades).toBeGreaterThan(SEEDS.length / 2);
    expect(heard.told).toBeGreaterThan(SEEDS.length * 10);
  },
  SEEDS.length * 20_000,
);

/** A story that once failed, as it was: without anything between its steps. */
async function kept(seed: number): Promise<void> {
  const run = new Run(numbers(seed), { told: 0, passed: 0 });
  await run.go().catch((err: unknown) => {
    throw new Error(run.log.join('\n'), { cause: err });
  });
}

// Catches: a permission that can't be given again (#20522): an order ran out in the very block that was counted last, and the list went by that block while the
// sum went by the newest one. counted.test.ts holds the rule itself.
it('the story in which an order ran out between the block that is counted and the newest one', async () => {
  await kept(627130331);
}, 20_000);

// Catches: what our own orders left behind called another app's: one of them was ruled out long after its time was over, and was counted as the last that ended.
it('the story in which an order was ruled out after it had run out', async () => {
  await kept(858620841);
}, 20_000);

// Catches: the last check of one part delaying the next (#20273). Random runs rarely finish right when a new part opens.
it('offers the next part at its first block even when the previous one was just offered', async () => {
  const chain = freshChain();
  const desk = new MemoryDesk(chain, sql);
  chain.give(USDC, WALLET, usdc(200));
  desk.setPrice(2_000);
  chain.mine(3);
  await desk.empty();
  const { steps, firstAt } = await desk.repeat({
    wallet: WALLET,
    sellPerPart: '100',
    parts: 2,
    everySeconds: 600,
    openForSeconds: 600,
    toleranceBps: 300,
    firstAt: chain.time + 120,
    leastPerPart: null,
  });
  for (const step of steps) expect(chain.send(WALLET, step.to, step.data).ok).toBe(true);
  await desk.settle();
  chain.goTo(firstAt + 560);
  await desk.pass(20);
  expect(desk.book.held.size).toBe(1);
  await desk.pass(20);
  expect(desk.book.held.size).toBe(2);
});

it('a stop whose trade is dropped twice is offered again within two minutes each time, also when it landed again in between', async () => {
  const chain = freshChain();
  const desk = new MemoryDesk(chain, sql);
  chain.give(WETH, WALLET, eth(1));
  desk.setPrice(2_000);
  chain.mine(3);
  await desk.empty();
  const { steps, planId: id } = await desk.stop({
    wallet: WALLET,
    sellAmount: '1',
    trigger: '1800',
    slippageBps: 300,
    validForSeconds: 86_400,
  });
  for (const step of steps) expect(chain.send(WALLET, step.to, step.data).ok).toBe(true);
  const [created] = (await chain.events(0n, (await chain.latest()).number)).filter((e) => e.kind === 'created');
  if (created?.kind !== 'created') throw new Error('no order');
  const [account, schedule] = [
    accountOf(WALLET),
    scheduleId({ funder: WALLET, handler: created.params.handler, account: accountOf(WALLET), salt: created.params.salt }),
  ];
  desk.setPrice(1_790);
  await desk.pass(60);
  const [uid] = [...desk.book.held.keys()] as [Hex];
  expect(planId(created.params)).toBe(id);

  const first = (await chain.latest()).number;
  expect(chain.settle(uid, account, created.params, schedule)).toBe(true);
  await desk.pass(130);
  // Dropped, and in a later block again before we look.
  chain.rewind(first);
  chain.mine(40);
  const second = (await chain.latest()).number;
  expect(chain.settle(uid, account, created.params, schedule)).toBe(true);
  await desk.pass(70);
  // The block in which it was first seen is final by now. The one it is in is not.
  chain.mine(30);
  await desk.pass(560, 60);
  expect(chain.finalNumber).toBeGreaterThan(first);
  expect(chain.finalNumber).toBeLessThan(second);

  desk.book.held.clear();
  chain.rewind(second);
  expect(await chain.filled(uid)).toEqual({ at: 'nothing' });
  await desk.pass(120);
  expect(desk.book.held.has(uid)).toBe(true);

  // Once it is final, nobody asks about it every minute any more.
  expect(chain.settle(uid, account, created.params, schedule)).toBe(true);
  await desk.pass(900, 60);
  desk.book.held.clear();
  let asked = 0;
  const filled = chain.filled;
  chain.filled = async (u, at) => {
    asked++;
    return filled(u, at);
  };
  await desk.pass(600);
  expect(asked).toBe(0);
});
