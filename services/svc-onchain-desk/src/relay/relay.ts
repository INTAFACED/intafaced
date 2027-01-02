import { hexOf } from '@intafaced/feature-kit';
import { getAddress, type Address, type Hex } from 'viem';
import type { Log } from '../app.js';
import type { Chain, Header, Price } from '../chain/chain.js';
import { Line } from '../chain/line.js';
import { Newest } from '../chain/newest.js';
import { FINAL_SECONDS, tokenAt, TOKENS } from '../chain/network.js';
import { reasonOf } from '../errors.js';
import { ONE } from '../money.js';
import type { OrderBook } from '../cow/order-book.js';
import { onTheWire, orderUid } from '../cow/order.js';
import { endOf, opens, type PlanParams, type Terms } from '../cow/plan.js';
import { stopPoint } from '../stop-point.js';

export interface RelayedPlan {
  readonly id: Hex;
  readonly account: Address;
  readonly params: PlanParams;
  readonly terms: Terms;
}

const AT_ONCE = 5;
/** Orders looked at in one round, those that have waited longest first. */
const IN_ONE_ROUND = 200;
/** After an order is with CoW we look again this often, in case it was lost there. */
const LOOK_AGAIN = 60;
/** An order that CoW keeps refusing is offered less and less often, so that it cannot use up what CoW allows us. */
const LONGEST_WAIT = 600;
/** One that refused for a reason that may pass is asked again at least this often. A stop must not sleep through the fall it is for. */
const UNSURE_WAIT = 30;
/** A stop that traded or was cancelled for good is only looked at this often. */
const REST = 3_600;

/** The second at which there may be something to do for this order: now, later, or never. */
export function nextTurn(terms: Terms, now: number): number {
  if (now > endOf(terms)) return Infinity;
  if (terms.kind === 'stop') return now;
  if (now < terms.firstAt) return terms.firstAt;
  const part = Math.floor((now - terms.firstAt) / terms.every);
  const from = terms.firstAt + part * terms.every;
  if (now < from + terms.openFor) return now;
  return part + 1 < terms.parts ? from + terms.every : Infinity;
}

/** The second at which the part after the present one begins. */
function nextPart(terms: Terms, now: number): number {
  if (terms.kind === 'stop' || now < terms.firstAt) return Infinity;
  return terms.firstAt + (Math.floor((now - terms.firstAt) / terms.every) + 1) * terms.every;
}

export interface RelayParts {
  readonly chain: Chain;
  readonly book: OrderBook;
  readonly log: Log;
  readonly plans: (now: number) => Promise<readonly RelayedPlan[]>;
  /** The text behind an app data hash, if we have it. */
  readonly document: (hash: Hex) => Promise<string | null>;
  readonly retrySeconds: number;
  /** Whether a block comes after the final one that we know. */
  readonly follows: (head: Header) => Promise<boolean>;
  /** Told before an order is offered, so that its trade can be told apart from every other. */
  readonly offers?: (plan: RelayedPlan, uid: Hex) => Promise<void>;
  /**
   * Why nothing goes out for its owner now, asked right before an order that buys or sells without them. A stop that gets them into dollars is never
   * asked about. Left out: nobody here knows whose the orders are.
   */
  readonly held?: (plan: RelayedPlan) => Promise<string | null>;
}

/**
 * Hands each part of a repeated or stop order to CoW's order book when it is due. It has no key and decides nothing: it asks CoW's
 * contract which order may trade now and passes the answer on. What it remembers is only when to look again, so it can be stopped
 * and started at any time, and any number of them can run side by side.
 */
export class Relay {
  private readonly next = new Map<string, number>();
  private readonly failures = new Map<string, { times: number; until: number }>();
  /** The time of the block at which the round before was asked. */
  private last = 0;
  /** Stops that traded or were cancelled as of the newest block, seen in this round. The chain can still take that back. */
  private closed: { readonly key: string; readonly uid: Hex }[] = [];
  private readonly line: Line;
  private readonly newest: Newest;
  /** The newest price seen of each token. */
  private readonly prices = new Map<string, Price>();
  /** The question whether that is for good, while it is asked. */
  private asking: Promise<void> | null = null;

