#!/usr/bin/env node
/**
 * A beta person's dollars lie in their own wallet, not at the TEST partner (project-state#6140). Here is what the beta does for it, all with play money:
 * the first dollars of somebody new come straight into the wallet; what lay in Spending goes there, once and to the cent; and whatever still arrives in
 * Spending for somebody whose dollars are home follows by itself.
 *
 *   plan            every account before and after, written into a private file; nothing moves
 *   move <n|all>    the next ones go home, each checked on the chain and in the bank's book before the one after it starts
 *   check           every move that was ever made, looked at again
 *   back <n|all>    the way back: the same dollars into Spending, for those who went last
 *
 * Every move has its name and amount written down before anybody is asked for it. A crash in between, or an answer that got lost, asks for the very same
 * again, and the bank, and the chain behind it, take each name once.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spendingOf } from './active-account-kept.mjs';
import { roomPaths } from './beta-rooms.mjs';

const SELF = fileURLToPath(import.meta.url);
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const word = (hex) => hex.replace(/^0x/, '').toLowerCase().padStart(64, '0');
export const homeFile = (root) => path.join(root, 'home.json');
export const atHome = (env = process.env) => env.LOCAL_STACK_DOLLARS_AT_HOME === 'on';
export const dollars = (units) =>
  `${units < 0n ? '-' : ''}${(units < 0n ? -units : units) / 1_000_000n}.${String((units < 0n ? -units : units) % 1_000_000n).padStart(6, '0')}`;
export function unitsOf(amount) {
  const [, whole, part = ''] = /^(\d+)(?:\.(\d{1,6}))?$/.exec(amount) ?? [];
  if (whole === undefined) throw new Error('an amount finer than the TEST dollar');
  return BigInt(whole) * 1_000_000n + BigInt(part.padEnd(6, '0'));
}

const NOBODY = () => ({ kind: 'intafaced-beta-home', label: 'TEST beta: whose play dollars lie in their own wallet', people: {} });
export const readHome = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : NOBODY());
function write(file, value) {
  const next = `${file}.${process.pid}.tmp`;
  const fd = fs.openSync(next, 'w', 0o600);
  try {
    fs.writeFileSync(fd, `${JSON.stringify(value, null, 2)}\n`);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(next, file);
}
const PAUSE = new Int32Array(new SharedArrayBuffer(4));
/**
 * Changes one person in the file as it is right now, and gives back what `how` gives. The tool and the beta's own round both write here, so only one at a
 * time does, and nobody holds what they read while they wait for the bank.
 */
export function change(file, user, how) {
  const lock = `${file}.lock`;
  for (const until = Date.now() + 10_000; ; Atomics.wait(PAUSE, 0, 0, 20))
    try {
      fs.closeSync(fs.openSync(lock, 'wx', 0o600));
      break;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      if (Date.now() > until)
        throw new Error(`${lock} is held: somebody stopped in the middle of writing. Look at the file, then remove the lock`);
    }
  try {
    const state = readHome(file),
      one = (state.people[user] ??= { since: new Date().toISOString(), moves: [] }),
      said = how(one);
    write(file, state);
    return said;
  } finally {
    fs.rmSync(lock, { force: true });
  }
}
/** Asked for, and nobody has heard yet what came of it. */
const isOpen = (m) => !m.sentAt && !m.dropped;
const isSent = (m) => !!m.sentAt;

