import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/personal-pay-contract';
import type { Terms } from '@intafaced/money-contract';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Money } from './support/money.js';
import { until, usd, World, type Human } from './support/world.js';

/** Payments that were made while people-pay was alone, and what becomes of them once it promises its payments at svc-money. */
let w: World;
let money: Money;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterAll(() => w?.stop());

let made = 0;
const purchase = (human: Human, amount: string): { userId: string; wallet: string; takes: Terms[] } => {
  const n = String(++made).padStart(64, '0');
  const diesAt = new Date((Number(w.app.head?.time ?? 0n) + 3_600) * 1000).toISOString();
  const what = { kind: 'purchase' as const, title: 'A book', payee: 'shop' };
  const one = {
    key: `order:${made}`,
    amount,
    to: `0x${'5e'.repeat(20)}`,
    toUser: null,
    nonce: `0x${n}`,
    validFrom: null,
    diesAt,
    what,
    refunds: null,
  };
  return { ...walletOf(human), takes: [one] };
};
const walletOf = (human: Human) => ({ userId: human.id, wallet: human.wallet.address.toLowerCase() });
interface Open {
  readonly key: string;
  readonly units: string;
  readonly userId: string;
  readonly wallet: string;
}
const asIts = ({ key, userId, wallet }: Open) => ({ key, userId, wallet });
const open = () => w.app.sql<Open[]>`
  SELECT 'payment:' || id || ':0' AS key, units::text, from_user AS "userId", from_wallet AS wallet FROM payments WHERE signature IS NOT NULL AND outcome IS NULL
  UNION ALL SELECT 'link:' || id || ':0', units::text, owner, from_wallet FROM links WHERE signature IS NOT NULL AND outcome IS NULL ORDER BY key`;