  private readonly chain: Chain;
  private readonly book: OrderBook;
  private readonly log: Log;
  private readonly plans: RelayParts['plans'];
  private readonly document: RelayParts['document'];
  private readonly retrySeconds: number;
  private readonly offers: NonNullable<RelayParts['offers']>;
  private readonly held: NonNullable<RelayParts['held']>;

  constructor(parts: RelayParts) {
    this.chain = parts.chain;
    this.book = parts.book;
    this.log = parts.log;
    this.plans = parts.plans;
    this.document = parts.document;
    this.retrySeconds = parts.retrySeconds;
    this.offers = parts.offers ?? (async () => undefined);
    this.held = parts.held ?? (async () => null);
    this.line = new Line(parts.chain);
    this.newest = new Newest(parts.chain, parts.follows);
  }

  async tick(): Promise<void> {
    // Everything in this round is asked at this one block. A node that stands still would show an old price, or that a cancelled order is
    // not cancelled.
    const head = await this.newest.block();
    if (head === null) return this.log.info({}, 'no newest block is proven yet, so no order is passed on');
    const now = Number(head.time);
    // The chain was set back, and its clock with it. When to look again was reckoned by the old one.
    if (now < this.last) for (const memory of [this.next, this.failures]) memory.clear();
    this.last = now;
    this.closed = [];
    const plans = await this.plans(now);
    const known = new Set(plans.map((p) => p.id + p.account));
    for (const memory of [this.next, this.failures]) for (const key of memory.keys()) if (!known.has(key)) memory.delete(key);
    const asleep = await this.sleeping(plans, head);
    const due = plans
      .filter((plan) => !asleep(plan))
      .map((plan) => ({ plan, at: this.next.get(plan.id + plan.account) ?? 0 }))
      .filter(({ at }) => at <= now)
      .sort((a, b) => a.at - b.at)
      .slice(0, IN_ONE_ROUND)
      // The stops that protect somebody first: they wait for no question about anybody's account.
      .sort((a, b) => Number(opens(a.plan.terms)) - Number(opens(b.plan.terms)));
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let item = due.shift(); item !== undefined; item = due.shift()) {
          const { plan } = item;
          let again: number;
          try {
            again = await this.look(plan, head);
          } catch (err) {
            // Our node or CoW, not the order. A stop must not wait for that longer than it has to, so for it the wait never grows.
            const longest = plan.terms.kind === 'stop' ? this.retrySeconds : Math.max(UNSURE_WAIT, this.retrySeconds);
            again = Math.min(this.failed(plan, now, reasonOf(err)), now + longest);
          }
          // A wait belongs to this part alone. The next one can trade as soon as it opens.
          this.next.set(plan.id + plan.account, Math.min(again, nextPart(plan.terms, now)));
        }
      }),
    );
    // Asked by itself, once for all of them. Nobody waits for the answer: a slow one must not hold up a stop that has to sell now.
    const { closed } = this;
    if (closed.length > 0 && this.asking === null)
      this.asking = this.restForGood(closed, head, now)
        // Not known yet. That is no fault of any order, and all of them are looked at again in a minute.
        .catch((err: unknown) => this.log.info({ reason: reasonOf(err) }, 'it is not known yet which stops are closed for good'))
        .finally(() => (this.asking = null));
  }

  /** For tests: when nothing is being asked any more. */
  async quiet(): Promise<void> {
    await this.asking;
  }

  /**
   * Stops that traded or were cancelled are looked at every minute, because the chain can take that back, and then the stop protects
   * nobody until it is offered again. They rest only when the final block says the same. It is asked by its hash, and only when it
   * stands in one unbroken line below the newest block we use: another node behind the same address may be on another branch.
   */
  private async restForGood(closed: readonly { key: string; uid: Hex }[], head: Header, now: number): Promise<void> {
    const final = await this.chain.final();
    if (head.time - final.time < FINAL_SECONDS || (await this.line.prove(final, head)) !== 'proven') return;
    const waiting = [...closed];
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let one = waiting.shift(); one !== undefined; one = waiting.shift())
          if ((await this.chain.filled(one.uid, final.hash)).at !== 'nothing') this.next.set(one.key, now + REST);
      }),
    );
  }

  /**
   * Stops whose trigger is far from the price need no question of their own: one look at the prices answers for all of them. So ten
   * thousand waiting stops cannot hold up the one that has to sell now.
   *
   * A price that was made before one we have seen is no news. So a stop sleeps only when the newest price we ever saw allows it as well.
   */
  private async sleeping(plans: readonly RelayedPlan[], head: Header): Promise<(plan: RelayedPlan) => boolean> {
    if (!plans.some((p) => p.terms.kind === 'stop')) return () => false;
    const prices = new Map<string, { readonly read: bigint; readonly newest: bigint }>();
    for (const token of TOKENS) {
      const read = await this.chain.priced(token, head.time, head.hash).catch(() => null);
      if (read === null) continue;
      const seen = this.prices.get(token.address);
      const newest = seen === undefined || read.at >= seen.at ? read : seen;
      this.prices.set(token.address, newest);
      prices.set(token.address, { read: read.answer, newest: newest.answer });
    }
    return ({ terms }) => {
      if (terms.kind !== 'stop') return false;
      const sell = prices.get(tokenAt(terms.sellToken)?.address ?? '');
      const buy = prices.get(tokenAt(terms.buyToken)?.address ?? '');
      // Within half a percent, or without a price, the contract is asked.
      const far = (a: bigint, b: bigint) => a * ONE * 1_000n > terms.trigger * b * 1_005n;
      return sell !== undefined && buy !== undefined && far(sell.read, buy.read) && far(sell.newest, buy.newest);
    };
  }

  /** Returns when to try again after one more failure. A new part starts afresh: what went wrong before may be over. */
  private failed(plan: RelayedPlan, now: number, reason: string): number {
    const key = plan.id + plan.account;
    const before = this.failures.get(key);
    const times = before !== undefined && now < before.until ? before.times + 1 : 1;
    const until = nextPart(plan.terms, now);
    this.failures.set(key, { times, until });
    if (times <= 3) this.log.warn({ plan: plan.id, times, reason }, 'an order could not be passed on');
    return Math.min(now + Math.min(this.retrySeconds * 2 ** Math.min(times - 1, 10), LONGEST_WAIT), until);
  }

  /** Returns when to look at this order again. */
  private async look(plan: RelayedPlan, head: Header): Promise<number> {
    const now = Number(head.time);
    const turn = nextTurn(plan.terms, now);
    if (turn > now) return turn;
    const asked = await this.chain.ask(plan.account, plan.params, head.hash);
    stopPoint('relay.asked');
    // "Later" can also mean that this part has no price. A feed that failed for a moment may have one again.
    if (asked.at === 'later') return Math.max(Math.min(asked.time, now + LOOK_AGAIN), now + 1);
    if (asked.at === 'soon') return now + this.retrySeconds;
    if (asked.at === 'unsure') return Math.min(this.failed(plan, now, asked.reason), now + Math.max(UNSURE_WAIT, this.retrySeconds));
    // Stopped by its owner. The chain can take that back.
    if (asked.at === 'over') return now + LOOK_AGAIN;

    const order = onTheWire(asked.order);
    if (order === null) return Infinity;
    const uid = orderUid(order, plan.account);
    await this.offers(plan, uid);
    // Traded, or made impossible by its owner. Neither is offered again, unless the chain takes it back.
    if ((await this.chain.filled(uid, head.hash)).at !== 'nothing') {
      if (plan.terms.kind === 'stop') this.closed.push({ key: plan.id + plan.account, uid });
      return now + LOOK_AGAIN;
    }
    const appData = await this.document(hexOf(order.appData));
    if (opens(plan.terms)) {
      const held = await this.held(plan);
      if (held !== null) {
        this.log.info({ plan: plan.id, held }, 'an order is not passed on for now');
        return now + Math.max(UNSURE_WAIT, this.retrySeconds);
      }
    }
    const placed = await this.book.place({ order, from: getAddress(plan.account), signature: asked.signature, scheme: 'eip1271', appData });
    stopPoint('relay.sent');
    if (placed.at === 'yes') {
      this.failures.delete(plan.id + plan.account);
      return now + LOOK_AGAIN;
    }
    return this.failed(plan, now, placed.at === 'no' ? `${placed.reason}: ${placed.text.slice(0, 200)}` : 'the order book did not answer');
  }
}
