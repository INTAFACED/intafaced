import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { bankBook } from './bank-book.mjs';
import { BACK_AFTER_MS, COMES_BACK, COMES_BACK_STRAIGHT } from './comes-back.mjs';
import { madeUpChain } from './connect/stand-ins/chain.mjs';
import { beside, STRAIGHT_SHOP } from './straight.mjs';

const SHOP = '00000000-0000-4000-8000-000000000001';
const SECOND = 1000;
/** The dollars of our contract go to this address. Nothing here signs for it. */
const OURS = `0x${'1'.repeat(40)}`;

/** Both pretend partners as they stand on a practice stack, and one shop that is called whatever a test says. */
function town(t) {
  const folder = mkdtempSync(join(tmpdir(), 'comes-back-'));
  let now = Date.parse('2027-01-04T03:00:00Z');
  const clock = () => now;
  const chain = madeUpChain({ clock });
  const wallet = chain.wallet(100_000_000n);
  const open = () => {
    const db = new DatabaseSync(join(folder, 'first.sqlite'));
    const book = bankBook(db, clock, OURS);
    const hasBill = (bill) => Boolean(db.prepare('SELECT 1 FROM till_bills WHERE bill=?').get(bill));
    const both = beside({ first: book.request, file: join(folder, 'second.sqlite'), clock, chain: async () => chain, hasBill });
    return { ...both, close: async () => (await both.close(), db.close()) };
  };
  let at = open();
  t.after(async () => {
    await at.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const ask = (q) => at.request(q);
  let bills = 0;
  return {
    ask,
    has: () => wallet.has(),
    passes: (ms) => void (now += ms),
    async restarts() {
      await at.close();
      at = open();
    },
    state: async (ref) => (await ask({ op: 'lookup', ref })).state,
    /** The shop writes a bill under this name, and somebody pays it. Gives the cents that left. */
    async sells(name, ref, minor = '45000') {
      await ask({ op: 'claim', owner: SHOP, name, city: 'Ubud' });
      const { code } = await ask({ op: 'bill', owner: SHOP, bill: `BILL${String((bills += 1)).padStart(8, '0')}`, minor });
      const shop = await ask({ op: 'shop', code });
      const price = await ask({ op: 'quote', token: shop.token, minor });
      const { guest } = await ask({ op: 'guest', person: 'somebody' });
      const { pays } = await ask({ op: 'hold', ref, code, minor, guest, from: wallet.own });
      await ask({ ...price, op: 'submit', ref, code, ...(pays && { payment: wallet.pays(pays) }) });
      now += 10 * SECOND;
      assert.equal((await ask({ op: 'lookup', ref })).state, 'arrived');
      return BigInt(price.debit);
    },
    gives: (ref, of, minor, debit) => ask({ op: 'refund', ref, of, owner: SHOP, minor, ...(debit && { debit: String(debit) }) }),
    /** What the newest statement says of one payment and of its refund, as svc-bank reads it. Its balance follows from its lines. */
    async says(...refs) {
      const { days } = await ask({ op: 'days' });
      const said = await ask({ op: 'daybook', day: days.at(-1), after: '0' });
      const sum = said.lines.reduce((all, one) => all + BigInt(one.minor), 0n);
      assert.equal(BigInt(said.closing) - BigInt(said.opening), sum);
      return said.lines.filter((one) => refs.includes(one.ref)).map(({ ref, kind, minor }) => [ref, kind, minor]);
    },
  };
}

// Catches: a sale that never comes back while nobody asks for it, comes back whole after a part was refunded, or comes back twice.
test('a sale of that shop comes back after five minutes without what was refunded, once', async (t) => {
  const at = town(t);
  await at.sells(COMES_BACK, 'sale-1');
  assert.equal((await at.gives('refund-1', 'sale-1', '15000')).state, 'done');
  at.passes(BACK_AFTER_MS - 11 * SECOND);
  const before = [
    ['sale-1', 'paid', '-45000'],
    ['refund-1', 'refund', '15000'],
  ];
  assert.deepEqual(await at.says('sale-1', 'refund-1'), before);
  assert.equal(await at.state('sale-1'), 'arrived');
  at.passes(SECOND);
  // The statement has it although nobody asked for this payment.
  const after = [...before, ['sale-1', 'returned', '30000']];
  assert.deepEqual(await at.says('sale-1', 'refund-1'), after);
  assert.equal(await at.state('sale-1'), 'returned');
  assert.equal((await at.gives('refund-2', 'sale-1', '1000')).state, 'refused');
  await at.restarts();
  at.passes(BACK_AFTER_MS);
  assert.deepEqual(await at.says('sale-1', 'refund-1'), after);
});

test('a sale that was paid straight from a wallet brings exactly the rest of its dollars there, once', async (t) => {
  const at = town(t);
  const whole = at.has();
  const debit = await at.sells(COMES_BACK_STRAIGHT, 'sale-1');
  assert.equal(whole - at.has(), debit * 10_000n);
  const part = debit / 3n;
  assert.equal((await at.gives('refund-1', 'sale-1', '15000', part)).state, 'done');
  assert.equal(whole - at.has(), (debit - part) * 10_000n);
  at.passes(BACK_AFTER_MS - 20 * SECOND);
  assert.equal(await at.state('sale-1'), 'arrived');
  at.passes(20 * SECOND);
  await at.restarts();
  // Nobody asked for this payment. The statement has it, and the dollars are in the wallet.
  const said = [
    ['sale-1', 'paid', '-45000'],
    ['refund-1', 'refund', '15000'],
    ['sale-1', 'returned', '30000'],
  ];
  assert.deepEqual(await at.says('sale-1', 'refund-1'), said);
  assert.equal(at.has(), whole);
  const back = await at.ask({ op: 'lookup', ref: 'sale-1' });
  assert.equal(back.state, 'returned');
  assert.match(back.came, /^0x[0-9a-f]{64}$/);
  assert.equal((await at.gives('refund-2', 'sale-1', '1000', 5n)).state, 'refused');
  await at.restarts();
  at.passes(BACK_AFTER_MS);
  assert.deepEqual(await at.says('sale-1', 'refund-1'), said);
  assert.equal(at.has(), whole);
});

// Catches: another shop's sale that is taken back, or one that this shop sold under another name.
test('every other sale stays paid, also of the same shop under another name', async (t) => {
  const at = town(t);
  const names = ['Kopi Satu', STRAIGHT_SHOP, `${COMES_BACK} 2`, COMES_BACK.toLowerCase(), `${COMES_BACK_STRAIGHT} 2`];
  for (const [n, name] of names.entries()) await at.sells(name, `sale-${n}`);
  // Its name says it only from now on.
  await at.ask({ op: 'claim', owner: SHOP, name: COMES_BACK, city: 'Ubud' });
  for (const hours of [1, 24, 24 * 30]) {
    at.passes(hours * 3_600_000);
    await at.says();
    for (const n of names.keys()) assert.equal(await at.state(`sale-${n}`), 'arrived', names[n]);
  }
});

test('a sale that was refunded whole has nothing left to come back', async (t) => {
  const at = town(t);
  const whole = at.has();
  await at.sells(COMES_BACK, 'sale-1');
  await at.gives('refund-1', 'sale-1', '45000');
  const debit = await at.sells(COMES_BACK_STRAIGHT, 'sale-2');
  await at.gives('refund-2', 'sale-2', '45000', debit);
  at.passes(2 * BACK_AFTER_MS);
  assert.deepEqual(
    (await at.says('sale-1', 'sale-2')).map(([, kind]) => kind),
    ['paid', 'paid'],
  );
  assert.deepEqual([await at.state('sale-1'), await at.state('sale-2')], ['arrived', 'arrived']);
  assert.equal(at.has(), whole);
});
