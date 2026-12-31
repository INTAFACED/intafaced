import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { messageOf } from '@intafaced/feature-kit';
import { Dice } from '@intafaced/pretend-chain';
import postgres from 'postgres';
import { Look } from './look.js';
import { dollars, type Card, type Dated } from './people.js';
import { SCENES } from './scenes.js';
import { DAY_MS, pause, Story, type Wrong } from './story.js';
import { BankTown } from './town.js';

export interface BankDayOptions {
  readonly seed: number;
  readonly steps: number;
  readonly root: string;
  readonly program: string;
  readonly database: string;
  readonly nats: string;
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
  const story = new Story(seed, dice);
  story.live = options.live ?? null;
  const look = new Look(story);
  const folder = mkdtempSync(join(tmpdir(), 'money-judge-bank-'));
  const town = await BankTown.open({ ...options, folder, name: `day${seed}x${began.toString(36)}` }, story);
  story.opens(town);
  const book = postgres(options.database, { max: 1, onnotice: () => undefined });

  const cards = (): readonly Card[] =>
    story.people.flatMap((one) => one.cards.filter((card) => card.took === true && card.status.now !== 'closed'));
  const cents = (most: number): bigint =>
    BigInt(dice.chance(0.3) ? dice.whole(1, most) : dice.whole(1, Math.max(1, Math.floor(most / 100))) * 100);
  const shops = async (): Promise<void> => {
    const own = cards();
    if (own.length === 0) return;
    const card = dice.one(own);
    const fault = dice.chance(0.25) ? dice.one(['drop', 'stand-in', 'late', 'duplicate', 'delay-advice', 'down']) : null;
    await story.asks(card, cents(Number(card.limit) + (dice.chance(0.1) ? 500 : 0)), fault);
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
    const way = dice.whole(1, 3);
    if (way === 1 && funds.length > 0) await story.funds(who, 0n, dice.one(funds));
    if (way === 2 && spends.length > 0) await story.spends(who, 0n, dice.one(spends));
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
    { weight: 3, does: () => story.funds(story.who(), cents(30_000)) },
    { weight: 3, does: () => story.spends(story.who(), cents(8_000)) },
    { weight: 2, does: () => story.issues(story.who()) },
    { weight: 14, does: shops },
    { weight: 22, does: goesOn },
    { weight: 4, does: () => story.opensTill(story.who(), cents(6_000)) },
    { weight: 8, does: at },
    { weight: 5, does: () => story.bills(story.who(), cents(9_000)) },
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
    await town.startIssuer();
    await town.bank.start();
    for (const who of story.people) {
      await story.funds(who, scene === undefined ? BigInt(dice.whole(40, 300)) * 100n : 10_000n);
      await town.remembers(who.id, who.wallet, 0n);
      await story.issues(who, undefined, scene === undefined ? undefined : 20_000n);
    }
    await story.keeps();
    story.isScene = scene !== undefined;
    await scene?.({ story, look, dayComes: async (bill) => void (await itsDay(bill, false)) });
    for (let i = 1; scene === undefined && i <= steps; i++) {
      story.step = i;
      if (dice.chance(0.18) && town.bank.on) story.plans(story.cut());
      if (dice.chance(0.03)) {
        town.killIssuer();
        story.say('(the issuer loses its power)');
      }
      const isMany = dice.chance(0.25);
      await Promise.all(Array.from({ length: isMany ? dice.whole(2, 3) : 1 }, act));
      if (dice.chance(0.04) && town.bank.on) {
        town.bank.kill();
        story.say('(the bank loses its power)');
      }
      if (dice.chance(0.6)) town.bank.plan(null);
      if (!town.bank.on || !town.issues) {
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
    await story.starts();
    await settles(story, look, async (notice) => {
      const rows = await book`SELECT reason FROM bank.card_notices WHERE purchase = ${notice} ORDER BY seq LIMIT 1`.catch(() => null);
      return rows === null ? 'nobody could read why' : String(rows[0]?.['reason'] ?? 'no reason');
    });
  } catch (err) {
    failure = err;
    story.wrong('6 settles', `the day ended with ${messageOf(err).slice(0, 400)}`, 'end');
  } finally {
    await book.end({ timeout: 2 });
    await town.close();
    rmSync(folder, { recursive: true, force: true });
  }
  const isRed = story.wrongs.length > 0;
  return {
    seed,
    wrongs: story.wrongs,
    log: story.log,
    told: isRed
      ? `${failure instanceof Error ? `${failure.stack}\n` : ''}${town.bank.said.slice(-30).join('')}\n${town.said.slice(-10).join('\n')}`
      : '',
    purchases: story.purchases.size,
    calls: story.calls,
    starts: town.bank.starts,
    looks: look.seen,
    ms: Date.now() - began,
  };
}

/** Everybody hears an answer, the shops finish, eight days go by for what no shop ever took, and then all of it has to be right to the cent. */
async function settles(story: Story, look: Look, why: (notice: string) => Promise<string>): Promise<void> {
  const town = story.at;
  const until = async (what: string, is: () => Promise<boolean>, most = 12_000): Promise<boolean> => {
    for (const end = Date.now() + most; Date.now() < end; await pause(200)) if (await is()) return true;
    story.wrong('6 settles', `it stays that ${what}`, what.replace(/\d+/g, ''));
    return false;
  };
  story.opensAll();
  await until('not everybody has their money back after a start', async () => (await story.keeps(), town.isWhole));
  await look.all();
  for (const who of story.people) {
    for (const one of who.funds)
      if (one.took === null) await until(`${one.key} is unclear`, async () => (await story.funds(who, 0n, one), one.took !== null), 4_000);
    for (const one of who.spends) if (one.took === null) await story.spends(who, 0n, one);
    for (const card of who.cards) if (!card.status.isSure) await story.sets(card, card.status.now);
  }
  await town.tellIssuer({ recover: true });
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
  // A bill whose day is here goes now, and one that was called off comes back.
  for (const who of story.people)
    for (const bill of who.bills)
      if (bill.took === true && bill.stage !== 'paid' && bill.stage !== 'cancelled') {
        const isDue = Date.parse(bill.due) <= Date.now();
        await story.tellsBill(bill, bill.wantsOff ? 'cancel' : 'reserve');
        if (bill.stage === 'reserved' && isDue && !bill.wantsOff)
          await until(
            `${bill.name} is not paid on its day`,
            async () => (await story.tellsBill(bill, 'reserve'), bill.stage === 'paid'),
            6_000,
          );
      }
  await look.all();
  // What no shop ever took comes back after its week.
  await town.tellIssuer({ advance: 8 * DAY_MS });
  await until('money stays set aside for shops that never took it', async () => {
    if (story.people.every((who) => [...story.held(who)].every((one) => one === 0n))) return true;
    await town.tellIssuer({ recover: true });
    return false;
  });
  await look.all();
  // Whoever has a card and money can still buy something with it.
  const left = story.people.flatMap((one) => one.cards);
  let isAgain = false;
  for (const card of left) {
    if (card.took !== true || card.status.now !== 'active' || [...story.free(card.owner)].some((one) => one < 100n)) continue;
    await story.asks(card, 100n, null);
    const visit = story.visits.at(-1);
    if (visit === undefined) continue;
    if (visit.open !== null)
      await until(`${card.owner.name}'s card gives no answer`, async () => (await story.sends(visit), visit.open === null), 4_000);
    // One line to the database can have broken without anybody using it since. Whoever finds that hears an honest no, and the next try goes through.
    if (visit.yes !== true && !isAgain && (await why(visit.purchase.id)) === 'bank.partner_reply_lost') {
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
