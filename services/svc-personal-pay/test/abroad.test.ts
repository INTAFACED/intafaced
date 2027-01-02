import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/personal-pay-contract';
import { hundredths } from '@intafaced/rail-kit';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Order } from '../src/abroad/partner.js';
import { practiceRates } from '../src/abroad/practice-partner.js';
import { samples } from '../src/abroad/practice-shops.js';
import { Rates } from '../src/abroad/rates.js';
import { TOKEN_ABI } from '../src/network.js';
import { USD } from './support/chain.js';
import { until, usd, World, type Human } from './support/world.js';

/** Somebody pays a shop in another country, with the real svc-money and the real contract. Only the partner and their shops are made up. */
let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.withMoney();
  await w.start();
  await until('our contract to be there', () => w.app.spends, { good: (is) => is });
});
afterAll(() => w?.stop());

const codeOf = (name: string): string => samples().find((one) => one.name === name)?.code ?? '';
const partner = () => w.running?.abroad?.partner.address ?? '0x';
const has = (address: `0x${string}`) =>
  w.chain.read.readContract({ address: USD, abi: TOKEN_ABI, functionName: 'balanceOf', args: [address] });
/** Everything a person does up to their yes. */
async function looks(who: Human, code: string, more: { amount?: string; tip?: string } = {}) {
  const price = await w.ok(who, call.ABROAD_PRICE, { body: { code, ...more } });
  return { id: randomUUID(), code, ...more, dollars: price.amount, rateAt: price.rateAt };
}
async function signs(who: Human, body: Awaited<ReturnType<typeof looks>>) {
  const { id } = await w.ok(who, call.ABROAD_PAY, { body });
  const { toSign } = await w.ok(who, call.SPEND_WORDS, { at: { id } });
  const signature = (await w.sign(who, toSign)).signatures[0]?.signature ?? '';
  await w.ok(who, call.SPEND_SIGN, { at: { id }, body: { signature } });
  return id;
}
const is = (who: Human, id: string, state: call.Spend['state']) =>
  until(`it to be ${state}`, () => w.ok(who, call.SPEND_READ, { at: { id } }), { good: (now) => now.state === state });

it('a bill in each of the five countries is paid to the cent that was shown, and the partner gets their part of it', async () => {
  const ada = await w.person('ada', { dollars: 100 });
  const before = await has(partner());
  let [left, theirs] = [usd(100), before];
  for (const [name, total, dollars] of [
    ['Kopitiam One', 'SGD 6.40', '5.05'],
    // 420 and 10%.
    ['Krua Nueng', 'THB 462.00', '14.95'],
    ['Kedai Satu', 'MYR 24.90', '6.26'],
    ['Padaria Um', 'BRL 32.50', '6.13'],
    ['Dosa Ek', 'INR 450.00', '5.1'],
  ] as const) {
    const code = codeOf(name);
    const { shop } = await w.ok(ada, call.ABROAD_SHOP, { body: { code } });
    expect(shop).toMatchObject({ name, once: true, paid: null, taken: false });
    const price = await w.ok(ada, call.ABROAD_PRICE, { body: { code } });
    expect([name, price.amount]).toEqual([name, dollars]);
    const id = await signs(ada, await looks(ada, code));
    expect(await is(ada, id, 'paid')).toMatchObject({ amount: dollars, payee: name, title: total });
    const units = (text: string) => BigInt(Math.round(Number(text) * 1e6));
    left -= units(price.amount);
    theirs += units(price.amount) - units(price.ours);
    expect([name, await w.balance(ada), await has(partner())]).toEqual([name, left, theirs]);
    // At most 2% above the bare rate, all in.
    expect(units(price.ours) * 102n <= units(price.amount) * 2n + 200n).toBe(true);
    // Scanned again it shows that payment and offers no second one.
    expect((await w.ok(ada, call.ABROAD_SHOP, { body: { code } })).shop).toMatchObject({ paid: id, taken: true });
    const again = { ...(await looks(ada, code)), id: randomUUID() };
    expect(await w.no(ada, call.ABROAD_PAY, { body: again })).toBe('409 personal_pay.bill_paid');
  }
});

