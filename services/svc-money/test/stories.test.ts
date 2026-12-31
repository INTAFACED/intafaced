import { hexOf, sure } from '@intafaced/feature-kit';
import {
  MoneyUnanswered,
  ROOMS,
  toAmount,
  toInstant,
  toSeconds,
  toUnits,
  type Room,
  type TakeAnswer,
  type Terms,
} from '@intafaced/money-contract';
import { Dice } from '@intafaced/pretend-chain';
import { expect, it } from 'vitest';
import { Service, USD } from './support/world.js';

/**
 * Random stories, with nodes that are late, wrong, silent or on a branch that is gone, blocks that are taken back, and two copies of the service, each of
 * which ends and begins again. The parts of the app
 * pay from the same wallets at once, and one of them puts money into savings. The judge never asks the service what is true: it keeps its own list of
 * what was agreed to, and reads the token.
 *
 * `STORIES=200 STORY=1000` plays two hundred of them from the thousandth on.
 */
const FIRST = Number(process.env.STORY ?? 1);
const HOW_MANY = Number(process.env.STORIES ?? 3);
const STEPS = 45;

interface Agreed {
  readonly room: Room;
  readonly userId: string;
  readonly wallet: string;
  /** As it was asked last. */
  terms: Terms;
  /** Every amount that was agreed to under this number. */
  readonly signed: Terms[];
  /**
   * Its money is free for something else as soon as the token shows it, and not a quarter of an hour later. If the network takes such a block back, two
   * can want the same dollar: the token gives it to the first, and the second doesn't go. So nothing is lost, and the judge lets it pass.
   */
  cancelled: boolean;
  /** A savings run that was given up before anybody had it. From the question on nobody sends it, also where no answer came. */
  letGo: 'asked' | 'heard' | null;
}

class Story {
  private readonly dice: Dice;
  private readonly wallets: { readonly userId: string; readonly wallet: string; readonly given: bigint }[] = [];
  private readonly agreed: Agreed[] = [];
  private made = 0;
  readonly told: string[] = [];
  constructor(
    private readonly s: Service,
    readonly seed: number,
  ) {
    this.dice = new Dice(`story ${seed}`);
    for (let i = 1; i <= 2; i++) {
      const wallet = s.wallet();
      const amount = this.dice.one(['100', '7.25', '0.000009', '1000000']);
      s.give(wallet, amount);
      s.savings.allow(hexOf(wallet));
      this.wallets.push({ userId: `00000000-0000-4000-8000-00000000000${i}`, wallet, given: toUnits(amount) });
    }
  }

  // ---------------------------------------------------------------- the second calculation
  private gone = (one: Agreed): 'used' | 'cancelled' | null => {
    const [wallet, nonce] = [hexOf(one.wallet), hexOf(one.terms.nonce)];
    return one.room !== 'save' ? this.s.usdc.fate(wallet, nonce) : this.s.savings.used(wallet, nonce) ? 'used' : null;
  };
  private readonly most = (one: Agreed): bigint =>
    one.signed.reduce((most, { amount }) => (toUnits(amount) > most ? toUnits(amount) : most), 0n);
  /** Agreed to, and the token can still take it. `slack`: seconds by which two clocks may differ. */
  private canGo(one: Agreed, slack: number): boolean {
    const now = this.s.network.seconds;
    const from = one.terms.validFrom === null ? 0 : Number(toSeconds(one.terms.validFrom));
    return (
      !one.cancelled &&
      one.letGo === null &&
      this.gone(one) === null &&
      Number(toSeconds(one.terms.diesAt)) > now + slack &&
      from <= now + 60 - slack
    );
  }
  private open = (wallet: string, slack = 0): bigint =>
    this.agreed.filter((one) => one.wallet === wallet && this.canGo(one, slack)).reduce((sum, one) => sum + this.most(one), 0n);