/** The name of somebody's nth move, always the same: whoever asks twice asks for one. */
export function moveId(user, n) {
  const hex = createHash('sha256').update(`INTAFACED TEST beta, dollars go home:${user}:${n}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** What stops somebody's dollars from going home now, in words, or null. */
export function staysFor({ free, wallet, monthly }) {
  if (free < 0n) return 'the book is below zero';
  if (free === 0n) return 'nothing lies free';
  if (!wallet) return 'no wallet yet';
  return monthly ? 'a bill goes from Spending every month' : null;
}

/** One line for everybody the bank knows. `after` is what the move would leave, and the sum never changes. */
export async function planHome({ book, wallets, monthly, holds }) {
  const out = [];
  for (const [user, { free, aside }] of book) {
    const wallet = wallets.get(user) ?? null,
      has = wallet ? await holds(wallet) : 0n,
      stays = staysFor({ free, wallet, monthly: monthly.has(user) }),
      goes = stays === null ? free : 0n;
    const before = { spending: free, aside, wallet: has },
      after = { spending: free - goes, aside, wallet: has + goes };
    const sum = (one) => one.spending + one.aside + one.wallet;
    if (sum(before) !== sum(after)) throw new Error('a total would change');
    out.push({ user, goes, stays, before, after });
  }
  return out;
}

/**
 * Brings what lies free in `user`'s Spending home. `ask` is the bank's own door for the stack's tools. Gives the move, or null where nothing lay there.
 * The state is written before the bank is asked and after it has answered, never in between.
 */
export async function bringHome({ file, user, wallet, free, ask, paid, now = () => new Date().toISOString() }) {
  const move = change(file, user, (one) => {
    if (one.stays) return null;
    const open = one.moves.find(isOpen);
    if (open || free <= 0n) return open ?? null;
    const next = { id: moveId(user, one.moves.length + 1), wallet, amount: dollars(free), askedAt: now() };
    one.moves.push(next);
    return next;
  });
  if (!move) return null;
  const note = (more) =>
    change(file, user, (one) =>
      Object.assign(
        one.moves.find((m) => m.id === move.id),
        more,
      ),
    );
  const said = await ask('/home', { owner: user, moveId: move.id, wallet: move.wallet, amount: move.amount });
  // They spent some of it meanwhile. The partner made nothing under this name, whether the bank has written the wish down or not.
  if (said.status === 409 && said.json?.error === 'bank.own_move_above_free') return (note({ dropped: now() }), null);
  if (said.status !== 200 || said.json?.status !== 'sent')
    throw Object.assign(
      new Error(`the bank didn't send it home: ${said.status} ${said.json?.error ?? ''} ${said.status >= 500 ? said.json?.message : ''}`),
      {
        later: !(said.status < 500),
      },
    );
  const sent = note({ sentAt: now(), tx: said.json.deliveryTx });
  await paid(sent);
  return sent;
}

/** The TEST chain on this machine, as far as money goes home and back on it. */
export async function homeChain(stateDir) {
  const { rpcUrl, tokens } = JSON.parse(fs.readFileSync(path.join(stateDir, 'test-chain.json'), 'utf8'));
  if (!['127.0.0.1', 'localhost'].includes(new URL(rpcUrl).hostname)) throw new Error('refused: only a TEST chain on this machine');
  const rpc = async (method, params = [], within = 15_000) => {
    const answer = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(within),
    });
    const { result, error } = await answer.json();
    if (error) throw new Error(`the TEST chain refused ${method}: ${error.message}`);
    return result;
  };
  if (!/^anvil/i.test(await rpc('web3_clientVersion'))) throw new Error('refused: this is not the TEST chain');
  const token = tokens.USD.address;
  const holds = async (who, block = 'latest') => BigInt(await rpc('eth_call', [{ to: token, data: `0x70a08231${word(who)}` }, block]));
  const isPaid = (log, from, to, units) =>
    log.address.toLowerCase() === token.toLowerCase() &&
    log.topics[0] === TRANSFER &&
    (!from || log.topics[1] === `0x${word(from)}`) &&
    log.topics[2] === `0x${word(to)}` &&
    BigInt(log.data) === units;
  return {
    holds,
    /** Throws unless this very transaction brought exactly this much into this wallet. */
    async paid({ tx, wallet, amount }) {
      const receipt = await rpc('eth_getTransactionReceipt', [tx]);
      if (receipt?.status !== '0x1') throw new Error('the chain has no such payment');
      if (receipt.logs.filter((log) => isPaid(log, null, wallet, unitsOf(amount))).length !== 1)
        throw new Error('the payment on the chain is another one');
    },
    /** The same dollars out of the wallet, to where this person's Spending takes money in. Found again if it was sent before and nobody heard. */
    async back({ wallet, user, units, since }) {
      const to = spendingOf(user);
      const made = await rpc('eth_getLogs', [
        { address: token, fromBlock: since, toBlock: 'latest', topics: [TRANSFER, `0x${word(wallet)}`, `0x${word(to)}`] },
      ]);
      const before = made.find((log) => isPaid(log, wallet, to, units));
      if (before) return before.transactionHash;
      const gas = await rpc('eth_getBalance', [wallet, 'latest']);
      await rpc('anvil_impersonateAccount', [wallet]);
      try {
        await rpc('anvil_setBalance', [wallet, '0xde0b6b3a7640000']);
        const tx = await rpc('eth_sendTransaction', [
          { from: wallet, to: token, data: `0xa9059cbb${word(to)}${word(units.toString(16))}` },
        ]);
        for (let i = 0; i < 100; i++) {
          const receipt = await rpc('eth_getTransactionReceipt', [tx]);
          if (receipt) {
            if (receipt.status !== '0x1') throw new Error('the way back was refused by the chain');
            return tx;
          }
          await new Promise((done) => setTimeout(done, 200));
        }
        throw new Error('the way back is not in a block yet');
      } finally {
        await rpc('anvil_setBalance', [wallet, gas]);
        await rpc('anvil_stopImpersonatingAccount', [wallet]);
      }
    },
    head: () => rpc('eth_blockNumber'),
    longAsk: (method, params, within = 0) => rpc(method, params, Math.max(120_000, within)),
  };
}