it('a sticker takes a typed amount, a tip goes only where the shop asks for one, and a named price is paid exactly', async () => {
  const ben = await w.person('ben', { dollars: 50 });
  const [sticker, tips, plain] = [codeOf('Chai Do'), codeOf('Kedai Satu'), codeOf('Padaria Um')];
  expect(await w.no(ben, call.ABROAD_PRICE, { body: { code: sticker } })).toBe('400 personal_pay.amount_wrong');
  // Ten rupees cost less than a cent more with our part, so they are paid to the millionth.
  for (const _ of [1, 2]) await is(ben, await signs(ben, await looks(ben, sticker, { amount: '10' })), 'paid');
  expect(await w.balance(ben)).toBe(usd(50) - 2n * 113_402n);
  expect(await w.ok(ben, call.ABROAD_PRICE, { body: { code: tips, tip: '5' } })).toMatchObject({
    bill: '24.90',
    tip: '5.00',
    total: '29.90',
  });
  expect(await w.no(ben, call.ABROAD_PRICE, { body: { code: plain, tip: '5' } })).toBe('400 personal_pay.amount_wrong');
  expect(await w.no(ben, call.ABROAD_PRICE, { body: { code: plain, amount: '1' } })).toBe('400 personal_pay.amount_wrong');
});

// Catches: a shop that is paid twice because nobody heard that it was paid, and dollars that stay away from their owner.
it('a lost answer is asked for again and the shop is paid once; one that can’t be paid gives the dollars back', async () => {
  const cid = await w.person('cid', { dollars: 50 });
  await is(cid, await signs(cid, await looks(cid, codeOf('Ran Song'))), 'paid');
  const after = await w.balance(cid);
  const id = await signs(cid, await looks(cid, codeOf('Stall Three')));
  await is(cid, id, 'returned');
  expect(await w.balance(cid)).toBe(after);
  await w.rounds(3);
  expect(await w.app.sql`SELECT count(*)::int AS n FROM practice_partner WHERE made AND code LIKE '%Ran Song%'`).toEqual([{ n: 1 }]);
});

// Catches: payments that nobody answers for, in front of everybody else's.
it('twenty payments without an answer, and a partner who hangs, keep nobody else waiting', async () => {
  const hal = await w.person('hal', { dollars: 20 });
  const shops = w.running?.abroad?.partner;
  if (!shops) throw new Error('nobody pays shops abroad');
  const pay = shops.pay.bind(shops);
  const mute = codeOf('Chai Do');
  const asked = new Set<string>();
  // Of these no answer comes at all, not even a no.
  shops.pay = (order) => (order.agreed.includes(mute) ? (asked.add(order.id), new Promise(() => undefined)) : pay(order));
  try {
    for (let i = 0; i < 21; i++) await signs(hal, await looks(hal, mute, { amount: '10' }));
    await until('all of them to wait', () => w.app.sql`SELECT 1 FROM spends WHERE owner = ${hal.id} AND seen = 'held'`, {
      good: (rows) => rows.length === 21,
    });
    const ivy = await w.person('ivy', { dollars: 20 });
    await is(ivy, await signs(ivy, await looks(ivy, codeOf('Chai Do'), { amount: '20' })), 'held');
    // Somebody who pays another shop, behind all of them.
    const jon = await w.person('jon', { dollars: 20 });
    await is(jon, await signs(jon, await looks(jon, codeOf('Padaria Um'))), 'paid');
    await until('everybody to have had a turn', async () => asked.size, { good: (n) => n === 22 });
  } finally {
    shops.pay = pay;
  }
  // Once the partner answers again, each is paid, and once.
  await until('all of them to be paid', () => w.app.sql`SELECT 1 FROM spends WHERE owner = ${hal.id} AND seen = 'paid'`, {
    good: (rows) => rows.length === 21,
  });
  expect(await w.balance(hal)).toBe(usd(20) - 21n * 113_402n);
}, 120_000);

// Catches: one bill paid by two people, and money that the second one never sees again.
it('two people with one bill: one pays it, the other has their dollars back', async () => {
  const [dan, eve] = [await w.person('dan', { dollars: 20 }), await w.person('eve', { dollars: 20 })];
  const code = codeOf('Kopitiam One');
  const [one, two] = [await looks(dan, code), await looks(eve, code)];
  const ids = await Promise.all([signs(dan, one), signs(eve, two)]);
  const ends = await Promise.all(
    [dan, eve].map((who, i) =>
      until('it to be over', () => w.ok(who, call.SPEND_READ, { at: { id: ids[i] ?? '' } }), {
        good: ({ state }) => state === 'paid' || state === 'returned',
      }),
    ),
  );
  expect(ends.map((s) => s.state).sort()).toEqual(['paid', 'returned']);
  expect((await w.balance(dan)) + (await w.balance(eve))).toBe(usd(40) - 5_050_000n);
  // Nobody sees what the other one did.
  expect(await w.no(eve, call.SPEND_READ, { at: { id: ids[0] ?? '' } })).toBe('404 personal_pay.not_found');
  expect(await w.no(eve, call.ABROAD_PAY, { body: one })).toBe('409 personal_pay.id_used');
});

