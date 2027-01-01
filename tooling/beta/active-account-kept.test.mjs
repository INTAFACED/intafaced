/** Dollars that move between a wallet and Spending while the TEST bank and the TEST chain start again and again: their sum never changes. */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { keepFilled, keptWhole, remember, spendingOf } from './active-account-kept.mjs';
import { planPartner } from './beta-invited.mjs';

const WALLET = `0x${'ab'.repeat(20)}`,
  TOKEN = `0x${'aa'.repeat(20)}`,
  CONFIRMATIONS = 12;
const usd = (n) => `${n / 1_000_000n}.${String(n % 1_000_000n).padStart(6, '0')}`.replace(/\.?0+$/, '');
const word = (n) => `0x${n.toString(16).padStart(64, '0')}`;
const sha = (text) => `0x${createHash('sha256').update(text).digest('hex')}`;
const slotOf = (who) => sha(`0x${who.slice(2).padStart(64, '0')}${'0'.repeat(64)}`);

/** Only as much of a chain as the loop and the bank ask for. Every block keeps what lay where. */
class Chain {
  blocks = [new Map()];
  gas = new Map();
  get head() {
    return this.blocks.length - 1;
  }
  at(slot, block = this.head) {
    return this.blocks[block]?.get(slot) ?? 0n;
  }
  mine(change = () => {}) {
    const next = new Map(this.blocks[this.head]);
    change(next);
    this.blocks.push(next);
  }
  pay(from, to, amount) {
    assert.ok(this.at(slotOf(from)) >= amount, 'a wallet pays only what it holds');
    this.mine((next) => {
      next.set(slotOf(from), this.at(slotOf(from)) - amount);
      next.set(slotOf(to), this.at(slotOf(to)) + amount);
    });
  }
  answer({ method, params }) {
    const [a, b, c] = params;
    if (method === 'web3_clientVersion') return 'anvil/v1';
    if (method === 'eth_getCode') return '0x60';
    if (method === 'eth_blockNumber') return `0x${this.head.toString(16)}`;
    if (method === 'eth_getBalance') return word(this.gas.get(a) ?? 0n);
    if (method === 'anvil_setBalance') return void this.gas.set(a, BigInt(b));
    if (method === 'web3_sha3') return sha(a);
    if (method === 'eth_getStorageAt') return word(this.at(b));
    if (method === 'anvil_setStorageAt') return void this.blocks[this.head].set(b, BigInt(c));
    if (method === 'eth_call') return word(this.at(slotOf(`0x${a.data.slice(-40)}`), b === 'latest' ? this.head : Number(b)));
    throw new Error(`the chain was asked for ${method}`);
  }
}

