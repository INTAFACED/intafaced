import { randomUUID } from 'node:crypto';
import { renameSync, writeFileSync } from 'node:fs';
import { isRecord } from '@intafaced/contracts/guards';
import { GONE } from './allowance.js';
import type { Somebody, Wire } from './people.js';
import type { Stage } from './scenes.js';
import type { Story } from './story.js';
import { at } from './wires.js';

const MINUTE = 60_000;
const DAY = 86_400_000;
const pause = (ms: number): Promise<void> => new Promise((go) => setTimeout(go, ms));

/** A moment on somebody's wall: the month counts from January of the year 0. */
interface Wall {
  readonly month: number;
  readonly day: number;
  readonly minute: number;
}
const fields = new Map<string, Intl.DateTimeFormat>();
/** What the clocks in this zone show at this moment, as if it were UTC. */
function shows(zone: string, ms: number): number {
  const format =
    fields.get(zone) ??
    new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
  fields.set(zone, format);
  const part = Object.fromEntries(format.formatToParts(ms).map(({ type, value }) => [type, Number(value)]));
  const { year = 0, month = 1, day = 1, hour = 0, minute = 0, second = 0 } = part;
  return Date.UTC(year, month - 1, day, hour, minute, second);
}
/**
 * The same day of the month at the same time on the wall, `n` months on: the last day where a month is shorter. An hour that the clocks leave out comes an
 * hour later, and of one that they show twice it is the second.
 */
export function dueOf(zone: string, first: Wall, n: number): number {
  const month = first.month + n;
  const last = new Date(Date.UTC(0, month + 1, 0)).getUTCDate();
  const [year, day] = [Math.floor(month / 12), Math.min(first.day, last)];
  const wall = Date.UTC(year, month % 12, day, 0, first.minute);
  const [before, after] = [wall - DAY, wall + DAY].map((ms) => wall - (shows(zone, ms) - ms));
  const good = [before ?? 0, after ?? 0].filter((ms) => shows(zone, ms) === wall);
  return good.length > 0 ? Math.max(...good) : (before ?? 0);
}

/** Every process of this story reads the time from one file (libfaketime), so a month takes a moment. It only goes forward. */
export class Clock {
  private ahead = 0;
  constructor(private readonly file: string) {}
  to(ms: number): void {
    const more = Math.ceil((ms - Date.now()) / 1000);
    if (more <= 0) return;
    this.ahead += more;
    writeFileSync(`${this.file}.new`, `+${this.ahead}`);
    renameSync(`${this.file}.new`, this.file);
  }
}
type Order = Readonly<Record<string, unknown>>;
type Fate = 'pays' | 'comes too late' | 'is skipped' | 'comes in a freeze' | 'finds too little' | 'is over';

/** One named bill for every month until its owner stops it, and all that can happen to it in a year. */
class Rent {
  readonly id = randomUUID();
  readonly fates: Fate[] = [];
  /** Held back in a freeze, and they have said since that it goes now. */
  readonly resumed = new Set<number>();
  readonly orders = new Map<number, string>();
  constructor(
    private readonly at: { readonly story: Story; readonly look: Stage['look'] },
    private readonly clock: Clock,
    readonly of: { readonly who: Somebody; readonly zone: string; readonly first: Wall; readonly cents: bigint },
  ) {}
  private get story(): Story {
    return this.at.story;
  }
  due = (n: number): number => dueOf(this.of.zone, this.of.first, n);
  private wrong = (rule: '2 once' | '3 shut' | '4 as it is' | '6 settles', text: string): void =>
    this.story.wrong(rule, `the rent: ${text}`);