it('nobody else’s code is paid, and no price but the one they saw', async () => {
  const fay = await w.person('fay', { dollars: 20 });
  const code = codeOf('Dosa Ek');
  for (const other of [
    code.replace('am=450.00', 'am=45.00'),
    code.replace('dosa@', 'else@'),
    `${code}&mode=01`,
    'upi://pay?pa=store@bank&am=5&tr=T1',
  ])
    expect((await w.ok(fay, call.ABROAD_SHOP, { body: { code: other } })).shop).toBeNull();
  const seen = await looks(fay, code);
  expect(await w.no(fay, call.ABROAD_PAY, { body: { ...seen, dollars: '5.09' } })).toBe('409 personal_pay.price_over');
  expect(await w.no(fay, call.ABROAD_PAY, { body: { ...seen, rateAt: seen.rateAt - 1 } })).toBe('409 personal_pay.price_over');
  expect(await w.no(fay, call.ABROAD_PAY, { body: { ...seen, code: 'upi://pay?pa=store@bank&am=5&tr=T1' } })).toBe(
    '404 personal_pay.shop_unknown',
  );
  // Pressed twice, it is one payment.
  await Promise.all([1, 2].map(() => w.ok(fay, call.ABROAD_PAY, { body: seen })));
  expect(await w.app.sql`SELECT count(*)::int AS n FROM spends WHERE owner = ${fay.id}`).toEqual([{ n: 1 }]);
});

it('a rate that jumped stays closed, also after a restart and when the old one comes back', async () => {
  const start = Date.now();
  const at = (share: bigint, later: number) => {
    const now = () => start + later;
    const sources = practiceRates(now).map((s) => ({
      ...s,
      read: async (currency: Parameters<typeof s.read>[0]) => {
        const said = await s.read(currency);
        return said && { ...said, perDollar: (said.perDollar * share) / 1000n };
      },
    }));
    return new Rates(w.app, sources, now);
  };
  const first = await at(1000n, 10_000).take('BRL');
  expect(hundredths('1')).toBe(100n);
  expect((await at(1019n, 20_000).take('BRL')).perDollar > first.perDollar).toBe(true);
  await expect(at(1100n, 30_000).take('BRL')).rejects.toThrow('can’t be read for certain');
  await expect(at(1019n, 40_000).take('BRL')).rejects.toThrow('can’t be read for certain');
  expect(await at(1019n, 40_000).shown('BRL', first.at)).toBeNull();
  expect((await at(1000n, 40_000).take('SGD')).perDollar > 0n).toBe(true);
});

// Catches: a partner that has paid a shop and gets nothing for it, because the network stood still before its word got there.
it('a partner’s word counts for a day, also when the network stood still for hours', async () => {
  const mia = await w.person('mia', { dollars: 20 });
  const shops = w.running?.abroad?.partner;
  if (!shops) throw new Error('nobody pays shops abroad');
  const pay = shops.pay.bind(shops);
  shops.pay = async (order) => {
    const word = await pay(order);
    await w.chain.wait(3n * 3_600n);
    return word;
  };
  try {
    const id = await signs(mia, await looks(mia, codeOf('Chai Do'), { amount: '10' }));
    await is(mia, id, 'paid');
    expect(await w.balance(mia)).toBe(usd(20) - 113_402n);
  } finally {
    shops.pay = pay;
  }
});

// Catches: dollars that wait a whole day for a partner that never began, and a payment that was made and is called off afterwards.
it('a partner that didn’t begin in time says so, and the dollars are back at once', async () => {
  const noa = await w.person('noa', { dollars: 20 });
  const shops = w.running?.abroad?.partner;
  if (!shops) throw new Error('nobody pays shops abroad');
  const [pay, end] = [shops.pay.bind(shops), shops.end.bind(shops)];
  const orders: Order[] = [];
  shops.pay = (order) => (orders.push(order), Promise.reject(new Error('not now')));
  try {
    const id = await signs(noa, await looks(noa, codeOf('Chai Do'), { amount: '10' }));
    await until('the partner to be asked', () => orders.length, { good: (times) => times > 0 });
    // As if it had been theirs to begin yesterday. The network's clock is some hours ahead of ours here.
    await w.app.sql`UPDATE spends SET open_for = open_for + 86400 WHERE id = ${id}`;
    await is(noa, id, 'returned');
    expect(await w.balance(noa)).toBe(usd(20));
    // Whatever it is asked from now on, it stays at that.
    const [order] = orders;
    if (!order) throw new Error('it was never asked');
    expect((await pay(order)).made).toBe(false);

    shops.pay = pay;
    const made: Order[] = [];
    shops.pay = (one) => (made.push(one), pay(one));
    await is(noa, await signs(noa, await looks(noa, codeOf('Chai Do'), { amount: '10' })), 'paid');
    if (!made[0]) throw new Error('it was never asked');
    expect((await end(made[0])).made).toBe(true);
  } finally {
    shops.pay = pay;
  }
});

