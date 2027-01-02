import { isRecord } from '@intafaced/contracts/guards';
import type { Attempt } from './exchange.js';
import { centsOf, dollars, type Somebody } from './people.js';
import { Story } from './story.js';
import { at } from './wires.js';

type Row = Readonly<Record<string, unknown>>;
/** A week that the bank offered to pay out, as it shows it. */
interface Week {
  readonly key: string;
  readonly cents: bigint;
  readonly status: string;
  readonly owner: string;
  readonly from: number;
  readonly to: number;
}
const rowsOf = (value: unknown): readonly Row[] => (Array.isArray(value) ? value.filter(isRecord) : []);
const weekOf = (row: Row): Week => ({
  key: String(row['moveKey']),
  cents: centsOf(row['amount']),
  status: String(row['status']),
  owner: String(row['owner']),
  from: Date.parse(String(row['windowFrom'])),
  to: Date.parse(String(row['windowTo'])),
});

/**
 * What people earn at the exchange and are paid out once a week. The bank only offers it, they sign at the exchange, and the money arrives over the network.
 * No dollar of profit is offered twice, no week pays twice, and what arrived is in Spending once.
 */
export class Paydays {
  constructor(
    private readonly story: Story,
    /** Turns the bank's clock on until this person's week is over. False: they have none. */
    private readonly isOver: (user: string) => Promise<boolean>,
  ) {}
  earns(who: Somebody): void {
    const { dice, at: town } = this.story;
    const mine = town.exchange.of(who);
    // Whole dollars, so that a share in whole percent is whole cents: the bank offers it to the last digit, and the book here counts in cents.
    const cents = BigInt(dice.whole(-90, 300)) * 100n;
    mine.gains.push({ at: Date.now(), owner: dice.one(mine.wallets), cents });
    this.story.say(`${who.name} ${cents < 0n ? 'loses' : 'earns'} ${dollars(cents < 0n ? -cents : cents)} at the exchange`);
  }
  async wants(who: Somebody): Promise<void> {
    const { dice } = this.story;
    const earnings = dice.one(['share', 'share', 'fixed', 'fixed', 'paused'] as const);
    const cap = earnings === 'share' ? String(dice.whole(1, 100)) : String(dice.whole(2, 200));
    await this.story.app(who, 'payYourself.setRule', { weekday: dice.one(['monday', 'friday'] as const), cap, earnings });
  }
  /** A week is over, and the bank looks at what they earned. */
  async comes(who: Somebody): Promise<void> {
    if (!(await this.isOver(who.id))) return;
    this.story.say(`the payday of ${who.name} comes`);
    await this.runs();
  }
  /** The bank's own clock does the same twice a minute. */
  async runs(): Promise<void> {
    const said = await this.story.at.job('/internal/jobs/pay-yourself/run-due', {});
    this.story.say(`the bank prepares paydays: ${said === null ? 'no answer' : `${said.status} ${said.text.slice(0, 80)}`}`);
  }
  /** They sign at the exchange for an open week, all of it or less, and maybe tell the bank to look. */
  async takesOut(who: Somebody): Promise<void> {
    const { dice, at: town } = this.story;
    const open = (await this.reads(who)).filter(({ status }) => status === 'prepared');
    const [week] = open;
    if (week === undefined || !['none', 'refused'].includes(town.exchange.of(who).stateOf(week.key))) return;
    const cents = dice.chance(0.7) || week.cents < 300n ? week.cents : (week.cents * BigInt(dice.whole(60, 99))) / 100n;
    const one = town.exchange.takesOut(who, week.key, { cents, owner: week.owner });
    this.story.say(`${who.name} takes ${dollars(cents)} out of the exchange for ${week.key}`);
    if (dice.chance(0.4)) await this.ends(who, one);
    if (dice.chance(0.5)) await this.tells(who, week.key, one);
  }
  async tells(who: Somebody, moveKey: string, { owner, nonce, cents, state }: Attempt): Promise<void> {
    const said = await this.story.app(who, 'payYourself.record', { moveKey, owner, nonce, amount: dollars(cents) });
    if (said?.status === 200 && state !== 'done')
      this.story.wrong('4 as it is', `${moveKey} is paid for the bank, and at the exchange it is ${state}`, moveKey);
  }
  ends(who: Somebody, one: Attempt, pays = this.story.dice.chance(0.75)): Promise<void> {
    if (one.state !== 'on_its_way') return Promise.resolve();
    const arrival = this.story.at.exchange.ends(who, one, pays);
    if (arrival !== null) who.arrivals.push(arrival);
    this.story.say(`the exchange ${pays ? 'pays out' : 'gives back'} ${dollars(one.cents)} of ${who.name}`);
    return Promise.resolve();
  }
  async exchangeWorks(): Promise<void> {
    const { dice, people, at: town } = this.story;
    const open = people.flatMap((who) =>
      town.exchange
        .of(who)
        .attempts.filter(({ state }) => state === 'on_its_way')
        .map((one) => ({ who, one })),
    );
    if (open.length === 0) return;
    const { who, one } = dice.one(open);
    await this.ends(who, one);
  }
  /** They leave this week out. Something that is on its way can't be left out. */
  async skips(who: Somebody): Promise<void> {
    const [week] = (await this.reads(who)).filter(({ status }) => status === 'prepared');
    if (week === undefined) return;
    const before = this.story.at.exchange.of(who).stateOf(week.key);
    const said = await this.story.app(who, 'payYourself.setRule', { weekday: 'friday', cap: '1', skip: week.key });
    if (said?.status === 200 && (before === 'on_its_way' || before === 'done'))
      this.story.wrong('4 as it is', `${week.key} was left out while its money was ${before}`, `skip ${week.key}`);
  }
  /** Somebody sends dollars to their own Spending. */
  sendsIn(who: Somebody): void {
    const { dice, at: town } = this.story;
    const cents = BigInt(dice.whole(1, 20_000));
    const { tx } = town.chain.sends(town.chain.placeOf(who.id), cents);
    who.arrivals.push({ tx, cents, took: null });
    this.story.say(`${dollars(cents)} are on their way to ${who.name} over the network`);
  }

