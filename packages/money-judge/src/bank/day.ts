import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { messageOf } from '@intafaced/feature-kit';
import { pretendFrontDoor } from '@intafaced/feature-test-kit';
import { toInstant } from '@intafaced/money-contract';
import { Dice } from '@intafaced/pretend-chain';
import postgres from 'postgres';
import { Look } from './look.js';
import { A_DAY, GONE, leftToday, most } from './allowance.js';
import { aDayOlder } from './around.js';
import { dollars, strangers, type Card, type Dated, type Somebody, type Wire } from './people.js';
import { Paydays } from './paydays.js';
import { SCENES, CROWDS } from './scenes.js';
import { DAY_MS, pause, Story, type Wrong } from './story.js';
import { BankTown } from './town.js';
import { Wallets } from './wallets.js';

export interface BankDayOptions {
  readonly seed: number;
  readonly steps: number;
  readonly root: string;
  readonly program: string;
  readonly database: string;
  readonly nats: string;
  /** The real svc-money beside the bank, with an empty database of its own. */
  readonly money?: { readonly folder: string; readonly database: string } | undefined;
  /** One of `SCENES` instead of what the dice say. */
  readonly scene?: string;
  readonly live?: (line: string) => void;
}
export interface BankDay {
  readonly seed: number;
  readonly wrongs: readonly Wrong[];
  readonly log: readonly string[];
  readonly told: string;
  readonly purchases: number;
  readonly calls: number;
  readonly starts: number;
  readonly looks: number;
  readonly ms: number;
}
interface Act {
  readonly weight: number;
  readonly does: () => Promise<unknown>;
}

/**
 * One day of three people with money at the bank: they get cards, pay in shops and at each other's tills, set money aside for bills, and shut their
 * accounts. Notices get lost or come twice, the bank loses its power or its lines to the database between any two steps, and somebody always looks too
 * early. After every step the judge looks, and in the end everything has to be settled.
 */