/** The TEST partner as `/standing`, `/fund` and `/set` show it: its book is forgotten with every start, its list of moves out is not. */
class Bank {
  free = 0n;
  beside = 0n;
  cards = [];
  spaces = [];
  resumed = false;
  funded = new Map();
  asked = false;
  credited = new Set();
  constructor(chain, moves, user) {
    Object.assign(this, { chain, moves, user, id: randomUUID(), first: chain.head + 1, read: chain.head });
  }
  paidIn(block) {
    const where = slotOf(spendingOf(this.user));
    return this.chain.at(where, block) - this.chain.at(where, block - 1);
  }
  poll() {
    this.read = this.chain.head;
    for (let block = this.first; block <= this.read - CONFIRMATIONS + 1; block++)
      if (!this.credited.has(block)) {
        this.credited.add(block);
        this.free += this.paidIn(block);
      }
  }
  seen(waiting) {
    let all = 0n;
    for (let block = this.first; block <= this.read; block++) if (!waiting || !this.credited.has(block)) all += this.paidIn(block);
    return all;
  }
  /** Into a Space, and back out of it with a minus. */
  setAside(amount) {
    if (this.free < amount || this.beside < -amount) return;
    this.free -= amount;
    this.beside += amount;
    this.spaces = [['rent', usd(this.beside)]];
  }
  /** The same id again finishes what was begun and takes nothing twice. */
  payOut(id, amount, { lost = false } = {}) {
    let move = this.moves.find((one) => one.id === id);
    if (move?.sent) return true;
    if (!move?.at.has(this.id)) {
      if (this.free < amount) return false;
      this.free -= amount;
      if (!move) this.moves.push((move = { id, amount, sent: false, at: new Set() }));
      move.at.add(this.id);
    }
    if (lost) return false;
    this.chain.mine((next) => next.set(slotOf(WALLET), this.chain.at(slotOf(WALLET)) + amount));
    move.sent = true;
    return true;
  }
  door = async (route, body) => {
    assert.equal(body.owner, this.user);
    const ok = (json = {}) => ({ status: 200, json });
    if (route === '/set') return ok();
    if (body.restore) {
      if (this.resumed) return ok();
      const { amount, spaces, cards, outgoing } = body.restore;
      this.spaces = spaces;
      this.cards = cards;
      this.beside = [...spaces, ...cards].reduce((a, row) => a + units(row[1]), 0n);
      this.free += units(amount) - this.beside;
      for (const m of this.moves)
        if (outgoing.includes(m.id) && !m.sent && !m.at.has(this.id)) {
          this.free -= m.amount;
          m.at.add(this.id);
        }
      this.resumed = true;
      return ok();
    }
    if (route === '/fund') {
      const before = this.funded.get(body.fundId);
      if (before !== undefined && before !== body.amount) return { status: 409, json: { error: 'bank.partner_move_conflict' } };
      if (before === undefined) this.free += BigInt(body.amount.replace('.', ''));
      this.funded.set(body.fundId, body.amount);
      return ok();
    }
    assert.equal(route, '/standing');
    if (body.since !== undefined && body.since < this.first) {
      this.first = body.since;
      this.poll();
    }
    if (!this.asked) {
      this.asked = true;
      return { status: 409, json: { error: 'bank.partner_unavailable' } };
    }
    const sum = (rows) => rows.reduce((all, one) => all + one.amount, 0n);
    return ok({
      head: this.read,
      since: Math.max(this.first, this.read + 2 - CONFIRMATIONS),
      commitments: {
        spaces: this.spaces,
        cards: this.cards,
        outgoing: this.moves.filter((m) => !m.sent && m.at.has(this.id)).map((m) => m.id),
      },
      free: usd(this.free),
      beside: usd(this.beside),
      waiting: usd(this.seen(true)),
      leaving: usd(sum(this.moves.filter((one) => !one.sent && one.at.has(this.id)))),
      seen: usd(this.seen(false)),
      sent: usd(sum(this.moves.filter((one) => one.sent))),
    });
  };
}

async function world(t) {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'kept-'));
  const user = randomUUID();
  const w = { state, user, chain: new Chain(), moves: [] };
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: w.chain.answer(JSON.parse(body)) ?? null }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    fs.rmSync(state, { recursive: true, force: true });
  });
  fs.writeFileSync(
    path.join(state, 'test-chain.json'),
    JSON.stringify({ rpcUrl: `http://127.0.0.1:${server.address().port}`, tokens: { USD: { address: TOKEN } } }),
  );
  w.startBank = () => (w.bank = new Bank(w.chain, w.moves, user));
  w.startBank();
  /** One round of the beta's loop: what is kept, and then the grant that an invited person gets at every new bank. */
  w.pass = async (more = {}) => {
    const whole = keptWhole(state);
    await keepFilled({ state, bank: w.bank.id, partner: async () => w.bank.door, log: () => {}, pause: () => {}, ...more });
    if (!w.grant) return;
    const granted = { [user]: { token: 'one', partnerAt: 'before', partnerInstance: w.grantedAt } };
    for (const { userId } of planPartner({ granted, tokens: new Set(['one']), bankInstance: w.bank.id, whole })) {
      await w.bank.door('/fund', { owner: userId, fundId: 'beta-invite:v2', assetId: 'USDC', amount: w.grant });
      w.grantedAt = w.bank.id;
    }
  };
  w.kept = () => JSON.parse(fs.readFileSync(path.join(state, 'active-account-kept.json'), 'utf8'))[WALLET];
  /** What the person has in both places, once the bank has read the chain. */
  w.all = async () => {
    w.bank.poll();
    const { json } = await w.bank.door('/standing', { owner: user });
    return w.chain.at(slotOf(WALLET)) + [json.free, json.beside, json.waiting, json.leaving].reduce((sum, one) => sum + units(one), 0n);
  };
  return w;
}
const units = (text) => {
  const [whole, part = ''] = text.split('.');
  return BigInt(whole) * 1_000_000n + BigInt(part.padEnd(6, '0'));
};

