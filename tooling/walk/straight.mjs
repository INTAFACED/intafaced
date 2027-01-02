/**
 * A partner that takes a guest's dollars directly, in a walk: `const partner = await kit.straight()`. It takes the place of the pretend partner behind the
 * bank of this machine, before anybody has paid a shop, and its dollars are the ones in everybody's practice wallet here. A stack and
 * the beta have both of them side by side (packages/pretend-rails/src/straight.mjs). This one is for what goes wrong, by hand.
 *
 *   await partner.knows()                   it has checked everybody who has an account here by now. Before that it knows nobody
 *   await partner.sit({ t, user, print })   the partner's exam through the app, question by question (straight-exam.mjs)
 *   await partner.hand('ends', 'kept')      what goes wrong there, by `hands` in packages/pretend-rails/src/connect/stand-ins/from-guest.mjs:
 *                                           ends 'returning' or 'kept', lose 'submit', silent true, gives '19500' (rupiah for a dollar), back <ref>, givesBack true, clock <ms>
 *   await partner.orders()                  every payment that it gave an address for, and what came there
 *   await partner.forged(ref)               somebody who isn't the partner calls and says that it is paid
 *   await partner.sends(from, to, units)    a wallet of this walk sends practice dollars by itself, without the app
 *   await partner.has(wallet)               the dollars there, in units
 *   await partner.days()                    our days beside its statement: what nobody can explain
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, openSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as kit from './kit.mjs';

/** The practice dollars of everybody's wallet, as `people-pay` in beta-rooms-list.mjs has them. */
const TOKEN = '0x000000000000000000000000000000000000d011';
const NAME = 'test-transfer-bank';
const from = (file) => createRequire(path.resolve(file, 'package.json'));
const load = async (file, name) => import(pathToFileURL(from(file).resolve(name)).href);

