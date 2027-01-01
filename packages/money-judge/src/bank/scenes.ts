import type { Look } from './look.js';
import { dollars, type Card, type Dated, type Somebody, type Visit } from './people.js';
import type { Story } from './story.js';
import { at } from './wires.js';
import { yearOfRent } from './year.js';

export interface Stage {
  readonly story: Story;
  readonly look: Look;
  /** The day of a bill is here, and nobody has asked for it yet. */
  readonly dayComes: (bill: Dated) => Promise<void>;
}
export type Scene = (stage: Stage) => Promise<void>;
const sure = <T>(one: T | undefined): T => {
  if (one === undefined) throw new Error('a scene needs what isn’t there');
  return one;
};

/** Who lives in a scene that needs more than three. */
export const CROWDS: Readonly<Record<string, number>> = { 'many open a card at the same moment': 12 };

/** Three people with a hundred dollars and a card each. After every step the judge looks, as on any other day. */
class Play {
  readonly ada: Somebody;
  readonly ben: Somebody;
  constructor(private readonly stage: Stage) {
    const [ada, ben] = stage.story.people;
    [this.ada, this.ben] = [sure(ada), sure(ben)];
  }
  readonly cardOf = (who: Somebody): Card => sure(who.cards[0]);
  async step(does: () => Promise<unknown>, looks = true): Promise<void> {
    this.stage.story.step++;
    await does();
    if (looks) await this.stage.look.all();
  }
  async buys(who: Somebody, cents: bigint): Promise<Visit> {
    await this.step(() => this.stage.story.asks(this.cardOf(who), cents, null));
    return sure(this.stage.story.visits.at(-1));
  }
  /** The power goes, and the bank is there again. Nobody has given it anybody's money back yet. */
  async power(): Promise<void> {
    const { story } = this.stage;
    story.at.bank.kill();
    story.say('(the bank loses its power)');
    await story.starts();
  }
  /** Every place where a line can break while the bank writes this down, one after the other. */
  async cutAnywhere(does: () => Promise<{ first: () => Promise<unknown>; again: () => Promise<unknown> }>): Promise<void> {
    const { story } = this.stage;
    const sides = { commit: ['before', 'after'], database: ['before'] } as const;
    for (const at of ['commit', 'database'] as const)
      for (let [nth, isThere] = [1, true]; isThere && nth <= 40; nth++)
        for (const side of sides[at]) {
          const { first, again } = await does();
          await this.step(async () => {
            story.plans({ at, nth, side, what: 'line' });
            await first();
            // Whatever is still to come lies behind the end of it.
            isThere = !story.at.bank.waiting;
            story.at.bank.plan(null);
            await story.keeps();
            await this.power();
            await story.keeps();
            await again();
          });
        }
  }
}

/**
 * What once went wrong, one after the other and without any dice. Each has to be caught on the bank that had the fault, before a green day of the judge
 * says anything about a later one.
 */
