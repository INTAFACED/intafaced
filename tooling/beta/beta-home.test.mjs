import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { bringBack, bringHome, dollars, homeFile, moveId, planHome, readHome, unitsOf, untilThere } from './beta-home.mjs';
import { bringFirst, invitedPaths, planPartner } from './beta-invited.mjs';

const ANN = '11111111-1111-4111-8111-111111111111',
  BEN = '22222222-2222-4222-8222-222222222222';
const WALLET = `0x${'a1'.repeat(20)}`,
  OTHER = `0x${'b2'.repeat(20)}`;
const folder = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-home-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

/** The bank and the chain behind it as far as a move home goes: each name once. `lose`: how many answers never come. */
function world(free, lose = 0) {
  const made = new Map();
  const it = { free: unitsOf(free), wallet: 0n, lose, asked: 0 };
  it.ask = async (route, { moveId: id, wallet, amount }) => {
    it.asked += 1;
    assert.equal(route, '/home');
    if (!made.has(id)) {
      if (unitsOf(amount) > it.free) return { status: 409, json: { error: 'bank.own_move_above_free' } };
      it.free -= unitsOf(amount);
      it.wallet += unitsOf(amount);
      made.set(id, `${wallet}|${amount}`);
    }
    if (made.get(id) !== `${wallet}|${amount}`) return { status: 409, json: { error: 'bank.own_move_conflict' } };
    if (it.lose-- > 0) throw new Error('no answer');
    return { status: 200, json: { status: 'sent', deliveryTx: `0x${'1'.repeat(64)}` } };
  };
  return it;
}

// Catches: a balance that reaches the wallet twice or never because the answer got lost or the tool died, and cents that change on the way.
test('what lies in Spending goes home once and to the cent, whatever gets lost in between', async (t) => {
  const file = homeFile(folder(t)),
    bank = world('47.53', 2),
    go = (free = bank.free) => bringHome({ file, user: ANN, wallet: WALLET, free, ask: bank.ask, paid: async () => {} });
  await assert.rejects(go(), /no answer/);
  assert.equal(readHome(file).people[ANN].moves[0].amount, '47.530000', 'the name and the amount stand before the bank is asked');
  // The next look sees nothing in Spending any more, and still finishes the same one, also with another wallet connected meanwhile.
  await assert.rejects(bringHome({ file, user: ANN, wallet: OTHER, free: 0n, ask: bank.ask, paid: async () => {} }), /no answer/);
  assert.equal((await go()).id, moveId(ANN, 1));
  assert.equal(await go(), null);
  assert.deepEqual([bank.free, dollars(bank.wallet), bank.asked], [0n, '47.530000', 3]);
  // What comes in later follows under the next name.
  bank.free = unitsOf('5');
  assert.equal((await go()).id, moveId(ANN, 2));
  assert.equal(dollars(bank.wallet), '52.530000');
});

test('somebody who spends while the tool reads loses nothing, and the next look takes what is left', async (t) => {
  const file = homeFile(folder(t)),
    bank = world('10');
  const go = (free) => bringHome({ file, user: ANN, wallet: WALLET, free, ask: bank.ask, paid: async () => {} });
  assert.equal(await go(unitsOf('1000')), null);
  assert.equal(dollars((await go(bank.free)) && bank.wallet), '10.000000');
});

// Catches: a move that is gone from the list, and a name used twice, because two of us wrote the file at the same time.
test('two that write at once keep what the other wrote', async (t) => {
  const file = homeFile(folder(t)),
    [ann, ben] = [world('1000'), world('7')];
  let meanwhile = null;
  const slow = async (...asked) => {
    const said = await ann.ask(...asked);
    await meanwhile?.();
    return said;
  };
  const benGoes = () => bringHome({ file, user: BEN, wallet: OTHER, free: ben.free, ask: ben.ask, paid: async () => {} });
  const annGoes = () => bringHome({ file, user: ANN, wallet: WALLET, free: ann.free, ask: slow, paid: async () => {} });
  meanwhile = benGoes;
  await annGoes();
  // And both for the same person: one name, one payment.
  ann.free = unitsOf('5');
  meanwhile = null;
  const both = await Promise.all([annGoes(), annGoes()]);
  assert.deepEqual(
    both.map((one) => one.id),
    [moveId(ANN, 2), moveId(ANN, 2)],
  );
  const { people } = readHome(file);
  assert.deepEqual(
    [people[ANN], people[BEN]].map((one) => one.moves.map((m) => `${m.amount} ${m.sentAt ? 'sent' : 'open'}`)),
    [['1000.000000 sent', '5.000000 sent'], ['7.000000 sent']],
  );
  assert.deepEqual([dollars(ann.wallet), dollars(ben.wallet)], ['1005.000000', '7.000000']);
  assert.equal(fs.existsSync(`${file}.lock`), false);
});

// Catches: a payment that the chain doesn't know, taken for done.
test('a move counts only once the chain shows that very payment', async (t) => {
  const file = homeFile(folder(t)),
    bank = world('3');
  const nowhere = async () => Promise.reject(new Error('the chain has no such payment'));
  await assert.rejects(bringHome({ file, user: ANN, wallet: WALLET, free: bank.free, ask: bank.ask, paid: nowhere }), /no such payment/);
});