  // ---------------------------------------------------------------- what people do
  private readonly copy = (): string => this.dice.one([this.s.url, ...this.s.others.map(({ url }) => url)]);
  private terms(room: Room, given: bigint): Terms {
    const now = this.s.network.seconds;
    const saves = room === 'save';
    const later = !saves && this.dice.chance(0.2) ? now + this.dice.one([200, 5_000]) : null;
    const n = `${this.seed}${String(++this.made).padStart(6, '0')}`;
    const units = (given * BigInt(this.dice.one([1, 10, 25, 40, 60, 100, 101]))) / 100n;
    return {
      key: `one:${n}`,
      amount: toAmount(units === 0n ? 1n : units),
      to: saves ? this.s.savings.address : `0x${'2b'.repeat(20)}`,
      toUser: null,
      nonce: `0x${n.padStart(64, '0')}`,
      validFrom: later === null ? null : toInstant(BigInt(later)),
      diesAt: toInstant(BigInt((later ?? now) + this.dice.one([90, 400, 90_000]))),
      what: { kind: saves ? 'saving' : 'purchase', title: `Thing ${n}`, payee: null },
      refunds: null,
    };
  }
  /** Asked until somebody answers, as every caller of ours does. Null: nobody ever did, and then nothing is signed. */
  private async take(room: Room, who: { userId: string; wallet: string }, takes: Terms[]): Promise<TakeAnswer | null> {
    for (let left = 4; left > 0; left--) {
      try {
        return await this.s.door(room, this.copy()).take({ userId: who.userId, wallet: who.wallet, takes });
      } catch (err) {
        if (!(err instanceof MoneyUnanswered)) throw err;
      }
    }
    return null;
  }
  private async buy(): Promise<void> {
    const who = this.dice.one(this.wallets);
    const several = Array.from({ length: this.dice.one([1, 1, 2, 4]) }, () => {
      const room = this.dice.one(ROOMS);
      return { room, takes: Array.from({ length: this.dice.one([1, 1, 3]) }, () => this.terms(room, who.given)) };
    });
    const said = await Promise.all(several.map(async ({ room, takes }) => ({ room, takes, answer: await this.take(room, who, takes) })));
    for (const { room, takes, answer } of said) {
      this.told.push(
        `${room} ${takes.map((t) => `${t.key} ${t.amount}`).join(' + ')}: ${answer === null ? 'nobody said' : answer.ok ? 'yes' : answer.code}`,
      );
      // What nobody answered may have been written down all the same. It counts there and isn't signed here, which is on the safe side.
      if (answer?.ok)
        for (const terms of takes)
          this.agreed.push({ room, userId: who.userId, wallet: who.wallet, terms, signed: [terms], cancelled: false, letGo: null });
    }
    if (said.some(({ answer }) => answer?.ok)) this.nobodyPromisedTooMuch();
  }
  /** Whoever was promised something gets it, whatever else was agreed to. */
  private nobodyPromisedTooMuch(): void {
    for (const { wallet, given } of this.wallets) {
      const has = this.s.usdc.units(hexOf(wallet));
      expect(has).toBeLessThanOrEqual(given);
      // What begins on a later day is agreed to whatever the wallet has. It counts from its day on, and then may be more than there is.
      const later = this.agreed.filter((one) => one.wallet === wallet && one.terms.validFrom !== null && this.canGo(one, 0));
      if (later.length === 0) expect(has - this.open(wallet, 0), this.story()).toBeGreaterThanOrEqual(0n);
    }
  }
  private async pay(): Promise<void> {
    const one = this.some(
      (it) => this.canGo(it, 20) && (it.terms.validFrom === null || Number(toSeconds(it.terms.validFrom)) < this.s.network.seconds),
    );
    if (one === undefined) return;
    const has = this.s.usdc.units(hexOf(one.wallet));
    const signed = this.dice.one(one.signed);
    if (one.room === 'save') {
      this.s.savings.put(one.wallet, signed, toUnits(signed.amount));
      await this.s.network.blocks(1);
    } else await this.s.pay(one.wallet, signed);
    this.told.push(`paid ${one.terms.key} ${signed.amount}`);
    const later = this.agreed.some((it) => it.wallet === one.wallet && it.terms.validFrom !== null);
    if (!later) expect(this.s.usdc.units(hexOf(one.wallet)), this.story()).toBe(has - toUnits(signed.amount));
  }
  private some = (which: (one: Agreed) => boolean): Agreed | undefined => {
    const all = this.agreed.filter(which);
    return all.length === 0 ? undefined : this.dice.one(all);
  };
  private async lowerOne(): Promise<void> {
    const one = this.some((it) => it.room !== 'save' && this.canGo(it, 60) && toUnits(it.terms.amount) > 1n);
    if (one === undefined) return;
    const terms = { ...one.terms, amount: toAmount(toUnits(one.terms.amount) / 2n) };
    const said = await this.take(one.room, one, [terms]);
    this.told.push(`lowered ${terms.key} to ${terms.amount}: ${said === null ? 'nobody said' : said.ok ? 'yes' : said.code}`);
    if (said?.ok) one.signed.push((one.terms = terms));
  }
  private async askAgain(): Promise<void> {
    const one = this.some(() => true);
    if (one === undefined) return;
    const said = await this.take(one.room, one, [one.terms]);
    // Agreed to once is agreed to, until its time is over or the token has taken the number for nothing.
    if (said !== null && !said.ok) {
      expect(said.code, this.story()).toBe('money.over');
      expect(this.canGo(one, 0), this.story()).toBe(false);
    }
  }