it.skipIf(process.env.BESIDE_MONEY === '1')(
  'every payment that was on its way comes across, arrives once, and no dollar is promised twice',
  async () => {
    const [ada, ben, cat] = [await w.person('ada', { dollars: 100 }), await w.person('ben', { dollars: 40 }), await w.person('cat')];

    // One that is over for good, one that has arrived and isn't final, and a link that waits for whoever has it.
    const over = await w.send(ada, { to: 'ben', amount: '1' });
    await w.until('it to arrive', () => w.payment(ada, over), 'arrived');
    await w.chain.finish();
    await w.until('it to be paid', () => w.payment(ada, over), 'paid');
    const key = privateKeyToAccount(generatePrivateKey());
    const link = await w.ok(ada, call.LINKS_CREATE, {
      body: { id: randomUUID(), claimKey: key.address, amount: '7', note: 'For you now', openForDays: 7 },
    });
    await w.ok(ada, call.LINK_SIGN, { at: { code: link.link.code }, body: await w.sign(ada, link.toSign) });
    await w.until('the link to be open', () => w.link(ada, link.link.code), 'open');
    const arrived = await w.send(ada, { to: 'ben', amount: '2.5' });
    await w.until('it to arrive', () => w.payment(ada, arrived), 'arrived');
    // And with the network standing still: one on its way, three months of rent, a second link, one that is being stopped, and one that nobody has signed.
    await w.chain.automine(false);
    const going = await w.send(ada, { to: 'ben', amount: '10', note: 'Dinner' });
    const stopping = await w.send(ada, { to: 'cat', amount: '3' });
    const { toSign: stop } = await w.ok(ada, call.PAYMENT_STOP_WORDS, { at: { id: stopping } });
    await w.ok(ada, call.PAYMENT_STOP, { at: { id: stopping }, body: await w.sign(ada, stop) });
    const rent = randomUUID();
    const months = await w.ok(ada, call.REPEATS_CREATE, {
      body: { id: rent, to: 'ben', amount: '20', note: 'Rent', every: 'month', times: 3 },
    });
    await w.ok(ada, call.REPEAT_SIGN, { at: { id: rent }, body: await w.sign(ada, months.toSign) });
    const back = await w.send(ben, { to: 'cat', amount: '15' });
    const unsigned = randomUUID();
    await w.ok(ada, call.SENDS_CREATE, { body: { id: unsigned, to: 'cat', amount: '4', note: '' } });
    const before = await open();
    const free = async (who: Human) => (await w.ok(who, call.OVERVIEW_READ)).free;
    const was = [await free(ada), await free(ben)];

    // It ends and begins again beside svc-money. Nobody presses anything.
    money = await w.withMoney();
    await w.running?.close();
    // Until people-pay has told what it promised, no other part of the app gets a dollar.
    await expect(money.shop.take(purchase(ada, '1'))).rejects.toThrow('money.unseen');
    await w.start();
    await until('everything to be told', async () => (await money.shop.purse(walletOf(ada))).free, {
      good: (known) => known !== null,
    });

    // Each of them, once, to the same person, for the same amount, with the same words.
    const told = () => Promise.all(before.map(async (row) => ({ row, now: await money.people.read(asIts(row)) })));
    // svc-money looks at the network by itself, in rounds: the two that had arrived before are arrived there too after its next one.
    const after = await until('both that arrived to have arrived there', told, {
      good: (all) => all.filter(({ now }) => now?.state === 'arrived').length === 2,
    });
    expect(after.filter(({ now }) => now === null)).toEqual([]);
    expect(before).toHaveLength(8);
    for (const { row, now } of after) expect(usd(Number(now?.amount))).toBe(BigInt(row.units));
    const named = new Map(after.map(({ now }) => [`${now?.amount} ${now?.what.title}`, now]));
    expect(named.get('10 Dinner')).toMatchObject({
      toUser: ben.id,
      userId: ada.id,
      to: ben.wallet.address.toLowerCase(),
      what: { payee: 'ben' },
      state: 'taken',
    });
    expect(named.get('7 For you now')).toMatchObject({ toUser: null, what: { kind: 'link', payee: null }, state: 'arrived' });
    expect(after.map(({ now }) => now?.state).sort()).toEqual(['arrived', 'arrived', 'later', 'later', 'taken', 'taken', 'taken', 'taken']);
    // The one that nobody signed is nobody's promise.
    expect(await w.app.sql`SELECT 1 FROM payments WHERE given = ${unsigned} AND promised_at IS NOT NULL`).toHaveLength(0);

    // Both count the same: 100 less 1, 7, 2.5 that went, less 10, 3 and 20 that can still go. The later months are listed, not subtracted.
    await until('both to say the same', async () => [await free(ada), await free(ben)], {
      good: (now) => JSON.stringify(now) === JSON.stringify(was),
    });
    expect(was).toEqual(['56.5', '28.5']);
    const purse = await money.shop.purse(walletOf(ada));
    expect([purse.has, purse.promised, purse.free, purse.later.map((one) => one.amount)]).toEqual(['89.5', '33', '56.5', ['20', '20']]);
    expect(await money.shop.take(purchase(ada, '56.500001'))).toEqual({ ok: false, code: 'money.not_enough' });
    expect(await money.shop.take(purchase(ada, '56'))).toMatchObject({ ok: true });
    expect(await w.no(ada, call.SENDS_CREATE, { body: { id: randomUUID(), to: 'cat', amount: '1', note: '' } })).toBe(
      '409 personal_pay.not_enough',
    );

    // Beginning once more tells the same, and changes nothing.
    await w.running?.close();
    await w.start();
    await w.rounds(4);
    expect((await money.shop.purse(walletOf(ada))).free).toBe('0.5');

    // The network goes on, and every payment arrives as it was made: once.
    await w.chain.automine(true);
    await w.chain.mine(1);
    await w.until('it to arrive', () => w.payment(ada, going), 'arrived');
    await w.until('it to arrive', () => w.payment(ben, back), 'arrived');
    await until('the rent to arrive', async () => (await w.repeat(ada, rent)).payments[0]?.payment.state, {
      good: (state) => state === 'arrived',
    });
    await w.chain.finish();
    await w.until('it to be stopped', () => w.payment(ada, stopping), 'stopped');
    await w.until('it to be paid', () => w.payment(ada, going), 'paid');
    await w.rounds();
    const moved = async (from: Human, to: Human) =>
      (await w.chain.transfers(from.wallet.address, to.wallet.address)).sort((a, b) => Number(a - b));
    expect(await moved(ada, ben)).toEqual([usd(1), usd(2.5), usd(10), usd(20)]);
    expect(await moved(ada, cat)).toEqual([]);
    expect(await moved(ben, cat)).toEqual([usd(15)]);
    await until(
      'svc-money to know that it is over',
      async () => {
        const row = before.find(({ units }) => units === String(usd(3)));
        return row && (await money.people.read(asIts(row)))?.why;
      },
      {
        good: (why) => why === 'stopped',
      },
    );
    // The shop's 56 is still promised: 89.5 less 10 and 20 is 59.5.
    expect((await money.shop.purse(walletOf(ada))).free).toBe('3.5');
  },
);
