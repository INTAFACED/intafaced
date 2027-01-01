import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import type { ProcedureRecord } from '@intafaced/contracts/procedure';
import { toAmount } from '@intafaced/money-contract';
import * as call from '@intafaced/savings-contract';
import type { Overview } from '@intafaced/savings-contract';
import type { Hex } from 'viem';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { z } from 'zod';
import { storySeeds } from '../../../tooling/vitest/seeds.mjs';
import { Judge, toldOf, type Told } from './support/judge.js';
import { Line } from './support/line.js';
import { units, until, usd, World, type Human, type Order } from './support/world.js';

/**
 * Random stories. A few people at once switch savings on and off, pay, get money, freeze their account and have good and bad days, each in an order of
 * their own, while services end and start, power is cut, the network stands still or takes blocks back, and answers get lost. After each step and at the end
 * the network says what really became of their money (`support/judge.ts`). RUNS sets how many stories, SEED where to begin. A story depends on how fast the
 * machine is as well, so one that failed may need a few tries: what it did stands in its message.
 */
const ABOUT = [
  'services/svc-savings',
  'packages/savings-contract',
  'packages/savings-pool',
  'services/svc-money',
  'packages/money-contract',
];
/** Every story that once failed, whether the service was wrong or the judge. Whoever repairs one adds its number. */
const FAILED: readonly number[] = [328373018, 1200009, 2704000, 52730460014];
const SEEDS = storySeeds({ count: Number(process.env.RUNS ?? 2), from: process.env.SEED, failed: FAILED, about: ABOUT });
const [PEOPLE, STEPS] = [3, 11];
/** So long the longest wait there is can take: a move that never happens is over after 30 seconds, or after 90 where a wrong time was believed. */
const REST_S = 180;

/** So long what came out for a payment stays in the wallet. */
const SETTLE_S = 3;

let w: World, judge: Judge, lossy: string, line: Line;
beforeAll(async () => {
  w = await World.create({ SAVINGS_MOVE_SECONDS: '30', SAVINGS_PAYING_SECONDS: '20', SAVINGS_SETTLE_SECONDS: String(SETTLE_S) }, 2);
  line = await Line.to(w.chain.url);
  w.env.SAVINGS_RPC_URL = line.url;
  await w.start();
  lossy = await w.losingAnswers();
  if (w.running === null) throw new Error('nothing runs');
  judge = new Judge(w, w.running.app.network.savings, line);
});
afterAll(async () => {
  await w?.stop();
  line?.end();
});

/**
 * How long somebody thinks, and how long bad weather lasts: until our service has looked at the network so many times more. So a story is about as long for
 * the service on a slow machine as on a fast one. While it is down nobody's time goes on.
 */
async function looks(times: number): Promise<void> {
  let [seen, left] = [w.running?.app.sawAt ?? 0, times];
  const once = (): number => {
    const now = w.running?.app.sawAt ?? 0;
    if (now !== 0 && now !== seen) [seen, left] = [now, left - 1];
    return left;
  };
  await until('the service to look at the network again', once, { good: (rest) => rest <= 0, seconds: 120 + 3 * times, everyMs: 20 });
}

