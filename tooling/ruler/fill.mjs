/**
 * RULER (branch only, never merged). Gives one wallet the full account that `tooling/beta/active-account.mjs` lives: about 2,400 trades of three months,
 * 13 coins, 7 positions, 17 orders. The exchange must stand still while it runs; it works on a TEST stack only (`testStateOnly`).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bring, DESK, pastsOf, testStateOnly, WAITING } from '../beta/active-account.mjs';
import { live } from '../beta/active-account-life.mjs';
import { LIVED_ROUTE, moneySteps } from '../beta/active-account-money.mjs';
import { remember } from '../beta/active-account-kept.mjs';
import { HL_TESTNET_WALLET_NODE, practiceAccountsFile } from '../scripts/local-test-venue.mjs';
import { movedPast } from './market.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DAYS = 90,
  DAY = 86_400_000;

export async function fillAccount({ state, market, owner, user }) {
  testStateOnly(state);
  const from = (file) => import(pathToFileURL(path.join(REPO, 'packages', file)).href);
  const need = createRequire(path.join(REPO, 'packages', 'venue-practice', 'package.json'));
  const modules = {
    ...(await from('venue-practice/dist/index.js')),
    ...(await from('ledger-client/dist/money.js')),
    ...(await import(pathToFileURL(need.resolve('viem/accounts')).href)),
  };
  // The recorded past, moved to now, as `pastsOf` reads it from a folder.
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'ruler-past-'));
  fs.mkdirSync(path.join(cache, 'past'));
  fs.copyFileSync(path.join(market, 'markets.json'), path.join(cache, 'markets.json'));
  const now = Date.now();
  for (const [coin, one] of movedPast(market, { now }).past) {
    for (const [name, rows] of Object.entries(one.candles)) one.candles[name] = rows.filter(([t]) => t <= now);
    one.funding = one.funding.filter(([t]) => t <= now);
    fs.writeFileSync(path.join(cache, 'past', `${coin.replace(':', '_')}.json`), JSON.stringify(one));
  }
  const { coins, pasts } = pastsOf(cache);
  const until = Math.min(now, ...[...pasts.values()].map((p) => p.until)),
    begins = until - DAYS * DAY;
  const store = new modules.PracticeStore(':memory:'),
    lived = path.join(cache, 'lived.sqlite');
  const friend = (n) => `0x${String(n).repeat(40)}`;
  const out = await live({
    modules,
    store,
    wallet: modules.privateKeyToAccount(modules.generatePrivateKey()),
    coins,
    pasts,
    from: begins,
    until,
    seed: 7,
    start: '25000',
    goal: 29_600,
    desk: DESK,
    waiting: WAITING,
    steps: moneySteps({ ...modules, pasts, from: begins, until, people: [{ address: friend(1), sent: [[30, 150]] }, { address: friend(2), sent: [[12, 80], [3, 35]] }] }), // prettier-ignore
    deposit: LIVED_ROUTE,
    appEnv: 'test',
    chainId: HL_TESTNET_WALLET_NODE.chainId,
  });
  store.copyTo(lived);
  store.close();
  bring(modules, { lived, file: practiceAccountsFile(state), owner, user });
  remember(state, owner.toLowerCase(), { user, usd: 14_200_000_000n, spending: 2_400_000_000n });
  fs.rmSync(cache, { recursive: true, force: true });
  return { sent: out.sent, worth: out.worth, warnings: out.warnings.slice(0, 3) };
}