/** The way back for one person: everything that went home, or what is left of it, into Spending. From then on their dollars stay there. */
export async function bringBack({ file, user, chain, now = () => new Date().toISOString() }) {
  const one = readHome(file).people[user];
  if (!one) return null;
  if (one.moves.some(isOpen)) throw new Error('a move home is still open: finish it first');
  const went = one.moves.filter(isSent);
  if (!one.back && !went.length) return null;
  if (!one.back) {
    const wallet = went.at(-1).wallet,
      sum = went.reduce((all, m) => all + unitsOf(m.amount), 0n),
      has = await chain.holds(wallet),
      units = has < sum ? has : sum,
      since = await chain.head();
    change(file, user, (it) => {
      if (it.moves.some(isOpen) || it.moves.length !== one.moves.length) throw new Error('something else went home meanwhile: ask again');
      it.stays = true;
      it.back ??= { wallet, amount: dollars(units), short: dollars(sum - units), since, askedAt: now() };
    });
  }
  const { back } = readHome(file).people[user];
  if (back.sentAt) return back;
  const units = unitsOf(back.amount);
  const tx = units > 0n ? await chain.back({ wallet: back.wallet, user, units, since: back.since }) : null;
  return change(file, user, (it) => Object.assign(it.back, { ...(tx && { tx }), sentAt: now() }));
}

/**
 * The bank looks for dollars that come in only where somebody has asked after them since it started. So it is asked about each of these people, until their
 * dollars stand in its book under this very payment. Somebody whose dollars aren't there in time is still open, and the next call goes on with them.
 */
export async function untilThere({ file, users, ask, inBook, pause = 1_000, tries = 180, now = () => new Date().toISOString() }) {
  const open = () => users.filter((user) => !readHome(file).people[user].back.thereAt);
  for (let i = 0; open().length; i++) {
    if (i === tries) throw new Error(`${open().length} who went back don't have it in Spending yet: ask again`);
    if (i) await new Promise((done) => setTimeout(done, pause));
    const there = inBook();
    for (const user of open()) {
      const { tx } = readHome(file).people[user].back;
      if (!tx || there.has(tx)) change(file, user, (it) => Object.assign(it.back, { thereAt: now() }));
      else if (i % 20 === 0) await ask('/standing', { owner: user });
    }
  }
}

/** Whose first dollars come into the wallet: granted, and never given anything at the TEST partner. Somebody without a wallet waits for it. */
export const planFirst = ({ granted, tokens, wallets }) =>
  Object.entries(granted)
    .filter(([user, g]) => tokens.has(g.token) && !g.partnerAt && !g.homeAt && wallets.has(user))
    .map(([user, g]) => ({ user, wallet: g.homeWallet ?? wallets.get(user), amount: g.amount }));

/** Kept under the person's own name, so that it is paid once however often it is asked for. */
export const firstKey = (user) => `beta-first-dollars:v1:${user}`;
export async function payFirst({ url, user, wallet, amount }) {
  const res = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ to: wallet, asset: 'USDC', amount, key: firstKey(user) }),
    signal: AbortSignal.timeout(60_000),
  });
  const said = await res.json().catch(() => ({}));
  if (res.status !== 200) throw new Error(`the TEST chain didn't pay it: ${res.status} ${String(said.error ?? '').slice(0, 160)}`);
  return said.hash;
}