export async function playBankDay(options: BankDayOptions): Promise<BankDay> {
  const began = Date.now();
  const { seed, steps } = options;
  const dice = new Dice(`bank day ${seed}`);
  const crowd = options.scene === undefined ? undefined : CROWDS[options.scene];
  const story = new Story(
    seed,
    dice,
    crowd === undefined
      ? undefined
      : strangers(
          seed,
          Array.from({ length: crowd }, (_, i) => `p${i + 1}`),
          pretendFrontDoor(),
        ),
  );
  story.live = options.live ?? null;
  const look = new Look(story);
  const folder = mkdtempSync(join(tmpdir(), 'money-judge-bank-'));
  const money = options.money === undefined ? undefined : { ...options.money, seed };
  const town = await BankTown.open({ ...options, money, folder, name: `day${seed}x${began.toString(36)}` }, story);
  story.opens(town);
  const book = postgres(options.database, { max: 1, onnotice: () => undefined });
  const counts = money === undefined ? null : postgres(money.database, { max: 1, onnotice: () => undefined });

  const paydays = new Paydays(story, async (user) => {
    const rows = await book`UPDATE bank.pay_yourself_rules SET next_run_at = now()
      WHERE user_id = ${user} AND earnings <> 'paused' AND next_run_at > now() RETURNING id`;
    return rows.length > 0;
  });
  /** Now and then somebody has more than may leave in a day, and what they do comes near its edge. */
  const isRich = town.rail !== null && dice.chance(0.45);
  const cards = (): readonly Card[] =>
    story.people.flatMap((one) => one.cards.filter((card) => card.took === true && card.status.now !== 'closed'));
  const cents = (size: number): bigint => {
    const upTo = isRich ? size * 6 : size;
    return BigInt(dice.chance(0.3) ? dice.whole(1, upTo) : dice.whole(1, Math.max(1, Math.floor(upTo / 100))) * 100);
  };
  /** Just what today still has room for, or a cent beside it. */
  const nearly = (who: Somebody, size: number): bigint => {
    const room = A_DAY - most(leftToday(story, who)) + BigInt(dice.whole(-1, 1));
    return isRich && room > 0n && dice.chance(0.25) ? room : cents(size);
  };
  const shops = async (): Promise<void> => {
    const own = cards();
    if (own.length === 0) return;
    const card = dice.one(own);
    const fault = dice.chance(0.25) ? dice.one(['drop', 'stand-in', 'late', 'duplicate', 'delay-advice', 'down']) : null;
    await story.asks(card, BigInt(dice.whole(1, Number(card.limit) + (dice.chance(0.1) ? 500 : 0))), fault);
  };
  const goesOn = async (): Promise<void> => {
    const open = story.visits.filter((one) => one.open !== null || (one.yes === true && !one.isOver));
    if (open.length > 0) await story.goesOn(dice.one(open));
  };
  const at = async (): Promise<void> => {
    const open = story.tills.filter((one) => one.took === true && one.said !== 'paid');
    const own = cards();
    if (open.length === 0 || own.length === 0) return;
    const till = dice.one(open);
    const card = dice.one(own);
    // From two devices at once, or two people who both have the code.
    const others = dice.chance(0.35) ? [dice.chance(0.5) ? card : dice.one(own)] : [];
    await Promise.all([card, ...others].map((one) => story.paysTill(till, one)));
  };
  const again = async (): Promise<void> => {
    const who = story.who();
    const [funds, spends] = [who.funds, who.spends];
    const bills = who.bills.filter((one) => one.stage !== 'refused');
    const way = dice.whole(1, 4);
    if (way === 1 && funds.length > 0) await story.funds(who, 0n, dice.one(funds));
    if (way === 2 && spends.length > 0) await story.spends(who, 0n, dice.one(spends));
    if (way === 4 && who.sends.length > 0) {
      const one = dice.one(who.sends);
      await story.passes(who, one.to, { cents: one.cents, again: one });
    }
    if (way === 3 && bills.length > 0) {
      const bill = dice.one(bills);
      if (!bill.wantsOff) await Promise.all(Array.from({ length: dice.chance(0.3) ? 2 : 1 }, () => story.tellsBill(bill, 'reserve')));
    }
  };
  const dayComes = async (waits = true): Promise<Dated | null> => {
    const isAhead = (bill: Dated): boolean => bill.took === true && !bill.isOff && Date.parse(bill.due) > Date.now();
    const bills = story.people.flatMap((one) => one.bills.filter(isAhead));
    return bills.length === 0 ? null : itsDay(dice.one(bills), waits);
  };
  const itsDay = async (bill: Dated, waits: boolean): Promise<Dated | null> => {
    const due = new Date(Math.floor(Date.now() / DAY_MS) * DAY_MS).toISOString();
    try {
      await book`UPDATE bank.dated_bills SET due_at = ${due}, retry_at = now() WHERE id = ${bill.id}`;
      bill.due = due;
      story.say(`the day of ${bill.name} comes`);
      if (waits && dice.chance(0.7)) await story.tellsBill(bill, 'reserve');
      return bill;
    } catch (err) {
      story.say(`the day of ${bill.name} doesn't come: ${messageOf(err).slice(0, 80)}`);
      return null;
    }
  };
  const passes = async (): Promise<void> => {
    const who = story.who();
    const to = dice.one(story.people.filter((one) => one !== who));
    const amount = nearly(who, 6_000);
    // From two devices at once, or both ways at once.
    await Promise.all([
      story.passes(who, to, { cents: amount }),
      ...(dice.chance(0.25) ? [story.passes(who, to, { cents: amount })] : []),
      ...(dice.chance(0.15) ? [story.passes(to, who, { cents: cents(6_000) })] : []),
    ]);
  };
  /** One of them, or one whose answer never came, again. */
  const fromWallet = async (): Promise<void> => {
    const who = story.who();
    const open = who.pays.filter((one) => one.took === null || dice.chance(0.2));
    if (open.length > 0 && dice.chance(0.35)) return story.pays(who, 0n, dice.one(open));
    await story.pays(who, nearly(who, 9_000));
  };
  /** The same moment, from the wallet and from Spending: each of them fits alone, and often not both. */
  const bothWays = async (): Promise<void> => {
    const who = story.who();
    const room = A_DAY - most(leftToday(story, who));
    if (room < 200n) return;
    const some = (): bigint => (room * BigInt(dice.whole(40, 100))) / 100n;
    if (dice.chance(0.6)) await story.funds(who, room);
    const [payee, card] = [who.payees[0], who.cards.find((one) => one.took === true)];
    const to = dice.one(story.people.filter((one) => one !== who));
    const ways = [
      () => story.spends(who, some()),
      () => story.passes(who, to, { cents: some() }),
      ...(payee === undefined ? [] : [() => story.wires(who, payee, { minor: some(), ahead: 0, isNamed: false })]),
      ...(card === undefined ? [] : [() => story.asks(card, some() < card.limit ? some() : card.limit, null)]),
      () => story.pays(who, some()),
    ];
    await Promise.all([story.pays(who, some()), ...Array.from({ length: dice.whole(1, 2) }, () => dice.one(ways)())]);
  };
  const wires = async (): Promise<void> => {
    if (town.rail === null) return;
    const who = story.who();
    if (who.payees.length === 0 || (who.payees.length < 3 && dice.chance(0.2))) await story.saves(who);
    if (who.payees.length === 0) return;
    const isNamed = dice.chance(0.4);
    const ahead = dice.byWeight(
      [
        [0, isNamed ? 0 : 5],
        [dice.whole(3_000, 20_000), 3],
        [dice.whole(1, 23) * 3_600_000, 2],
        [dice.whole(25, 90) * 3_600_000, 3],
      ] as const,
      ([, weight]) => weight,
    )[0];
    const payee = dice.one(who.payees);
    const debit = nearly(who, 9_000);
    // A dollar buys eighty pence there.
    await story.wires(who, payee, { minor: payee.currency === 'USD' ? debit : (debit * 8n) / 10n + 1n, ahead, isNamed });
  };
  const wireGoesOn = async (): Promise<void> => {
    const open = story.people.flatMap((one) => one.wires.filter((wire) => !['cancelled', 'refused'].includes(wire.stage ?? '')));
    if (open.length === 0) return;
    const wire = dice.one(open);
    if (dice.chance(0.3)) return story.stopsWire(wire);
    if (!wire.wantsOff) await Promise.all(Array.from({ length: dice.chance(0.3) ? 2 : 1 }, () => story.tellsWire(wire)));
  };
  /** Exactly a day goes by for the bank and for everybody it asks, and it is off while it does. */
  const night = async (): Promise<void> => {
    if (!town.lasts || town.rail === null) return;
    town.bank.kill();
    town.wallets?.station.kill();
    await pause(300);
    if (counts !== null) await Wallets.night(counts);
    await book.begin(async (tx) => {
      // The book of the partner is only ever added to. This isn't the bank writing: it is time going by.
      await tx`SET LOCAL session_replication_role = 'replica'`;
      await tx`UPDATE bank.partner_moves SET moved_at_ms = moved_at_ms - ${DAY_MS}`;
      await tx`UPDATE bank.dated_bills SET due_at = due_at - interval '1 day', retry_at = retry_at - interval '1 day',
        set_up_at = set_up_at - interval '1 day', sent_at = sent_at - interval '1 day', reviewed_ms = reviewed_ms - ${DAY_MS}`;
      await tx`UPDATE bank.bank_orders SET due_ms = due_ms - ${DAY_MS}, retry_ms = greatest(retry_ms - ${DAY_MS}, 0),
        left_ms = left_ms - ${DAY_MS}, arrived_ms = arrived_ms - ${DAY_MS}`;
      await tx`UPDATE bank.bank_plans SET first_ms = first_ms - ${DAY_MS}`;
      await tx`UPDATE bank.personal_transfers SET created_at = created_at - interval '1 day'`;
    });
    aDayOlder(town.identity);
    for (const who of story.people) {
      for (const bill of who.bills) bill.due = new Date(Date.parse(bill.due) - DAY_MS).toISOString();
      for (const wire of who.wires) wire.firstMs -= DAY_MS;
      // What they ask for again is still the same.
      for (const one of who.pays)
        one.terms = { ...one.terms, diesAt: toInstant(BigInt(Math.floor(Date.parse(one.terms.diesAt) / 1000)) - 86_400n) };
    }
    story.nights.push(Date.now());
    story.say('(a night goes by)');
    await town.rail.start();
    await town.rail.tell({ advance: DAY_MS });
    await story.starts();
  };
  /** Something is half done when the line goes. The beta's loop looks right then, the power goes, and whoever had no answer asks again. */
  const halfDone = async (): Promise<void> => {
    if (!town.isWhole || !town.issues) return;
    const active = story.people.flatMap((one) => one.cards.filter((card) => card.took === true && card.status.now === 'active'));
    let does: (() => Promise<void>) | null = null;
    let again: (() => Promise<void>) | null = null;
    if (dice.chance(0.5)) {
      if (story.people.every((one) => one.bills.length === 0)) await story.bills(story.who(), cents(3_000));
      const bill = await dayComes(false);
      if (bill !== null) does = again = () => story.tellsBill(bill, 'reserve');
    } else if (active.length > 0) {
      await story.asks(dice.one(active), cents(2_000), null);
      const visit = story.visits.at(-1);
      if (visit?.yes !== true || visit.open !== null) return;
      const way = dice.one(['refund', 'refund', 'cleared', 'released'] as const);
      if (way === 'refund') await story.follows(visit, 'cleared', { cents: visit.cents, last: true });
      if (visit.open !== null) return;
      const some = visit.cents > 1n && dice.chance(0.5) ? visit.cents / 2n : visit.cents;
      does = () => story.follows(visit, way, { cents: some, ...(way === 'cleared' ? { last: dice.chance(0.5) } : {}) });
      again = () => story.sends(visit);
    }
    if (does === null || again === null) return;
    story.plans({ at: 'commit', nth: dice.whole(1, 3), side: dice.one(['before', 'after'] as const), what: 'line' });
    await does();
    town.bank.plan(null);
    if (dice.chance(0.8)) await story.keeps();
    town.bank.kill();
    story.say('(the bank loses its power)');
    await story.starts();
    if (dice.chance(0.5)) await story.keeps();
    await again();
  };
  const acts: readonly Act[] = [
    { weight: 3, does: () => story.funds(story.who(), dice.chance(0.25) ? 300_000n : cents(30_000)) },
    {
      weight: 3,
      does: () => {
        const who = story.who();
        return story.spends(who, nearly(who, 8_000));
      },
    },
    { weight: 6, does: passes },
    { weight: 5, does: async () => paydays.earns(story.who()) },
    { weight: 3, does: () => paydays.wants(story.who()) },
    { weight: 5, does: () => paydays.comes(story.who()) },
    { weight: 5, does: () => paydays.takesOut(story.who()) },
    { weight: 4, does: () => paydays.exchangeWorks() },
    { weight: 2, does: () => paydays.skips(story.who()) },
    { weight: 3, does: async () => paydays.sendsIn(story.who()) },
    { weight: 3, does: () => paydays.reads(story.who()) },
    { weight: money === undefined ? 0 : 7, does: () => fromWallet() },
    { weight: money === undefined ? 0 : 7, does: () => bothWays() },
    { weight: 9, does: wires },
    { weight: 6, does: wireGoesOn },
    { weight: 5, does: async () => story.at.rail !== null && (await story.sameAgain(story.who())) },
    { weight: 2, does: () => story.issues(story.who()) },
    { weight: 14, does: shops },
    { weight: 22, does: goesOn },
    { weight: 4, does: () => story.opensTill(story.who(), cents(6_000)) },
    { weight: 8, does: at },
    // A first bill above $1,000 waits a day, whoever it is for.
    { weight: 5, does: () => story.bills(story.who(), dice.chance(0.2) ? BigInt(dice.whole(95_000, 240_000)) : cents(9_000)) },
    { weight: 6, does: () => dayComes() },
    { weight: 5, does: halfDone },
    { weight: 6, does: again },
    {
      weight: 2,
      does: async () => {
        const bills = story.people.flatMap((one) => one.bills.filter((bill) => bill.took === true && bill.stage !== 'paid'));
        if (bills.length > 0) await story.tellsBill(dice.one(bills), 'cancel');
      },
    },
    {
      weight: 3,
      does: async () => {
        const own = cards();
        if (own.length === 0) return;
        const card = dice.one(own);
        await story.sets(card, card.status.now === 'active' ? (dice.chance(0.15) ? 'closed' : 'frozen') : 'active');
      },
    },
    { weight: 4, does: async () => story.shuts(story.who()) },
    {
      weight: 6,
      does: async () => {
        const open = story.people.flatMap((one) => [...one.bills, ...one.wires].filter((some) => some.shown));
        if (open.length > 0) await story.looksAt(dice.one(open));
      },
    },
    // In the middle of whatever else goes on.
    {
      weight: 5,
      does: async () => {
        const who = story.who();
        const does = dice.one([
          () => story.spends(who, nearly(who, 8_000)),
          () => passes(),
          () => wires(),
          async () => void (await dayComes()),
        ]);
        await Promise.all([does(), pause(dice.whole(0, 400)).then(() => story.shuts(who))]);
      },
    },
  ];
  /** Something really happens: whatever isn't possible yet is another one. */
  const act = async (): Promise<void> => {
    const [calls, notices] = [story.calls, story.log.length];
    for (let n = 0; n < 6 && story.calls === calls && story.log.length === notices; n++)
      await dice.byWeight(acts, ({ weight }) => weight).does();
  };

  const scene = options.scene === undefined ? undefined : SCENES[options.scene];
  if (options.scene !== undefined && scene === undefined) throw new Error(`no scene is called ${options.scene}`);

  let failure: unknown = null;
  try {
    await town.issuer.start();
    await town.rail?.start();
    await opensTransfers(book);
    await town.wallets?.begins(story.people);
    await town.bank.start();
    for (const who of story.people) {
      await story.funds(who, scene === undefined ? BigInt(isRich ? dice.whole(1_000, 7_000) : dice.whole(40, 300)) * 100n : 10_000n);
      await town.remembers(who.id, who.wallet, 0n);
      await story.issues(who, undefined, scene === undefined ? undefined : 20_000n);
    }
    // The beta's loop comes again and again. In a scene it looks once, so nothing gets lost there.
    story.isScene = scene !== undefined;
    await story.keeps();
    for (const who of story.people) await story.findsSpace(who);
    await scene?.({ story, look, dayComes: async (bill) => void (await itsDay(bill, false)) });
    for (let i = 1; scene === undefined && i <= steps; i++) {
      story.step = i;
      if (dice.chance(0.18) && town.bank.on) story.plans(story.cut());
      if (dice.chance(0.03)) {
        town.issuer.kill();
        story.say('(the issuer loses its power)');
      }
      if (dice.chance(0.03) && town.rail !== null) {
        town.rail.kill();
        story.say('(the other bank loses its power)');
      }
      if (dice.chance(0.05)) {
        town.bank.plan(null);
        await night();
        await story.keeps();
        await look.all();
      }
      const { wallets } = town;
      if (wallets !== null && dice.chance(0.5)) await wallets.grows();
      if (wallets !== null && dice.chance(0.06)) {
        story.rough = Date.now();
        wallets.station.plan({ ...story.cut(), what: dice.one(['service', 'line'] as const) });
        story.say('(svc-money breaks off at one of its next steps)');
      }
      const isMany = dice.chance(0.25);
      await Promise.all(Array.from({ length: isMany ? dice.whole(2, 3) : 1 }, act));
      if (dice.chance(0.04) && town.bank.on) {
        story.rough = Date.now();
        town.bank.kill();
        story.say('(the bank loses its power)');
      }
      if (dice.chance(0.6)) town.bank.plan(null);
      if (dice.chance(0.6)) wallets?.station.plan(null);
      if (wallets?.station.on === false && dice.chance(0.3)) story.say('(svc-money stays away)');
      else if (wallets?.station.on === false) await story.starts();
      if (!town.bank.on || !town.issues || town.rail?.on === false) {
        await story.starts();
        if (dice.chance(0.4)) await look.early(story.who());
        if (dice.chance(0.8)) await story.keeps();
      } else if (dice.chance(0.25) || !town.isWhole) await story.keeps();
      await look.all();
    }

    story.step = steps + 1;
    story.say('nothing goes wrong any more');
    story.calm = true;
    town.bank.plan(null);
    town.wallets?.station.plan(null);
    await story.starts();
    await paydays.settles(story.stays);
    await settles(story, { look, night }, saysWhy(book));
  } catch (err) {
    failure = err;
    story.wrong('6 settles', `the day ended with ${messageOf(err).slice(0, 400)}`, 'end');
  } finally {
    await book.end({ timeout: 2 });
    await counts?.end({ timeout: 2 });
    await town.close();
    rmSync(folder, { recursive: true, force: true });
  }
  const isRed = story.wrongs.length > 0;
  return {
    seed,
    wrongs: story.wrongs,
    log: story.log,
    told: isRed
      ? `${failure instanceof Error ? `${failure.stack}\n` : ''}${town.bank.said.slice(-30).join('')}\n${town.wallets?.station.said.slice(-10).join('') ?? ''}\n${town.said.slice(-10).join('\n')}`
      : '',
    purchases: story.purchases.size,
    calls: story.calls,
    starts: town.bank.starts,
    looks: look.seen,
    ms: Date.now() - began,
  };
}