  private async letGo(): Promise<void> {
    const one = this.some((it) => it.room === 'save' && this.canGo(it, 20));
    if (one === undefined) return;
    one.letGo = 'asked';
    const said = await this.s
      .door('save', this.copy())
      .letGo({ userId: one.userId, wallet: one.wallet, key: one.terms.key })
      .catch((err: unknown) => {
        if (!(err instanceof MoneyUnanswered)) throw err;
        return null;
      });
    this.told.push(`let go ${one.terms.key}: ${said?.state ?? 'nobody said'}`);
    if (said === null) return;
    expect([said.state, said.why], this.story()).toEqual(['released', 'let_go']);
    one.letGo = 'heard';
  }
  /** Whoever isn't the owner gets nothing, and hears nothing. */
  private async stranger(): Promise<void> {
    const who = this.some(() => true);
    if (who === undefined) return;
    const room = this.dice.one(ROOMS);
    const other = { userId: '00000000-0000-4000-8000-0000000000ff', wallet: who.wallet };
    const said = await this.take(room, other, [this.terms(room, 100n)]);
    if (said !== null) expect(said, this.story()).toEqual({ ok: false, code: 'money.other_owner' });
    await expect(this.s.door(room, this.copy()).purse(other), this.story()).rejects.toThrow();
    const read = await this.s
      .door(who.room, this.copy())
      .read({ ...other, key: who.terms.key })
      .catch(() => null);
    expect(read, this.story()).toBeNull();
  }
  /** One end on the branch that the network leaves, and the other on the one that stays. */
  private async otherEnd(): Promise<void> {
    const one = this.some((it) => it.room !== 'save' && it.terms.validFrom === null && this.canGo(it, 60));
    if (one === undefined) return;
    const { s, dice } = this;
    const signed = dice.one(one.signed);
    const cancelFirst = dice.chance(0.5);
    this.told.push(`${one.terms.key} was ${cancelFirst ? 'cancelled, and then paid' : 'paid, and then cancelled'}`);
    one.cancelled = true;
    const ends = [() => s.cancel(one.wallet, one.terms.nonce), () => s.pay(one.wallet, signed)];
    const [first, then] = cancelFirst ? ends : ends.reverse();
    await sure(first)();
    await this.look();
    await s.takeBack(1);
    await sure(then)();
    await this.look();
  }
  private look = async (): Promise<void> => {
    const { running, others } = this.s;
    await this.dice
      .one([running, ...others.map((it) => it.running)])
      .watch.look()
      .catch(() => undefined);
  };

