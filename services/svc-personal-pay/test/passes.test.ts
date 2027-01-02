import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/personal-pay-contract';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Order } from '../src/abroad/partner.js';
import { Box } from '../src/passes/box.js';
import { ShopPasses } from '../src/passes/index.js';
import { TOKEN_ABI } from '../src/network.js';
import { USD } from './support/chain.js';
import { until, usd, World, type Human } from './support/world.js';

const A_DAY = 86_401n;
/** Somebody pays a shop that takes nothing of ours, with the real svc-money and the real contract. Only the supplier and its shops are made up. */
let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.withMoney();
  await w.start();
  await until('our contract to be there', () => w.app.spends, { good: (is) => is });
});
afterAll(() => w?.stop());

const passes = () => {
  const ours = w.running?.passes;
  if (!ours) throw new Error('nobody supplies passes');
  return ours;
};
const theirs = () =>
  w.chain.read.readContract({ address: USD, abi: TOKEN_ABI, functionName: 'balanceOf', args: [passes().supplier.address] });
interface Chosen {
  readonly id: string;
  readonly shop: string;
  readonly price: string;
  readonly face: string;
}
const chosen = (shop: string, price: string, face = price): Chosen => ({ id: randomUUID(), shop, price, face });
/** Everything a person does, with their yes. */
async function buys(who: Human, body: Chosen): Promise<string> {
  const { id } = await w.ok(who, call.PASS_BUY, { body });
  const { toSign } = await w.ok(who, call.SPEND_WORDS, { at: { id } });
  const signature = (await w.sign(who, toSign)).signatures[0]?.signature ?? '';
  await w.ok(who, call.SPEND_SIGN, { at: { id }, body: { signature } });
  return id;
}
const is = (who: Human, id: string, state: call.Spend['state']) =>
  until(`it to be ${state}`, () => w.ok(who, call.SPEND_READ, { at: { id } }), { good: (now) => now.state === state });
const listed = async (who: Human, id: string) => (await w.ok(who, call.PASSES_LIST)).passes.find((one) => one.id === id);
const codeOf = async (who: Human, id: string) => (await w.ok(who, call.PASS_CODE, { at: { id } })).code;

it('a pass costs exactly what it is worth, its buyer reads its code, and what is left on it is right to the cent', async () => {
  const ada = await w.person('ada', { dollars: 100 });
  const before = await theirs();
  const exact = await buys(ada, chosen('station-books', '23.47'));
  expect(await is(ada, exact, 'paid')).toMatchObject({ way: 'pass', amount: '23.47', payee: 'Station Books', title: 'Shop pass $23.47' });
  expect([await w.balance(ada), (await theirs()) - before]).toEqual([usd(76.53), usd(23.47)]);
  const code = await codeOf(ada, exact);
  expect(code).toMatch(/^SIM\d{16}$/);
  expect(await codeOf(ada, exact)).toBe(code);

  // Grocer One sells no $23.47. The next more leaves $1.53 on it.
  const more = await buys(ada, chosen('grocer-one', '23.47', '25'));
  await is(ada, more, 'paid');
  expect(await w.balance(ada)).toBe(usd(51.53));
  expect(await listed(ada, more)).toMatchObject({ price: '23.47', face: '25', used: '0', left: '25' });
  const press = { at: { id: more }, body: { was: '0', used: '23.47' } };
  expect(await w.ok(ada, call.PASS_USED, press)).toMatchObject({ used: '23.47', left: '1.53' });
  // The same press again counts once, and an older look at it overwrites nothing.
  expect(await w.ok(ada, call.PASS_USED, press)).toMatchObject({ left: '1.53' });
  expect(await w.no(ada, call.PASS_USED, { at: { id: more }, body: { was: '0', used: '5' } })).toBe('409 personal_pay.pass_changed');
  expect(await w.no(ada, call.PASS_USED, { at: { id: more }, body: { was: '23.47', used: '25.01' } })).toBe(
    '400 personal_pay.amount_wrong',
  );
  expect(await listed(ada, more)).toMatchObject({ used: '23.47', left: '1.53' });
  // It moves no money.
  expect(await w.balance(ada)).toBe(usd(51.53));
});