/** What one person may send another, which each bank decides for itself. */
export async function opensTransfers(book: postgres.Sql): Promise<void> {
  await book`INSERT INTO bank.personal_transfer_terms (asset_id, per_transfer_limit, daily_limit, fee)
    VALUES ('USDC', 100000000, 100000000, 0) ON CONFLICT (asset_id) DO UPDATE SET per_transfer_limit = 100000000, daily_limit = 100000000, fee = 0`;
}
/** What the bank wrote down when it said no to a purchase. */
export const saysWhy =
  (book: postgres.Sql) =>
  async (notice: string): Promise<string> => {
    const rows = await book`SELECT reason FROM bank.card_notices WHERE purchase = ${notice} ORDER BY seq LIMIT 1`.catch(() => null);
    return rows === null ? 'nobody could read why' : String(rows[0]?.['reason'] ?? 'no reason');
  };
/**
 * After a try that broke off the bank keeps its place in the day until it has looked, for a minute at most, and says so: "try again in a minute".
 */
export const PATIENT_MS = 90_000;
/** Every transfer to another bank comes to its end, and the other bank has each of them once or not at all. */
async function outside(
  story: Story,
  { until, night }: { until: (what: string, is: () => Promise<boolean>, most?: number) => Promise<boolean>; night: () => Promise<void> },
): Promise<void> {
  const { rail } = story.at;
  if (rail === null) return;
  const ENDS: Readonly<Record<Wire['payee']['token'], string>> = { us: 'arrived', returned: 'returned', stopped: 'stopped' };
  for (const who of story.people)
    for (const wire of who.wires) {
      // A bill at a shop is paid or not while they stand there.
      if (wire.sale !== undefined) continue;
      if (wire.wantsOff && !GONE.includes(wire.stage) && wire.stage !== 'refused') await story.stopsWire(wire);
      if (wire.stage === null) await story.listsWires(who);
      const isAhead = wire.firstMs > Date.now();
      if (['cancelled', 'refused'].includes(wire.stage ?? '') || (isAhead && !wire.wantsOff)) continue;
      // One that waits does so for money, or for a day that has room for it. And of one that arrived the bank asks again only after a while.
      if (wire.stage === 'waiting') await story.funds(who, wire.cents);
      // The bank needs up to a quarter of a minute after each start until it has asked over there.
      const how = story.dice.one(['resume', 'release'] as const);
      let since = 0;
      await until(
        `${wire.name} is ${wire.stage} and comes to no end`,
        async () => {
          // After many days it has hundreds to ask for before it comes to this one, and with each night to all of them again.
          const rest = wire.stage === 'arrived' && story.nights.length > 5 ? 90_000 : 20_000;
          if (Date.now() - since > rest && (wire.stage === 'waiting' || wire.stage === 'arrived')) {
            await night();
            await story.keeps();
            since = Date.now();
          }
          await story.listsBills(who);
          if (story.lacks.delete(wire)) await story.funds(who, wire.cents);
          if (wire.shown) await story.reviews(wire, how);
          else if (wire.stage === 'reserved' || wire.stage === 'waiting') await story.tellsWire(wire);
          // Days go by on the other side, and the bank asks there again.
          if (GONE.includes(wire.stage)) await rail.tell({ advance: 4 * DAY_MS });
          await story.listsWires(who);
          return wire.stage === ENDS[wire.payee.token] || wire.stage === 'cancelled';
        },
        300_000,
      );
    }
  // Its day can have come just now, and then it is on its way over there while this looks.
  for (const who of story.people)
    await until(
      `a transfer of ${who.name} is being sent and never gets an answer`,
      async () => (await story.listsWires(who), who.wires.every((one) => one.stage !== 'submitting')),
    );
  const rows = await story.at.statement();
  if (rows === null) return story.wrong('6 settles', 'the other bank shows no statement');
  const all = story.people.flatMap((one) => one.wires);
  for (const row of rows) {
    const wire = all.find((one) => one.id === row['ref']);
    if (wire === undefined)
      story.wrong('2 once', `the other bank has a transfer that nobody asked for: ${JSON.stringify(row).slice(0, 200)}`);
    else if (String(row['minor']) !== wire.minor.toString() || String(row['debit']) !== (wire.cents - (wire.ours ?? 0n)).toString())
      story.wrong('1 every cent', `${wire.name} is ${JSON.stringify(row).slice(0, 200)} at the other bank`, wire.id);
    else if (['cancelled', 'refused'].includes(wire.stage ?? ''))
      story.wrong('4 as it is', `${wire.name} is called off, and the other bank has it`, `rail ${wire.id}`);
  }
  for (const wire of all)
    if (GONE.includes(wire.stage) && !rows.some((row) => row['ref'] === wire.id))
      story.wrong('4 as it is', `${wire.name} is ${wire.stage}, and the other bank never got it`, `rail ${wire.id}`);
}