test('whatever moves and whatever starts again, a wallet and its Spending hold together what they held', async (t) => {
  let seed = 20_261_224;
  const dice = (n) => (seed = (seed * 48_271) % 2_147_483_647) % n;
  const w = await world(t);
  const [usdAtFirst, spendingAtFirst] = [14_178_000_001n, 2_400_000_000n];
  remember(w.state, WALLET, { user: w.user, usd: usdAtFirst, spending: spendingAtFirst });
  await w.pass();
  assert.equal(await w.all(), usdAtFirst + spendingAtFirst);
  const seen = new Set();
  for (let i = 0; i < 150; i++) {
    const what = ['in', 'in', 'out', 'out', 'lost', 'again', 'blocks', 'pass', 'bank', 'bank', 'chain', 'space', 'space'][dice(13)];
    const some = BigInt(1 + dice(900_000_000));
    seen.add(what);
    if (what === 'in' && w.chain.at(slotOf(WALLET)) >= some) w.chain.pay(WALLET, spendingOf(w.user), some);
    if (what === 'out') w.bank.payOut(randomUUID(), some);
    if (what === 'lost') w.bank.payOut(randomUUID(), some, { lost: true });
    if (what === 'again') for (const one of w.moves.filter((each) => !each.sent)) w.bank.payOut(one.id, one.amount);
    if (what === 'space') w.bank.setAside(dice(3) ? some : -some);
    if (what === 'blocks') for (let n = dice(15); n >= 0; n--) w.chain.mine();
    if (what === 'bank') w.startBank();
    if (what === 'chain') {
      // the whole stack goes down right after a look, and the chain comes back empty
      await w.pass();
      w.chain = new Chain();
      w.startBank();
    }
    // the bank reads the chain in its own time, so a look can come before it has
    if (dice(2) === 0) w.bank.poll();
    if (what === 'pass' || what === 'bank' || what === 'chain') {
      await w.pass();
      assert.equal(await w.all(), usdAtFirst + spendingAtFirst, `after ${i} steps, the last one "${what}"`);
    }
  }
  assert.equal(seen.size, 9);
});