// Catches: somebody else who reads a code that is as good as cash, or changes what is left on it.
it('a code is for its buyer alone, and the database holds it closed', async () => {
  const [ben, eve] = [await w.person('ben', { dollars: 50 }), await w.person('eve', { dollars: 50 })];
  const body = chosen('coffee-two', '7');
  const id = await buys(ben, body);
  await is(ben, id, 'paid');
  const code = await codeOf(ben, id);
  for (const record of [call.PASS_CODE, call.SPEND_READ])
    expect(await w.no(eve, record, { at: { id } })).toBe('404 personal_pay.not_found');
  expect(await w.no(eve, call.PASS_USED, { at: { id }, body: { was: '0', used: '7' } })).toBe('404 personal_pay.not_found');
  expect(await w.no(eve, call.PASS_BUY, { body })).toBe('409 personal_pay.id_used');
  expect((await w.ok(eve, call.PASSES_LIST)).passes).toEqual([]);
  expect(JSON.stringify(await w.ok(ben, call.PASSES_LIST))).not.toContain(code);
  const [row] = await w.app.sql<{ box: string; whole: string }[]>`SELECT box, p::text AS whole FROM shop_passes p WHERE id = ${id}`;
  expect(row?.whole).toContain('Coffee Two');
  expect(row?.whole).not.toContain(code);
  const box = new Box('another secret of at least thirty-two letters');
  expect(() => box.open(id, row?.box ?? '')).toThrow();
  // Whoever froze their account may have lost the phone.
  w.frozen.add(ben.id);
  expect(await w.no(ben, call.PASS_CODE, { at: { id } })).toBe('409 personal_pay.frozen');
  w.frozen.delete(ben.id);
  expect(await codeOf(ben, id)).toBe(code);
});

// Catches: a pass that is made and paid twice because nobody heard of the first, and dollars that stay away from their owner.
it('a lost answer gives one pass, and a shop that has none gives the dollars back', async () => {
  const cid = await w.person('cid', { dollars: 50 });
  const id = await buys(cid, chosen('outdoor-three', '20'));
  await is(cid, id, 'paid');
  expect(await w.balance(cid)).toBe(usd(30));
  expect(await w.app.sql`SELECT count(*)::int AS n FROM practice_supplier WHERE shop = 'outdoor-three' AND made`).toEqual([{ n: 1 }]);
  const none = await buys(cid, chosen('paper-four', '12.34'));
  await is(cid, none, 'returned');
  expect(await w.balance(cid)).toBe(usd(30));
  expect(await w.no(cid, call.PASS_CODE, { at: { id: none } })).toBe('409 personal_pay.pass_not_ready');
  expect(await listed(cid, none)).toMatchObject({ state: 'returned', left: '0' });
});

// Catches: a code that turns up after the dollars went back and is shown all the same, or takes them a second time.
it('a supplier that stays silent for a day keeps nothing, and its late code changes nothing', async () => {
  const dan = await w.person('dan', { dollars: 40 });
  const id = await buys(dan, chosen('cinema-five', '15'));
  await is(dan, id, 'held');
  await until('the supplier to have made it', () => w.app.sql`SELECT 1 FROM practice_supplier WHERE shop = 'cinema-five' AND made`, {
    good: (rows) => rows.length === 1,
  });
  expect(await w.balance(dan)).toBe(usd(25));
  expect(await w.no(dan, call.PASS_CODE, { at: { id } })).toBe('409 personal_pay.pass_not_ready');
  // Its answer, signed and with a code, as it lies here when it comes at the last moment: written down, and then too late for the network.
  const { supplier } = passes();
  const row = await w.app.sql<{ agreed: string }[]>`SELECT agreed FROM spends WHERE id = ${id}`;
  expect(row[0]?.agreed).toContain('cinema-five');
  await w.wait(A_DAY);
  await is(dan, id, 'returned');
  expect(await w.balance(dan)).toBe(usd(40));
  await w.chain.finish();
  const signature = `0x${'11'.repeat(65)}`;
  await w.app.sql`UPDATE shop_passes SET word = 'made', word_signature = ${signature}, box = 'late' WHERE id = ${id}`;
  const asked: Order[] = [];
  const late = new ShopPasses(
    w.app,
    {
      address: supplier.address,
      shops: supplier.shops,
      make: async (order) => (asked.push(order), Promise.reject(new Error('asked again'))),
      found: async (order) => (asked.push(order), Promise.reject(new Error('asked again'))),
      end: async (order) => (asked.push(order), Promise.reject(new Error('asked again'))),
    },
    new Box('x'),
  );
  await late.look();
  await w.rounds(3);
  expect(asked).toEqual([]);
  expect(await w.no(dan, call.PASS_CODE, { at: { id } })).toBe('409 personal_pay.pass_not_ready');
  expect(await listed(dan, id)).toMatchObject({ state: 'returned', left: '0' });
  expect(await w.balance(dan)).toBe(usd(40));
  await until('the late code to be gone', () => w.app.sql`SELECT 1 FROM shop_passes WHERE id = ${id} AND box IS NOT NULL`, {
    good: (rows) => rows.length === 0,
  });
});

