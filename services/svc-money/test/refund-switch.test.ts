import { randomBytes } from 'node:crypto';
import { toAmount, toUnits, type Terms } from '@intafaced/money-contract';
import type { goesBack } from '@intafaced/money-contract/rules';
import type { Hex } from 'viem';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { Service } from './support/world.js';

/**
 * The decision "how much of this purchase can still go back" is changed under a running shop, and changed back. The service, its tables, its restart and the
 * network are the real test harness. Only `goesBack`, which `src/refunds.ts` takes from the rules, goes through a switch. Nothing else is replaced: what
 * `take` decides inside `decide` stays the shipped one throughout, and is only written down.
 */
type Rule = typeof goesBack;
const swap = vi.hoisted(() => ({
  /** Empty: the service gets an error. There is no version that steps in for another one. */
  now: null as string | null,
  rules: {} as Record<string, Rule>,
  /** Who answered, what, and whether the shipped rule ran underneath. */
  trail: [] as { asked: 'givesBack' | 'take'; by: string; said: unknown; shippedRan: boolean }[],
}));
vi.mock('@intafaced/money-contract/rules', async (original) => {
  const real = await original<typeof import('@intafaced/money-contract/rules')>();
  let ran = 0;
  const shipped: Rule = (asked, known) => {
    ran++;
    return real.goesBack(asked, known);
  };
  /** The same rule over an index: one sum of what was asked for and one of the drafts, in place of the rows. */
  const reindexed: Rule = (asked, known) => {
    const index = new Map([true, false].map((isAsked) => [isAsked, 0n]));
    for (const { isAsked, units } of known.others) index.set(isAsked, (index.get(isAsked) ?? 0n) + units);
    return shipped(asked, { ...known, others: [...index].map(([isAsked, units]) => ({ isAsked, units })) });
  };
  /** Written anew, with nothing of the shipped one: it counts down from what came. */
  const replacement: Rule = ({ wallet, nonce: _nonce, came, ...asked }, { before, came: paid, others }) => {
    if (before !== null) {
      const said = [before.to, before.units, before.diesAt, before.came.from, before.came.nonce];
      if ([asked.to, asked.units, asked.diesAt, came.from, came.nonce].some((one, i) => one !== said[i]))
        return { no: 'money.refund_unknown' };
      if (!before.isAway) return 'same';
    }
    if (paid?.to !== wallet || asked.to === wallet || asked.to !== (paid.paidBy ?? came.from)) return { no: 'money.refund_unknown' };
    let [left, drafts] = [paid.units, 0n];
    for (const one of others)
      if (one.isAsked) left -= one.units;
      else drafts += one.units;
    if (asked.units > left) return { no: 'money.refund_too_much' };
    return asked.units > left - drafts ? 'instead' : 'fresh';
  };
  /** Wrong on purpose: the smallest amount there is too much. */
  const oneUnitMore: Rule = (asked, known) =>
    shipped(asked, { ...known, came: known.came && { ...known.came, units: known.came.units + 1n } });
  /** Wrong on purpose: what was asked for and hasn't gone yet is forgotten. */
  const forgetsPending: Rule = (asked, known) => shipped(asked, { ...known, others: known.others.filter(({ isAsked }) => !isAsked) });
  swap.rules = { shipped, reindexed, replacement, oneUnitMore, forgetsPending };
  return {
    ...real,
    goesBack: ((asked, known) => {
      const [by, before] = [swap.now, ran];
      const rule = by === null ? undefined : swap.rules[by];
      if (by === null || rule === undefined) throw new Error('no version of the rule is switched on');
      const said = rule(asked, known);
      swap.trail.push({ asked: 'givesBack', by, said, shippedRan: ran > before });
      return said;
    }) satisfies Rule,
    decide: ((asked) => {
      const said = real.decide(asked);
      swap.trail.push({ asked: 'take', by: 'shipped', said: 'no' in said ? { no: said.no } : 'yes', shippedRan: true });
      return said;
    }) satisfies typeof real.decide,
  };
});

let s: Service;
beforeAll(async () => {
  s = await Service.start();
});
beforeEach(() => {
  swap.now = null;
  swap.trail.length = 0;
});
afterAll(() => s?.stop());