/** Everybody hears an answer, the shops finish, eight days go by for what no shop ever took, and then all of it has to be right to the cent. */
export async function settles(
  story: Story,
  { look, night }: { look: Look; night: () => Promise<void> },
  why: (notice: string) => Promise<string>,
): Promise<void> {
  const town = story.at;
  const until = story.stays;
  story.opensAll();
  await until('not everybody has their money back after a start', async () => (await story.keeps(), town.isWhole));
  await look.all();
  for (const who of story.people) {
    for (const one of who.funds)
      if (one.took === null)
        await until(`${one.key} is unclear`, async () => (await story.funds(who, 0n, one), one.took !== null), PATIENT_MS);
    for (const one of who.spends) if (one.took === null) await story.spends(who, 0n, one);
    for (const one of who.pays)
      if (one.took === null)
        await until(`${one.key} is unclear`, async () => (await story.pays(who, 0n, one), one.took !== null), PATIENT_MS);
    await story.counted(who);
    for (const one of who.sends)
      if (one.took === null)
        await until(
          `${one.key} is unclear`,
          async () => (await story.passes(who, one.to, { cents: one.cents, again: one }), one.took !== null),
          PATIENT_MS,
        );
    for (const card of who.cards) if (!card.status.isSure) await story.sets(card, card.status.now);
  }
  await town.issuer.tell({ recover: true });
  for (const visit of story.visits)
    if (visit.open !== null)
      await until(
        `the bank takes no ${visit.open.is} for ${visit.purchase.id}`,
        async () => (await story.sends(visit), visit.open === null),
        8_000,
      );
  await until(
    'a till is still checking',
    async () => {
      let open = 0;
      for (const till of story.tills.filter((one) => one.took === true && one.payers.length > 0)) {
        const said = await town.app(till.seller.id, 'cards.bill', { id: till.id, reads: true });
        if (said?.status === 200) story.readsTill(till, till.seller, said.data);
        if (till.said === 'checking') open++;
      }
      return open === 0;
    },
    20_000,
  );
  await look.all();
  // Whatever today has no more room for goes in the morning.
  await night();
  await until('not everybody has their money back after a night', async () => (await story.keeps(), town.isWhole));
  await look.all();
  await outside(story, { until, night });
  // A bill whose day is here goes now, and one that was called off comes back.
  for (const who of story.people)
    for (const bill of who.bills)
      if (bill.took === true && bill.stage !== 'paid' && bill.stage !== 'cancelled') {
        const isDue = Date.parse(bill.due) <= Date.now();
        await story.tellsBill(bill, bill.wantsOff ? 'cancel' : 'reserve');
        await story.listsBills(who);
        const how = story.dice.one(['resume', 'release'] as const);
        if (bill.shown || (bill.stage === 'reserved' && isDue && !bill.wantsOff))
          await until(
            `${bill.name} is ${bill.shown ? 'open after they looked at it' : 'not paid on its day'}`,
            async () => {
              if (story.lacks.delete(bill)) await story.funds(who, bill.cents);
              if (bill.shown) await story.reviews(bill, how);
              else await story.tellsBill(bill, bill.wantsOff ? 'cancel' : 'reserve');
              await story.listsBills(who);
              return bill.stage === 'paid' || bill.stage === 'cancelled';
            },
            20_000,
          );
      }
  await look.all();
  // What no shop ever took comes back after its week.
  await town.issuer.tell({ advance: 8 * DAY_MS });
  await until('money stays set aside for shops that never took it', async () => {
    if ((await Promise.all(story.people.map((who) => look.holdsNothing(who)))).every(Boolean)) return true;
    await town.issuer.tell({ recover: true });
    return false;
  });
  await look.all();
  // Whoever never got a card gets one now, or nobody could have bought anything and the day would say nothing about cards.
  for (const who of story.people)
    if (who.cards.every((one) => one.took !== true))
      await until(
        `${who.name} gets no card, and nothing stands in the way`,
        async () => (await story.issues(who), who.cards.some((one) => one.took === true)),
        4_000,
      );
  // Whoever has a card and money can still buy something with it.
  const left = story.people.flatMap((one) => one.cards);
  let isAgain = false;
  for (const card of left) {
    if (card.took !== true || card.status.now !== 'active' || [...story.free(card.owner)].some((one) => one < 100n)) continue;
    await story.asks(card, 100n, null);
    const visit = story.visits.at(-1);
    if (visit === undefined || most(leftToday(story, card.owner)) + 100n > A_DAY) continue;
    if (visit.open !== null)
      await until(`${card.owner.name}'s card gives no answer`, async () => (await story.sends(visit), visit.open === null), 4_000);
    // One line to the database can have broken without anybody using it since. Whoever finds that hears an honest no, and the next try goes through.
    if (
      visit.yes !== true &&
      !isAgain &&
      ['bank.partner_reply_lost', 'bank.extra_controls_unavailable'].includes(await why(visit.purchase.id))
    ) {
      left.push(card);
      isAgain = true;
      continue;
    }
    if (visit.yes !== true)
      story.wrong(
        '6 settles',
        `${card.owner.name} has ${[...story.free(card.owner)].map(dollars).join(' or ')} and can't pay a dollar (${await why(visit.purchase.id)})`,
        card.id,
      );
  }
  await look.all();
}
