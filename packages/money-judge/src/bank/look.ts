import { A_DAY, askedToday, BILLS_A_DAY, costs, fewest, leftToday, setAsideToday, toSomebodyNew, TO_SOMEBODY_NEW } from './allowance.js';
import { Card, centsOf, dollars, type Somebody } from './people.js';
import type { Purchase } from './purchase.js';
import { pause, Story, USD } from './story.js';
import { at } from './wires.js';

type Row = Readonly<Record<string, unknown>>;
/** Whose accounts the partner keeps beside those of people. Money that is with nobody would be lost. */
export const OURS = [
  'partner:card-holds',
  'partner:card-network',
  'partner:outbound-payments',
  'partner:test-merchant',
  'partner:incoming-payments',
  'partner:fees',
  'partner:chain-out',
];
export const amountOf = (row: Row): bigint => centsOf(row['amount']);

/** Reads what the bank says, and holds it against what happened. */
export class Look {
  /** How far off somebody's money already was when it was last told. Only what is new is told again. */
  private readonly off = new Map<string, bigint>();
  /** Every payment out of a pot for a bill that was ever seen, also by a bank that has since forgotten it. */
  private readonly paid = new Map<string, Set<string>>();
  seen = 0;
  constructor(private readonly story: Story) {}

  /** Nothing is on its way now, and what people have is there. */
  private get isQuiet(): boolean {
    return this.story.flying === 0 && this.story.at.isWhole;
  }
  /** Reads until it is right, or stays wrong while nothing else happens. A bank that is at something needs a moment for it. */
  private async stays(reads: () => Promise<string | null>): Promise<string | null> {
    const { story } = this;
    let wrong: string | null = null;
    for (let n = 0; n < (story.calm ? 12 : 4); n++) {
      if (!this.isQuiet) return null;
      const before = story.heard;
      const now = await reads();
      if (!this.isQuiet || story.heard !== before) return null;
      if (now === null) return null;
      wrong = now;
      await pause(120 * (n + 1));
    }
    return wrong;
  }
  private near(ways: ReadonlySet<bigint>, is: bigint): bigint {
    let best: bigint | null = null;
    const size = (n: bigint): bigint => (n < 0n ? -n : n);
    for (const one of ways) if (best === null || size(is - one) < size(best)) best = is - one;
    return best ?? 0n;
  }