/** The chain pays again whatever it was paid after it was kept last, each payment under its own name. Gives how many, or throws. */
export async function payForgotten(url) {
  const res = await fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60_000) });
  const said = await res.json().catch(() => ({}));
  if (res.status !== 200)
    throw new Error(`the TEST chain couldn't make good what it forgot: ${said.error ?? `${said.failed} payments are open`}`);
  return said.again;
}

export async function stack(root, checkout) {
  const load = (file) => import(pathToFileURL(path.join(checkout, 'tooling', file)).href);
  const [gates, invited, { chainKeptPath, keepChain }, { CHAIN_HOST, CHAIN_PORTS }] = await Promise.all([
    load('scripts/local-test-gates.mjs'),
    load('beta/beta-invited.mjs'),
    load('scripts/local-test-chain-kept.mjs'),
    load('scripts/local-test-facts.mjs'),
  ]);
  const { stateDir } = gates.gatePaths();
  const secrets = JSON.parse(fs.readFileSync(gates.gatePaths().secrets, 'utf8'));
  const chain = await homeChain(stateDir);
  // On the beta savings are a room of their own, with its own word for its tables.
  const room = path.join(roomPaths(root).rooms, 'savings', 'db-password'),
    savings = fs.existsSync(room) ? { pgService: fs.readFileSync(room, 'utf8').trim() } : secrets;
  const read = () => ({
    book: gates.spendingBook(secrets),
    wallets: gates.walletsOf(secrets),
    monthly: gates.monthlyFromSpending(secrets),
    savers: gates.savesByItself(savings),
  });
  const inBook = () => gates.paidIntoSpending(secrets);
  let door = null;
  const ready = async () => (door ??= invited.partnerToolDoor(await gates.makeContext({ log: () => {} })));
  const ask = async (...call) => (await ready())(...call);
  /** Everybody who isn't one of our own testers goes after them: what goes wrong is seen before it reaches a person. */
  const guests = () => {
    const tokens = invited.readInvited(invited.invitedPaths(root).invited);
    const ours = ({ email }) => /@local-test\.invalid$/i.test(email) && invited.agentsInvite(invited.invitedOwner(email, tokens));
    return new Set(
      gates
        .listAccountsAndTiers(secrets)
        .users.filter((u) => !ours(u))
        .map((u) => u.id),
    );
  };
  /** What a payment is called on the chain now. The chain may have made it again after a crash, and makes it again here if it has forgotten it. */
  const called = async ({ id, wallet, amount }) => {
    const res = await fetch(`http://${CHAIN_HOST}:${CHAIN_PORTS.relay}/payin-deliver`, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ to: wallet, asset: 'USDC', amount, key: `bank.transfer.own-move:${id}:1` }),
      signal: AbortSignal.timeout(60_000),
    });
    const said = await res.json().catch(() => ({}));
    if (res.status !== 200) throw new Error(`the TEST chain doesn't know it: ${res.status} ${said.error ?? ''}`);
    return said.hash;
  };
  /** The chain's copy is minutes old, on a full machine up to a quarter of an hour. So one is made now: then no crash takes back what was just done. */
  const keepNow = async () => {
    const at = Date.now(),
      { block } = await keepChain({ ask: chain.longAsk, file: chainKeptPath(stateDir) });
    console.log(`the TEST chain is kept as it is at block ${block} (${Math.round((Date.now() - at) / 100) / 10} s)`);
  };
  return { file: homeFile(root), chain, read, inBook, ready, ask, guests, called, keepNow };
}

const sumOf = (rows, of) => rows.reduce((all, one) => all + of(one), 0n);
const whole = (one) => one.spending + one.aside + one.wallet;

