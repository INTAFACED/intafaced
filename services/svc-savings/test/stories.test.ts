import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { setTimeout as pause } from 'node:timers/promises';
import { toAmount } from '@intafaced/money-contract';
import * as call from '@intafaced/savings-contract';
import type { Overview } from '@intafaced/savings-contract';
import type { ProcedureRecord } from '@intafaced/contracts/procedure';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { z } from 'zod';
import { storySeeds } from '../../../tooling/vitest/seeds.mjs';
import { Judge, toldOf, type Told } from './support/judge.js';
import { units, usd, World, type Human } from './support/world.js';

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
const FAILED: readonly number[] = [];
const SEEDS = storySeeds({ count: Number(process.env.RUNS ?? 2), from: process.env.SEED, failed: FAILED, about: ABOUT });
const [PEOPLE, STEPS] = [3, 9];
/** So long the longest wait there is can take: a move that never happens is over after 20 seconds, and what was promised for it 15 later. */
const REST_S = 120;

let w: World, judge: Judge, lossy: string;
beforeAll(async () => {
  w = await World.create({ SAVINGS_MOVE_SECONDS: '20', SAVINGS_PAYING_SECONDS: '1' }, 2);
  await w.start();
  lossy = await w.losingAnswers();
  if (w.running === null) throw new Error('nothing runs');
  judge = new Judge(w, w.running.app.network.savings);
});
afterAll(() => w?.stop());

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