export const SCENES: Readonly<Record<string, Scene>> = {
  // A bank that began anew whenever it had to wait for one of its lines to the database never got to most of these cards.
  'many open a card at the same moment': async ({ story, look }) => {
    story.step++;
    // Everybody has one and may have three: the next two come, however many ask, and the one after them never does.
    for (const isRoom of [true, true, false]) {
      await Promise.all(story.people.map((who) => story.issues(who, undefined, 5_000n)));
      for (const who of story.people) {
        const took = who.cards.at(-1)?.took;
        if (isRoom && took !== true) story.wrong('6 settles', `${who.name} can’t open a card while others do`, who.name);
        if (!isRoom && took !== false) story.wrong('3 shut', `${who.name} got more than three cards, or no answer`, `${who.name} fourth`);
      }
    }
    await look.all();
  },
  'a year of rent': yearOfRent,
  'a shop takes the rest after the bank started anew': async (stage) => {
    const { story } = stage;
    const play = new Play(stage);
    const visit = await play.buys(play.ada, 2_000n);
    await play.step(() => story.keeps());
    await play.step(() => story.follows(visit, 'cleared', { cents: 1_500n, last: false }));
    await play.step(async () => (await play.power(), await story.keeps()));
    await play.step(() => story.follows(visit, 'cleared', { cents: 500n, last: true }));
  },
  'money comes back while a line breaks': async (stage) => {
    const { story } = stage;
    const play = new Play(stage);
    await play.cutAnywhere(async () => {
      const visit = await play.buys(play.ada, 300n);
      await play.step(() => story.follows(visit, 'cleared', { cents: 300n, last: true }));
      await play.step(() => story.keeps());
      return {
        first: () => story.follows(visit, 'refund', { cents: 300n }),
        again: () => story.sends(visit, visit.open ?? visit.sent.at(-1) ?? null),
      };
    });
  },
  'what was paid at a till stays paid': async (stage) => {
    const { story } = stage;
    const play = new Play(stage);
    await play.step(() => story.opensTill(play.ben, 4_000n));
    await play.step(() => story.keeps());
    await play.step(() => story.paysTill(sure(story.tills[0]), play.cardOf(play.ada)));
    await play.step(async () => (await play.power(), await story.keeps()));
  },
  'an account that its owner shut': async (stage) => {
    const { story } = stage;
    const play = new Play(stage);
    for (const freezes of [true, false]) {
      await play.step(() => story.opensTill(play.ben, 500n));
      await play.step(async () => story.shuts(play.ada, freezes));
      await play.buys(play.ada, 700n);
      await play.step(() => story.paysTill(sure(story.tills.at(-1)), play.cardOf(play.ada)));
      await play.step(() => story.issues(play.ada));
      await play.step(() => story.spends(play.ada, 300n));
      await play.step(async () => story.shuts(play.ada, freezes));
    }
  },
  'a tip that the shop sends back': async (stage) => {
    const { story } = stage;
    const play = new Play(stage);
    const visit = await play.buys(play.ada, 2_000n);
    await play.step(() => story.follows(visit, 'cleared', { cents: 2_200n, last: true }));
    await play.step(() => story.follows(visit, 'refund', { cents: 200n }));
  },
  'somebody looks before their money is back': async (stage) => {
    const { story, look } = stage;
    const play = new Play(stage);
    await play.step(() => play.power(), false);
    await play.step(() => look.early(play.ada), false);
    await play.step(() => story.keeps());
  },
  'a rent goes while a line breaks': async (stage) => {
    const { story } = stage;
    const play = new Play(stage);
    await play.cutAnywhere(async () => {
      await play.step(() => story.bills(play.ada, 100n));
      const bill = sure(play.ada.bills.at(-1));
      await play.step(() => story.keeps());
      await stage.dayComes(bill);
      const asks = () => story.tellsBill(bill, 'reserve');
      const again = () =>
        story.stays(`${bill.name} isn't paid, however often they ask`, async () => (await asks(), bill.stage === 'paid'), 4_000);
      return { first: asks, again };
    });
  },
  'transfers come back while a line breaks': async (stage) => {
    const { story } = stage;
    const play = new Play(stage);
    const { ada } = play;
    await play.step(() => story.saves(ada, 'stopped'));
    const payee = sure(ada.payees[0]);
    const isBack = () => ada.wires.every((one) => one.stage === 'stopped');
    for (let n = 1; n <= 24; n++)
      await play.step(() => story.wires(ada, payee, { minor: BigInt(100 + n), ahead: 0, isNamed: false }), n === 24);
    // Ten seconds later the other bank gives all of them back, and this one looks at each of them four times a minute.
    for (let nth = 1; nth <= 14 && !isBack(); nth++)
      await play.step(async () => {
        story.plans({
          at: 'commit',
          nth: 1 + ((nth * 5) % 7),
          side: nth % 2 === 0 ? 'before' : 'after',
          what: nth % 3 === 0 ? 'service' : 'line',
        });
        const until = Date.now() + 20_000;
        while (story.at.bank.on && story.at.bank.waiting && Date.now() < until) await new Promise((go) => setTimeout(go, 200));
        await new Promise((go) => setTimeout(go, 1_000));
        story.at.bank.plan(null);
        await play.power();
        await story.keeps();
        await story.listsWires(ada);
      });
  },
  'the first money arrives while the bank starts again': async (stage) => {
    const { story } = stage;
    const play = new Play(stage);
    const { chain, bank } = story.at;
    const waits = (ms: number) => new Promise((go) => setTimeout(go, ms));
    const arrives = (who: Somebody, cents: bigint): void => {
      who.arrivals.push({ ...chain.sends(chain.placeOf(who.id), cents), cents, took: null });
      story.say(`${dollars(cents)} are on their way to ${who.name}, for the first time`);
    };
    const [ada, ben, cleo] = [play.ada, play.ben, sure(story.people[2])];
    await play.step(async () => {
      // One has been seen for a while and isn't sure yet, one comes in the last moment, and one while nobody looks.
      arrives(ada, 1_100n);
      await waits(2_000);
      arrives(ben, 1_200n);
      await waits(300);
      bank.kill();
      story.say('(the bank loses its power)');
      arrives(cleo, 1_300n);
      await waits(5_000);
      await story.starts();
      // The bank finds it by itself, before anybody reminds it of these people.
      for (const who of [ada, ben, cleo])
        await story.stays(
          `the first money of ${who.name} isn't found`,
          async () => {
            const said = await story.at.app(who.id, 'payYourself.summary', { reads: true });
            const credits = at(said?.data, 'credits');
            return Array.isArray(credits) && credits.some((one) => who.arrivals.some(({ tx }) => at(one, 'txHash') === tx));
          },
          15_000,
        );
      await story.keeps();
    }, false);
  },
};