// Catches: a shop that is paid after its payer stopped everything.
it('a freeze after the signature asks no partner, and the dollars go back once', async () => {
  const lea = await w.person('lea', { dollars: 20 });
  const shops = w.running?.abroad?.partner;
  if (!shops) throw new Error('nobody pays shops abroad');
  const pay = shops.pay.bind(shops);
  const asked: string[] = [];
  const buys = async () => signs(lea, await looks(lea, codeOf('Chai Do'), { amount: '10' }));
  const turns = async (id: string) => {
    await w.app.sql`UPDATE abroad_payments SET asked_at = NULL WHERE id = ${id}`;
    await w.rounds(4);
  };
  shops.pay = () => Promise.reject(new Error('not now'));
  try {
    const id = await buys();
    await is(lea, id, 'held');
    w.frozen.add(lea.id);
    await w.rounds(2);
    shops.pay = (order) => (asked.push(order.id), pay(order));
    await turns(id);
    // It never goes any more, so the partner signs that it didn't pay, and nobody waits a day for their own dollars.
    await is(lea, id, 'returned');
    // What was signed before it ended needs a new yes, here as everywhere.
    w.frozen.delete(lea.id);
    w.thawed.set(lea.id, new Date());
    await turns(id);
    expect([asked, await w.balance(lea)]).toEqual([[], usd(20)]);
    // The control: with a new yes the same shop is paid, once.
    const next = await buys();
    await is(lea, next, 'paid');
    expect([asked, await w.balance(lea)]).toEqual([[next], usd(20) - 113_402n]);
  } finally {
    shops.pay = pay;
    w.frozen.delete(lea.id);
    w.thawed.delete(lea.id);
  }
});

// Catches: the partner has done it, its answer got lost, and a freeze then lets the dollars go back.
it.each(['frozen now', 'frozen and open again', 'nobody can say', 'stopped for everybody', 'past the time for asking'] as const)(
  'what the partner did before its answer got lost stays paid, once: %s',
  async (then) => {
    const may = await w.person('may', { dollars: 30 });
    const shops = w.running?.abroad?.partner ?? expect.fail('nobody pays shops abroad');
    const [tell, found] = [shops.pay.bind(shops), shops.found.bind(shops)];
    const told: string[] = [];
    let isSilent = true;
    shops.pay = async (order) => {
      told.push(order.id);
      await tell(order);
      throw new Error('the answer got lost');
    };
    shops.found = (order) => (isSilent ? Promise.reject(new Error('not now')) : found(order));
    const turns = async (id: string) => {
      await w.app.sql`UPDATE abroad_payments SET asked_at = NULL WHERE id = ${id}`;
      await w.rounds(4);
    };
    try {
      const id = await signs(may, await looks(may, codeOf('Chai Do'), { amount: '10' }));
      await until('the partner to have done it', async () => told.length, { good: (n) => n === 1 });
      if (then === 'nobody can say') w.freezeSilent = true;
      else if (then === 'stopped for everybody') w.halted = true;
      else if (then !== 'past the time for asking') w.frozen.add(may.id);
      if (then === 'frozen and open again') {
        w.frozen.delete(may.id);
        w.thawed.set(may.id, new Date());
      }
      // While they don't answer it is open, and nobody says that it is paid or back.
      await turns(id);
      if (then === 'past the time for asking') await w.app.sql`UPDATE spends SET open_for = open_for * 3 WHERE id = ${id}`;
      await turns(id);
      expect([(await w.ok(may, call.SPEND_READ, { at: { id } })).state, told]).toEqual(['held', [id]]);
      isSilent = false;
      await turns(id);
      await is(may, id, 'paid');
      await w.wait(1_801n);
      await w.rounds(3);
      expect([(await w.ok(may, call.SPEND_READ, { at: { id } })).state, told, await w.balance(may)]).toEqual([
        'paid',
        [id],
        usd(30) - 113_402n,
      ]);
    } finally {
      Object.assign(shops, { pay: tell, found });
      w.frozen.delete(may.id);
      w.freezeSilent = false;
      w.halted = false;
      w.thawed.delete(may.id);
    }
  },
);