  async person(who: Somebody): Promise<void> {
    const { story } = this;
    const bank = story.at;
    let about = '';
    const wrong = await this.stays(async () => {
      const rows = await bank.partner('/accounts', who.id);
      if (rows === null) return null;
      this.seen++;
      const main = rows.filter((row) => row['spaceId'] === null && row['asset'] === USD);
      const free = main.reduce((sum, row) => sum + amountOf(row), 0n);
      if (free < 0n) return `${who.name} has ${dollars(free)}`;
      let off = this.near(story.free(who), free);
      if (off === (this.off.get(who.id) ?? 0n)) return null;
      // The bank can have called something off by itself since they looked at it last: a bill whose day went by without it.
      await story.listsWires(who);
      await story.listsBills(who);
      off = this.near(story.free(who), free);
      if (off === (this.off.get(who.id) ?? 0n)) return null;
      about = `${off}`;
      return `${who.name} has ${dollars(free)} free, ${dollars(off < 0n ? -off : off)} too ${off < 0n ? 'little' : 'much'}: it can be ${[...story.free(who)].slice(0, 6).map(dollars).join(' or ')}`;
    });
    if (wrong === null) return;
    this.off.set(who.id, BigInt(about === '' ? '0' : about));
    story.wrong('1 every cent', wrong, `${who.name} ${about}`);
  }
  /** What lies in their own wallet, by the network itself: all that went home, without what they paid from there, and with what shops gave back. */
  async purse(who: Somebody): Promise<void> {
    const { story } = this;
    const { wallets } = story.at;
    if (wallets === null || wallets.pay === null) return;
    for (const text of wallets.strange.splice(0)) story.wrong('2 once', text, text);
    let ways = new Set([0n]);
    const adds = (all: readonly bigint[]): void => void (ways = new Set([...ways].flatMap((sum) => all.map((one) => sum + one))));
    const is = { has: 0n };
    const end = Date.now() + 60_000;
    do {
      ways = new Set([0n]);
      for (const one of who.homes) adds(one.took === null ? [0n, one.cents] : [one.took ? one.cents : 0n]);
      for (const one of who.wires) if (one.from === 'wallet') adds(costs(one).map((cents) => -cents));
      is.has = wallets.hasMore(who);
      if (ways.has(is.has)) return;
      await pause(500);
      await story.listsWires(who);
    } while (Date.now() < end);
    story.wrong(
      '1 every cent',
      `${who.name} has ${dollars(is.has)} in their own wallet: it can be ${[...ways].slice(0, 6).map(dollars).join(' or ')}`,
      `purse ${who.name} ${is.has - fewest(ways)}`,
    );
  }
  /** What the app shows about the money beside a card, for whoever has one. */
  async card(card: Card): Promise<void> {
    const { story } = this;
    if (card.took !== true) return;
    const wrong = await this.stays(async () => {
      // A bank can have called a transfer off by itself since they looked at it last.
      await story.listsWires(card.owner);
      await story.listsBills(card.owner);
      const said = await story.at.app(card.owner.id, 'cards.partnerHeld', { cardId: card.id, limit: 20, reads: true });
      const figures = at(said?.data, 'figures');
      if (said?.status !== 200 || figures === null || figures === undefined) return null;
      const [held, free] = [at(figures, 'held'), at(figures, 'available')];
      if (typeof held === 'string' && !story.held(card.owner).has(centsOf(held)))
        return `${card.owner.name}'s card shows ${held} held: it can be ${[...story.held(card.owner)].slice(0, 6).map(dollars).join(' or ')}`;
      const off = this.off.get(card.owner.id) ?? 0n;
      if (
        typeof free === 'string' &&
        ![...story.free(card.owner)].some((one) => one + off === centsOf(free)) &&
        !card.owner.isShut(0, Date.now())
      )
        return `${card.owner.name}'s card shows ${free} free: it can be ${[...story.free(card.owner)].slice(0, 6).map(dollars).join(' or ')}`;
      return null;
    });
    if (wrong !== null) story.wrong('4 as it is', wrong, `${card.owner.name} ${wrong.includes('held') ? 'held' : 'free'}`);
  }
  /** Whether nothing of theirs is set aside for a shop any more. Where a notice never got an answer only the bank can say. */
  async holdsNothing(who: Somebody): Promise<boolean> {
    const ways = [...this.story.held(who)];
    if (ways.every((one) => one === 0n)) return true;
    const card = who.cards.find((one) => one.took === true);
    if (!ways.includes(0n) || card === undefined) return false;
    const said = await this.story.at.app(who.id, 'cards.partnerHeld', { cardId: card.id, limit: 20, reads: true });
    const held = at(said?.data, 'figures', 'held');
    return typeof held === 'string' && centsOf(held) === 0n;
  }
  /** Somebody opens the app before the bank has back what people have. It may say that it doesn't know, and never a made-up amount. */
  async early(who: Somebody): Promise<void> {
    const { story } = this;
    const card = who.cards.find((one) => one.took === true);
    if (card === undefined || story.flying > 0) return;
    const before = story.heard;
    const said = await story.at.app(who.id, 'cards.partnerHeld', { cardId: card.id, limit: 20, reads: true });
    const [held, free] = [at(said?.data, 'figures', 'held'), at(said?.data, 'figures', 'available')];
    story.say(`${who.name} looks early: ${said === null ? 'no answer' : `${said.status} ${String(free)} free, ${String(held)} held`}`);
    if (said?.status !== 200 || typeof free !== 'string') return;
    // Something can have been called off by the bank itself between the two.
    const ways = story.free(who);
    await story.listsWires(who);
    await story.listsBills(who);
    if (story.flying > 0 || story.heard !== before) return;
    for (const one of story.free(who)) ways.add(one);
    const off = this.off.get(who.id) ?? 0n;
    if (![...ways].some((one) => one + off === centsOf(free)))
      story.wrong(
        '4 as it is',
        `${who.name} looks early and reads ${free} free: it can be ${[...ways].slice(0, 6).map(dollars).join(' or ')}`,
        `early ${who.name}`,
      );
  }
  /** Each bill leaves its pot one time at the most, and nobody who called it off pays it. */
  async bills(who: Somebody): Promise<void> {
    const { story } = this;
    const rows = await story.at.partner('/moves', who.id);
    if (rows === null) return;
    for (const row of rows) {
      const [key, id] = [String(row['key'] ?? ''), String(row['id'] ?? '')];
      this.shut(who, key, Date.parse(String(row['movedAt'])));
      const wire = who.wires.find((one) => key === `dated-bill:${one.id}:pay` || key === `dated-bill:${one.id}:return`);
      if (wire !== undefined) {
        const all = this.paid.get(key) ?? new Set<string>();
        this.paid.set(key, all.add(id));
        if (all.size > 1) story.wrong('2 once', `${wire.name} moved ${all.size} times under ${key}`, key);
      }
      const bill = who.bills.find((one) => key.startsWith(`dated-bill:${one.id}:pay`));
      if (bill === undefined) continue;
      const all = this.paid.get(bill.id) ?? new Set<string>();
      this.paid.set(bill.id, all.add(id));
      if (all.size > 1) story.wrong('2 once', `${bill.name} was paid ${all.size} times`, bill.id);
      if (bill.isOff) story.wrong('4 as it is', `${bill.name} was called off, and paid`, `off ${bill.id}`);
      if (Date.parse(bill.due) > Date.now()) story.wrong('4 as it is', `${bill.name} was paid before its day`, `early ${bill.id}`);
    }
  }
  /** Whatever was kept for later leaves only while its owner has nothing shut. What was under way when they shut it has a moment to end. */
  private shut(who: Somebody, key: string, when: number): void {
    const { story } = this;
    const id = /^dated-bill:([0-9a-f-]{36}):pay/.exec(key)?.[1];
    if (id === undefined) return;
    const was = (story.at.identity.times.get(who.id) ?? []).find(
      (one) => one.since + 3_000 <= when && (one.until === null || when < one.until),
    );
    const name = [...who.bills, ...who.wires].find((one) => one.id === id)?.name ?? 'something';
    if (was !== undefined)
      story.wrong('3 shut', `${name} left ${Math.round((when - was.since) / 1000)} s after ${who.name} had shut the account`, `shut ${id}`);
  }
  /** No day lets more go than it has room for, and what it says is left is what is left. */
  async today(who: Somebody): Promise<void> {
    const { story } = this;
    if (story.at.rail === null) return;
    await story.listsWires(who);
    await story.listsBills(who);
    const [gone, aside, fresh] = [fewest(leftToday(story, who)), fewest(setAsideToday(story, who)), toSomebodyNew(story, who)];
    const { wallets } = story.at;
    const asked = askedToday(story, who);
    if (wallets === null && gone > A_DAY)
      story.wrong('7 a day', `${dollars(gone)} left ${who.name}'s Spending within a day`, `gone ${who.name}`);
    if (asked > A_DAY)
      story.wrong('7 a day', `${dollars(asked)} left ${who.name}'s Spending and wallet together within a day`, `both ${who.name}`);
    if (aside > BILLS_A_DAY) story.wrong('7 a day', `${who.name} set ${dollars(aside)} aside for bills within a day`, `aside ${who.name}`);
    if (fresh > TO_SOMEBODY_NEW)
      story.wrong('7 a day', `${dollars(fresh)} went from ${who.name} to people never paid before, within a day`, `new ${who.name}`);
    const payee = who.payees[0];
    if (payee === undefined) return;
    const wrong = await this.stays(async () => {
      const said = await story.at.app(who.id, 'bankPay.quote', { payee: payee.id, minor: '100', reads: true });
      const [now, bills] = [at(said?.data, 'preview', 'nowLeft'), at(said?.data, 'preview', 'dayLeft')];
      if (typeof now !== 'string' || typeof bills !== 'string') return null;
      for (const [says, ways, daily, what] of [
        [now, leftToday(story, who), A_DAY, 'send'],
        [bills, setAsideToday(story, who), BILLS_A_DAY, 'set aside for bills'],
      ] as const) {
        const can = [...ways].map((one) => (one > daily ? 0n : daily - one));
        // Together with the wallet it can be less for a while: what came back is told to the other side only with the next question.
        if (wallets !== null) {
          const most_ = what === 'send' ? A_DAY - askedToday(story, who) : daily;
          if (centsOf(says) > most_)
            return `${who.name} reads that they can ${what} ${says} today: it can't be more than ${dollars(most_)}`;
          continue;
        }
        if (!can.includes(centsOf(says)))
          return `${who.name} reads that they can ${what} ${says} today: it can be ${can.slice(0, 6).map(dollars).join(' or ')}`;
      }
      return null;
    });
    if (wrong !== null) story.wrong('7 a day', wrong, `reads ${who.name}`);
  }
  /** Whoever has the code of a till reads it, and learns nothing about the card that paid. */
  async tills(): Promise<void> {
    const { story } = this;
    const { dice } = story;
    if (story.tills.length === 0) return;
    const till = dice.one(story.tills);
    if (till.took !== true) return;
    const who = story.who();
    const before = story.heard;
    const said = await story.at.app(who.id, 'cards.bill', { id: till.id, reads: true });
    if (said?.status !== 200) return;
    story.readsTill(till, who, said.data);
    const state = at(said.data, 'state');
    const at_ = story.purchasesAt(till);
    const isGone = (one: Purchase): boolean => one.stands().some(({ held, paid }) => held + paid > 0n);
    const isCertain = (one: Purchase): boolean => one.stands().every(({ held, paid }) => held + paid > 0n);
    if (story.flying > 0 || story.heard !== before) return;
    if (at_.filter(isCertain).length > 1) story.wrong('2 once', `${till.shop} was paid ${at_.filter(isCertain).length} times`, till.id);
    if (state === 'paid' && !at_.some((one) => one.heard.some((h) => h.notice.is === 'cleared' && h.took !== false)))
      story.wrong('4 as it is', `${till.shop} is called paid, and no shop ever took the money`, `paid ${till.id}`);
    // Whoever reads "declined" pays again.
    if (state === 'declined' && till.payers.some((one) => one.who === who) && at_.some((one) => isCertain(one) && isGone(one)))
      story.wrong('4 as it is', `${till.shop} is called declined, and the money is gone`, `declined ${till.id}`);
  }
  /** Of a bank that writes the partner's book down itself, all of it together. */
  async together(): Promise<void> {
    const { story } = this;
    if (!story.at.lasts) return;
    const wrong = await this.stays(async () => {
      let sum = 0n;
      for (const owner of [...story.people.map((one) => one.id), ...OURS]) {
        const rows = await story.at.partner('/accounts', owner);
        if (rows === null) return null;
        for (const row of rows) sum += amountOf(row);
      }
      const came = story.people.flatMap((one) => [...one.funds, ...one.arrivals]);
      if (came.some((one) => one.took === null)) return null;
      const all = came.reduce((total, one) => (one.took === true ? total + one.cents : total), 0n);
      return sum === all || sum === 0n ? null : `all accounts together hold ${dollars(sum)}, and ${dollars(all)} came in`;
    });
    if (wrong !== null) story.wrong('1 every cent', wrong, 'together');
  }
  async all(): Promise<void> {
    if (!this.isQuiet) return;
    const { story } = this;
    for (const who of story.people) {
      await this.person(who);
      await this.bills(who);
      await this.today(who);
      if (who.cards.length > 0) await this.card(story.dice.one(who.cards));
    }
    await this.tills();
    if (story.calm || story.dice.chance(0.3)) await this.together();
  }
}