/** The chain's own list, as `paidList` writes it, and the chain that pays what stands on it and it doesn't have: each name once on every chain. */
function listOf(w) {
  const file = path.join(w.state, 'test-chain-paid.jsonl'),
    paid = new WeakMap();
  const lines = () =>
    fs.existsSync(file)
      ? fs
          .readFileSync(file, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((one) => JSON.parse(one))
      : [];
  const pay = () => {
    const had = paid.get(w.chain) ?? new Set();
    paid.set(w.chain, had);
    for (const { key, to, amount } of lines().filter((one) => !had.has(one.key))) {
      had.add(key);
      w.chain.mine((next) => next.set(slotOf(to), w.chain.at(slotOf(to)) + BigInt(amount)));
    }
  };
  const list = {
    /** Written down first and made after, as the chain does it. */
    write: (amount, to = WALLET) =>
      fs.appendFileSync(file, `${JSON.stringify({ key: randomUUID(), to, asset: 'USDC', amount: String(amount) })}\n`),
    bring: (amount, to) => (list.write(amount, to), pay()),
    forgotten: async () => pay(),
  };
  return list;
}

// Catches: $1,000 that went from Spending into the wallet, twice there or not at all on a chain that starts from nothing.
test('a filled wallet has what it held and what was paid in since, once, on a chain that starts from nothing', async (t) => {
  // Catches: $1,500 that became $2,500, where the chain and the bank both started again before anybody had looked at the move home.
  for (const [isSeen, isBankNew] of [
    [true, true],
    [true, false],
    [false, true],
    [false, false],
  ]) {
    const w = await world(t),
      list = listOf(w),
      { forgotten } = list;
    remember(w.state, WALLET, { user: w.user, usd: 500_000_000n, spending: 1_000_000_000n });
    list.bring(70_000_000n, `0x${'cd'.repeat(20)}`);
    await w.pass({ forgotten });
    // Home it goes, and once the next look sees it there, once the chain is gone before that.
    assert.ok(w.bank.payOut(randomUUID(), 1_000_000_000n));
    w.chain.mine((next) => next.set(slotOf(WALLET), w.chain.at(slotOf(WALLET)) - 1_000_000_000n));
    list.bring(1_000_000_000n);
    if (isSeen) await w.pass({ forgotten });
    w.chain = new Chain();
    if (isBankNew) w.startBank();
    for (let i = 0; i < 2; i++) {
      await w.pass({ forgotten });
      await forgotten();
      assert.equal(w.chain.at(slotOf(WALLET)), 1_500_000_000n, `seen: ${isSeen}, a new bank: ${isBankNew}`);
      assert.equal(await w.all(), 1_500_000_000n, `in both places, seen: ${isSeen}, a new bank: ${isBankNew}`);
    }
  }
});

test('whatever is paid in while a filled wallet is put back is in it as well, also when that breaks off and starts again', async (t) => {
  const w = await world(t),
    list = listOf(w);
  remember(w.state, WALLET, { user: w.user, usd: 1_200_000_000n, spending: 0n });
  list.bring(200_000_000n);
  await w.pass(list);
  assert.equal(w.kept().usd, '1400000000');
  w.chain = new Chain();
  // One that comes after the last look, one right after the list was paid, and one that is written down and not made yet.
  list.write(50_000_000n);
  let more = [30_000_000n, 20_000_000n];
  const meanwhile = async () => {
    await list.forgotten();
    const [now] = more;
    if (now) list.write(now);
    more = more.slice(1);
  };
  const file = path.join(w.state, 'active-account-kept.json'),
    before = fs.readFileSync(file);
  await w.pass({ forgotten: meanwhile });
  assert.equal(w.chain.at(slotOf(WALLET)), 1_500_000_000n);
  // It broke off after the wallet was set: the sign that it was filled is missing, and nothing was written down.
  w.chain.gas.clear();
  fs.writeFileSync(file, before);
  await w.pass(list);
  await list.forgotten();
  assert.equal(w.chain.at(slotOf(WALLET)), 1_500_000_000n);
  w.chain = new Chain();
  await w.pass({ forgotten: async () => Promise.reject(new Error('the chain is not there yet')) }).catch(() => {});
  assert.equal(w.chain.at(slotOf(WALLET)), 0n, 'while the list cannot be paid the wallet waits');
  await w.pass(list);
  assert.equal(w.chain.at(slotOf(WALLET)), 1_500_000_000n);
});

// Catches: a chain put back to a copy that lacks a payment, looked at before it has paid that again, and remembered as if the payment were in it.
test('a look waits until a chain that was put back has paid its list', async (t) => {
  const w = await world(t),
    list = listOf(w);
  remember(w.state, WALLET, { user: w.user, usd: 100_000_000n, spending: 0n });
  list.bring(40_000_000n);
  await w.pass(list);
  const copy = Object.assign(new Chain(), { gas: new Map(w.chain.gas) });
  copy.mine((next) => next.set(slotOf(WALLET), 100_000_000n));
  w.chain = copy;
  await w.pass(list);
  w.chain = new Chain();
  await w.pass(list);
  assert.equal(w.chain.at(slotOf(WALLET)), 140_000_000n);
});

test('a loop that broke off right after it gave the money back gives it once', async (t) => {
  const w = await world(t);
  remember(w.state, WALLET, { user: w.user, usd: 1_000_000_000n, spending: 500_000_000n });
  await w.pass();
  const before = fs.readFileSync(path.join(w.state, 'active-account-kept.json'));
  w.startBank();
  await w.pass();
  assert.ok(w.bank.payOut(randomUUID(), 120_000_000n));
  fs.writeFileSync(path.join(w.state, 'active-account-kept.json'), before);
  await w.pass();
  assert.equal(await w.all(), 1_500_000_000n);
  assert.equal(w.kept().spending, '380000000');
});

test('while the bank is away nothing is given and nothing is forgotten, and an emptied Spending stays empty', async (t) => {
  const w = await world(t);
  remember(w.state, WALLET, { user: w.user, usd: 1_000_000_000n, spending: 500_000_000n });
  await w.pass();
  assert.ok(w.bank.payOut(randomUUID(), 500_000_000n));
  await w.pass();
  assert.equal(w.kept().spending, '0');
  w.chain.pay(WALLET, spendingOf(w.user), 40_000_000n);
  const away = async () => {
    throw new Error('fetch failed');
  };
  await w.pass({ bank: 'starting', partner: async () => away });
  assert.deepEqual([w.kept().usd, w.kept().spending], ['1460000000', '40000000']);
  await w.pass({ bank: 'starting', partner: away });
  w.startBank();
  await w.pass();
  assert.equal(await w.all(), 1_500_000_000n);
  w.chain.pay(WALLET, spendingOf(w.user), 1n);
  assert.equal(await w.all(), 1_500_000_000n);
});

test('the grant that an invited person has as well is given once, and not on top of itself with every start', async (t) => {
  const w = await world(t);
  w.grant = '1000.000000';
  remember(w.state, WALLET, { user: w.user, usd: 1_000_000_000n, spending: 500_000_000n });
  await w.pass();
  assert.equal(await w.all(), 2_500_000_000n);
  await w.pass();
  for (let i = 0; i < 3; i++) {
    w.startBank();
    await w.pass();
    await w.pass();
    assert.equal(await w.all(), 2_500_000_000n);
  }
});

test('a restart keeps each Space and each card hold out of free Spending, even on a repeated restore', async (t) => {
  const w = await world(t);
  remember(w.state, WALLET, { user: w.user, usd: 0n, spending: 80_000_000n });
  await w.pass();
  w.bank.setAside(50_000_000n);
  await w.pass();
  w.startBank();
  await w.pass();
  assert.equal(w.bank.free, 30_000_000n);
  assert.deepEqual(w.bank.spaces, [['rent', '50']]);
  w.bank.cards = [
    ['card.partner.hold:a', '7.000001'],
    ['card.partner.hold:b', '2'],
  ];
  w.bank.beside += 9_000_001n;
  w.bank.free -= 9_000_001n;
  await w.pass();
  const before = fs.readFileSync(path.join(w.state, 'active-account-kept.json'));
  w.startBank();
  await w.pass();
  fs.writeFileSync(path.join(w.state, 'active-account-kept.json'), before);
  await w.pass();
  assert.equal(w.bank.free, 20_999_999n);
  assert.deepEqual(w.bank.spaces, [['rent', '50']]);
  assert.deepEqual(w.bank.cards, [
    ['card.partner.hold:a', '7.000001'],
    ['card.partner.hold:b', '2'],
  ]);
  assert.equal(await w.all(), 80_000_000n);
});

test('money waiting in both directions stays pending until confirmation or retry', async (t) => {
  const w = await world(t);
  remember(w.state, WALLET, { user: w.user, usd: 1_000_000n, spending: 8_000_000n });
  await w.pass();
  w.chain.pay(WALLET, spendingOf(w.user), 1_000_000n);
  w.bank.poll();
  const id = randomUUID();
  w.bank.payOut(id, 3_000_000n, { lost: true });
  await w.pass();
  w.startBank();
  await w.pass();
  assert.equal(w.bank.free, 5_000_000n);
  assert.equal(w.bank.seen(true), 1_000_000n);
  assert.ok(w.bank.payOut(id, 3_000_000n));
  assert.equal(w.bank.free, 5_000_000n);
  for (let i = 0; i < CONFIRMATIONS; i++) w.chain.mine();
  await w.pass();
  assert.equal(await w.all(), 9_000_000n);
  assert.equal(w.bank.free, 6_000_000n);
});

test('a total saved before Spaces were recorded still loads once and the next save records the split', async (t) => {
  const w = await world(t);
  remember(w.state, WALLET, { user: w.user, usd: 0n, spending: 80_000_000n });
  await w.pass();
  const file = path.join(w.state, 'active-account-kept.json');
  const old = w.kept();
  delete old.commitments;
  delete old.since;
  fs.writeFileSync(file, JSON.stringify({ [WALLET]: old }));
  w.startBank();
  await w.pass();
  assert.equal(w.bank.free, 80_000_000n);
  w.bank.setAside(50_000_000n);
  await w.pass();
  assert.deepEqual(w.kept().commitments.spaces, [['rent', '50']]);
});

test('one person whose money cannot be put back now keeps nobody else waiting', async (t) => {
  const w = await world(t);
  const other = randomUUID();
  const OTHER = `0x${'7'.repeat(40)}`;
  remember(w.state, OTHER, { user: other, usd: 0n, spending: 20_000_000n });
  remember(w.state, WALLET, { user: w.user, usd: 0n, spending: 80_000_000n });
  let refuses = true;
  const given = [];
  const door = async (route, body) => {
    if (body.owner === w.user) return w.bank.door(route, body);
    if (refuses) return { status: 404, json: {} };
    if (route === '/fund') given.push(body.amount);
    return route === '/standing' ? { status: 404, json: {} } : { status: 200, json: {} };
  };
  await assert.rejects(w.pass({ partner: async () => door }), /filled account 1: the TEST partner refused \/set: 404/);
  assert.equal(w.bank.free, 80_000_000n);
  // The next pass gives it to them, and nobody gets theirs twice.
  refuses = false;
  await w.pass({ partner: async () => door });
  assert.deepEqual(given, ['20.000000']);
  assert.equal(await w.all(), 80_000_000n);
});