  async asks(): Promise<void> {
    const { story } = this;
    const { who, zone, cents } = this.of;
    const payee = who.payees[0];
    if (payee === undefined) throw new Error('nobody to pay rent to');
    const said = await story.app(who, 'bankPay.schedule', {
      id: this.id,
      payee: payee.id,
      minor: cents.toString(),
      currency: 'USD',
      debit: cents.toString(),
      fee: '0',
      firstMs: String(this.due(0)),
      nextMs: String(this.due(1)),
      times: 'ongoing',
      cadence: 'monthly',
      source: 'bill',
      billLabel: 'Rent',
      timeZone: zone,
    });
    if (said !== null && said.status !== 200) story.say(`turned away: ${said.status} ${said.code}`);
  }
  /** What the bank shows of it, held against the calendar on the wall. */
  async reads(): Promise<readonly Order[] | null> {
    const { story } = this;
    const { who, first, cents } = this.of;
    const said = await story.at.app(who.id, 'bankPay.orders', { reads: true });
    if (said?.status !== 200 || !Array.isArray(said.data)) return null;
    const rows = said.data.filter(isRecord);
    const seen = new Set<number>();
    for (const row of rows) {
      const [id, due] = [String(row['id']), Number(row['dueMs'])];
      const n = Array.from({ length: 24 }, (_, i) => i).find((i) => this.due(i) === due);
      if (n === undefined) {
        this.wrong('4 as it is', `it is due at ${new Date(due).toISOString()}, which is no month of it`);
        continue;
      }
      if (seen.has(n)) this.wrong('2 once', `month ${n} is there twice`);
      seen.add(n);
      const known = this.orders.get(n);
      if (known !== undefined && known !== id) this.wrong('2 once', `month ${n} was ${known} and is ${id} now`);
      if (known === undefined) this.learns(n, id);
      if (row['debit'] !== cents.toString())
        this.wrong('4 as it is', `month ${n} takes ${String(row['debit'])}, and they agreed to ${cents}`);
      const [day, next, stopped] = [at(row, 'monthly', 'day'), at(row, 'monthly', 'nextMs'), at(row, 'monthly', 'stopped')];
      if (day !== String(first.day)) this.wrong('4 as it is', `it says day ${String(day)}, and they chose ${first.day}`);
      if (stopped !== true && next !== String(this.due(n + 1)))
        this.wrong('4 as it is', `after month ${n} it says ${String(next)} comes, and that is ${this.due(n + 1)}`);
    }
    for (let n = 0; n < Math.max(-1, ...seen); n++) if (!seen.has(n)) this.wrong('2 once', `month ${n} was left out`);
    return rows;
  }
  private learns(n: number, id: string): void {
    const { who, cents } = this.of;
    const [payee] = who.payees;
    if (payee === undefined) return;
    this.orders.set(n, id);
    const nothing = { stage: null, wasOut: null, wasGone: null, wantsOff: false, flying: 0 };
    const own = { id, name: `month ${n} of the rent`, owner: who, payee, minor: cents, cents, label: 'Rent' };
    who.wires.push({ ...own, firstMs: this.due(n), isNow: false, asked: Date.now(), ...nothing });
  }
  wire = (n: number): Wire | undefined => this.of.who.wires.find((one) => one.id === this.orders.get(n));

  /** The months that the other bank has, each at most once and none before its day. */
  async outside(): Promise<ReadonlySet<number>> {
    const rows = (await this.story.at.statement()) ?? [];
    const gone = new Set<number>();
    for (const row of rows) {
      const n = [...this.orders].find(([, id]) => id === row['ref'])?.[0];
      if (n === undefined)
        this.wrong('2 once', `the other bank has something that is no month of it: ${JSON.stringify(row).slice(0, 160)}`);
      else if (gone.has(n)) this.wrong('2 once', `month ${n} went twice`);
      else gone.add(n);
      if (n !== undefined && this.due(n) > Date.now()) this.wrong('4 as it is', `month ${n} went before its day`);
    }
    for (const n of gone) {
      const fate = this.fates[n];
      if (fate !== 'pays' && !this.resumed.has(n)) this.wrong('3 shut', `month ${n} ${fate ?? 'hasn’t come'}, and it went`);
    }
    return gone;
  }
  /** Time goes on. The night takes with it what counted for the day before. */
  async turns(to: number): Promise<void> {
    const isLong = to - Date.now() > DAY;
    this.clock.to(to);
    if (!isLong) return;
    this.story.nights.push(Date.now());
    if (this.story.at.bank.on) await this.story.keeps();
  }
  /** Enough for one month is there again. */
  async tops(): Promise<void> {
    const { who, cents } = this.of;
    const free = [...this.story.free(who)].reduce((a, b) => (a < b ? a : b));
    if (free < cents) await this.story.funds(who, cents - free);
  }
  async settles(n: number): Promise<void> {
    const { story } = this;
    const { who } = this.of;
    const fate = this.fates[n];
    await story.starts();
    await story.keeps();
    await story.stays(
      `month ${n}, which ${fate}, comes to no end`,
      async () => {
        await this.reads();
        await story.listsWires(who);
        await story.listsBills(who);
        const [stage, next] = [this.wire(n)?.stage ?? null, this.orders.has(n + 1)];
        if (fate === 'pays') return next && GONE.includes(stage) && stage !== 'submitting' && (await this.outside()).has(n);
        if (fate === 'comes in a freeze')
          return next && (story.at.identity.frozen.has(who.id) || this.wire(n)?.shown != null || stage === 'cancelled');
        return next && stage === 'cancelled';
      },
      90_000,
    );
    await this.outside();
    await this.at.look.all();
  }
}