class Story {
  readonly wrong: string[] = [];
  readonly log: string[] = [];
  private readonly alone = lane();
  private readonly began = Date.now();
  /** How often the network has taken blocks back. */
  private replaced = 0;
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
      if (!this.wrong.includes(line)) {
        this.wrong.push(line);
        this.say(`WRONG ${line}`);
      }
    }
  }
  private chance = (of: number): boolean => this.rand() < of;
  private among<T>(all: readonly [T, ...T[]]): T {
    return all[Math.floor(this.rand() * all.length)] ?? all[0];
  }
  /** Whole cents between the two. */
  private dollars = (from: number, to: number): string => (from + Math.floor(this.rand() * (to - from) * 100) / 100).toFixed(2);

  /**
   * What the app does with a call: the same one again until there is an answer. An answer can get lost, and the next try can reach another service of ours.
   * The name of a no, where it was refused.
   */
  private async asks<T>(
    who: Human,
    record: ProcedureRecord & { readonly output: z.ZodType<T> },
    more: { at?: Record<string, string>; body?: unknown } = {},
  ): Promise<{ is: T } | { no: string }> {
    for (const until = Date.now() + 90_000; ; await pause(120)) {
      const by = this.chance(0.12) ? lossy : this.other !== null && this.chance(0.5) ? this.other : w.url;
      const answer = await w.ask(who, record, { ...more, by }).catch(() => null);
      if (answer?.status === 200) return { is: record.output.parse(answer.json) };
      const { json } = answer ?? { json: null };
      const code = typeof json === 'object' && json !== null && 'code' in json ? String(json.code) : '';
      if (answer !== null && answer.status < 500 && code !== 'savings.unseen') return { no: code };
      if (Date.now() > until)
        throw new Error(`${who.key}: ${record.name} had no answer for 90 seconds (${answer?.status ?? 'nobody'} ${code})`);
    }
  }
  private async sees(who: Human): Promise<Overview> {
    const seen = await this.asks(who, call.SAVINGS_READ);
    if ('no' in seen) throw new Error(`${who.key} can't look at their savings: ${seen.no}`);
    return seen.is;
  }
  /** Until the network can be seen. */
  private async knows(who: Human): Promise<Overview & { free: string; savings: NonNullable<Overview['savings']> }> {
    for (const until = Date.now() + 90_000; ; await pause(100)) {
      const seen = await this.sees(who);
      const { free, savings } = seen;
      if (free !== null && savings !== null) return { ...seen, free, savings };
      if (Date.now() > until) throw new Error(`${who.key} couldn't see their savings for 90 seconds`);
    }
  }

  private async switchesOn(told: Told, keep: string): Promise<void> {
    const { who } = told;
    const wasFrozen = w.identity.frozen.has(who.id);
    const words = await this.asks(who, call.SAVINGS_WORDS, { body: { id: randomUUID(), keep } });
    if ('no' in words) return this.bad(who, [`savings can't be switched on: ${words.no}`]);
    const signed = await this.asks(who, call.SAVINGS_SIGN, {
      at: { id: words.is.id },
      body: { signatures: await w.signed(who, words.is.toSign) },
    });
    this.say(`${who.key} on, keeps ${keep}: ${'no' in signed ? signed.no : signed.is.state}`);
    if ('no' in signed ? !(wasFrozen && signed.no === 'savings.frozen') : wasFrozen)
      this.bad(who, [`switched on while it was ${wasFrozen ? '' : 'not '}frozen: ${'no' in signed ? signed.no : 'yes'}`]);
  }
  private async switchesOff(told: Told): Promise<void> {
    const { who } = told;
    const off = await this.asks(who, call.SAVINGS_OFF);
    this.say(`${who.key} off: ${'no' in off ? off.no : off.is.overview.state}`);
    if ('no' in off) return off.no === 'savings.not_on' ? undefined : this.bad(who, [`savings can't be switched off: ${off.no}`]);
    if (off.is.toSign.length === 0 || this.chance(0.3)) return;
    const [stop] = await w.signed(who, off.is.toSign);
    const signed = await this.asks(who, call.SAVINGS_OFF_SIGN, { body: { signature: stop?.signature } });
    if ('no' in signed) this.bad(who, [`the stop they signed was refused: ${signed.no}`]);
  }

  /** Whoever was promised a payment fetches it. Money that was promised is there. */
  private async collects(told: Told, nonce: `0x${string}`): Promise<void> {
    const promised = told.paid.get(nonce);
    if (promised === undefined) return;
    let last = '';
    for (let left = 5; left > 0; left--, await pause(1_000)) {
      if (await this.alone(() => w.chain.used(told.who.wallet.address, nonce))) return;
      const { amount, diesAt } = promised;
      last = await this.alone(() => w.collect(told.who, amount, { nonce, diesAt })).then(
        () => '',
        (err: unknown) => String(err).split('\n')[0] ?? 'refused',
      );
      if (last === '') return;
    }
    this.bad(told.who, [`$${promised.amount} was promised to somebody, and the wallet couldn't pay it: ${last}`]);
  }
  private async pays(told: Told, amount: string): Promise<boolean> {
    if (units(amount) === 0n) return true;
    const promised = await w.promise(told.who, amount);
    this.say(`${told.who.key} pays ${amount}: ${promised === null ? 'refused' : 'promised'}`);
    if (promised === null) return false;
    told.paid.set(promised.nonce, { amount, diesAt: promised.diesAt });
    // Some are fetched a while later.
    if (this.chance(0.75)) await this.collects(told, promised.nonce);
    return true;
  }
  /** As the app pays when the wallet alone has too little. */
  private async paysFromBoth(told: Told): Promise<void> {
    const { who } = told;
    const { free, savings } = await this.knows(who);
    const more = (units(savings.canLeaveNow) * BigInt(Math.floor(this.rand() * 101))) / 100n;
    const need = units(free) + more;
    if (need === 0n) return;
    const [id, before] = [randomUUID(), this.replaced];
    told.asked.set(id, need);
    let fill = await this.asks(who, call.SAVINGS_FILL, { body: { id, need: toAmount(need) } });
    while ('is' in fill && fill.is.state === 'coming') {
      await pause(80);
      fill = await this.asks(who, call.SAVINGS_FILL_READ, { at: { id } });
    }
    const said = 'no' in fill ? fill.no : fill.is.state;
    this.say(`${who.key} needs ${toAmount(need)}, has ${free} and ${savings.canLeaveNow} inside: ${said}`);
    if ('no' in fill && !['savings.pool_short', 'savings.not_enough', 'savings.must_sign'].includes(fill.no))
      return this.bad(who, [`money for a payment was refused: ${fill.no}`]);
    if (said !== 'there' && said !== 'enough') return;
    const paid = await this.pays(told, toAmount(need));
    // "It said that the money is there, so I can pay with it."
    if (!paid && before === this.replaced) this.bad(who, [`$${toAmount(need)} was said to be ${said}, and the payment was refused`]);
  }
  private async freezes(told: Told): Promise<void> {
    const { who, still } = told;
    if (w.identity.frozen.has(who.id)) {
      const { number } = await w.chain.read.getBlock();
      const last = still.at(-1);
      if (last) still[still.length - 1] = { ...last, to: number };
      w.identity.frozen.delete(who.id);
      return this.say(`${who.key} opens the account again in block ${number}`);
    }
    w.identity.frozen.add(who.id);
    const seen = await this.sees(who);
    const may = new Set(seen.moves.filter((move) => move.state === 'sending').map((move) => move.id));
    const { number: from } = await w.chain.read.getBlock();
    still.push({ from, to: null, may });
    this.say(`${who.key} freezes the account in block ${from}, ${may.size} on the way`);
  }

  /** What the network says of this person's money, while nothing changes under it. */
  private async judged(told: Told): Promise<void> {
    this.bad(told.who, await this.alone(async () => judge.always(told, await this.sees(told.who))));
  }
  private async lives(): Promise<Told> {
    const who = await w.person();
    const told = toldOf(who);
    await this.alone(() => w.chain.mint(who.wallet.address, usd(Number(this.dollars(100, 1_500)))));
    await this.sees(who);
    if (this.chance(0.9)) await this.switchesOn(told, this.dollars(0, 400));
    for (let step = 0; step < STEPS; step++) {
      const x = this.rand();
      if (x < 0.14) {
        const more = this.dollars(5, 600);
        await this.alone(() => w.chain.mint(who.wallet.address, usd(Number(more))));
        this.say(`${who.key} gets ${more}`);
      } else if (x < 0.27) await this.switchesOn(told, this.dollars(0, 500));
      else if (x < 0.37) await this.switchesOff(told);
      else if (x < 0.5)
        await this.pays(told, toAmount((units((await this.knows(who)).free) * BigInt(Math.floor(this.rand() * 101))) / 100n));
      else if (x < 0.69) await this.paysFromBoth(told);
      else if (x < 0.8) await this.freezes(told);
      else if (x < 0.88) {
        const what = this.among(['month', 'dry', 'calm', 'loss'] as const);
        await this.asks(who, call.SAVINGS_TRY, { body: { what } });
        this.say(`${who.key} has a day: ${what}`);
      } else await pause(200 + this.rand() * 2_500);
      await this.judged(told);
    }
    return told;
  }

  /** What happens to all of them at once. */
  private async weather(): Promise<void> {
    while (!this.over) {
      await pause(300 + this.rand() * 2_500);
      if (this.over) return;
      const x = this.rand();
      if (x < 0.2) {
        const depth = 1 + Math.floor(this.rand() * 4);
        await this.alone(async () => {
          await w.chain.replace(depth);
          this.replaced++;
          await w.chain.mine(1);
        });
        // What other people had sent comes into a block again, as it does on a real network.
        await this.alone(() => w.chain.again());
        this.say(`the network took back ${depth} blocks`);
      } else if (x < 0.35) {
        const ms = 300 + this.rand() * 2_500;
        this.say(`the network stands still for ${Math.round(ms)} ms`);
        await this.alone(async () => {
          await w.chain.automine(false);
          await pause(ms);
          await w.chain.automine(true);
          await w.chain.mine(1);
        });
      } else if (x < 0.5) {
        this.say('the service starts again');
        await w.pause();
        await w.start();
      } else if (x < 0.65) {
        const point = this.among(['written', 'sent'] as const);
        await w.pause();
        const child = await w.untilPowerCut(point);
        const cut = await Promise.race([child.gone.then(() => true), pause(6_000).then(() => false)]);
        child.end();
        await child.gone;
        this.say(cut ? `the power was cut once something was ${point}` : 'the service was ended at once');
        await w.start();
      } else if (x < 0.77) {
        const ms = 300 + this.rand() * 2_500;
        this.say(`nobody can say for ${Math.round(ms)} ms who is frozen`);
        w.identity.silent = true;
        await pause(ms);
        w.identity.silent = false;
      } else if (x < 0.88) {
        this.say('two services side by side');
        const { running, url } = await w.another();
        this.other = url;
        await pause(500 + this.rand() * 3_000);
        this.other = null;
        await running.close();
      } else {
        this.say('the power of svc-money is cut');
        await w.money.kill();
        await w.money.start();
      }
    }
  }

  /** The weather is calm, nobody is frozen, and every pool has its money again. */
  private async rests(told: Told): Promise<void> {
    const { who } = told;
    if (w.identity.frozen.has(who.id)) await this.freezes(told);
    await this.asks(who, call.SAVINGS_TRY, { body: { what: 'calm' } });
    for (const nonce of told.paid.keys()) await this.collects(told, nonce);
    let last: string[] = [];
    for (const until = Date.now() + REST_S * 1_000; Date.now() < until; await pause(500)) {
      const seen = await this.sees(who);
      // On the way is nothing for ever: it arrives, or its time is over.
      const isMoving = seen.moves.some((move) => move.state === 'sending') || seen.state === 'starting' || seen.state === 'stopping';
      last = isMoving ? ['something is still on its way, long after everything was calm'] : await judge.atRest(told, seen);
      if (last.length === 0) break;
      await this.alone(() => w.chain.mine(1));
    }
    this.bad(who, last);
    this.bad(who, await judge.always(told, await this.sees(who)));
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
    let failed = '';
    try {
      await story.play();
    } catch (err) {
      failed = String(err);
    }
    if (process.env.STORIES_SAID) appendFileSync(process.env.STORIES_SAID, `seed ${seed}\n${story.log.join('\n')}\n`);
    expect([...story.wrong, ...(failed ? [failed] : [])], `seed ${seed}\n${story.log.join('\n')}`).toEqual([]);
  },
  600_000,
);