test('the plan keeps every total, and names who stays and why', async () => {
  const book = new Map([
    [ANN, { free: unitsOf('1000'), aside: unitsOf('200') }],
    [BEN, { free: unitsOf('7.01'), aside: 0n }],
    ['33333333-3333-4333-8333-333333333333', { free: unitsOf('4300'), aside: 0n }],
    ['44444444-4444-4444-8444-444444444444', { free: 0n, aside: 0n }],
  ]);
  const wallets = new Map([...book.keys()].filter((user) => user !== BEN).map((user) => [user, WALLET]));
  const rows = await planHome({
    book,
    wallets,
    monthly: new Set(['33333333-3333-4333-8333-333333333333']),
    holds: async () => unitsOf('5'),
  });
  assert.deepEqual(
    rows.map((r) => [dollars(r.goes), r.stays]),
    [
      ['1000.000000', null],
      ['0.000000', 'no wallet yet'],
      ['0.000000', 'a bill goes from Spending every month'],
      ['0.000000', 'nothing lies free'],
    ],
  );
  assert.deepEqual(rows[0].after, { spending: 0n, aside: unitsOf('200'), wallet: unitsOf('1005') });
});

test('the way back brings the same dollars once, never more than the wallet has, and they stay there', async (t) => {
  const file = homeFile(folder(t)),
    bank = world('1000');
  await bringHome({ file, user: ANN, wallet: WALLET, free: bank.free, ask: bank.ask, paid: async () => {} });
  let sent = 0n,
    lost = true;
  const seen = new Set();
  const chain = {
    holds: async () => unitsOf('999.50'),
    head: async () => '0x10',
    back: async ({ units, since }) => {
      assert.equal(since, '0x10');
      if (!seen.has(units)) sent += units;
      seen.add(units);
      if (lost) {
        lost = false;
        throw new Error('no answer');
      }
      return '0xback';
    },
  };
  await assert.rejects(bringBack({ file, user: ANN, chain }), /no answer/);
  const back = await bringBack({ file, user: ANN, chain });
  assert.deepEqual([back.amount, back.short, dollars(sent)], ['999.500000', '0.500000', '999.500000']);
  bank.free = sent;
  assert.equal(await bringHome({ file, user: ANN, wallet: WALLET, free: bank.free, ask: bank.ask, paid: async () => {} }), null);
});

// Catches: "went back" said about dollars that lay at the bank's door, because it had started anew and nobody had asked it about them (the trial on a copy).
test('whoever went back is done only when the bank has their dollars, and the next call goes on with the rest', async (t) => {
  const file = homeFile(folder(t)),
    bank = world('1000');
  await bringHome({ file, user: ANN, wallet: WALLET, free: bank.free, ask: bank.ask, paid: async () => {} });
  const chain = { holds: async () => unitsOf('1000'), head: async () => '0x10', back: async () => '0xback' };
  await bringBack({ file, user: ANN, chain });
  const asked = [];
  const there = (ready) => ({
    file,
    users: [ANN],
    pause: 0,
    tries: 3,
    ask: async (...call) => void asked.push(call),
    inBook: () => new Set(ready && asked.length ? ['0xback'] : []),
  });
  await assert.rejects(untilThere(there(false)), /1 who went back/);
  assert.equal(readHome(file).people[ANN].back.thereAt, undefined);
  await untilThere(there(true));
  assert.ok(readHome(file).people[ANN].back.thereAt);
  assert.deepEqual(asked[0], ['/standing', { owner: ANN }]);
});

// Catches: a new person who gets their first dollars twice, in two places, or in a wallet they connected afterwards.
test('somebody new gets the first dollars into their own wallet, once, and nothing at the partner', async (t) => {
  const root = folder(t),
    files = invitedPaths(root),
    token = 'ann-0123456789';
  const granted = () => JSON.parse(fs.readFileSync(files.granted, 'utf8'));
  fs.writeFileSync(
    files.granted,
    JSON.stringify({
      [ANN]: { token, asset: 'USDC', amount: '1000' },
      [BEN]: { token, asset: 'USDC', amount: '1000', partnerAt: 'before' },
    }),
  );
  const wallets = new Map();
  const book = new Map([[BEN, { free: unitsOf('1000'), aside: 0n }]]);
  const gates = {
    walletsOf: () => wallets,
    spendingBook: () => book,
    monthlyFromSpending: () => new Set(),
    gatePaths: () => ({ stateDir: root }),
    makeContext: async () => ({}),
  };
  const paid = [];
  let [lost, asked] = [true, 0];
  const bank = world('12');
  const pass = () =>
    bringFirst({
      root,
      gates,
      secrets: {},
      tokens: new Set([token]),
      files,
      log: () => {},
      chainOf: async () => ({ paid: async () => {} }),
      door: () => bank.ask,
      forgotten: async () => ((asked += 1), 0),
      first: async (one) => {
        paid.push(one);
        if (lost) throw new Error('no answer');
        return '0x1';
      },
    });
  await pass();
  assert.deepEqual(paid, [], 'without a wallet it waits');
  wallets.set(ANN, WALLET);
  await pass();
  wallets.set(ANN, OTHER);
  lost = false;
  await pass();
  await pass();
  assert.deepEqual(
    paid,
    Array(3).fill({ user: ANN, wallet: WALLET, amount: '1000' }),
    'the same wallet and sum again until it is there, once more for the list, and then never',
  );
  assert.ok(granted()[ANN].homeAt);
  assert.equal(asked, 4, 'each round asks the chain for what it may have forgotten');
  assert.equal(granted()[ANN].homeNamed, true);
  const tokens = new Set([token]);
  assert.deepEqual(
    planPartner({ granted: granted(), tokens, home: true }).map((one) => one.userId),
    [BEN],
  );
  assert.deepEqual(
    planPartner({ granted: { [ANN]: { token } }, tokens, home: true }),
    [],
    'and somebody who waits for a wallet gets nothing at the partner meanwhile',
  );
  assert.equal(bank.asked, 0, 'nobody who has not been moved is touched');

  // A card payment to them still lands in Spending: it follows.
  book.set(ANN, { free: unitsOf('12'), aside: 0n });
  await pass();
  assert.equal(dollars(bank.wallet), '12.000000');
});
