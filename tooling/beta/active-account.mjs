#!/usr/bin/env node
/**
 * Fills an account on the beta's play-money exchange with a trader's last three months, so that somebody who opens it sees a desk in full use.
 *   active-account.mjs read                   the real market's public past, once: its candles and funding, into the cache
 *   active-account.mjs fill --state <folder>  lives it again for each wallet named in ACTIVE_ACCOUNT_OWNERS, and puts it into that stack's file
 * That file belongs to one process, so the exchange stands still while `fill` runs. It works only on a test stack, which the beta is, and
 * the beta trades play money at real prices (project-state decision PR #5418). Whom it fills is said when it runs: no name and no address
 * stands in here. A filled account paid no builder fee and sent nothing through our trade service, so none of our figures counts its past.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HL_TESTNET_WALLET_NODE, practiceAccountsFile } from '../scripts/local-test-venue.mjs';
import { DAY, live, Past } from './active-account-life.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CACHE = path.join(os.homedir(), '.intafaced', 'active-account');
const ADDRESS = /^0x[0-9a-f]{40}$/;
const DAYS = 90;
/** The exchange forgets what was signed after four days (`actions`). Until then it tells whether somebody has used an account that was filled. */
const TOLD_FOR = 4 * DAY;

const COINS =
  'BTC ETH SOL HYPE xyz:NVDA LINK SUI XRP DOGE AVAX AAVE UNI NEAR ADA DOT LTC BNB ZEC ENA kPEPE WLD ONDO xyz:TSLA xyz:GOLD xyz:SP500'.split(
    ' ',
  );
/** What is open at the end: how much, since when, about what it has made, and how far its stop and target are. */
export const DESK = [
  { coin: 'BTC', side: 'buy', leverage: 10, size: 0.25, days: [1.2, 4.4], result: 0.021, stop: 0.045, target: 0.05 },
  { coin: 'ETH', side: 'sell', leverage: 5, size: 3, days: [0.4, 3.4], result: 0.02, stop: 0.055, target: 0.06 },
  { coin: 'SOL', side: 'buy', leverage: 5, size: 90, days: [1, 4.5], result: 0.04, stop: 0.06, target: 0.09, moved: true },
  { coin: 'HYPE', side: 'sell', leverage: 3, size: 110, days: [0.3, 2.4], result: 0.02, stop: 0.07, target: null },
  { coin: 'LINK', side: 'buy', leverage: 4, size: 480, days: [0.4, 2], result: -0.011, stop: null, target: 0.12 },
  // Little money behind it, so its liquidation is near: one to look at.
  { coin: 'xyz:NVDA', side: 'buy', leverage: 7, mode: 'isolated', size: 31, days: [0.3, 3.5], result: -0.02, stop: 0.03, target: 0.05 },
  { coin: 'SUI', side: 'sell', leverage: 3, size: 5200, days: [0.6, 3.6], result: 0.045, stop: 0.08, target: 0.1 },
];
export const WAITING = [
  { coin: 'BTC', side: 'sell', away: 0.022, size: 0.05, ago: 9, closesOnly: true },
  { coin: 'BTC', side: 'buy', away: -0.033, size: 0.1, ago: 14 },
  { coin: 'LINK', side: 'buy', away: -0.035, size: 260, ago: 7, partly: 0.35 },
  { coin: 'AVAX', side: 'buy', away: -0.04, size: 180, ago: 11, stop: -0.05 },
];

/** Only a test stack's own folder: what it says about itself is written by the stack when it is made. */
export function testStateOnly(state, env = process.env) {
  if (env.NODE_ENV === 'production' || (env.APP_ENV && !['dev', 'test'].includes(env.APP_ENV)))
    throw new Error('refused: this runs on a test stack and on the beta only');
  let kind = null;
  try {
    kind = JSON.parse(fs.readFileSync(path.join(state, 'LOCAL-TEST-STACK.json'), 'utf8')).kind;
  } catch {}
  if (kind !== 'intafaced-local-test-stack') throw new Error(`refused: ${state} is not a test stack's folder`);
  return state;
}

/** The packages' own builds, from the checkout this file stands in or the one that is named. */
async function builds(repo) {
  const from = (file) => import(pathToFileURL(path.join(repo, 'packages', file)).href);
  const need = createRequire(path.join(repo, 'packages', 'venue-practice', 'package.json'));
  const [practice, money, keys] = await Promise.all([
    from('venue-practice/dist/index.js'),
    from('ledger-client/dist/money.js'),
    import(pathToFileURL(need.resolve('viem/accounts')).href),
  ]);
  return { ...practice, ...money, ...keys, MarketReader: (await from('market-reader/dist/index.js')).MarketReader };
}