export async function plan({ root, checkout, open = stack }) {
  const { chain, read, file } = await open(root, checkout);
  const now = read(),
    rows = await planHome({ ...now, holds: chain.holds });
  const at = new Date().toISOString();
  const text = (one) => ({
    spending: dollars(one.spending),
    aside: dollars(one.aside),
    wallet: dollars(one.wallet),
    all: dollars(whole(one)),
  });
  const to = path.join(root, `home-plan-${at.replace(/[:.]/g, '')}.json`);
  write(to, { at, people: rows.map((r) => ({ ...r, goes: dollars(r.goes), before: text(r.before), after: text(r.after) })) });
  const why = Map.groupBy(
    rows.filter((r) => r.stays),
    (r) => r.stays,
  );
  const home = readHome(file).people;
  console.log(`${rows.length} accounts, $${dollars(sumOf(rows, (r) => whole(r.before)))} in Spending and wallets before`);
  console.log(
    `${rows.filter((r) => !r.stays).length} would go home with $${dollars(sumOf(rows, (r) => r.goes))}; ${Object.keys(home).length} are home`,
  );
  const pots = rows.filter((r) => r.before.aside !== 0n),
    saves = rows.filter((r) => !r.stays && now.savers.has(r.user));
  console.log(
    `  $${dollars(sumOf(pots, (r) => r.before.aside))} set aside by ${pots.length} for a payment on its way stays there until that is done`,
  );
  if (saves.length) console.log(`  ${saves.length} of them have savings that fill by themselves from the wallet: they go last`);
  const filled = filledIn(root),
    byHand = rows.filter((r) => !r.stays && filled.has(r.user));
  if (byHand.length) console.log(`  ${byHand.length} of them were filled by hand: they go only with --filled`);
  for (const [words, list] of why)
    console.log(`  ${list.length} stay: ${words} ($${dollars(sumOf(list, (r) => r.before.spending + r.before.aside))} there)`);
  console.log(
    `$${dollars(sumOf(rows, (r) => whole(r.after)))} after; ${rows.filter((r) => whole(r.before) !== whole(r.after)).length} totals change`,
  );
  console.log(`every account: ${to}`);
}

/** Whom somebody filled by hand: another tool looks after what lies there, so they go only when `--filled` says so. */
const filledIn = (root) => {
  const file = path.join(root, 'state', 'active-account-kept.json');
  return new Set(fs.existsSync(file) ? Object.values(JSON.parse(fs.readFileSync(file, 'utf8'))).map((kept) => kept.user) : []);
};
/** Whose savings fill by themselves go after the others, then the filled ones, and at the very end our guests. */
const last = (savers, filled, guests) => {
  const rank = (r) => (guests.has(r.user) ? 4 : filled.has(r.user) ? 3 : savers.has(r.user) ? 2 : r.goes === 1_000_000_000n ? 0 : 1);
  return (a, b) => rank(a) - rank(b);
};

/** While the TEST chain writes itself out it answers nobody, for ten seconds or so. The same move under the same name is asked for again after that. */
async function patient(ask, { tries = 6, pause = 5_000 } = {}) {
  for (let i = 1; ; i++)
    try {
      return await ask();
    } catch (err) {
      if (!err.later || i === tries) throw err;
      await new Promise((done) => setTimeout(done, pause));
    }
}

export async function move({ root, checkout, many, only, withFilled, open = stack }) {
  if (!atHome()) throw new Error('LOCAL_STACK_DOLLARS_AT_HOME is not on: here dollars stay in Spending');
  const { chain, read, ready, ask, file, guests, keepNow } = await open(root, checkout);
  // Whoever may not ask the bank finds out before a move is written down: the beta's own round would finish that one.
  await ready?.();
  const first = read(),
    filled = filledIn(root),
    rows = await planHome({ ...first, holds: chain.holds });
  const isHalfway = (user) => !!readHome(file).people[user]?.moves.some(isOpen);
  const next = rows
    .filter((r) => (!only || r.user === only) && (withFilled || !filled.has(r.user)))
    .filter((r) => isHalfway(r.user) || (!r.stays && !readHome(file).people[r.user]))
    .sort(last(first.savers, filled, guests()))
    .slice(0, many);
  let [sent, went] = [0n, 0];
  for (const [i, { user }] of next.entries()) {
    // Read again for each: the list is as old as the ones before it took.
    const now = read(),
      { free } = now.book.get(user),
      wallet = now.wallets.get(user);
    // One that broke off halfway is finished under its own name. Part of it may be on its way, so it has no total to compare.
    const halfway = isHalfway(user);
    if (!halfway && staysFor({ free, wallet, monthly: now.monthly.has(user) })) continue;
    const all = async ({ free: lies, aside }) => lies + aside + (await chain.holds(wallet));
    const before = await all(now.book.get(user));
    const made = await patient(() => bringHome({ file, user, wallet, free, ask, paid: chain.paid }));
    if (!made) continue;
    went += 1;
    sent += unitsOf(made.amount);
    const after = await all(read().book.get(user));
    if (after !== before && !halfway)
      throw new Error(
        `account ${i + 1} of this round had $${dollars(before)} and has $${dollars(after)}. Stopped: look at it before the next one`,
      );
  }
  if (went) await keepNow();
  console.log(
    `${went} went home with $${dollars(sent)}. Each one's total was read before and after, in the bank's book and on the chain: the same`,
  );
}

