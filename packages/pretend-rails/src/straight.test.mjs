import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { bankBook } from './bank-book.mjs';
import { madeUpChain } from './connect/stand-ins/chain.mjs';
import { practiceChain } from './connect/stand-ins/practice-chain.mjs';
import { beside, STRAIGHT_SHOP } from './straight.mjs';

const SHOP = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
const SECOND = 1000;

/** Both partners, on one made-up network that stays while they start again. */
function town(t) {
  const folder = mkdtempSync(join(tmpdir(), 'straight-'));
  let now = Date.parse('2027-01-04T03:00:00Z');
  const clock = () => now;
  const network = madeUpChain({ clock });
  const wallet = network.wallet(100_000_000n);
  const sent = [];
  let isLost = false;
  const chain = {
    ...network,
    async sends(one) {
      const tx = await network.sends(one);
      if (!sent.includes(tx)) sent.push(tx);
      if (isLost) throw new Error('it was sent, and this process ended');
      return tx;
    },
  };
  const open = () => {
    const db = new DatabaseSync(join(folder, 'first.sqlite'));
    const book = bankBook(db, clock, `0x${'1'.repeat(40)}`);
    const hasBill = (bill) => Boolean(db.prepare('SELECT 1 FROM till_bills WHERE bill=?').get(bill));
    const both = beside({ first: book.request, file: join(folder, 'second.sqlite'), clock, chain: async () => chain, hasBill });
    return { ...both, close: async () => (await both.close(), db.close()) };
  };
  const here = { at: open() };
  t.after(async () => {
    await here.at.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const ask = (q) => here.at.request(q);
  return {
    ask,
    wallet,
    sends: () => sent.length,
    loses: (is) => void (isLost = is),
    passes: (ms) => void (now += ms),
    async restarts() {
      await here.at.close();
      here.at = open();
    },
    codeOf: async (name) => (await ask({ op: 'shops' })).codes.find((one) => one.name === name).code,
    /** What svc-bank does for a guest up to the moment their wallet signs. */
    async holds(ref, code) {
      const { guest } = await ask({ op: 'guest', person: 'somebody' });
      const shop = await ask({ op: 'shop', code });
      const price = await ask({ op: 'quote', token: shop.token, minor: shop.minor });
      const held = await ask({ op: 'hold', ref, code, minor: shop.minor, guest, from: wallet.own });
      const handsOver = (payment) => ask({ ...price, op: 'submit', ref, code, payment });
      return { shop, price, held, handsOver };
    },
    /** The day's statement follows from its own lines. */
    async day() {
      const { days } = await ask({ op: 'days' });
      const said = await ask({ op: 'daybook', day: days.at(-1), after: '0' });
      const sum = said.lines.reduce((all, one) => all + BigInt(one.minor), 0n);
      assert.equal(BigInt(said.closing) - BigInt(said.opening), sum);
      assert.equal(new Set(said.lines.map((one) => one.seq)).size, said.lines.length);
      return said.lines.map(({ ref, kind, minor }) => [ref, kind, minor]);
    },
  };
}

test('a guest pays the one shop straight, the others as always, and one statement has both', async (t) => {
  const at = town(t);
  const { price, held, handsOver } = await at.holds('straight-1', await at.codeOf('Warung Delapan'));
  assert.equal(price.from, 'guest');
  assert.equal(held.pays.units, String(BigInt(price.debit) * 10_000n));
  const before = at.wallet.has();
  await handsOver(at.wallet.pays(held.pays));
  at.passes(10 * SECOND);
  assert.equal((await at.ask({ op: 'lookup', ref: 'straight-1' })).state, 'arrived');
  assert.equal(before - at.wallet.has(), BigInt(held.pays.units));

  const other = await at.holds('usual-1', await at.codeOf('Kopi Satu'));
  assert.equal(other.price.from, undefined);
  assert.equal(other.held.pays, undefined);
  assert.equal((await other.handsOver(undefined)).state, 'arrived');
  const lines = await at.day();
  assert.deepEqual(lines.slice(1), [
    ['usual-1', 'paid', '-45000'],
    ['straight-1', 'paid', '-61000'],
  ]);
});

// Catches: dollars at an address whose key went with the process, or sent back a second time by the one that came after it.
test('a restart between the payment and its end strands nothing and sends nothing twice', async (t) => {
  const at = town(t);
  const before = at.wallet.has();
  const { held, handsOver } = await at.holds('back-1', await at.codeOf('Toko Sembilan'));
  await at.restarts();
  await handsOver(at.wallet.pays(held.pays));
  at.passes(10 * SECOND);
  const said = await at.ask({ op: 'lookup', ref: 'back-1' });
  assert.equal(said.state, 'returning');
  await at.restarts();
  at.passes(60 * SECOND);
  at.loses(true);
  assert.equal((await at.ask({ op: 'lookup', ref: 'back-1' })).state, 'returning');
  at.loses(false);
  await at.restarts();
  const back = await at.ask({ op: 'lookup', ref: 'back-1' });
  assert.equal(back.state, 'returned');
  assert.equal(at.wallet.has(), before);
  await at.restarts();
  assert.equal((await at.ask({ op: 'lookup', ref: 'back-1' })).came, back.came);
  // Somebody sends to that address once more: it comes back as well, for itself.
  at.wallet.pays(held.pays);
  at.passes(60 * SECOND);
  await at.day();
  await at.ask({ op: 'lookup', ref: 'back-1' });
  assert.equal(at.sends(), 2);
  assert.equal(at.wallet.has(), before);
});

test('a shop with that name sells straight and gives back once, and under another name as before', async (t) => {
  const at = town(t);
  const named = (owner, name) => at.ask({ op: 'claim', owner, name, city: 'Ubud' });
  await named(OTHER, 'Kopi Ubud');
  const first = await named(SHOP, 'Kopi Langsung');
  const { code: old } = await at.ask({ op: 'bill', owner: SHOP, bill: 'BILL00000001', minor: '20000' });
  assert.deepEqual(await named(SHOP, STRAIGHT_SHOP), first);
  // One bill has one code, whatever the shop is called when it is asked for again.
  assert.equal((await at.ask({ op: 'bill', owner: SHOP, bill: 'BILL00000001', minor: '20000' })).code, old);
  const { code, refunds } = await at.ask({ op: 'bill', owner: SHOP, bill: 'BILL00000002', minor: '61000' });
  assert.equal(refunds, true);
  const before = at.wallet.has();
  const { shop, held, handsOver } = await at.holds('sale-1', code);
  assert.deepEqual([shop.number, shop.name], [first.number, STRAIGHT_SHOP]);
  await handsOver(at.wallet.pays(held.pays));
  at.passes(10 * SECOND);
  await named(SHOP, 'Kopi Langsung');
  const { bills } = await at.ask({ op: 'received', owner: SHOP, bills: ['BILL00000001', 'BILL00000002'] });
  assert.deepEqual(
    bills.map((one) => [one.bill, one.receipt]),
    [['BILL00000002', 'sale-1']],
  );
  const gives = {
    op: 'refund',
    ref: 'refund-1',
    of: 'sale-1',
    owner: SHOP,
    minor: '61000',
    debit: String(BigInt(held.pays.units) / 10_000n),
  };
  const given = await at.ask(gives);
  assert.equal(given.state, 'done');
  await at.restarts();
  assert.deepEqual(await at.ask(gives), given);
  assert.deepEqual(await at.ask({ op: 'refund_lookup', ref: 'refund-1' }), given);
  assert.deepEqual([at.sends(), at.wallet.has()], [1, before]);
  assert.equal((await at.ask({ op: 'refund_lookup', ref: 'refund-2' })).state, 'missing');
  await at.day();
});

// Catches: dollars that leave only when they should have been there, so a guest reads that they are late each time.
test('dollars that go back are there well before the time that was promised', async (t) => {
  const at = town(t);
  const before = at.wallet.has();
  const began = Date.parse('2027-01-04T03:00:00Z');
  const { held, handsOver } = await at.holds('word-1', await at.codeOf('Toko Sembilan'));
  await handsOver(at.wallet.pays(held.pays));
  at.passes(10 * SECOND);
  const said = await at.ask({ op: 'lookup', ref: 'word-1' });
  assert.equal(said.state, 'returning');
  // The bank looks every 40 seconds and the page every 15, and the network needs its moment.
  at.passes(Number(said.backByMs) - began - 90 * SECOND);
  assert.equal((await at.ask({ op: 'lookup', ref: 'word-1' })).state, 'returned');
  assert.equal(at.wallet.has(), before);
});

test('without its network the second one says nothing, and the first goes on', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'straight-'));
  const book = bankBook(new DatabaseSync(':memory:'), Date.now);
  const chain = async () => Promise.reject(new Error('not up yet'));
  const both = beside({ first: book.request, file: join(folder, 'second.sqlite'), clock: Date.now, chain, hasBill: () => false });
  t.after(async () => {
    await both.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const { codes } = await both.request({ op: 'shops' });
  assert.ok(codes.length > 0 && !codes.some((one) => one.name === 'Warung Delapan'));
  assert.equal((await both.request({ op: 'rupiah' })).low, false);
  await assert.rejects(both.request({ op: 'guest', person: 'somebody' }), /isn’t there/);
});

// Catches: the pretend partner behind a real network, where its public key could sign for real dollars.
test('the partner stands on no network but a practice one of this computer', async (t) => {
  const { createServer } = await import('node:http');
  let says = {};
  const server = createServer((req, res) => {
    void (async () => {
      let raw = '';
      for await (const part of req) raw += part;
      const { id, method } = JSON.parse(raw);
      res.setHeader('content-type', 'application/json').end(JSON.stringify({ jsonrpc: '2.0', id, result: says[method] }));
    })();
  });
  await new Promise((done) => void server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const node = `http://127.0.0.1:${server.address().port}/`;
  const token = `0x${'2'.repeat(40)}`;
  for (const [chain, is] of [
    ['0x2105', 'anvil/v1.5.0'],
    ['0x1', 'anvil/v1.5.0'],
    ['0x14a34', 'Geth/v1.16.0'],
  ]) {
    says = { eth_chainId: chain, web3_clientVersion: is };
    await assert.rejects(practiceChain({ node, token }), /only on a practice network/, `${chain} ${is}`);
  }
  says = { eth_chainId: '0x14a34', web3_clientVersion: 'anvil/v1.5.0' };
  assert.equal((await practiceChain({ node, token })).chainId, 84_532);
  await assert.rejects(practiceChain({ node: 'https://mainnet.base.org/', token }), /switched off/);
});