async function opens() {
  const { STACK_PORTS, CHAIN_PORTS, stackRecords } = await import(pathToFileURL(path.resolve('tooling/scripts/local-test-facts.mjs')).href);
  const { state } = kit.here;
  const old = stackRecords(state)[NAME]?.pid ?? kit.fail('no pretend partner stands behind the bank here');
  const url = `http://127.0.0.1:${STACK_PORTS[NAME]}/`;
  const node = `http://127.0.0.1:${CHAIN_PORTS.anvil}/`;
  const book = path.join(state, 'data', 'partner-from-guest.sqlite');
  const { pgAdmin } = JSON.parse(readFileSync(path.join(state, 'secrets.json'), 'utf8'));
  const { default: postgres } = await load('packages/db', 'postgres');
  const sql = postgres({
    host: '127.0.0.1',
    port: STACK_PORTS.postgres,
    database: 'intafaced_local_test',
    username: 'local_test_admin',
    password: pgAdmin,
    max: 1,
  });
  const [{ paid }] = await sql`SELECT count(*)::int AS paid FROM bank.shop_payments`;
  if (paid > 0) kit.fail('somebody has paid a shop already, so another partner can’t take its place any more');
  process.kill(old, 'SIGKILL');
  const gone = () => {
    try {
      process.kill(old, 0);
      return false;
    } catch {
      return true;
    }
  };
  while (!gone()) await kit.wait(50);
  const log = path.join(state, 'logs', 'partner-from-guest.log');
  const out = openSync(log, 'a');
  const child = spawn(process.execPath, ['packages/pretend-rails/src/connect/start.mjs'], {
    env: {
      ...{ PATH: process.env.PATH, APP_ENV: 'test', RAIL_BANK: 'stand-in', RAIL_BANK_URL: url, TEST_BANK_FILE: book },
      ...{ RAIL_BANK_SECRET_FILE: path.join(state, 'data', `${NAME}.signing`) },
      ...{ PARTNER_FORMAT: 'from-guest', PARTNER_NODE: node, PARTNER_TOKEN: TOKEN },
    },
    stdio: ['ignore', out, out],
  });
  closeSync(out);
  let ended = null;
  child.on('exit', (code) => (ended = code));
  for (const end = Date.now() + 20_000; !(await fetch(url).then(Boolean, () => false)); await kit.wait(100))
    if (ended !== null || Date.now() > end) kit.fail(`the partner doesn’t stand: ${readFileSync(log, 'utf8').slice(-800)}`);
  // The one before it had a book of its own. Nobody has paid anything yet, so its days say nothing.
  await sql`DELETE FROM bank.shop_lines`;
  await sql`DELETE FROM bank.shop_days`;
  const hand = async (name, ...with_) => {
    const at = readFileSync(`${book}.hands`, 'utf8');
    const said = await fetch(`${at}${name}`, { method: 'POST', body: JSON.stringify(with_) });
    return said.ok ? said.json() : kit.fail(`${name}: ${said.status} ${await said.text()}`);
  };
  const { createPublicClient, createTestClient, encodeFunctionData, http, parseAbi } = await load('packages/pretend-rails', 'viem');
  const abi = parseAbi(['function balanceOf(address) view returns (uint256)', 'function transfer(address,uint256) returns (bool)']);
  const read = createPublicClient({ transport: http(node) });
  const network = createTestClient({ transport: http(node), mode: 'anvil' });
  const partner = {
    hand,
    orders: () => hand('orders'),
    knows: async () =>
      void (await sql`INSERT INTO bank.partner_guests(user_id,guest,since_ms) SELECT id::text,'guest-known',${Date.now()} FROM identity.users ON CONFLICT DO NOTHING`),
    forged: async (ref) =>
      (
        await fetch(`${url}call`, {
          method: 'POST',
          headers: { 'x-tag': 'ab'.repeat(32) },
          body: JSON.stringify({ id: randomUUID(), ref, state: 'PAID' }),
        })
      ).status,
    async sends(wallet, to, units) {
      await network.impersonateAccount({ address: wallet });
      const hash = await read.request({
        method: 'eth_sendTransaction',
        params: [{ from: wallet, to: TOKEN, data: encodeFunctionData({ abi, functionName: 'transfer', args: [to, BigInt(units)] }) }],
      });
      await network.stopImpersonatingAccount({ address: wallet });
      const { status } = await read.waitForTransactionReceipt({ hash, pollingInterval: 50 });
      return status === 'success' ? hash : kit.fail('the network refused it');
    },
    has: (wallet) => read.readContract({ address: TOKEN, abi, functionName: 'balanceOf', args: [wallet] }),
    days: async () => ({
      days: await sql`SELECT day::text,ended,unexplained::text,closed_ms IS NOT NULL AS closed,(extract(epoch FROM now())*1000-checked_ms)::int AS "msAgo" FROM bank.shop_days ORDER BY day`,
      lines: await sql`SELECT ref,kind,minor::text FROM bank.shop_lines ORDER BY seq`,
      open: await sql`SELECT kind,says FROM bank.shop_alarms WHERE ended_ms IS NULL ORDER BY id`,
    }),
    forgets: async () => void (await sql`DELETE FROM bank.partner_guests`),
    stage: async (ref) => (await sql`SELECT stage FROM bank.bank_orders WHERE id=${ref}::uuid`)[0]?.stage,
    /** How long each of these took until the shop had its rupiah, in milliseconds, the quickest first. Only those that are paid. */
    took: async (refs) =>
      (
        await sql`SELECT arrived_ms-due_ms AS ms FROM bank.bank_orders WHERE id::text=ANY(${refs}) AND arrived_ms IS NOT NULL ORDER BY 1`
      ).map(({ ms }) => Number(ms)),
    log: () => readFileSync(log, 'utf8'),
    sit: async (who) => (await import('./straight-exam.mjs')).sit({ partner, ...who }),
  };
  return partner;
}
let standing = null;
export const straight = () => (standing ??= opens());