export async function yearOfRent({ story, look }: Stage): Promise<void> {
  const file = process.env['FAKETIME_TIMESTAMP_FILE'];
  if (file === undefined) throw new Error('a year needs a clock that can be turned: see README');
  const { dice } = story;
  const [who] = story.people;
  if (who === undefined) throw new Error('nobody lives here');
  const zone = dice.one(['Europe/Berlin', 'America/New_York', 'Asia/Makassar', 'Australia/Sydney', 'UTC']);
  const now = new Date(Date.now() + 2 * DAY);
  let month = now.getUTCFullYear() * 12 + now.getUTCMonth();
  // A month with 31 days, so that every day can be the one they choose.
  while (new Date(Date.UTC(0, month + 1, 0)).getUTCDate() < 31) month++;
  const first = { month, day: dice.one([28, 29, 30, 31, 31, 31]), minute: dice.one([540, 10, 150, 150, 1_430]) };
  const rent = new Rent({ story, look }, new Clock(file), { who, zone, first, cents: dice.one([120_001n, 90_000n, 450_000n, 5_000n]) });
  const steps = async (does: () => Promise<unknown>): Promise<void> => {
    story.step++;
    await does();
  };
  /** The power goes, or a line, at some point of what the bank does next. */
  const breaks = (): void =>
    story.plans({
      at: dice.one(['commit', 'database', 'commit'] as const),
      nth: dice.whole(1, 9),
      side: dice.one(['before', 'after'] as const),
      what: dice.one(['service', 'line'] as const),
    });
  const twice = async (does: () => Promise<unknown>): Promise<void> => {
    if (dice.chance(0.5)) breaks();
    await Promise.all(Array.from({ length: dice.chance(0.4) ? 2 : 1 }, does));
    story.at.bank.plan(null);
    await story.starts();
    await does();
  };

  story.meets = () => rent.reads();
  // The answer can be lost, and the other bank takes a while to be there. Then they save it again.
  for (let i = 0; i < 120 && who.payees.length === 0; i++)
    await steps(async () => {
      if (i > 0) await pause(1_000);
      await story.starts();
      await story.saves(who, 'us');
    });
  await steps(() => rent.tops());
  story.say(`${who.name} pays ${rent.of.cents} cents of rent on day ${first.day} at minute ${first.minute} in ${zone}`);
  if (rent.due(0) - Date.now() < DAY + MINUTE) throw new Error('the first month is too near');
  await steps(() => twice(() => rent.asks()));
  await rent.reads();
  if (rent.orders.get(0) !== rent.id) return story.wrong('6 settles', 'the rent was never taken');

  let [isShort, frozen] = [false, 0];
  const months = 14;
  for (let n = 0; n < months; n++) {
    const isLast = n === months - 1;
    const ways = ['pays', 'pays', 'pays', 'is skipped', ...(frozen === 0 ? (['comes in a freeze'] as const) : [])] as const;
    const fate: Fate = frozen > 0 ? 'comes in a freeze' : isShort ? 'finds too little' : isLast ? 'is over' : dice.one(ways);
    rent.fates[n] = fate;
    story.say(`month ${n}, ${new Date(rent.due(n)).toISOString()}, ${fate}`);
    if (fate === 'is skipped') {
      await steps(() => rent.turns(rent.due(n) - dice.whole(2, 20) * DAY));
      await steps(() => twice(() => story.app(who, 'bankPay.cancel', { monthlyPlan: rent.id, skip: rent.orders.get(n) })));
      const wire = rent.wire(n);
      if (wire !== undefined) wire.wantsOff = true;
    }
    if (fate === 'is over') {
      // Whoever stops it doesn't need the other bank for that.
      await steps(() => rent.turns(rent.due(n) - 3 * DAY));
      story.at.rail?.kill();
      story.say('(the other bank is away)');
      await steps(() => twice(() => story.app(who, 'bankPay.cancel', { id: rent.id })));
      for (const wire of who.wires) if (!GONE.includes(wire.stage)) wire.wantsOff = true;
      break;
    }
    if (fate === 'comes in a freeze' && frozen === 0) {
      // Before the last month they are thawed: that one they stop.
      frozen = Math.min(dice.whole(1, 3), months - 1 - n);
      await steps(() => rent.turns(rent.due(n) - dice.whole(1, 6) * DAY));
      story.shuts(who, true);
    }
    await steps(async () => {
      await rent.turns(rent.due(n) - MINUTE);
      await pause(1_500);
      await rent.outside();
    });
    await steps(async () => {
      if (dice.chance(0.55)) breaks();
      const isAway = dice.chance(0.2);
      if (isAway) story.at.rail?.kill();
      if (isAway) story.say('(the other bank is away)');
      // Our bank is off when its time comes. Within a day it still goes, once. After that it gives the money back, and nothing is paid behind anybody's back.
      const late = dice.byWeight(
        [
          [6, 5_000],
          [1, dice.whole(1, 22) * 60 * MINUTE],
          [1, dice.whole(1, 5) * DAY + 60 * MINUTE],
        ] as const,
        ([weight]) => weight,
      )[1];
      if (late > MINUTE) {
        story.at.bank.kill();
        story.say(`(our bank is off for ${Math.round(late / 60 / MINUTE)} hours)`);
      }
      if (late > DAY && fate === 'pays') rent.fates[n] = 'comes too late';
      await rent.turns(rent.due(n) + late);
      await pause(dice.whole(500, 6_000));
      story.at.bank.plan(null);
    });
    await steps(() => rent.settles(n));
    if (frozen > 0) {
      frozen--;
      if (frozen === 0) {
        await steps(async () => {
          await rent.turns(Date.now() + 2 * DAY);
          story.shuts(who, true);
          await pause(20_000);
          await rent.reads();
          await story.listsBills(who);
          await rent.outside();
        });
        for (const [k] of rent.orders) {
          const wire = rent.wire(k);
          if (wire?.shown == null || dice.chance(0.4)) continue;
          const how = dice.one(['resume', 'release'] as const);
          if (how === 'resume') await steps(() => rent.tops());
          if (how === 'resume') rent.resumed.add(k);
          await steps(() => story.reviews(wire, how));
        }
      }
    }
    // The next month takes its money as soon as it is there.
    isShort =
      frozen === 0 &&
      n < months - 2 &&
      dice.chance(0.18) &&
      [...story.free(who)].every((one) => one < rent.of.cents) &&
      rent.wire(n + 1)?.stage === 'waiting';
    if (isShort) story.say('(nothing comes in this month)');
    else await steps(() => rent.tops());
    await look.all();
  }
  // Two more months go by, and nothing of it comes any more.
  const all = rent.orders.size;
  await steps(async () => {
    await rent.turns(rent.due(months + 1) + DAY);
    await story.starts();
    await story.keeps();
    await pause(20_000);
    await rent.reads();
    await rent.outside();
    if (rent.orders.size > all) story.wrong('4 as it is', `the rent was stopped, and ${rent.orders.size - all} more came`);
  });
  // From here on one that nobody knows is wrong. The nights that follow move the bank's days back, so its calendar isn't held against the wall any more.
  story.meets = null;
  await look.all();
}