  /** What the bank shows of all this, held against the exchange and the network. */
  async reads(who: Somebody): Promise<readonly Week[]> {
    const { story } = this;
    const mine = story.at.exchange.of(who);
    const said = await story.at.app(who.id, 'payYourself.summary', { reads: true });
    if (said?.status !== 200) return [];
    this.credits(who, rowsOf(at(said.data, 'credits')));
    const weeks = rowsOf(at(said.data, 'moves'))
      .filter((row) => row['source'] === 'rule')
      .map(weekOf)
      .sort((a, b) => a.to - b.to);
    if (weeks.filter(({ status }) => status === 'prepared').length > 1)
      story.wrong('2 once', `${who.name} is offered two weeks at once`, `offers ${who.name}`);
    if (new Set(weeks.map(({ to }) => to)).size < weeks.length)
      story.wrong('2 once', `one week of ${who.name} is there twice`, `weeks ${who.name}`);
    let high = 0n;
    for (const { key, cents, status, from, to } of weeks) {
      const net = mine.net(from, to);
      if (cents > net - high)
        story.wrong(
          '2 once',
          `${who.name} is offered ${dollars(cents)}, and only ${dollars(net > high ? net - high : 0n)} of it is new profit`,
          `profit ${key}`,
        );
      if (net > high) high = net;
      const done = mine.weeks.get(key)?.find(({ state }) => state === 'done');
      if (status === 'sent' && done?.cents !== cents)
        story.wrong(
          '4 as it is',
          `${key} is called paid with ${dollars(cents)}: the exchange paid ${done ? dollars(done.cents) : 'nothing'}`,
          key,
        );
      if (this.sent.has(key) && status !== 'sent') story.wrong('4 as it is', `${key} was paid and is now ${status}`, `again ${key}`);
      if (status === 'sent') this.sent.add(key);
    }
    return weeks;
  }
  private readonly sent = new Set<string>();
  private credits(who: Somebody, rows: readonly Row[]): void {
    const seen = new Set<string>();
    for (const row of rows) {
      const tx = String(row['txHash']);
      const one = who.arrivals.find((other) => other.tx === tx);
      if (one === undefined) {
        this.story.wrong('5 private', `${who.name} reads money that was never sent to them`, tx);
        continue;
      }
      if (seen.has(tx)) this.story.wrong('2 once', `${dollars(one.cents)} arrived once and is credited twice`, tx);
      seen.add(tx);
      if (centsOf(row['amount']) !== one.cents)
        this.story.wrong('1 every cent', `${dollars(one.cents)} arrived, and ${who.name} reads ${String(row['amount'])}`, `sum ${tx}`);
      if (row['status'] === 'available') one.took = true;
    }
  }
  /** Whatever was signed comes to an end, and all that arrived is in Spending. */
  async settles(until: (what: string, is: () => Promise<boolean>, most?: number) => Promise<boolean>): Promise<void> {
    const { story } = this;
    for (const who of story.people) {
      const mine = story.at.exchange.of(who);
      for (const one of mine.attempts) await this.ends(who, one, true);
      await until(
        `money that arrived for ${who.name} isn't in Spending`,
        async () => (await this.reads(who), who.arrivals.every(({ took }) => took === true)),
        40_000,
      );
      const paid = [...mine.weeks].filter(([, all]) => all.some(({ state }) => state === 'done')).map(([key]) => key);
      await until(
        `a week that was paid to ${who.name} isn't called paid`,
        async () => (await this.reads(who), paid.every((key) => this.sent.has(key))),
        75_000,
      );
    }
  }
}