type Rand = () => number;
/** The same numbers for the same seed. */
function dice(seed: number): Rand {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
/** One after the other: what the test itself does on the network, and whatever changes the network under everybody. */
function lane(): <T>(work: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return (work) => {
    const mine = last.then(work, work);
    last = mine.catch(() => undefined);
    return mine;
  };
}
type Said<T> = { readonly is: T } | { readonly no: string };

class Story {
  readonly wrong: string[] = [];
  readonly log: string[] = [];
  private readonly alone = lane();
  /** No service starts while the network makes no blocks: it waits for one. Always taken before `alone`. */
  private readonly awake = lane();
  private readonly began = Date.now();
  /** How often the network has taken blocks back. */
  private replaced = 0;
  /** How often it had by the time somebody asked for the money of a payment, by its number. */
  private readonly askedAt = new Map<Hex, number>();
  private over = false;
  private other: string | null = null;
  /** Each person has dice of their own, and so has the weather: what one of them does never depends on how fast the others are. */
  private readonly dice = new AsyncLocalStorage<Rand>();
  constructor(private readonly seed: number) {}
  private rand = (): number => (this.dice.getStore() ?? Math.random)();
  private withDice = <T>(actor: number, work: () => Promise<T>): Promise<T> => this.dice.run(dice(this.seed * 16 + actor), work);

  private say(words: string): void {
    this.log.push(`${((Date.now() - this.began) / 1_000).toFixed(1)} ${words}`);
  }
  private bad(who: Human, words: readonly string[]): void {
    for (const one of words) {
      const line = `${who.key}: ${one}`;
      if (this.wrong.includes(line)) continue;
      this.wrong.push(line);
      this.say(`WRONG ${line}`);
    }
  }
  private chance = (of: number): boolean => this.rand() < of;
  private among<T>(all: readonly [T, ...T[]]): T {
    return all[Math.floor(this.rand() * all.length)] ?? all[0];
  }
  /** Whole cents between the two. */
  private dollars = (from: number, to: number): string => (from + Math.floor(this.rand() * (to - from) * 100) / 100).toFixed(2);
  /** So many percent of it, by the dice. */
  private partOf = (all: string): bigint => (units(all) * BigInt(Math.floor(this.rand() * 101))) / 100n;
  /** The same, and mostly a small part, so that something is left for another day. */
  private someOf = (all: string): bigint => (this.partOf(all) * BigInt(20 + Math.floor(this.rand() * 81))) / 100n;

  /**
   * What the app does with a call: the same one again until there is an answer. An answer can get lost, and the next try can reach another service of ours.
   * `no`: the name of the refusal.
   */
  private async asks<T>(
    who: Human,
    record: ProcedureRecord & { readonly output: z.ZodType<T> },
    more: { at?: Record<string, string>; body?: unknown } = {},
  ): Promise<Said<T>> {
    const once = async (): Promise<Said<T> | string> => {
      const by = this.chance(0.12) ? lossy : this.other !== null && this.chance(0.5) ? this.other : w.url;
      const answer = await w.ask(who, record, { ...more, by }).catch(() => null);
      if (answer === null) return 'nobody answered';
      const { status, json } = answer;
      if (status === 200) return { is: record.output.parse(json) };
      const code = typeof json === 'object' && json !== null && 'code' in json ? String(json.code) : '';
      return status < 500 && code !== 'savings.unseen' ? { no: code } : `${status} ${code}`;
    };
    const said = await until(`${who.key}: ${record.name} to be answered`, once, { good: (one) => typeof one !== 'string', seconds: 90 });
    if (typeof said === 'string') throw new Error(said);
    return said;
  }
  private async sees(who: Human): Promise<Overview> {
    const seen = await this.asks(who, call.SAVINGS_READ);
    if ('no' in seen) throw new Error(`${who.key} can't look at their savings: ${seen.no}`);
    return seen.is;
  }
  /** Until the network can be seen. */
  private async knows(who: Human): Promise<{ free: string; savings: NonNullable<Overview['savings']> }> {
    const good = (one: Overview) => one.free !== null && one.savings !== null;
    const { free, savings } = await until(`${who.key} to see their savings`, () => this.sees(who), { good, seconds: 90 });
    if (free === null || savings === null) throw new Error('nobody can say');
    return { free, savings };
  }

  private async switchesOn({ who, off }: Told, keep: string): Promise<void> {
    const isFrozen = w.identity.frozen.has(who.id);
    const last = off.at(-1);
    const words = await this.asks(who, call.SAVINGS_WORDS, { body: { id: randomUUID(), keep } });
    if ('no' in words) return this.bad(who, [`savings can't be switched on: ${words.no}`]);
    const { id, toSign } = words.is;
    const signatures = await w.signed(who, toSign);
    const isOff = last?.to === null;
    if (isOff) off[off.length - 1] = { ...last, to: Date.now() };
    const signed = await this.asks(who, call.SAVINGS_SIGN, { at: { id }, body: { signatures } });
    if (isOff && 'no' in signed) off.push({ at: Date.now(), to: null });
    const said = 'no' in signed ? signed.no : signed.is.state;
    this.say(`${who.key} on, keeps ${keep}: ${said}`);
    if (isFrozen !== (said === 'savings.frozen') || (!isFrozen && 'no' in signed))
      this.bad(who, [`${isFrozen ? 'frozen' : 'not frozen'}, and switching on was answered with ${said}`]);
  }
  private async switchesOff({ who, off: offs }: Told): Promise<void> {
    const off = await this.asks(who, call.SAVINGS_OFF);
    this.say(`${who.key} off: ${'no' in off ? off.no : off.is.overview.state}`);
    if ('no' in off) return off.no === 'savings.not_on' ? undefined : this.bad(who, [`savings can't be switched off: ${off.no}`]);
    if (offs.at(-1)?.to !== null) offs.push({ at: Date.now(), to: null });
    if (off.is.toSign.length === 0 || this.chance(0.3)) return;
    const [stop] = await w.signed(who, off.is.toSign);
    const signed = await this.asks(who, call.SAVINGS_OFF_SIGN, { body: { signature: stop?.signature } });
    if ('no' in signed) this.bad(who, [`the stop they signed was refused: ${signed.no}`]);
  }

  /** Whoever was promised a payment fetches it. Money that was promised is there. */
  private async collects(told: Told, nonce: Hex): Promise<void> {
    const { who, paid } = told;
    const terms = paid.get(nonce);
    if (terms === undefined) return;
    let last = '';
    const once = async (): Promise<boolean> => {
      if (await w.chain.used(who.wallet.address, nonce)) return true;
      try {
        await w.collect(who, terms.amount, { nonce, diesAt: terms.diesAt });
        return true;
      } catch (err) {
        last = String(err).split('\n')[0] ?? 'refused';
        return false;
      }
    };
    await until('the payment to be fetched', () => this.alone(once), { good: (is) => is, seconds: 30 }).catch(async () => {
      // The network can take back the block in which this money came out of savings. When a loan is lost before it comes out again, it is less by that much.
      const isReplaced = this.replaced > (this.askedAt.get(nonce) ?? this.replaced);
      const isLost = isReplaced && (await w.chain.has(who.wallet.address)) + (await judge.lost(told)) >= units(terms.amount);
      if (isLost) return this.say(`${who.key} can't pay ${terms.amount}, and is short by no more than savings lost`);
      this.bad(who, [`$${terms.amount} was promised to somebody, and the wallet couldn't pay it: ${last}`]);
    });
  }
  private async pays(told: Told, amount: string, order?: Order): Promise<boolean> {
    const { who, paid } = told;
    if (units(amount) === 0n) return true;
    const terms = order ?? (await w.order());
    // Kept from before the first try on: an answer that got lost may have laid it aside.
    const no = await until(
      `${who.key}: a payment to be answered`,
      () => w.takes(who, amount, terms).catch((err: unknown) => (String(err).includes('Unanswered') ? undefined : String(err))),
      { good: (one) => one !== undefined, seconds: 90 },
    );
    this.say(`${who.key} pays ${amount}: ${no ?? 'promised'}`);
    if (no !== null) return false;
    paid.set(terms.nonce, { amount, diesAt: terms.diesAt });
    // Some are fetched a while later.
    if (this.chance(0.75)) await this.collects(told, terms.nonce);
    return true;
  }
  /** So that this much is free in their wallet. What the service says became of it. Most ask again when it is no. */
  private async brings({ who, came }: Told, need: bigint, { alone, pays }: { alone: boolean; pays: Order }): Promise<string> {
    const mine = { moves: new Set<string>(), alone };
    this.askedAt.set(pays.nonce, this.replaced);
    came.push(mine);
    for (let tries = 0; ; tries++) {
      const id = randomUUID();
      // The same id again is the same question, so it says what became of it as well.
      const once = async () => {
        const one = await this.asks(who, call.SAVINGS_FILL, { body: { id, need: toAmount(need), pays: pays.nonce } });
        if ('is' in one && one.is.move !== null) mine.moves.add(one.is.move.id);
        return one;
      };
      const fill = await until('the money to come', once, { good: (one) => 'no' in one || one.is.state !== 'coming', seconds: 90 });
      if ('no' in fill) {
        if (!['savings.pool_short', 'savings.not_enough', 'savings.must_sign'].includes(fill.no))
          this.bad(who, [`money for a payment was refused: ${fill.no}`]);
        return fill.no;
      }
      if (fill.is.state !== 'not_there' || tries === 2 || this.chance(0.3)) return fill.is.state;
      this.say(`${who.key} is told no about ${toAmount(need)}, and asks again`);
    }
  }
  /**
   * Later: whether what they were told has to hold still. It doesn't once the network took blocks back, or once money went into savings again after the wait
   * that everybody has to pay. That is what the network shows, or svc-money, which has laid it aside for that. Here a payment can take longer than the wait
   * when the network stands still. What goes in any sooner is no excuse.
   */
  private async stays(told: Told): Promise<() => Promise<boolean>> {
    const ins = async (): Promise<number> => (await judge.went(told)).filter((one) => one.way === 'in').length;
    const said = (): Promise<number[] | null> => w.money.forSavings(told.who.key).catch(() => null);
    const laid = async () => (await until('svc-money to say what is laid aside', said, { good: (them) => them !== null })) ?? [];
    const [replaced, before, asked] = [this.replaced, await ins(), Date.now()];
    return async () => {
      if (replaced !== this.replaced) return false;
      const [refused, due] = [Date.now(), asked + SETTLE_S * 1_000];
      if (refused < due) return true;
      const isLaid = (await laid()).some((at) => at >= due && at <= refused);
      return !isLaid && (await ins()) === before;
    };
  }
  /** As the app pays when the wallet alone has too little. */
  private async paysFromBoth(told: Told): Promise<void> {
    const { who } = told;
    const { free, savings } = await this.knows(who);
    const need = units(free) + this.someOf(savings.canLeaveNow);
    if (need === 0n) return;
    const same = await this.stays(told);
    const order = await w.order();
    const said = await this.brings(told, need, { alone: true, pays: order });
    this.say(`${who.key} needs ${toAmount(need)}, has ${free} and ${savings.canLeaveNow} inside: ${said}`);
    if (said !== 'there' && said !== 'enough') return;
    // "It said that the money is there, so I can pay with it."
    if (!(await this.pays(told, toAmount(need), order)) && (await same()))
      this.bad(who, [`$${toAmount(need)} was said to be ${said}, and the payment was refused`]);
  }
  /** Two windows, each with a payment of its own, and together no more than they have. */
  private async paysInTwoWindows(told: Told): Promise<void> {
    const { who } = told;
    const { free, savings } = await this.knows(who);
    const inside = units(savings.canLeaveNow);
    // All of it but a cent: what is taken out in two parts can be a millionth less.
    const most = inside > 10_000n ? inside - 10_000n : 0n;
    const all = units(free) + (this.chance(0.3) ? most : this.someOf(toAmount(most)));
    const one = (all * BigInt(20 + Math.floor(this.rand() * 61))) / 100n;
    const needs = await Promise.all([one, all - one].filter((need) => need > 0n).map(async (need) => ({ need, order: await w.order() })));
    const same = await this.stays(told);
    // Each window pays the moment it reads that its money is there, whatever the other one still waits for.
    const window = async ({ need, order }: (typeof needs)[number]) => {
      const its = await this.brings(told, need, { alone: false, pays: order });
      if (its !== 'there' && its !== 'enough') return { its, isRefused: false };
      return { its, isRefused: !(await this.pays(told, toAmount(need), order)) && (await same()) };
    };
    const both = await Promise.all(needs.map(window));
    const said = both.map(({ its }) => its);
    this.say(
      `${who.key} needs ${needs.map(({ need }) => toAmount(need)).join(' and ')} at once, has ${free} and ${savings.canLeaveNow} inside: ${said.join(', ')}`,
    );
    const areBothThere = said.every((its) => its === 'there' || its === 'enough');
    for (const [i, { need }] of needs.entries()) {
      if (!areBothThere || !both[i]?.isRefused) continue;
      // The pool can have run dry since. Then there is enough for one of them, and whoever pays first has it.
      const now = await this.knows(who);
      if (units(now.free) + units(now.savings.canLeaveNow) >= need)
        this.bad(who, [`$${toAmount(need)} was said to be there for one of two payments, and it was refused`]);
    }
  }
  private async freezes({ who, still, quiet }: Told): Promise<void> {
    const last = still.at(-1);
    if (last && w.identity.frozen.has(who.id)) {
      const { number } = await w.chain.read.getBlock();
      still[still.length - 1] = { ...last, to: number };
      const at = Date.now();
      quiet.push({ at, to: at + SETTLE_S * 1_000 });
      w.identity.frozen.delete(who.id);
      return this.say(`${who.key} opens the account again in block ${number}`);
    }
    w.identity.frozen.add(who.id);
    const at = Date.now();
    const seen = await this.sees(who);
    const may = new Set(seen.moves.filter((move) => move.state === 'sending').map((move) => move.id));
    const { number: from } = await w.chain.read.getBlock();
    still.push({ at, from, to: null, may });
    this.say(`${who.key} freezes the account in block ${from}, ${may.size} on the way`);
  }

  /** The worst moment for it: something is on its way, the network forgets it, and they freeze their account. */
  private async freezesInBetween(told: Told): Promise<void> {
    const { who } = told;
    if (w.identity.frozen.has(who.id)) return this.freezes(told);
    const scene = async () => {
      await w.chain.mint(who.wallet.address, usd(300));
      await w.chain.automine(false);
      const isOnItsWay = async () => (await this.sees(who)).moves.some((move) => move.state === 'sending' && move.because === 'level');
      const was = await until('something to go in', isOnItsWay, { good: (is) => is, seconds: 6 }).catch(() => false);
      await looks(2);
      await w.chain.forget();
      this.say(`${who.key} gets 300, and ${was ? 'the network forgets what was on its way' : 'nothing goes in'}`);
      await this.freezes(told);
    };
    const over = async () => {
      await w.chain.automine(true);
      await w.chain.mine(1);
    };
    await this.awake(() => this.alone(() => scene().finally(over)));
    await looks(40);
  }
  /** What the network says of this person's money, while nothing changes under it. */
  private async judged(told: Told): Promise<void> {
    const compared = async (): Promise<string[]> => {
      let seen: Overview | undefined;
      const blockOf = ({ asOf }: Overview) => (asOf === null ? null : BigInt(asOf.block));
      const sure = await judge.of(blockOf, async () => (seen = await this.sees(told.who)));
      return seen === undefined ? [] : judge.always(told, seen, sure !== null);
    };
    this.bad(told.who, await this.alone(compared));
  }
  private async lives(): Promise<Told> {
    const who = await w.person();
    const told = toldOf(who);
    const gets = async (amount: string) => {
      await this.alone(() => w.chain.mint(who.wallet.address, usd(Number(amount))));
      this.say(`${who.key} gets ${amount}`);
    };
    await gets(this.dollars(400, 3_000));
    await this.sees(who);
    if (this.chance(0.95)) await this.switchesOn(told, this.dollars(0, 300));
    for (let step = 0; step < STEPS; step++) {
      // They live more slowly than their money moves, mostly.
      if (this.chance(0.7)) await looks(2 + Math.floor(this.rand() * 25));
      const x = this.rand();
      if (x < 0.14) await gets(this.dollars(5, 600));
      else if (x < 0.27) await this.switchesOn(told, this.dollars(0, 300));
      else if (x < 0.34) await this.switchesOff(told);
      else if (x < 0.43) await this.pays(told, toAmount(this.partOf((await this.knows(who)).free)));
      else if (x < 0.57) await this.paysFromBoth(told);
      else if (x < 0.71) await this.paysInTwoWindows(told);
      else if (x < 0.77) await this.freezes(told);
      else if (x < 0.81) await this.freezesInBetween(told);
      else if (x < 0.88) {
        const what = this.among(['month', 'dry', 'calm', 'loss'] as const);
        await this.asks(who, call.SAVINGS_TRY, { body: { what } });
        this.say(`${who.key} has a day: ${what}`);
      } else await looks(1 + Math.floor(this.rand() * 12));
      await this.judged(told);
    }
    return told;
  }

  /** What happens to all of them at once. */
  private async weather(): Promise<void> {
    while (!this.over) {
      const long = 2 + Math.floor(this.rand() * 12);
      await looks(long);
      if (this.over) return;
      const x = this.rand();
      if (x < 0.2) {
        const depth = 1 + Math.floor(this.rand() * 4);
        await this.alone(async () => {
          await w.chain.replace(depth);
          this.replaced++;
          await w.chain.mine(1);
          // What other people had sent comes into a block again, as it does on a real network.
          await w.chain.again();
        });
        this.say(`the network took back ${depth} blocks`);
      } else if (x < 0.42) {
        // The time runs on there, as it does on a real one, and what waits may be forgotten or go on waiting.
        const [isLate, isForgotten] = [this.chance(0.5), this.chance(0.3)];
        this.say(
          `the network stands still for ${long} looks${isLate ? ', and says that much time is over' : ''}${isForgotten ? ', and forgets what waits' : ''}`,
        );
        await this.alone(async () => {
          await w.chain.automine(false);
          await looks(long);
          if (isForgotten) await w.chain.forget();
          if (isLate) line.ahead = 60n;
          await looks(long);
          line.ahead = 0n;
          await w.chain.automine(true);
          await w.chain.mine(1);
        });
      } else if (x < 0.5) {
        this.say('the service starts again');
        await this.awake(async () => {
          await w.pause();
          await w.start();
        });
      } else if (x < 0.65) {
        const point = this.among(['written', 'sent'] as const);
        await this.awake(async () => {
          await w.pause();
          const child = await w.untilPowerCut(point);
          let isGone = false;
          void child.gone.then(() => (isGone = true));
          // Nobody may want anything just then.
          const wasCut = await until('the power to be cut', () => isGone, { good: (is) => is, seconds: 6 }).catch(() => false);
          child.end();
          await child.gone;
          this.say(wasCut ? `the power was cut once something was ${point}` : 'the service was ended at once');
          await w.start();
        });
      } else if (x < 0.72) {
        this.say(`the newest block says a wrong time for ${long} looks`);
        line.ahead = 60n;
        await looks(long);
        line.ahead = 0n;
      } else if (x < 0.8) {
        this.say(`nobody can say for ${long} looks who is frozen`);
        w.identity.silent = true;
        await looks(long);
        w.identity.silent = false;
      } else if (x < 0.9) {
        this.say('two services side by side');
        const { running, url } = await this.awake(() => w.another());
        this.other = url;
        await looks(long);
        this.other = null;
        await running.close();
      } else {
        this.say('the power of svc-money is cut');
        await this.awake(async () => {
          await w.money.kill();
          await w.money.start();
        });
      }
    }
  }

  /** The weather is calm, nobody is frozen, and every pool has its money again. */
  private async rests(told: Told): Promise<void> {
    const { who, paid } = told;
    if (w.identity.frozen.has(who.id)) await this.freezes(told);
    await this.asks(who, call.SAVINGS_TRY, { body: { what: 'calm' } });
    for (const nonce of paid.keys()) await this.collects(told, nonce);
    let last: string[] = [];
    const once = async (): Promise<boolean> => {
      const seen = await this.sees(who);
      // Nothing is on its way for ever: it arrives, or its time is over.
      const isMoving = seen.moves.some((move) => move.state === 'sending') || seen.state === 'starting' || seen.state === 'stopping';
      const wrong = isMoving ? ['something is still on its way, long after everything was calm'] : await judge.atRest(told, seen);
      last = wrong.map((words) => `${words}: ${JSON.stringify({ ...seen, moves: seen.moves.slice(0, 4) })}`);
      if (last.length > 0) await this.alone(() => w.chain.mine(1));
      return last.length === 0;
    };
    await until('it to come to rest', once, { good: (is) => is, seconds: REST_S, everyMs: 300 }).catch(() => this.bad(who, last));
    await this.judged(told);
  }

  async play(): Promise<void> {
    const weather = this.withDice(0, () => this.weather());
    let all: Told[];
    try {
      all = await Promise.all(Array.from({ length: PEOPLE }, (_, i) => this.withDice(i + 1, () => this.lives())));
    } finally {
      this.over = true;
      await weather;
    }
    this.say('calm');
    await Promise.all(all.map((told, i) => this.withDice(i + 8, () => this.rests(told))));
  }
}

it.each(SEEDS)(
  'seed %i: nothing goes twice, nothing goes anywhere else, and the page says what there is',
  async (seed) => {
    const story = new Story(seed);
    let failed: string[] = [];
    try {
      await story.play();
    } catch (err) {
      failed = [String(err)];
    }
    const told = `seed ${seed}\n${story.log.join('\n')}\n`;
    if (process.env.STORIES_SAID) appendFileSync(process.env.STORIES_SAID, told);
    expect([...story.wrong, ...failed], told).toEqual([]);
  },
  600_000,
);