/** Every table that holds something of an account. */
const tablesOf = (db) =>
  db
    .prepare(
      `SELECT m.name FROM main.sqlite_master m JOIN pragma_table_info(m.name) c ON c.name = 'account' WHERE m.type = 'table' ORDER BY m.name`,
    )
    .all()
    .map((r) => r.name);

/** Whether an account that is there may be replaced: nobody has used it, or it holds a filled past and nothing a person did since. */
function untouched(db, no, mark) {
  const count = (table, where = '1') => db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE account = ? AND ${where}`).get(no).n;
  const filled = db.prepare('SELECT v FROM venue WHERE k = ?').get(mark);
  if (count('actions') > 0) return false;
  // Money that came in over the chain was never signed here, so it shows only in its own tables.
  if (filled) return Date.now() - Date.parse(filled.v) < TOLD_FOR && count('chain_deposits') === 0;
  // A new account holds the money everybody gets, and the first point of its line.
  const others = tablesOf(db).filter((table) => table !== 'points');
  return others.every((table) => count(table, table === 'entries' ? `kind <> 'start'` : '1') === 0);
}

/** Puts the account that `lived` holds into `file` for `owner`. One that somebody has used by hand is left alone. */
export function bring({ PracticeStore }, { lived, file, owner }) {
  const who = owner.toLowerCase();
  if (!ADDRESS.test(who)) throw new Error('an account belongs to a wallet address');
  // Opening it makes the tables, adds up every account that is there, and refuses while the exchange itself is running.
  const before = new PracticeStore(file);
  before.load();
  before.close();
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA synchronous = FULL');
    db.prepare('ATTACH ? AS lived').run(lived);
    db.exec('BEGIN IMMEDIATE');
    const mark = `filled:${who}`,
      tables = tablesOf(db),
      there = db.prepare('SELECT no FROM accounts WHERE owner = ?').get(who);
    if (there) {
      if (!untouched(db, there.no, mark)) throw new Error('refused: somebody has used this account by hand, or nobody can tell any more');
      for (const table of tables) db.prepare(`DELETE FROM ${table} WHERE account = ?`).run(there.no);
      db.prepare('DELETE FROM accounts WHERE no = ?').run(there.no);
    }
    const past = db.prepare('SELECT no, version, state FROM lived.accounts').all();
    if (past.length !== 1) throw new Error('a lived past holds one account');
    const no = Math.max(there?.no ?? 0, db.prepare('SELECT COALESCE(MAX(no), 0) AS no FROM accounts').get().no) + 1;
    const state = { ...JSON.parse(past[0].state), no, owner: who };
    db.prepare('INSERT INTO accounts (no, owner, version, state) VALUES (?, ?, ?, ?)').run(no, who, past[0].version, JSON.stringify(state));
    // What was signed stays behind: the key that signed it is thrown away.
    for (const table of tables.filter((name) => name !== 'actions')) {
      const names = db
        .prepare(`SELECT name FROM pragma_table_info(?) WHERE name <> 'account'`)
        .all(table)
        .map((r) => r.name)
        .join(', ');
      db.prepare(`INSERT INTO ${table} (account, ${names}) SELECT ?, ${names} FROM lived.${table}`).run(no);
    }
    db.prepare('INSERT INTO venue (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v').run(mark, new Date().toISOString());
    db.exec('COMMIT');
  } finally {
    db.close();
  }
  const after = new PracticeStore(file);
  try {
    after.load();
  } finally {
    after.close();
  }
}

async function read(modules, cache) {
  fs.mkdirSync(path.join(cache, 'past'), { recursive: true });
  const reader = new modules.MarketReader({
    events: { onBook() {}, onTrades() {}, onPrices() {}, onAway() {} },
    dexs: ['xyz'],
    warn: (m) => console.error(m),
  });
  // The reader's own timers don't keep a process alive.
  const alive = setInterval(() => {}, 1_000);
  const again = async (work) => {
    for (let i = 0; ; i++)
      try {
        return await work();
      } catch (error) {
        if (i > 40) throw error;
        await new Promise((ok) => setTimeout(ok, Math.max(error.retryAfterMs ?? 0, 2_500)));
      }
  };
  try {
    fs.writeFileSync(path.join(cache, 'markets.json'), JSON.stringify(await again(() => reader.markets())));
    for (const coin of COINS) {
      const file = pastFile(cache, coin),
        had = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { candles: {}, funding: [] };
      const now = Date.now(),
        out = { coin, at: now, candles: {} };
      for (const [interval, ms, days] of [
        ['1h', 3_600_000, DAYS + 6],
        ['15m', 900_000, 51],
        ['5m', 300_000, 17],
        ['1m', 60_000, 3],
      ]) {
        const from = Math.floor((now - days * DAY) / ms) * ms,
          kept = (had.candles[interval] ?? []).filter(([t]) => t >= from).slice(0, -1),
          startMs = kept.length ? kept.at(-1)[0] + ms : from;
        const fresh = await again(() => reader.candles({ coin, interval, startMs, endMs: now, turn: 'first' }));
        out.candles[interval] = [...kept, ...fresh.map((c) => [c.openMs, c.open, c.high, c.low, c.close, c.volume])];
      }
      const paid = had.funding.at(-1)?.[0] ?? now - (DAYS + 6) * DAY;
      out.funding = [
        ...had.funding,
        ...(await again(() => reader.fundingHistory({ coin, startMs: paid + 1, turn: 'first' }))).map((f) => [f.timeMs, f.rate]),
      ];
      fs.writeFileSync(file, JSON.stringify(out));
      console.log(coin, out.candles['1h'].length, 'hours');
    }
  } finally {
    clearInterval(alive);
    reader.close();
  }
}
const pastFile = (cache, coin) => path.join(cache, 'past', `${coin.replace(':', '_')}.json`);

export function pastsOf(cache, coins = COINS) {
  const listed = new Map(
    JSON.parse(fs.readFileSync(path.join(cache, 'markets.json'), 'utf8')).map((m) => [m.coin, { ...m, dex: m.dex?.fullName ?? null }]),
  );
  const known = coins.filter((coin) => listed.has(coin) && fs.existsSync(pastFile(cache, coin)));
  return {
    coins: known.map((coin) => listed.get(coin)),
    pasts: new Map(known.map((coin) => [coin, new Past(JSON.parse(fs.readFileSync(pastFile(cache, coin), 'utf8')), listed.get(coin))])),
  };
}

async function fill(modules, { state, cache, seed, keep }) {
  const owners = (process.env.ACTIVE_ACCOUNT_OWNERS ?? '').split(',').filter(Boolean);
  if (owners.length === 0) throw new Error('ACTIVE_ACCOUNT_OWNERS names no wallet');
  const { coins, pasts } = pastsOf(cache),
    until = Math.min(Date.now(), ...[...pasts.values()].map((p) => p.until)),
    store = new modules.PracticeStore(':memory:'),
    lived = path.join(cache, 'lived.sqlite');
  const out = await live({
    modules,
    store,
    wallet: modules.privateKeyToAccount(modules.generatePrivateKey()),
    coins,
    pasts,
    from: until - DAYS * DAY,
    until,
    seed,
    start: '25000',
    goal: 29_600,
    desk: DESK,
    waiting: WAITING,
    appEnv: 'test',
    chainId: HL_TESTNET_WALLET_NODE.chainId,
  });
  if (out.warnings.length > 0) throw new Error(`the exchange warned while the past was lived: ${out.warnings[0]}`);
  fs.rmSync(lived, { force: true });
  store.copyTo(lived);
  store.close();
  // One past, lived once; every wallet that is named gets it as its own account.
  for (const [i, owner] of owners.entries()) {
    bring(modules, { lived, file: practiceAccountsFile(state), owner });
    console.log(`account ${i + 1}: filled, ${out.sent} actions, worth ${out.worth.toFixed(2)}`);
  }
  if (!keep) fs.rmSync(lived, { force: true });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2),
    given = (name, or) => (rest.includes(`--${name}`) ? rest[rest.indexOf(`--${name}`) + 1] : or);
  const cache = given('cache', CACHE),
    modules = await builds(given('checkout', REPO));
  if (command === 'read') await read(modules, cache);
  else if (command === 'fill')
    await fill(modules, {
      state: testStateOnly(given('state', '')),
      cache,
      seed: Number(given('seed', '7')),
      keep: rest.includes('--keep'),
    });
  else {
    console.error('active-account.mjs read | fill --state <folder> [--seed <n>] [--checkout <folder>]');
    process.exitCode = 1;
  }
}