const switchTo = async (version: string) => {
  swap.now = version;
  // Another process on the same tables: nothing that the version before it held in memory is left.
  await s.again();
};

// Every figure below is worked out by hand from these, in dollars with all six decimals.
const PAID = '30.000003';
const PART = '12.500001';
const DRAFT = '10.25';
/** 30.000003 − 12.500001 */
const LEFT_BESIDE_PART = '17.500002';
/** 17.500002 − 10.25 */
const LAST = '7.250002';
const UNKNOWN = { ok: false, code: 'money.refund_unknown' };
const TOO_MUCH = { ok: false, code: 'money.refund_too_much' };

let made = 0;
/** A purchase that is final, a part of it that the shop asked to give back and nobody has sent yet, and a draft. All of it by the shipped rule. */
async function shopWithARefundOnItsWay() {
  const someone = () => {
    const [me, wallet] = [s.someone(), s.wallet()];
    s.give(wallet, '1000');
    return { me, wallet, asks: s.payer(me) };
  };
  const [shop, buyer] = [someone(), someone()];
  const door = s.door('get-paid');
  const terms = (amount: string, more: Pick<Terms, 'to' | 'toUser' | 'what'> & Partial<Terms>): Terms => ({
    key: `switch:${++made}`,
    amount,
    nonce: `0x${randomBytes(32).toString('hex')}`,
    validFrom: null,
    diesAt: new Date((Math.floor(Number(s.network.newest.ms) / 1000) + 7_200) * 1000).toISOString(),
    refunds: null,
    ...more,
  });
  const paid = terms(PAID, { to: shop.wallet, toUser: shop.me, what: { kind: 'purchase', title: 'Shoes', payee: 'Shop' } });
  const back = (amount: string, more: Partial<Terms> = {}) =>
    terms(amount, {
      ...{ to: buyer.wallet, toUser: buyer.me, refunds: paid.key },
      what: { kind: 'refund', title: 'Shoes', payee: null },
      ...more,
    });
  /** What the shop says before it signs, and the proof of which version answered: exactly one, and the one that is switched on. */
  const says = async ({ nonce, to, amount, diesAt }: Terms, as = shop.me) => {
    const from = swap.trail.length;
    const answer = await door.givesBack({
      ...{ userId: as, wallet: shop.wallet, nonce, to, amount, diesAt },
      came: { from: buyer.wallet, nonce: paid.nonce },
    });
    expect(swap.trail.slice(from)).toMatchObject([{ asked: 'givesBack', by: swap.now, shippedRan: swap.now !== 'replacement' }]);
    return { answer, said: swap.trail.at(-1)?.said };
  };
  const takes = (one: Terms) => door.take({ userId: shop.me, wallet: shop.wallet, takes: [one] });
  const at = (step: string) => `${swap.now}: ${step}`;
  const receipt = async () => {
    const all = await buyer.asks.receipts();
    expect(all, at('the buyer has one purchase')).toHaveLength(1);
    return all[0];
  };
  const unitMore = (amount: string) => toAmount(toUnits(amount) + 1n);
  /** One unit more than `amount` is refused in both places that decide it. A no writes nothing down. */
  const noneBeyond = async (amount: string) => {
    expect((await says(back(unitMore(amount)))).answer, at(`one unit more than ${amount} is announced`)).toEqual(TOO_MUCH);
    expect(await takes(back(unitMore(amount))), at(`one unit more than ${amount} is promised`)).toEqual(TOO_MUCH);
  };
  /** Exactly this much beside what was asked for: it takes the place of the drafts, which the same words bring back. */
  const leaves = async (amount: string, drafts: readonly Terms[]) => {
    await noneBeyond(amount);
    expect(await says(back(amount)), at(`${amount} is left`)).toEqual({ answer: { ok: true }, said: 'instead' });
    for (const [i, draft] of drafts.entries())
      expect(await says(draft), at('a draft comes back')).toEqual({ answer: { ok: true }, said: i === 0 ? 'instead' : 'fresh' });
  };
  /** What is written down as going back, and for whom. */
  const standing = async () => {
    const rows = await s.running.app.sql<{ units: string; user_id: string; wallet: string; pay_to: string; came_from: string }[]>`
      SELECT units, user_id, wallet, pay_to, came_from FROM refunds
      WHERE came_from = ${buyer.wallet} AND came_nonce = ${paid.nonce} AND over_at IS NULL ORDER BY units DESC`;
    for (const { units: _units, ...whose } of rows)
      expect(whose, at('whose it is')).toEqual({ user_id: shop.me, wallet: shop.wallet, pay_to: buyer.wallet, came_from: buyer.wallet });
    return rows.map(({ units }) => toAmount(BigInt(units)));
  };
  /** The judge of the money itself. It asks only the network what each wallet has. */
  const hasGoneBack = (amount: string) => {
    const has = [buyer.wallet, shop.wallet].map((wallet) => toAmount(s.usdc.units(wallet as Hex)));
    const [all, moved] = [toUnits('1000'), toUnits(PAID) - toUnits(amount)];
    expect(has, at(`${amount} went back, once`)).toEqual([toAmount(all - moved), toAmount(all + moved)]);
  };

  await switchTo('shipped');
  // Only what was announced as a refund gets past this, so what `take` lets go below rests on what the version before it wrote down.
  await shop.asks.day('5');
  expect((await door.take({ userId: buyer.me, wallet: buyer.wallet, takes: [paid] })).ok).toBe(true);
  await s.send(buyer.wallet, paid);
  await s.pass(200);
  const [part, draft] = [back(PART), back(DRAFT)];
  expect(await says(part)).toEqual({ answer: { ok: true }, said: 'fresh' });
  expect(await takes(part)).toMatchObject({ ok: true, promises: [{ state: 'taken' }] });
  expect(await says(draft)).toEqual({ answer: { ok: true }, said: 'fresh' });
  await leaves(LEFT_BESIDE_PART, [draft]);
  return { shop, buyer, paid, part, draft, back, says, takes, at, receipt, noneBeyond, leaves, standing, hasGoneBack };
}