// Catches: passes that nobody answers for, in front of everybody else's. Anybody could stop a shop's till with twenty of them.
it('twenty silent passes, and a supplier that hangs, keep nobody else waiting', async () => {
  const hal = await w.person('hal', { dollars: 200 });
  for (let i = 0; i < 21; i++) await buys(hal, chosen('cinema-five', '5'));
  await until('all of them to wait', () => w.app.sql`SELECT 1 FROM spends WHERE owner = ${hal.id} AND seen = 'held'`, {
    good: (rows) => rows.length === 21,
  });
  const supplier = passes().supplier;
  const make = supplier.make.bind(supplier);
  // Of these no answer comes at all, not even a no.
  supplier.make = (order) => (order.agreed.includes('cinema-five') ? new Promise(() => undefined) : make(order));
  try {
    const ivy = await w.person('ivy', { dollars: 20 });
    await is(ivy, await buys(ivy, chosen('coffee-two', '10')), 'paid');
    expect(await w.balance(ivy)).toBe(usd(10));
  } finally {
    supplier.make = make;
  }
  await w.wait(A_DAY);
  await until('the dollars to be back', () => w.balance(hal), { good: (now) => now === usd(200) });
}, 120_000);

// Catches: what became of somebody else's payment, told through a pass that was refused.
it('a pass under the number of another payment doesn’t stay, and tells nothing', async () => {
  const [jon, kim] = [await w.person('jon', { dollars: 20 }), await w.person('kim', { dollars: 20 })];
  const body = chosen('coffee-two', '10');
  const id = await buys(jon, body);
  await is(jon, id, 'paid');
  await w.app.sql`DELETE FROM shop_passes WHERE id = ${id}`;
  for (let i = 0; i < 2; i++) expect(await w.no(kim, call.PASS_BUY, { body })).toBe('409 personal_pay.id_used');
  expect(await w.app.sql`SELECT 1 FROM shop_passes WHERE id = ${id}`).toEqual([]);
  await w.app
    .sql`INSERT INTO shop_passes (id, owner, shop, name, price, face) VALUES (${id}, ${kim.id}, 'coffee-two', 'Coffee Two', 1000, 1000)`;
  expect(await w.no(kim, call.PASS_CODE, { at: { id } })).toBe('404 personal_pay.not_found');
  expect(await w.no(kim, call.PASS_USED, { at: { id }, body: { was: '0', used: '1' } })).toBe('404 personal_pay.not_found');
});

// Catches: a pass that is made and paid after its buyer stopped everything.
it('a freeze after the signature asks no supplier, and the dollars go back once', async () => {
  const lea = await w.person('lea', { dollars: 30 });
  const { supplier } = passes();
  const make = supplier.make.bind(supplier);
  const asked: string[] = [];
  supplier.make = () => Promise.reject(new Error('not now'));
  try {
    const id = await buys(lea, chosen('coffee-two', '10'));
    await is(lea, id, 'held');
    w.frozen.add(lea.id);
    await w.rounds(2);
    supplier.make = (order) => (asked.push(order.id), make(order));
    await w.app.sql`UPDATE shop_passes SET asked_at = NULL WHERE id = ${id}`;
    await w.rounds(4);
    // It never goes any more, so the supplier signs that there is no pass, and nobody waits a day for their own dollars.
    await is(lea, id, 'returned');
    // What was signed before it ended needs a new yes, here as everywhere.
    w.frozen.delete(lea.id);
    w.thawed.set(lea.id, new Date());
    await w.app.sql`UPDATE shop_passes SET asked_at = NULL WHERE id = ${id}`;
    await w.rounds(4);
    expect([asked, await w.balance(lea), (await listed(lea, id))?.left]).toEqual([[], usd(30), '0']);
    const next = await buys(lea, chosen('coffee-two', '10'));
    await is(lea, next, 'paid');
    expect([asked, await w.balance(lea)]).toEqual([[next], usd(20)]);
  } finally {
    supplier.make = make;
    w.frozen.delete(lea.id);
    w.thawed.delete(lea.id);
  }
});

