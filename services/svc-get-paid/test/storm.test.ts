import { randomUUID } from 'node:crypto';
import { lowerHex } from '@intafaced/feature-kit';
import * as call from '@intafaced/get-paid-contract';
import { toInstant } from '@intafaced/money-contract';
import { keccak256, toHex } from 'viem';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { storySeeds } from '../../../tooling/vitest/seeds.mjs';
import { keyHash, ownId } from '../src/ids.js';
import { toAmount, toUnits } from '../src/money.js';
import { Network } from '../src/network.js';
import { newKey, signWith } from './practice-town/people.js';
import { USD } from './support/chain.js';
import type { Money } from './support/money.js';
import { until, usd, World, type Human, type Stranger } from './support/world.js';

/**
 * Everything goes wrong at once: the service dies in the middle of sending, the network takes blocks back, the chat is away, wallets are emptied, and
 * people come, leave and come back. Whatever happens on the way, at the end the leader's list is what the chain says, to the last unit.
 *
 * RUNS sets how many, and SEED where to begin. A failure names its seed: SEED=<it> RUNS=1 repeats it. STEPS makes each of them longer.
 */
const ABOUT = [
  'services/svc-get-paid',
  'services/svc-money',
  'packages/money-contract',
  'packages/get-paid-contract',
  'packages/feature-kit',
];
/** Each of these showed something. They stay the stories they were. */
const FAILED = [605311, 525306303, 525306304, 956349296];
const SEEDS = storySeeds({
  count: Number(process.env.RUNS ?? 8),
  from: process.env.SEED,
  failed: FAILED,
  about: ABOUT,
});
const STEPS = Number(process.env.STEPS ?? 24);
const WEEK = 7n * 86_400n;
const PRICE = 19_990_001n;
const FRIEND = `0x${'5e'.repeat(20)}` as const;

/** The same number again and again gives the same storm. */
function dice(seed: number): (below: number) => number {
  let at = seed >>> 0;
  return (below) => {
    at = (at + 0x6d2b79f5) >>> 0;
    let t = Math.imul(at ^ (at >>> 15), at | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) % below;
  };
}

let w: World;
let money: Money;
let network: Network;
beforeAll(async () => {
  w = await World.create();
  money = await w.withMoney();
  network = await Network.open({ node: w.chain.url, token: USD, chainId: 84532, name: 'TEST', explorer: null, trading: [] });
});
afterAll(() => w.stop());

/** Somebody who buys a place, and may do anything with it afterwards. */
interface Buyer {
  readonly who: Human | Stranger;
  /** Who they are in the chat. */
  readonly account: string;
  id: string | null;
  out: boolean;
  door: string;
}
const buyer = (who: Human | Stranger, id: string | null = null): Buyer => ({
  who,
  account: 'browser' in who ? who.browser : newKey(),
  id,
  out: false,
  door: '',
});
const spoken = (err: unknown): string => (err instanceof Error ? err.message : String(err));
/** The service answered, and said no. Anything else is a service that died on the way. */
const refused = (err: unknown): boolean => / answered [1-5]\d\d: /.test(spoken(err));

/** Asks again until a service that lives has answered. Null: it said no. */
async function surely<T>(what: () => Promise<T>): Promise<T | null> {
  for (let tries = 0; tries < 20; tries++) {
    if (!w.lives) await w.startApart();
    try {
      return await what();
    } catch (err) {
      if (refused(err)) return null;
      if (w.lives && !/fetch failed|terminated|ECONN|other side closed/.test(spoken(err))) throw err;
    }
  }
  throw new Error('the service never came back');
}