/** Shipped, then `version`, then shipped again, with a restart at each change. */
async function thereAndBack(version: string) {
  const { shop, buyer, paid, part, draft, back, says, takes, at, receipt, noneBeyond, leaves, standing, hasGoneBack } =
    await shopWithARefundOnItsWay();
  const purchase = await receipt();
  expect(purchase).toMatchObject({ amount: PAID, state: 'final', refunded: '0', refundedBy: [] });
  const same = { answer: { ok: true }, said: 'same' };
  const unchanged = async () => {
    expect(await receipt(), at('the receipt is as it was')).toEqual(purchase);
    expect((await shop.asks.open()).ward.used, at('a refund counts for no limit')).toBe('0');
  };

  await switchTo(version);
  // What the version before it agreed to stands, and the same message again changes nothing.
  expect(await standing()).toEqual([PART, DRAFT]);
  for (const one of [part, draft, part]) expect(await says(one), at('the same words again')).toEqual(same);
  expect(await takes(part)).toMatchObject({ ok: true, promises: [{ state: 'taken', amount: PART, userId: shop.me, toUser: buyer.me }] });
  await leaves(LEFT_BESIDE_PART, [draft]);
  expect(await standing()).toEqual([PART, DRAFT]);
  // To somebody who didn't pay, by somebody who wasn't paid, and another amount under a number that stands.
  expect((await says(back('1', { to: s.wallet() }))).answer, at('another payer')).toEqual(UNKNOWN);
  expect((await says(back('1'), s.someone())).answer, at('another shop')).toEqual(UNKNOWN);
  expect((await says({ ...draft, amount: '10.249999' })).answer, at('other words for a draft')).toEqual(UNKNOWN);
  await unchanged();
  // It writes: the rest as a second draft, and the first one is asked for.
  const last = back(LAST);
  expect(await says(last), at('the rest fits beside both')).toEqual({ answer: { ok: true }, said: 'fresh' });
  expect(await takes(draft)).toMatchObject({ ok: true, promises: [{ state: 'taken', amount: DRAFT }] });
  await leaves(LAST, [last]);
  // The first part goes, handed in twice, and nobody here looks before the version is changed back.
  await s.send(shop.wallet, part);
  await s.send(shop.wallet, part);
  await s.network.pass(200);
  hasGoneBack(PART);

  await switchTo('shipped');
  expect(await standing()).toEqual([PART, DRAFT, LAST]);
  // The receipt is late, and what is left is right all the same.
  await unchanged();
  for (const one of [part, draft, last]) expect(await says(one), at('the same words again')).toEqual(same);
  await leaves(LAST, [last]);
  const partGone = { amount: PAID, refunded: PART, refundedBy: [{ amount: PART }] };
  for (let looks = 0; looks < 2; looks++) {
    await s.look();
    expect(await receipt(), at('the late receipt, once')).toMatchObject(partGone);
  }
  expect(await takes(part)).toMatchObject({ ok: true, promises: [{ state: 'final', fact: { amount: PART } }] });
  await leaves(LAST, [last]);
  expect(await takes(last)).toMatchObject({ ok: true, promises: [{ state: 'taken', amount: LAST }] });
  for (const one of [draft, last]) {
    await s.send(shop.wallet, one);
    await s.pass(200);
  }
  await noneBeyond('0');

  // And once more there, when all of it is over.
  for (const end of [version, 'shipped']) {
    await switchTo(end);
    await s.look();
    for (const one of [part, draft, last]) {
      expect(await says(one), at('the same words again')).toEqual(same);
      expect(await takes(one)).toMatchObject({ ok: true, promises: [{ state: 'final', userId: shop.me, toUser: buyer.me }] });
    }
    await noneBeyond('0');
    expect(await standing()).toEqual([PART, DRAFT, LAST]);
    const all = [PART, DRAFT, LAST].map((amount) => ({ amount }));
    expect(await receipt(), at('all three, each once')).toMatchObject({ nonce: paid.nonce, amount: PAID, refunded: PAID, refundedBy: all });
    expect((await shop.asks.open()).ward.used).toBe('0');
    hasGoneBack(PAID);
  }
}