// Catches: the supplier has done it, its answer got lost, and a freeze then lets the dollars go back.
it.each(['frozen now', 'frozen and open again', 'nobody can say', 'stopped for everybody', 'past the time for asking'] as const)(
  'what the supplier did before its answer got lost stays paid, once: %s',
  async (then) => {
    const may = await w.person('may', { dollars: 30 });
    const supplier = passes().supplier;
    const [tell, found] = [supplier.make.bind(supplier), supplier.found.bind(supplier)];
    const told: string[] = [];
    let isSilent = true;
    supplier.make = async (order) => {
      told.push(order.id);
      await tell(order);
      throw new Error('the answer got lost');
    };
    supplier.found = (order) => (isSilent ? Promise.reject(new Error('not now')) : found(order));
    const turns = async (id: string) => {
      await w.app.sql`UPDATE shop_passes SET asked_at = NULL WHERE id = ${id}`;
      await w.rounds(4);
    };
    try {
      const id = await buys(may, chosen('coffee-two', '10'));
      await until('the supplier to have done it', async () => told.length, { good: (n) => n === 1 });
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
      await w.wait(301n);
      await w.rounds(3);
      expect([(await w.ok(may, call.SPEND_READ, { at: { id } })).state, told, await w.balance(may)]).toEqual(['paid', [id], usd(20)]);
    } finally {
      Object.assign(supplier, { make: tell, found });
      w.frozen.delete(may.id);
      w.freezeSilent = false;
      w.halted = false;
      w.thawed.delete(may.id);
    }
  },
);

it('two servers that ask for the same pass at once get one, with one code', async () => {
  const fay = await w.person('fay', { dollars: 30 });
  const id = await buys(fay, chosen('station-books', '10'));
  const other = await w.another();
  try {
    await is(fay, id, 'paid');
    expect(await w.balance(fay)).toBe(usd(20));
    expect((await w.ok(fay, call.PASS_CODE, { at: { id }, by: other.url })).code).toBe(await codeOf(fay, id));
  } finally {
    await other.running.close();
  }
});

// Catches: "This pass isn't there" to somebody who has just read "Paid", because another copy of the service answered and was a block behind.
it('a copy of the service that is a block behind gives its buyer the code of a paid pass too', async () => {
  const hal = await w.person('hal', { dollars: 30 });
  const other = await w.another();
  try {
    await Promise.all([other.running.passes?.stop(), other.running.watch.stop()]);
    const id = await buys(hal, chosen('station-books', '10'));
    await is(hal, id, 'paid');
    const [row] = await w.app.sql<{ seen_block: bigint }[]>`SELECT seen_block FROM spends WHERE id = ${id}`;
    expect(other.running.app.head?.block).toBeLessThan(row?.seen_block ?? 0n);
    expect((await w.ok(hal, call.PASS_CODE, { at: { id }, by: other.url })).code).toBe(await codeOf(hal, id));
  } finally {
    await other.running.close();
  }
});

it('only what a shop sells for that price can be bought, and pressed twice it is one payment', async () => {
  const gus = await w.person('gus', { dollars: 30 });
  for (const [shop, price, face] of [
    ['grocer-one', '23.47', '23.47'],
    ['grocer-one', '23.47', '50'],
    ['station-books', '23.47', '25'],
    ['station-books', '4.99', '4.99'],
    ['coffee-two', '5.5', '5.5'],
    ['nowhere', '10', '10'],
  ] as const)
    expect([shop, face, await w.no(gus, call.PASS_BUY, { body: chosen(shop, price, face) })]).toEqual([
      shop,
      face,
      '409 personal_pay.pass_unsold',
    ]);
  const body = chosen('station-books', '10');
  await Promise.all([1, 2].map(() => w.ok(gus, call.PASS_BUY, { body })));
  expect(await w.no(gus, call.PASS_BUY, { body: { ...body, price: '11', face: '11' } })).toBe('409 personal_pay.id_used');
  expect(await w.app.sql`SELECT count(*)::int AS n FROM spends WHERE owner = ${gus.id}`).toEqual([{ n: 1 }]);
  // Nothing leaves without their yes, and what nobody signed is in no list.
  expect([await w.balance(gus), (await w.ok(gus, call.PASSES_LIST)).passes]).toEqual([usd(30), []]);
});