  async step(): Promise<void> {
    const { s, dice } = this;
    const what = dice.byWeight(
      ['buy', 'pay', 'cancel', 'let go', 'lower', 'again', 'stranger', 'other end', 'pass', 'back', 'restart', 'look'] as const,
      (it) =>
        ({
          buy: 6,
          pay: 5,
          cancel: 1,
          'let go': 1.5,
          lower: 1,
          again: 2,
          stranger: 1,
          'other end': 1,
          pass: 2,
          back: 1,
          restart: 0.4,
          look: 4,
        })[it],
    );
    if (what === 'buy') return this.buy();
    if (what === 'pay') return this.pay();
    if (what === 'let go') return this.letGo();
    if (what === 'lower') return this.lowerOne();
    if (what === 'again') return this.askAgain();
    if (what === 'stranger') return this.stranger();
    if (what === 'other end') return this.otherEnd();
    if (what === 'look') return this.look();
    if (what === 'cancel') {
      const one = this.some((it) => it.room !== 'save' && this.canGo(it, 20));
      if (one === undefined) return;
      one.cancelled = true;
      this.told.push(`cancelled ${one.terms.key}`);
      return s.cancel(one.wallet, one.terms.nonce);
    }
    if (what === 'pass') return s.network.pass(dice.one([2, 10, 40, 150]));
    if (what === 'back') {
      this.told.push('blocks were taken back');
      return s.takeBack(dice.whole(1, 6));
    }
    this.told.push('it began again');
    s.provider.calm = true;
    await s.again(dice.chance(0.5) ? s.url : this.copy());
    s.provider.calm = false;
  }

  /** The nodes are well again and everything is final: now all of it has to agree, to the last millionth. */
  async end(): Promise<void> {
    const { s } = this;
    s.provider.calm = true;
    await s.network.pass(120);
    await s.look();
    const facts = new Set<string>();
    for (const one of this.agreed) {
      const said = await s.door(one.room).read({ userId: one.userId, wallet: one.wallet, key: one.terms.key });
      const [fate, about] = [this.gone(one), `${one.terms.key}\n${this.story()}`];
      // Over for good from the second on that nothing can take back, also for one that was given up before.
      const late = Number(toSeconds(one.terms.diesAt)) <= Math.floor(s.network.final.ms / 1000);
      if (fate === 'used') {
        expect(said?.state, about).toBe('final');
        const id = sure(said?.fact).id;
        expect(facts.has(id), about).toBe(false);
        facts.add(id);
      } else if (fate === 'cancelled') expect(said?.why, about).toBe('stopped');
      else if (late) expect(said?.why, about).toBe('ran_out');
      else if (one.letGo === 'heard') expect(said?.why, about).toBe('let_go');
      else if (one.letGo === 'asked') expect(['taken', 'released'], about).toContain(said?.state);
      else expect(['taken', 'later'], about).toContain(said?.state);
    }
    for (const { userId, wallet, given } of this.wallets) {
      const has = s.usdc.units(hexOf(wallet));
      const receipts = await Promise.all(
        this.agreed
          .filter((one) => one.wallet === wallet)
          .map((one) => s.door(one.room).read({ userId: one.userId, wallet: one.wallet, key: one.terms.key })),
      );
      // Every dollar that left has its receipt, with the amount that really moved.
      expect(given - has, this.story()).toBe(receipts.reduce((sum, one) => sum + (one?.fact ? toUnits(one.fact.amount) : 0n), 0n));
      const purse = await s.door('people-pay').purse({ userId, wallet });
      expect(toUnits(sure(purse.has)), this.story()).toBe(has);
      // Something that nobody ever heard a yes for may be written down there, and then less is free: never more.
      const free = has - this.open(wallet);
      expect(toUnits(sure(purse.free)) <= (free > 0n ? free : 0n), `${purse.free} is free, and ${free} at most\n${this.story()}`).toBe(
        true,
      );
    }
    expect(s.usdc.address.toLowerCase()).toBe(USD);
  }
  story = (): string => `STORY=${this.seed} STORIES=1\n${this.told.join('\n')}`;
}

it.each(Array.from({ length: HOW_MANY }, (_, i) => FIRST + i))(
  'story %i: nobody is promised more than there is, and every dollar that left has one receipt',
  async (seed) => {
    const service = await Service.start({ shaky: seed, copies: 2 });
    try {
      const story = new Story(service, seed);
      for (let i = 0; i < STEPS; i++) await story.step();
      await story.end();
    } finally {
      await service.stop();
    }
  },
);