// Catches: a refund that is lost, paid twice or a unit too high because the version that decides it was changed, or changed back, while a part was on its way.
it.each(['shipped', 'reindexed', 'replacement'])(
  'a refund on its way comes out the same when the shipped rule gives way to "%s" and comes back',
  async (version) => {
    await thereAndBack(version);
    // `says` has held each answer against the version that was on. This is the whole of it: nobody else ever answered.
    const answered = new Set(swap.trail.filter(({ asked }) => asked === 'givesBack').map(({ by }) => by));
    expect([...answered].sort()).toEqual([...new Set(['shipped', version])].sort());
  },
);

it('without a version the service gives no answer and writes nothing down, and no other one steps in', async () => {
  const { back, says, standing } = await shopWithARefundOnItsWay();
  const [before, answers] = [await standing(), swap.trail.length];
  swap.now = null;
  await expect(says(back('1'))).rejects.toThrow();
  expect(swap.trail).toHaveLength(answers);
  expect(await standing()).toEqual(before);
});

// The two checks above, held against a fault that was put in on purpose.
it.each(['oneUnitMore', 'forgetsPending'])('the same journey fails at the first unit too much with "%s"', async (version) => {
  await expect(thereAndBack(version)).rejects.toThrow(`${version}: one unit more than ${LEFT_BESIDE_PART} is announced`);
});

it('the judge of the money sees a purchase that was given back twice', async () => {
  const { shop, part, back, says, takes, hasGoneBack } = await shopWithARefundOnItsWay();
  await switchTo('forgetsPending');
  // Without the name of the purchase `take` has only the announcement to go by, and that one is wrong.
  const twice = back(PAID, { refunds: null });
  expect((await says(twice)).answer).toEqual({ ok: true });
  expect((await takes(twice)).ok).toBe(true);
  await s.send(shop.wallet, part);
  await s.pass(200);
  hasGoneBack(PART);
  await s.send(shop.wallet, twice);
  await s.pass(200);
  expect(() => hasGoneBack(PAID)).toThrow(`${PAID} went back, once`);
  // 12.500001 and 30.000003 for a purchase of 30.000003.
  hasGoneBack('42.500004');
});