export async function check({ root, checkout, open: opens = stack }) {
  const { chain, read, file, called } = await opens(root, checkout);
  const { book } = read();
  let [people, sum, open, left, again] = [0, 0n, 0, 0n, 0];
  for (const [user, one] of Object.entries(readHome(file).people)) {
    people += 1;
    for (const m of one.moves.filter((each) => isOpen(each) || isSent(each))) {
      if (!m.sentAt) {
        open += 1;
        continue;
      }
      await chain.paid(m).catch(async () => {
        const tx = await called(m);
        await chain.paid({ ...m, tx });
        change(file, user, (it) =>
          Object.assign(
            it.moves.find((each) => each.id === m.id),
            { tx },
          ),
        );
        again += 1;
      });
      sum += unitsOf(m.amount);
    }
    if (!one.stays) left += book.get(user)?.free ?? 0n;
  }
  console.log(
    `${people} are home. Every payment is on the chain: $${dollars(sum)}. ${open} still open. $${dollars(left)} of theirs lies in Spending`,
  );
  if (again) console.log(`${again} of them stand on the chain under another transaction, because it made them again after a stop`);
  if (open) process.exitCode = 1;
}

export async function back({ root, checkout, many, open = stack }) {
  const { chain, file, ask, inBook, keepNow } = await open(root, checkout);
  const went = Object.entries(readHome(file).people)
    .filter(([, one]) => !one.back?.thereAt && one.moves.some(isSent))
    .sort(([, a], [, b]) => String(b.since).localeCompare(String(a.since)))
    .slice(0, many);
  for (const [user, { back: before }] of went) {
    // The chain stopped after this one was sent, and neither it nor the bank has it: then it is sent again.
    const gone =
      before?.tx &&
      !inBook().has(before.tx) &&
      !(await chain.paid({ ...before, wallet: spendingOf(user) }).then(
        () => true,
        () => false,
      ));
    if (gone) change(file, user, (it) => void Object.assign(it.back, { tx: undefined, sentAt: undefined }));
    const done = await bringBack({ file, user, chain });
    console.log(
      `one is back with $${done.amount}${unitsOf(done.short) > 0n ? `, $${done.short} less than went home: they have spent it` : ''}`,
    );
  }
  // Kept before the bank is asked to take them in: from then on the same dollars can't come out of an older copy once more.
  await keepNow();
  await untilThere({ file, users: went.map(([user]) => user), ask, inBook });
  console.log(`${went.length} went back. Each payment stands in the bank's book and in the chain's kept copy`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  const [command, count] = process.argv.slice(2);
  const run = { plan, move, check, back }[command];
  const counts = command === 'move' || command === 'back';
  const many = count === 'all' ? Infinity : Number(count);
  const named = (name, or) => {
    const i = process.argv.indexOf(name);
    return i > 0 && process.argv[i + 1] ? path.resolve(process.argv[i + 1]) : or;
  };
  if (!run || (counts && !(many > 0))) {
    console.error(
      'usage: beta-home.mjs plan | move <n|all> | check | back <n|all> [--user <id>] [--filled] [--root <dir>] [--checkout <dir>]',
    );
    process.exit(2);
  }
  run({
    root: named('--root', path.join(os.homedir(), '.intafaced', 'beta')),
    checkout: named('--checkout', path.resolve(path.dirname(SELF), '..', '..')),
    many,
    withFilled: process.argv.includes('--filled'),
    only: process.argv.includes('--user') ? process.argv[process.argv.indexOf('--user') + 1] : null,
  }).catch((err) => {
    console.error(`beta-home: ${err.message}`);
    process.exit(1);
  });
}