describe('a storm', () => {
  it.each(SEEDS)(
    'seed %i: the list is the chain, nobody is charged twice, and nobody who is out',
    async (seed) => {
      const roll = dice(seed);
      // Every other storm has svc-money in it, and the one after it finds what was signed before.
      const isAsked = !FAILED.includes(seed) && seed % 2 === 0;
      w.env.GET_PAID_MONEY_URL = isAsked ? money.url : '';
      await w.killApart();
      await w.startApart();
      const told: string[] = [];
      const later = dice(~seed);
      /** One in four thinks about it before they sign, for an hour or for days. */
      const thinks = async () => {
        if (FAILED.includes(seed) || later(4) !== 0) return;
        told.push('… thinks about it first');
        await w.chain.wait(3_500n + BigInt(later(3)) * 86_400n);
      };
      const maya: Human = await w.person('maya');
      const { offer, leaderIn } = await w.club(maya, { every: 'week', amount: '19.990001' });
      const buyers: Buyer[] = [];
      for (let i = 0; i < 5; i++)
        buyers.push(
          buyer(
            i > 2 && !FAILED.includes(seed) ? await w.person(`b_${i}`, 400) : await w.stranger(i === 0 && !FAILED.includes(seed) ? 0 : 400),
          ),
        );
      /** Pays from an exchange: has signed before there is any money, and gets it whenever the storm says so. */
      const [sends] = buyers;
      const purchase = (b: Buyer) => surely(() => w.read(b.who, b.id ?? ''));
      const comes = async (b: Buyer) => {
        const seat = (await purchase(b))?.seat;
        if (seat?.door == null) return;
        b.door = seat.door;
        const { door } = seat;
        await surely(() => w.chat(b.account, door, 'open'));
        await surely(() => w.chat(b.account, door, 'join'));
        b.out = false;
      };
      const kinds: Record<string, (b: Buyer) => Promise<unknown>> = {
        buys: async (b) => {
          if (b.id !== null) return comes(b);
          // One id for one press, however often it is pressed. The answer to a yes that was heard can be lost.
          const id = randomUUID();
          await surely(() => w.buy(b.who, offer.code, { id, ...(b === sends && !FAILED.includes(seed) ? { later: true } : {}) }, thinks));
          const made = await surely(() => w.read(b.who, id));
          if (made !== null && made.payments.some((p) => p.state !== 'to_sign')) b.id = id;
        },
        comes,
        leaves: async (b) => {
          if (b.door === '') return;
          await surely(() => w.chat(b.account, b.door, 'leave'));
          b.out = true;
        },
        'a week goes by': () => w.chain.wait(WEEK),
        'some days go by': () => w.chain.wait(BigInt(roll(6)) * 86_400n + BigInt(roll(86_400))),
        'spends it all': (b) => w.chain.empty(b.who.wallet.address),
        'has money again': (b) => w.chain.mint(b.who.wallet.address, usd(40)),
        'blocks are taken back': () => w.chain.replace(1 + roll(4)),
        'blocks come': () => w.chain.mine(1 + roll(12)),
        'the service dies': () => w.killApart(),
        'it will die once it has written': async () => {
          await w.killApart();
          await w.startApart('written');
        },
        'it will die once it has sent': async () => {
          await w.killApart();
          await w.startApart('sent');
        },
        'the chat is away': () => w.stopTown(),
        'the chat is slow': () => surely(() => w.chat(leaderIn, `${w.env.GET_PAID_TELEGRAM_LINK}/x?startgroup=none`, 'slow')),
        'the chat loses answers': () => surely(() => w.chat(leaderIn, `${w.env.GET_PAID_TELEGRAM_LINK}/x?startgroup=none`, 'lost')),
        'some of it goes back': async () => {
          const it = (await surely(() => w.ok(maya, call.MORNING_READ)))?.came.find((c) => Number(c.left) > 5);
          if (it === undefined) return;
          const id = randomUUID();
          const asked = await surely(() =>
            w.ok(maya, call.BACKS_CREATE, {
              params: { id: it.id },
              body: { id, amount: `${1 + roll(5)}.00000${1 + roll(9)}`, left: it.left },
            }),
          );
          if (asked === null) return;
          const body = await w.signed(maya.wallet, asked.toSign);
          await surely(() => w.ok(maya, call.BACK_SIGN, { params: { id }, body }));
        },
      };
      /** Who has frozen everything, and the block after which nothing may leave them. */
      const since = new Map<Human, { block: bigint; way: number }>();
      const holds = async (what: string) => {
        for (const [who, { block, way }] of since)
          expect(
            await w.chain.leftSince(who.wallet.address, block, who === maya ? undefined : maya.wallet.address),
            `${what}: ${told.join(', ')}`,
          ).toBeLessThanOrEqual(way);
      };
      const freezing: typeof kinds = {
        'freezes everything': async ({ who }) => {
          const one = 'browser' in who ? maya : who;
          if (since.has(one)) return;
          w.frozen.add(one.id);
          // It sends one after the other, so at most one that it asked about just before can still be on its way.
          const way = Date.now() - (w.cleared.get(one.id) ?? 0) < 15_000 ? 1 : 0;
          since.set(one, { block: await w.chain.read.getBlockNumber({ cacheTime: 0 }), way });
        },
        'they thaw it': async () => {
          await holds('something left somebody who had frozen everything');
          since.clear();
          w.frozen.clear();
        },
        'nobody says who has': async () => void (w.silent = !w.silent),
      };
      if (!FAILED.includes(seed)) Object.assign(kinds, freezing);
      let sent = 0;
      /** The other part of the app that pays from the same wallets. */
      const beside: typeof kinds = {
        'pays a friend': async ({ who }) => {
          const human = 'browser' in who ? maya : who;
          const [units, now] = [BigInt(1 + roll(60_000_000)), (await w.chain.read.getBlock()).timestamp];
          const from = lowerHex(human.wallet.address);
          const terms = {
            from,
            to: FRIEND,
            units,
            was: [],
            validAfter: 0n,
            validBefore: now + 3_600n,
            nonce: keccak256(toHex(`${seed} ${++sent}`)),
          };
          const one = {
            key: `payment:${terms.nonce}`,
            amount: toAmount(units),
            to: FRIEND,
            toUser: null,
            nonce: terms.nonce,
            refunds: null,
          };
          const more = { validFrom: null, diesAt: toInstant(terms.validBefore), what: { kind: 'person' as const, title: '', payee: null } };
          const said = await money.people.take({ userId: human.id, wallet: from, takes: [{ ...one, ...more }] }).catch(() => null);
          if (!said?.ok) return;
          // Whoever has a yes can count on it: whatever anybody buys at the same time, this one goes.
          const signature = await signWith(human.wallet, network.payData(terms));
          await w.chain.stranger(USD, network.payCall(terms, signature)).catch((err: unknown) => {
            throw new Error(`${toAmount(units)} was promised to a friend and isn’t there: ${told.join(', ')}`, { cause: err });
          });
        },
        'svc-money is away': () => money.kill(),
        'svc-money dies and comes back': async () => {
          await money.kill();
          await money.start();
        },
      };
      if (isAsked) Object.assign(kinds, beside);
      const names = Object.keys(kinds);
      let away = false;
      for (const b of buyers) await kinds.buys?.(b).then(() => comes(b));
      for (let i = 0; i < STEPS; i++) {
        const what = names[roll(names.length)] ?? '';
        const b = buyers[roll(buyers.length)];
        if (b === undefined) continue;
        told.push(`${what} (${buyers.indexOf(b)})`);
        if (away) {
          // It is back before the next thing happens to it, or two things later.
          if (roll(2) === 0) await w.startTown().then(() => (away = false));
          else if (/comes|leaves|buys|chat/.test(what)) continue;
        }
        if (isAsked && !money.lives && roll(2) === 0) await money.start();
        await kinds[what]?.(b);
        away ||= what === 'the chat is away';
      }

      // It is over. Everything runs again, and has the time to come to rest.
      await freezing['they thaw it']?.(buyer(maya));
      w.silent = false;
      if (away) await w.startTown();
      if (!money.lives) await money.start();
      await w.killApart();
      await w.startApart();
      await surely(() => w.chat(leaderIn, `${w.env.GET_PAID_TELEGRAM_LINK}/x?startgroup=none`, 'well'));
      const story = `seed ${seed}: ${told.join(', ')}`;
      const members = async () => (await w.ok(maya, call.MEMBERS_READ, { params: { id: offer.id } })).members;
      const quiet = async (what: string) => {
        // What was signed and is never sent is only gone for good once the day it was for is over.
        await w.chain.wait(2n * 86_400n);
        await w.chain.finish();
        await until(
          what,
          async () => {
            // Time goes on as well, or it could stand still in the one day in which a payment that nobody sends any more could still go.
            await w.chain.wait(3_600n);
            const all = await members();
            return all.flatMap((m) => m.payments).filter((p) => ['sending', 'arrived', 'unclear', 'stopping'].includes(p.state));
          },
          { good: (open) => open.length === 0, everyMs: 200, seconds: 90, told: () => story },
        );
      };
      await quiet('the storm to calm down');
      // Those of before may all be out by now, if the network took back what they paid and the service was dead for as long as their first payment held.
      // But whoever comes now is let in and charged as if nothing had been: a service that sends nothing any more would look just as calm.
      const late: Buyer = buyer(await w.stranger(400));
      buyers.push(late);
      const slow: Buyer = buyer(await w.stranger(400), randomUUID());
      buyers.push(slow);
      // Somebody reads what to sign, and signs it when it is certain that the first of it never came. That buys nothing, and least of all a place for free.
      const signed = await surely(() =>
        w.buy(slow.who, offer.code, { id: slow.id ?? '' }, async () => {
          await w.chain.wait(2n * 86_400n);
          await w.chain.finish();
          await until('the first payment to be over', () => purchase(slow), {
            good: (p) => p?.payments[0]?.state === 'missed',
            told: () => story,
          });
        }),
      );
      const bought = await purchase(slow);
      expect([signed, bought?.state, bought?.paidUntil], `${story}\nsigned too late`).toEqual([null, 'over', null]);
      const newcomer = async () => {
        await w.chain.mine(1);
        // Right after a start the service may still ask them to wait. They press again.
        if (late.id === null) await kinds.buys?.(late);
        const now = late.id === null ? null : await purchase(late);
        // Two days have just gone by in one block. Whoever bought before the service had seen it was too late at once, and buys again.
        if (now?.state === 'over') late.id = null;
        if (now?.seat?.door != null && now.seat.state !== 'in') await comes(late);
        const page = await w.ok(null, call.PAGE_READ, { params: { code: offer.code } });
        return {
          has: await w.balance(late.who),
          shut: page.shut,
          state: now?.state,
          seat: now?.seat?.state,
          pay: now?.payments[0]?.state,
          why: now?.payments[0]?.why,
        };
      };
      await until('somebody new to be in, and charged', newcomer, {
        good: ({ has }) => has === usd(400) - PRICE,
        everyMs: 200,
        seconds: 60,
        told: () => story,
      });
      for (const b of buyers) if (b.id !== null && b.door !== '') await w.chat(b.account, b.door, 'leave');
      await until('all to be out', members, {
        good: (all) => all.every((m) => m.seat !== 'in'),
        told: () => story,
      });
      const before = await w.balance(maya);
      for (const b of buyers) await w.chain.mint(b.who.wallet.address, usd(400));
      await w.chain.wait(WEEK);
      await quiet('the week after it to pass');
      // What was given back on the way may still have gone, but nothing came from anybody who is out.
      expect((await w.balance(maya)) <= before, story).toBe(true);

      let [came, went] = [0n, 0n];
      const list = await members();
      /** The leader knows them by another number than they do. */
      const seenAs = (b: Buyer) =>
        list.find((m) => b.id !== null && m.id === ownId('browser' in b.who ? keyHash(b.who.browser) : `user:${b.who.id}`, b.id));
      const said = (b: Buyer) => {
        const pays = seenAs(b)?.payments.map((p) => `${p.n} ${p.state} ${p.back}`);
        return `${story}\nbuyer ${buyers.indexOf(b)}: ${pays?.join(', ') ?? 'bought nothing'}`;
      };
      for (const b of buyers) {
        const [paid, back] = await Promise.all([
          w.chain.transfers(b.who.wallet.address, maya.wallet.address),
          w.chain.transfers(maya.wallet.address, b.who.wallet.address),
        ]);
        const mine = seenAs(b)?.payments ?? [];
        const arrived = mine.filter((p) => p.state === 'paid');
        expect(paid, `${said(b)}\nwhat came from them`).toEqual(arrived.map(() => PRICE));
        const total = (all: readonly bigint[]) => all.reduce((a, c) => a + c, 0n);
        expect(total(mine.map((p) => toUnits(p.back))), `${said(b)}\nwhat went back to them`).toBe(total(back));
        for (const v of paid) came += v;
        for (const v of back) went += v;
      }
      for (const v of await w.chain.transfers(maya.wallet.address, FRIEND)) went += v;
      expect(await w.balance(maya), story).toBe(came - went);
      expect(came > 0n, story).toBe(true);
    },
    900_000,
  );
});
