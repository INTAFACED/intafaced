import assert from 'node:assert/strict';
import { HL_TESTNET_WALLET_NODE, liveTestNetworkRefusal, userVenueKind, walletProviderNodes } from '../scripts/local-test-venue.mjs';
import opsService from '../scripts/local-stack-services/ops.mjs';
import tradeService from '../scripts/local-stack-services/trade.mjs';
import protocolService, { venueConnectionTtl } from '../scripts/local-stack-services/protocol.mjs';
import { AGENTS_INVITE_PREFIX, GRANT } from './beta-invited.mjs';
import { paidSignaturesLimit } from './beta-limits.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as host from './beta-host.mjs';
import {
  ANVIL_IMAGE,
  BETA_CUSTODY,
  BETA_LINK,
  BETA_OWN_HOSTS,
  BETA_SLOT,
  BETA_PAID_SIGNATURES_PER_MONTH,
  BETA_WALLET_PROVIDER,
  invitesRefused,
  ownerWalkEmail,
  stackSettings,
  serveMailbox,
  statusLine,
  MAILBOX_PORT,
  anvilLauncher,
  betaPaths,
  recordLimits,
  decide,
  ensureAnvil,
  environEntries,
  fundsCheck,
  listeningSockets,
  procHost,
  readListeners,
  HOSTED_TEST_NETWORK_HOSTS,
  hostedAllowList,
  mailboxPage,
  mailboxRows,
  outsideAddresses,
  reservedHost,
  selfRestart,
  stackEnv,
  stopCommands,
  testersOn,
  unitText,
} from './beta-host.mjs';
import { stopDecision } from '../scripts/verify-app.mjs';
import { slotPorts } from '../scripts/local-test-facts.mjs';
import { MARKET_INTERVAL_ENV, staleAfterMs, startArgs } from '../scripts/local-test-market.mjs';
import { STACK_CODE_REACH_ENV, nodeServiceReach } from '../scripts/service-reach.mjs';
import { pgDurable, pgServerFlags } from '../scripts/local-test-db-state.mjs';

const environ = (obj) =>
  Object.entries(obj)
    .map(([k, v]) => `${k}=${v}`)
    .join('\0') + '\0';
const PAGE = '<body><div id="local-test-stack-banner">LOCAL TEST STACK — TEST PRICES · TEST FUNDS · not real money</div>';

test('the link is the Customer port of the beta slot, as localhost, and the mailbox port is free on that slot', () => {
  const ports = slotPorts(BETA_SLOT);
  assert.equal(BETA_LINK, `http://localhost:${ports.stack.customer}/`);
  const used = Object.values(ports).flatMap((group) => Object.values(group));
  assert.ok(!used.includes(MAILBOX_PORT), `mailbox port ${MAILBOX_PORT} collides with a slot ${BETA_SLOT} port`);
});

test('every stack command of the beta runs on its own slot and state folder', () => {
  const paths = betaPaths('/home/x');
  assert.deepEqual(
    { slot: stackEnv(paths, { A: '1' }).LOCAL_STACK_SLOT, state: stackEnv(paths, {}).LOCAL_STACK_STATE, a: stackEnv(paths, { A: '1' }).A },
    { slot: String(BETA_SLOT), state: '/home/x/.intafaced/beta/state', a: '1' },
  );
  assert.equal(paths.screening, '/home/x/.intafaced/beta/state/screening.local.json');
});

test('the beta, which no journey runs on, records no code reach and quotes its TEST market and captures its lake every five minutes', () => {
  const env = stackEnv(betaPaths('/home/x'), {});
  assert.equal(env[STACK_CODE_REACH_ENV], 'off');
  assert.equal(env[MARKET_INTERVAL_ENV], '300');
  assert.equal(env.LOCAL_STACK_QUANT_LAKE_CAPTURE_SECONDS, '300');
  assert.deepEqual(nodeServiceReach('/home/x/code', 'bank', { A: '1' }, env), { flags: [], env: { A: '1' } });
  assert.deepEqual(startArgs([], env), ['--interval', '300']);
  assert.ok(staleAfterMs(startArgs([], env)) > 300_000, 'a quiet log between two beta cycles is not STALE');
});

test('the beta keeps its database through a box restart: durable writes and no throwaway flags (#10352)', () => {
  const env = stackEnv(betaPaths('/home/x'), {});
  assert.equal(pgDurable(env), true);
  assert.equal(pgServerFlags(env), '');
  assert.equal(pgDurable({}), false, 'a journeys stack keeps the throwaway server');
  assert.match(pgServerFlags({}), /fsync=off/);
});

test('outsideAddresses: loopback passes, any other host is named by key and host, never by value', () => {
  const found = outsideAddresses(
    environEntries(
      environ({
        LEDGER_URL: 'http://127.0.0.1:17501',
        DATABASE_URL: 'postgres://svc@127.0.0.1:18460/db',
        NATS_URL: 'nats://localhost:17232',
        V6: 'http://[::1]:9',
        CHAIN_RPC: 'https://svc@rpc.mainnet-node.io/v1?key=KEYVALUE',
        LIST: 'http://127.0.0.1:1,https://api.venue-live.net:443/x',
        PLAIN: 'not a url',
      }),
    ),
  );
  assert.deepEqual(found, [
    { key: 'CHAIN_RPC', scheme: 'https', host: 'rpc.mainnet-node.io' },
    { key: 'LIST', scheme: 'https', host: 'api.venue-live.net' },
  ]);
  assert.ok(!JSON.stringify(found).includes('KEYVALUE'), 'a credential in the value is never returned');
});

test('fundsCheck passes a stack whose every route stays on this machine and whose page carries the TEST banner', () => {
  const envs = { 11: environ({ EDGE_URL: 'http://127.0.0.1:17500' }), 12: environ({ X: 'nats://127.0.0.1:1' }) };
  const r = fundsCheck({
    records: { edge: { pid: 11 }, ledger: { pid: 12 }, gone: { pid: 13 } },
    readEnviron: (pid) => envs[pid] ?? null,
    page: PAGE,
  });
  assert.equal(r.ok, true, r.lines.join('\n'));
  assert.match(r.lines.join('\n'), /2 of 2 running processes/);
  assert.match(r.lines.join('\n'), /the 2 running processes: edge, ledger/, 'status names each running process and their count');
});

test('fundsCheck fails on a route off the machine, naming the process, key and host', () => {
  const r = fundsCheck({
    records: { pay: { pid: 21 } },
    readEnviron: () => environ({ RAIL_URL: 'https://rail.bank-live.com/api', SECRET: 'zzz' }),
    page: PAGE,
  });
  assert.equal(r.ok, false);
  assert.ok(r.lines.includes('FAIL pay (pid 21): RAIL_URL names https://rail.bank-live.com, off this machine'), r.lines.join('\n'));
  assert.ok(!r.lines.join('\n').includes('zzz'));
});

test("the beta's own round passes the stack's TEST official-channel list, which names the beta's help centre, and nothing else off the machine", () => {
  // The value the stack gives svc-support (tooling/profiles/test-owner-values/support.json): with NO_HOSTS the beta
  // refused it and stopped the stack on 23 Nov 2026 (#10305).
  const profile = JSON.parse(fs.readFileSync(new URL('../profiles/test-owner-values/support.json', import.meta.url), 'utf8'));
  const channels = profile.values.SUPPORT_OFFICIAL_CHANNELS.value;
  assert.deepEqual([...BETA_OWN_HOSTS], ['beta.intafaced.com']);
  const records = { support: { pid: 41 } };
  const support = { SUPPORT_OFFICIAL_CHANNELS: channels, EDGE_URL: 'http://127.0.0.1:17500' };
  const before = fundsCheck({ records, readEnviron: () => environ(support), page: PAGE });
  assert.equal(before.ok, false, 'without the allow the beta host is off the machine');
  const pass = fundsCheck({ records, readEnviron: () => environ(support), page: PAGE, allow: BETA_OWN_HOSTS });
  assert.equal(pass.ok, true, pass.lines.join('\n'));
  for (const off of [
    'https://intafaced.com/help',
    'https://evil.intafaced.com/x',
    'https://beta.intafaced.com.evil.xyz/',
    'https://api.hyperliquid-testnet.xyz',
  ]) {
    const r = fundsCheck({ records, readEnviron: () => environ({ ...support, OTHER_URL: off }), page: PAGE, allow: BETA_OWN_HOSTS });
    assert.equal(r.ok, false, off);
  }
});

test("#11417: the beta's own round passes its TEST wallet provider's node on the venue's network, and no other test network", async () => {
  // From 01:55 UTC on 29 Nov 2026 every main after #11360 was refused: the stack gives test-wallet-provider the Arbitrum
  // Sepolia node (walletProviderNodes), and the round's check allowed only the beta's own host, so it stopped the stack.
  const { BETA_ROUND_HOSTS } = await import('./beta-host.mjs');
  const beta = stackEnv(betaPaths('/home/x'), {});
  const provider = {
    TEST_WALLET_PROVIDER_RPC_URLS: walletProviderNodes(userVenueKind(beta.LOCAL_STACK_USER_VENUE), beta),
    EDGE_URL: 'http://127.0.0.1:17500',
  };
  const records = { 'test-wallet-provider': { pid: 51 } };
  const pass = fundsCheck({ records, readEnviron: () => environ(provider), page: PAGE, allow: BETA_ROUND_HOSTS });
  assert.equal(pass.ok, true, pass.lines.join('\n'));
  assert.deepEqual(
    pass.lines.filter((l) => l.startsWith('FAIL')),
    [],
  );
  // Exactly the beta's own host and that one node: the hosted list's other networks, a mainnet node and a look-alike fail.
  assert.deepEqual([...BETA_ROUND_HOSTS].sort(), ['beta.intafaced.com', new URL(HL_TESTNET_WALLET_NODE.url).host].sort());
  for (const off of [
    'https://sepolia.base.org',
    'https://arb1.arbitrum.io/rpc',
    'https://sepolia-rollup.arbitrum.io.evil.xyz/rpc',
    'https://evil.sepolia-rollup.arbitrum.io/rpc',
  ]) {
    const r = fundsCheck({
      records,
      readEnviron: () => environ({ ...provider, TEST_WALLET_PROVIDER_RPC_URLS: JSON.stringify({ 421614: off }) }),
      page: PAGE,
      allow: BETA_ROUND_HOSTS,
    });
    assert.equal(r.ok, false, off);
  }
});

test("the beta's stack runs the custody layer off, as launch does, and its check fails any process that runs it otherwise (#11019)", async () => {
  // The beta's settings start every carrier off together (local-test-state.mjs startCustodyLayer), and win over a shell.
  assert.equal(BETA_CUSTODY, 'off');
  assert.equal(stackEnv(betaPaths('/home/x'), {}).LOCAL_STACK_CUSTODY_LAYER, 'off');
  assert.equal(stackEnv(betaPaths('/home/x'), { LOCAL_STACK_CUSTODY_LAYER: 'on' }).LOCAL_STACK_CUSTODY_LAYER, 'off');
  const { startCustodyLayer } = await import('../scripts/local-test-state.mjs');
  assert.equal(startCustodyLayer(stackEnv(betaPaths('/home/x'), {})), 'off');
  const ok = () => environ({ A: 'http://127.0.0.1:1' });
  const off = {
    ledger: { pid: 1, custodyLayer: 'off' },
    bank: { pid: 2, custodyLayer: 'off' },
    trade: { pid: 3, custodyLayer: 'off' },
    edge: { pid: 4 },
  };
  const pass = fundsCheck({ records: off, readEnviron: ok, page: PAGE, custody: BETA_CUSTODY });
  assert.equal(pass.ok, true, pass.lines.join('\n'));
  assert.ok(pass.lines.includes('ok   ledger, bank, trade: LEDGER_CUSTODY_LAYER off, as launch runs it'), pass.lines.join('\n'));
  // The beta as it ran before #11019: every carrier on.
  const on = Object.fromEntries(Object.entries(off).map(([k, v]) => [k, v.custodyLayer ? { ...v, custodyLayer: 'on' } : v]));
  const before = fundsCheck({ records: on, readEnviron: ok, page: PAGE, custody: BETA_CUSTODY });
  assert.equal(before.ok, false);
  assert.ok(before.lines.includes('FAIL trade (pid 3): runs LEDGER_CUSTODY_LAYER on, not off as launch does'), before.lines.join('\n'));
  // One carrier left on, a ledger with no recorded switch (read as on), or no ledger at all: each a finding.
  assert.equal(
    fundsCheck({ records: { ...off, trade: { pid: 3, custodyLayer: 'on' } }, readEnviron: ok, page: PAGE, custody: 'off' }).ok,
    false,
  );
  const unrecorded = fundsCheck({ records: { ...off, ledger: { pid: 1 } }, readEnviron: ok, page: PAGE, custody: 'off' });
  assert.ok(unrecorded.lines.includes('FAIL ledger (pid 1): runs LEDGER_CUSTODY_LAYER unrecorded (on), not off as launch does'));
  const { ledger: _ledger, ...noLedger } = off;
  assert.equal(fundsCheck({ records: noLedger, readEnviron: ok, page: PAGE, custody: 'off' }).ok, false);
  // Another stack's check (`check --state`) asks for no switch: its custody is its own.
  assert.equal(fundsCheck({ records: on, readEnviron: ok, page: PAGE }).ok, true);
});

test('fundsCheck fails closed: no process, no readable process, no page, or a page with no TEST banner', () => {
  const ok = () => environ({ A: 'http://127.0.0.1:1' });
  assert.equal(fundsCheck({ records: {}, readEnviron: ok, page: PAGE }).ok, false);
  assert.equal(fundsCheck({ records: { a: { pid: 1 } }, readEnviron: () => null, page: PAGE }).ok, false);
  assert.equal(fundsCheck({ records: { a: { pid: 1 } }, readEnviron: ok, page: null }).ok, false);
  const noBanner = fundsCheck({ records: { a: { pid: 1 } }, readEnviron: ok, page: '<body>app</body>' });
  assert.equal(noBanner.ok, false);
  assert.match(noBanner.lines[0], /lacks the TEST banner/);
});

test('procHost and listeningSockets read the kernel tables: only LISTEN rows, every address family', () => {
  assert.equal(procHost('00000000'), '0.0.0.0');
  assert.equal(procHost('0100007F'), '127.0.0.1');
  assert.equal(procHost('00000000000000000000000000000000'), '::');
  assert.equal(procHost('00000000000000000000000001000000'), '::1');
  assert.equal(procHost('0000000000000000FFFF00000100007F'), '::ffff:127.0.0.1');
  const table = [
    '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode',
    '   0: 00000000:446F 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 111 1 0 100 0 0 10 0',
    '   1: 0100007F:4470 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 222 1 0 100 0 0 10 0',
    '   2: 0100007F:4470 0100007F:9C40 01 00000000:00000000 00:00000000 00000000  1000        0 333 1 0 20 4 30 10 -1',
  ].join('\n');
  assert.deepEqual(listeningSockets(table), [
    { inode: '111', host: '0.0.0.0', port: 17519 },
    { inode: '222', host: '127.0.0.1', port: 17520 },
  ]);
});

test('fundsCheck fails a listener on every interface, naming the process, host and port; loopback passes (#10244)', () => {
  const ok = () => environ({ A: 'http://127.0.0.1:1' });
  const check = (listeners) => fundsCheck({ records: { fix: { pid: 31 } }, readEnviron: ok, readListeners: () => listeners, page: PAGE });
  for (const host of ['0.0.0.0', '::', '192.168.1.20']) {
    const r = check([
      { host: '127.0.0.1', port: 17526 },
      { host, port: 17527 },
    ]);
    assert.equal(r.ok, false, host);
    assert.ok(r.lines.includes(`FAIL fix (pid 31): listens on ${host} port 17527, reachable off this machine`), r.lines.join('\n'));
  }
  assert.equal(
    check([
      { host: '127.0.0.1', port: 17526 },
      { host: '::1', port: 17527 },
      { host: '::ffff:127.0.0.1', port: 17528 },
    ]).ok,
    true,
  );
});

test(
  'the real check fails a planted all-interfaces listener in a live process and passes it on loopback (#10244)',
  { skip: process.platform !== 'linux' && 'reads /proc' },
  async () => {
    const net = await import('node:net');
    const listenOn = (host) =>
      new Promise((resolve) => {
        const s = net.createServer();
        s.listen(0, host, () => resolve(s));
      });
    const run = () => fundsCheck({ records: { planted: { pid: process.pid } }, readEnviron: () => environ({}), readListeners, page: PAGE });
    const wild = await listenOn('0.0.0.0');
    try {
      const r = run();
      assert.equal(r.ok, false);
      assert.ok(
        r.lines.includes(`FAIL planted (pid ${process.pid}): listens on 0.0.0.0 port ${wild.address().port}, reachable off this machine`),
        r.lines.join('\n'),
      );
    } finally {
      await new Promise((resolve) => wild.close(resolve));
    }
    const local = await listenOn('127.0.0.1');
    try {
      assert.equal(run().ok, true, run().lines.join('\n'));
    } finally {
      await new Promise((resolve) => local.close(resolve));
    }
  },
);
test('hosted allow list (#10208): the test networks and the beta host pass; a planted mainnet or bank host fails', () => {
  const allow = hostedAllowList('Beta.Example-Host.com');
  assert.deepEqual([...allow].sort(), [...HOSTED_TEST_NETWORK_HOSTS, 'beta.example-host.com'].sort());
  const records = { trade: { pid: 31 } };
  const hosted = {
    TRADE_USER_VENUE_URL: 'https://api.hyperliquid-testnet.xyz',
    PAY_CRYPTO_RPC_URL: 'https://sepolia.base.org',
    PUBLIC_URL: 'https://beta.example-host.com/app',
    EDGE_URL: 'http://127.0.0.1:17500',
  };
  const pass = fundsCheck({ records, readEnviron: () => environ(hosted), page: PAGE, allow });
  assert.equal(pass.ok, true, pass.lines.join('\n'));
  assert.match(
    pass.lines.join('\n'),
    /1 of 1 running processes: every address in their environments is this machine, a reserved name or the hosted allow list/,
  );

  // Without the allow list, the same hosted environment is three findings: the loopback check is unchanged.
  assert.equal(fundsCheck({ records, readEnviron: () => environ(hosted), page: PAGE }).ok, false);

  for (const [key, url, host] of [
    ['TRADE_USER_VENUE_URL', 'https://api.hyperliquid.xyz', 'api.hyperliquid.xyz'],
    ['PAY_CRYPTO_RPC_URL', 'https://mainnet.base.org', 'mainnet.base.org'],
    ['BANK_RAIL_URL', 'https://api.bank-live.com/v1', 'api.bank-live.com'],
    ['PAY_CRYPTO_RPC_URL', 'https://sepolia.base.org.attacker.net', 'sepolia.base.org.attacker.net'],
    ['TRADE_USER_VENUE_URL', 'wss://ws.api.hyperliquid-testnet.xyz', 'ws.api.hyperliquid-testnet.xyz'],
  ]) {
    const r = fundsCheck({ records, readEnviron: () => environ({ ...hosted, [key]: url }), page: PAGE, allow });
    assert.equal(r.ok, false, `${url} must fail`);
    assert.ok(
      r.lines.includes(`FAIL trade (pid 31): ${key} names ${url.split(':')[0]}://${host}, off this machine and the hosted allow list`),
      r.lines.join('\n'),
    );
  }
});

test('hosted allow list (#10208): the beta host is one plain DNS name, else it throws and nothing runs open', () => {
  for (const bad of [
    undefined,
    '',
    'localhost',
    '*.example.com',
    'https://beta.example.com',
    'beta.example.com:443',
    'beta.example.com/x',
    'a b.com',
  ])
    assert.throws(() => hostedAllowList(bad), /one plain DNS name/, String(bad));
});

test('decide: no screening file builds nothing; a moved main updates; the same commit only launches', () => {
  assert.equal(decide({ screening: false, head: 'a', target: 'b' }), 'blocked');
  assert.equal(decide({ screening: true, head: 'a', target: 'b' }), 'update');
  assert.equal(decide({ screening: true, head: 'a', target: 'a' }), 'launch');
});

test('decide: every round moves to a moved main; the same commit only launches', () => {
  assert.equal(decide({ screening: true, head: 'a', target: 'b' }), 'update');
  assert.equal(decide({ screening: true, head: 'a', target: 'a' }), 'launch');
  assert.equal(decide({ screening: false, head: 'a', target: 'b' }), 'blocked');
});

test('the page names the commit served, and the newer main it waits for', () => {
  const html = mailboxPage([], { status: { state: 'up', sha: 'aaaaaaaaa111', mainAt: 'bbbbbbbbb222' } });
  assert.match(html, /Beta: up on main aaaaaaaaa \(main is at bbbbbbbbb; the beta moves to it in its next round\)/);
  assert.doesNotMatch(mailboxPage([], { status: { state: 'up', sha: 'aaaaaaaaa111', mainAt: 'aaaaaaaaa111' } }), /main is at/);
});

test("the beta's stop stops the stack it runs even when the latest verify launch found it already up", () => {
  const paths = betaPaths('/home/x');
  // Every round after the first runs verify launch on a running stack: its record says it did not start it.
  const launch = { startedByUs: false, stack: 's1' };
  const gated = (args) =>
    args.includes('verify') && stopDecision({ claim: { slot: BETA_SLOT, live: true }, launch, stack: 's1' }) !== 'stop';
  const cmds = stopCommands(paths);
  assert.ok(cmds.length > 0);
  for (const args of cmds) assert.ok(!gated(args), `${args.join(' ')} goes through verify stop, which leaves this stack running`);
  assert.deepEqual(cmds.at(-1), ['/home/x/.intafaced/beta/checkout/tooling/scripts/local-test-stack.mjs', 'stop']);
});

test('mailboxRows: the last day, newest first, codes and links read from the outbox lines', () => {
  const now = Date.parse('2026-11-22T12:00:00Z');
  const text = [
    'LOCAL-TEST purpose=signup-code email=old@local-test.invalid expires=2026-11-20T10:00:00.000Z code=111111',
    'LOCAL-TEST purpose=signup-code email=a@local-test.invalid expires=2026-11-22T11:10:00.000Z code=222222',
    'something else',
    'LOCAL-TEST purpose=email-confirm email=a@local-test.invalid expires=2026-11-22T13:00:00.000Z link=confirm-email?token=abc',
  ].join('\n');
  const rows = mailboxRows(text, { now });
  assert.deepEqual(
    rows.map((r) => [r.purpose, r.email, r.code, r.link]),
    [
      ['email-confirm', 'a@local-test.invalid', null, 'confirm-email?token=abc'],
      ['signup-code', 'a@local-test.invalid', '222222', null],
    ],
  );
  const page = mailboxPage(rows);
  assert.match(page, /TEST MAILBOX/);
  assert.match(page, /222222/);
  assert.ok(page.includes(`href="${BETA_LINK}confirm-email?token=abc"`), 'a mailed link opens on the beta app');
  assert.match(mailboxPage([]), /No mail yet/);
  assert.ok(!mailboxPage([{ purpose: '<script>', email: 'x', code: '1' }]).includes('<script>'), 'escaped');
});

test('the service keeps the supervisor running from the beta checkout and leaves the stack up across its restarts', () => {
  const unit = unitText(betaPaths('/home/x'));
  assert.match(unit, /WorkingDirectory=\/home\/x\/\.intafaced\/beta\/checkout/);
  assert.match(unit, /ExecStart=\/bin\/bash -lc 'exec node tooling\/beta\/beta-host\.mjs serve'/);
  assert.match(unit, /Restart=always/);
  assert.match(unit, /KillMode=process/);
});

test('a new copy of the supervisor starts at once, so the TEST mailbox is never down for the restart delay (#10888)', () => {
  // Exiting left systemd's RestartSec=60 between the old copy and the new one: the mailbox (MAILBOX_PORT) refused
  // every tester waiting for a sign-up code for that minute. Under its own unit, the supervisor asks systemd to
  // restart it now; run by hand, it exits as before.
  const calls = [];
  const systemctl =
    (pid) =>
    (...args) => {
      calls.push(args);
      if (args[0] === 'show') return { status: 0, stdout: `MainPID=${pid}\n` };
      return { status: 0, stdout: '' };
    };
  assert.equal(selfRestart({ pid: 4242, systemctl: systemctl(4242) }), 'restart');
  assert.deepEqual(calls.at(-1), ['restart', '--no-block', 'intafaced-beta.service']);

  calls.length = 0;
  assert.equal(selfRestart({ pid: 4242, systemctl: systemctl(999) }), 'exit', 'run by hand, not as the unit');
  assert.ok(!calls.some((a) => a[0] === 'restart'));

  const refused = (...args) => (args[0] === 'show' ? { status: 0, stdout: 'MainPID=4242\n' } : { status: 1, stdout: '' });
  assert.equal(selfRestart({ pid: 4242, systemctl: refused }), 'exit', 'a refused restart falls back to exiting');
  assert.equal(selfRestart({ pid: 4242, systemctl: () => ({ status: 1, stdout: '' }) }), 'exit', 'no systemd');
});

test('reserved names never reach a service, so they pass; a real host that only looks like one does not', () => {
  // What a real stack held on 22 Nov: svc-mining-pool, svc-pay and svc-ops settings on reserved names.
  for (const h of [
    '198.51.100.1',
    '192.0.2.7',
    '203.0.113.9',
    'terms.example',
    'archive.test.invalid',
    'a.test',
    'x.localhost',
    'example.com',
    'www.example.org',
  ])
    assert.equal(reservedHost(h), true, h);
  for (const h of ['198.51.101.1', 'example.io', 'notexample.com', 'test.com', 'api.hyperliquid.xyz', 'invalid.org', '8.8.8.8'])
    assert.equal(reservedHost(h), false, h);
  const found = outsideAddresses([
    ['MINING_POOL_SECURE_URL', 'stratum+ssl://198.51.100.1:3334'],
    ['PAY_MERCHANT_TERMS_URL', 'https://terms.example/t'],
  ]);
  assert.deepEqual(found, []);
});

test("the beta's Customer build shows only rooms finished in Volt; the switch is the beta's alone", () => {
  assert.equal(stackEnv(betaPaths('/home/x'), {}).INTAFACED_BETA_VOLT_ONLY, '1');
  // The trade desks run on Hyperliquid's test network, not the stack's stand-in venue (#10603); the stack's own switch
  // reads it (local-test-venue.mjs userVenueKind), so a value it refuses could never reach the beta.
  assert.equal(stackEnv(betaPaths('/home/x'), {}).LOCAL_STACK_USER_VENUE, 'hl-testnet');
  assert.equal(
    stackEnv(betaPaths('/home/x'), { LOCAL_STACK_USER_VENUE: 'on' }).LOCAL_STACK_USER_VENUE,
    'hl-testnet',
    'the beta wins over a shell',
  );
  assert.equal(userVenueKind(stackEnv(betaPaths('/home/x'), {}).LOCAL_STACK_USER_VENUE), 'hl-testnet');
  // The live test network is the beta's alone (#11061): its stack sets the switch a builder's stack lacks, and the beta
  // wins over a shell, so the venue process's refusal (local-test-venue.mjs liveTestNetworkRefusal) never stops the beta.
  for (const shell of [{}, { LOCAL_STACK_LIVE_TEST_NETWORK: 'off' }]) {
    const beta = stackEnv(betaPaths('/home/x'), shell);
    assert.equal(beta.LOCAL_STACK_LIVE_TEST_NETWORK, 'on');
    assert.equal(liveTestNetworkRefusal(userVenueKind(beta.LOCAL_STACK_USER_VENUE), beta), null);
    // #11353: the beta's TEST wallet reads the venue's network on its own node, a host the TEST funds check allows.
    const nodes = JSON.parse(walletProviderNodes(userVenueKind(beta.LOCAL_STACK_USER_VENUE), beta));
    assert.deepEqual(nodes, { 421614: HL_TESTNET_WALLET_NODE.url });
    assert.ok(HOSTED_TEST_NETWORK_HOSTS.includes(new URL(HL_TESTNET_WALLET_NODE.url).host));
  }
  // A builder's stack (no live switch, or another venue) reaches no outside node for the wallet.
  assert.equal(walletProviderNodes('hl-testnet', {}), '');
  for (const kind of ['', 'sim', 'hl-recorded']) assert.equal(walletProviderNodes(kind, { LOCAL_STACK_LIVE_TEST_NETWORK: 'on' }), '');
  // The journeys' TEST markets stay off the beta's board (#10599): the stack's switch (local-stack-services/trade.mjs)
  // reads exactly 'off', and the beta wins over a shell.
  assert.equal(stackEnv(betaPaths('/home/x'), {}).LOCAL_STACK_TEST_MARKETS, 'off');
  assert.equal(stackEnv(betaPaths('/home/x'), { LOCAL_STACK_TEST_MARKETS: 'on' }).LOCAL_STACK_TEST_MARKETS, 'off');
  // The beta publishes svc-ops' labelled TEST price list (#10632): without it valuation.prices returns
  // valuation.prices_unset and Home and Money show "No total" even after the tester's TEST partner account is funded.
  const betaVal = stackEnv(betaPaths('/home/x'), {}).LOCAL_STACK_VALUATION_PRICES;
  assert.equal(betaVal, 'test');
  assert.equal(stackEnv(betaPaths('/home/x'), { LOCAL_STACK_VALUATION_PRICES: 'off' }).LOCAL_STACK_VALUATION_PRICES, 'test');
  const opsProfile = JSON.parse(fs.readFileSync(new URL('../profiles/test-owner-values/ops.json', import.meta.url), 'utf8'));
  const prices = opsProfile.values.OPS_VALUATION_TEST_PRICES?.value ?? '';
  assert.match(
    prices,
    new RegExp(`(?:^|,)${GRANT.asset}=\\d+(?:\\.\\d+)?(?:,|$)`),
    `OPS_VALUATION_TEST_PRICES must price the invited tester's ${GRANT.asset} grant`,
  );
  // Check the exact wiring into local-stack-services/ops.mjs: setting the beta's value populates OPS_VALUATION_TEST_PRICES
  // from the ops profile, and leaving it unset leaves it absent (the journeys' default).
  const readOpsEnv = () =>
    opsService({
      c: () => ({}),
      secrets: {},
      dbUrl: () => 'postgres://127.0.0.1/db',
      urlOf: (n) => `http://127.0.0.1/${n}`,
      PORTS: { ops: 1 },
      opsOutreachEnv: () => ({}),
    }).env();
  const prevVal = process.env.LOCAL_STACK_VALUATION_PRICES;
  try {
    delete process.env.LOCAL_STACK_VALUATION_PRICES;
    assert.equal(readOpsEnv().OPS_VALUATION_TEST_PRICES, undefined);
    process.env.LOCAL_STACK_VALUATION_PRICES = betaVal;
    assert.equal(readOpsEnv().OPS_VALUATION_TEST_PRICES, prices);
  } finally {
    if (prevVal === undefined) delete process.env.LOCAL_STACK_VALUATION_PRICES;
    else process.env.LOCAL_STACK_VALUATION_PRICES = prevVal;
  }
});

test("the beta's balance watch reads the test network every 15 s, inside its 1200 weight a minute per IP; the TEST venue keeps the engine's second", () => {
  const tradeEnv = (venue) => {
    const prev = process.env.LOCAL_STACK_USER_VENUE;
    try {
      process.env.LOCAL_STACK_USER_VENUE = venue;
      return tradeService({
        c: () => ({}),
        secrets: {},
        dbUrl: () => 'postgres://127.0.0.1/db',
        urlOf: (n) => `http://127.0.0.1/${n}`,
        PORTS: { trade: 1 },
        P: { data: '/tmp/beta-data', root: '/tmp/beta', state: '/tmp/beta-state' },
        TEST_FUTURES_LADDER_POLICY: '',
      }).env();
    } finally {
      if (prev === undefined) delete process.env.LOCAL_STACK_USER_VENUE;
      else process.env.LOCAL_STACK_USER_VENUE = prev;
    }
  };
  const beta = tradeEnv(stackEnv(betaPaths('/home/x'), {}).LOCAL_STACK_USER_VENUE);
  assert.equal(beta.TRADE_VENUE_BALANCE_WATCH_INTERVAL_MS, '15000');
  assert.equal(beta.TRADE_PROTECTION_ENGINE_INTERVAL_MS, '1000');
  for (const venue of ['on', 'hl-recorded']) assert.equal(tradeEnv(venue).TRADE_VENUE_BALANCE_WATCH_INTERVAL_MS, undefined, venue);
  // The beta's background readers read a set number of accounts a minute in turn, so their weight does not grow with them.
  assert.equal(beta.TRADE_VENUE_BALANCE_WATCH_ACCOUNTS_PER_MINUTE, '24');
  // With no desk open, the poster's and the recon's fill reads were 240 of the 460 a minute the box spent of its 1,200,
  // too much to leave room for a wave of testers: the poster reads 3 accounts' fills a minute, and the day's recon runs
  // hourly at 2 accounts a minute.
  assert.equal(beta.TRADE_BUILDER_FEE_POSTER_ACCOUNTS_PER_MINUTE, '3');
  assert.equal(beta.TRADE_BUILDER_FEE_RECON_ACCOUNTS_PER_MINUTE, '2');
  assert.equal(beta.TRADE_BUILDER_FEE_RECON_INTERVAL_MS, '3600000');
  for (const venue of ['on', 'hl-recorded']) {
    assert.equal(tradeEnv(venue).TRADE_VENUE_BALANCE_WATCH_ACCOUNTS_PER_MINUTE, undefined, venue);
    assert.equal(tradeEnv(venue).TRADE_BUILDER_FEE_POSTER_ACCOUNTS_PER_MINUTE, undefined, venue);
    assert.equal(tradeEnv(venue).TRADE_BUILDER_FEE_RECON_ACCOUNTS_PER_MINUTE, undefined, venue);
    assert.equal(tradeEnv(venue).TRADE_BUILDER_FEE_RECON_INTERVAL_MS, undefined, venue);
  }
  // #11041: on the beta, the own-funds sweep (one balance read of our builder account each pass), the builder-mode check
  // and the claim collect ran at the TEST venue's seconds: 20 balance reads, 30 mode reads and 60 claim reads a minute
  // with no desk open (trade.venue_reads_minute, 01:25 UTC 28 Nov 2026). There each runs once a minute.
  // And the beta restarts a running service onto changed launch settings, so a change like this reaches svc-trade.
  assert.equal(stackEnv(betaPaths('/home/x'), {}).LOCAL_STACK_RESTART_ON_SETTINGS, 'on');
  for (const key of ['TRADE_OWN_FUNDS_SWEEP_INTERVAL_MS', 'TRADE_BUILDER_MODE_CHECK_INTERVAL_MS', 'TRADE_BUILDER_FEE_COLLECT_INTERVAL_MS'])
    assert.equal(beta[key], '60000', key);
  // #12448: on the beta, history capture and dataset builds run once a minute instead of the journey stack's 5 s / 2 s.
  assert.equal(beta.TRADE_HISTORY_JOBS_INTERVAL_MS, '60000');
  assert.equal(beta.TRADE_HISTORY_BOOK_INTERVAL_MS, '60000');
  // The TEST venue keeps its seconds, so a journey sees a sweep, a mode alert, a claim and history files inside its run.
  assert.equal(tradeEnv('on').TRADE_OWN_FUNDS_SWEEP_INTERVAL_MS, '3000');
  assert.equal(tradeEnv('on').TRADE_BUILDER_MODE_CHECK_INTERVAL_MS, '2000');
  assert.equal(tradeEnv('on').TRADE_BUILDER_FEE_COLLECT_INTERVAL_MS, '2000');
  assert.equal(tradeEnv('on').TRADE_HISTORY_JOBS_INTERVAL_MS, '2000');
  assert.equal(tradeEnv('on').TRADE_HISTORY_BOOK_INTERVAL_MS, '5000');
  // A replay of the test network asks what the live run asked: on its minute, never the builder account's balance or
  // spot history at the TEST venue's seconds, which no recording of the live run holds (#11238: run 46099501924; #12626:
  // run 47024749592, PURR/USDC book/trades missed during derivatives replays).
  for (const key of [
    'TRADE_OWN_FUNDS_SWEEP_INTERVAL_MS',
    'TRADE_BUILDER_MODE_CHECK_INTERVAL_MS',
    'TRADE_BUILDER_FEE_COLLECT_INTERVAL_MS',
    'TRADE_HISTORY_JOBS_INTERVAL_MS',
    'TRADE_HISTORY_BOOK_INTERVAL_MS',
  ])
    assert.equal(tradeEnv('hl-recorded')[key], '60000', key);
});

test("the beta runs its TEST chain with the journeys' pinned anvil image, so the indexer starts and the protocol has a node (#10305)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-anvil-'));
  const paths = betaPaths(dir);
  fs.mkdirSync(paths.root, { recursive: true });
  const calls = [];
  const sh = (ok) => (cmd, args) => (calls.push([cmd, ...args].join(' ')), { status: ok(args) ? 0 : 1 });

  // The image is missing: it is pulled, then the launcher is written and the stack is given it.
  assert.deepEqual(
    ensureAnvil(
      paths,
      sh((a) => a[0] === 'pull'),
    ).fresh,
    true,
    'a new launcher',
  );
  assert.match(
    ensureAnvil(
      paths,
      sh(() => true),
    ).line,
    /on the box/,
  );
  assert.deepEqual(calls, [
    `docker image inspect --format {{.Id}} ${ANVIL_IMAGE}`,
    `docker pull --quiet ${ANVIL_IMAGE}`,
    `docker image inspect --format {{.Id}} ${ANVIL_IMAGE}`,
  ]);
  assert.equal(
    ensureAnvil(
      paths,
      sh(() => true),
    ).fresh,
    false,
    'the same launcher is not new',
  );
  assert.equal(host.ANVIL_DIR_LABEL, 'intafaced.beta.anvil');
  assert.equal(host.ANVIL_SLOT_LABEL, 'intafaced.beta.slot');
  assert.equal(fs.readFileSync(paths.anvil, 'utf8'), anvilLauncher(paths));
  assert.match(
    anvilLauncher(paths),
    new RegExp(
      `^#!/bin/sh\\nexec docker run --rm --init --network host --label '${host.ANVIL_DIR_LABEL}=${path.resolve(paths.root).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}' --label '${host.ANVIL_SLOT_LABEL}=${BETA_SLOT}' ghcr\\.io/foundry-rs/foundry:v1\\.9\\.0 "anvil \\$\\*"\\n$`,
    ),
  );
  // A launcher on another image (the journeys' v1.5.1, which the beta ran until now) or an older unlabeled launcher is
  // rewritten and restarts the stack: the running chain keeps the image and labels it was started with.
  fs.writeFileSync(paths.anvil, anvilLauncher(paths, 'ghcr.io/foundry-rs/foundry:v1.5.1'));
  assert.equal(
    ensureAnvil(
      paths,
      sh(() => true),
    ).fresh,
    true,
    'a changed launcher is new',
  );
  assert.equal(fs.readFileSync(paths.anvil, 'utf8'), anvilLauncher(paths));
  fs.writeFileSync(paths.anvil, `#!/bin/sh\nexec docker run --rm --init --network host ${ANVIL_IMAGE} "anvil $*"\n`);
  assert.equal(
    ensureAnvil(
      paths,
      sh(() => true),
    ).fresh,
    true,
    'an unlabeled launcher is rewritten with the beta anvil labels',
  );
  assert.equal(fs.readFileSync(paths.anvil, 'utf8'), anvilLauncher(paths));
  assert.equal(fs.statSync(paths.anvil).mode & 0o777, 0o755);
  assert.equal(stackEnv(paths, {}).LOCAL_STACK_ANVIL_BIN, paths.anvil);
  assert.equal(stackEnv(paths, { LOCAL_STACK_ANVIL_BIN: '/opt/anvil' }).LOCAL_STACK_ANVIL_BIN, '/opt/anvil', 'a chosen anvil wins');

  // The launcher is the one CI's journeys run their chain with (.github/actions/journey-runner, the runner every journeys
  // shard and probe readies), on their own short-lived image: only the beta's day-long chain needs v1.9.0's bounded history.
  const workflow = fs.readFileSync(new URL('../../.github/actions/journey-runner/action.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes(`docker run --rm --init --network host ghcr.io/foundry-rs/foundry:v1.5.1 "anvil $*"`));

  // No docker, or a failed pull: no launcher, and the stack starts as before, with no TEST chain.
  calls.length = 0;
  assert.match(
    ensureAnvil(
      paths,
      sh(() => false),
    ).line,
    /no TEST chain/,
  );
  assert.equal(fs.existsSync(paths.anvil), false);
  assert.equal(stackEnv(paths, {}).LOCAL_STACK_ANVIL_BIN, undefined);
});

test("passkeys and wallet messages work on the beta's public name: svc-identity's relying party is its host, svc-protocol accepts its origin, and the TEST funds check still passes", async () => {
  const { localTestServiceEnvs, PLAN_SECRETS, publicOrigin } = await import('../scripts/local-test-stack.mjs');
  const origin = stackEnv(betaPaths('/home/x'), { LOCAL_STACK_PUBLIC_ORIGIN: 'https://other.example.com' }).LOCAL_STACK_PUBLIC_ORIGIN;
  assert.equal(origin, 'https://beta.intafaced.com', 'the beta wins over a shell');
  const identityEnv = () => localTestServiceEnvs(PLAN_SECRETS).find((d) => d.name === 'identity').env;
  const prior = process.env.LOCAL_STACK_PUBLIC_ORIGIN;
  try {
    delete process.env.LOCAL_STACK_PUBLIC_ORIGIN;
    assert.equal(identityEnv().WEBAUTHN_RP_ID, 'localhost', 'unset: the stack keeps its localhost relying party');
    process.env.LOCAL_STACK_PUBLIC_ORIGIN = origin;
    const identity = identityEnv();
    assert.equal(identity.WEBAUTHN_RP_ID, 'beta.intafaced.com');
    assert.equal(identity.WEBAUTHN_ORIGIN, 'https://beta.intafaced.com');
    assert.deepEqual(
      outsideAddresses(Object.entries(identity), BETA_OWN_HOSTS).filter((a) => a.key.startsWith('WEBAUTHN')),
      [],
    );
    // Connect to the venue signs a wallet message naming the page's origin (protocol.wallet_session_origin_unlisted).
    const protocol = localTestServiceEnvs(PLAN_SECRETS).find((d) => d.name === 'protocol').env;
    assert.ok(protocol.PROTOCOL_WALLET_SESSION_ORIGINS.split(',').includes('https://beta.intafaced.com'));
    assert.ok(
      protocol.PROTOCOL_WALLET_SESSION_ORIGINS.split(',').some((o) => /^http:\/\/localhost:\d+$/.test(o)),
      'the stack keeps its own',
    );
  } finally {
    if (prior === undefined) delete process.env.LOCAL_STACK_PUBLIC_ORIGIN;
    else process.env.LOCAL_STACK_PUBLIC_ORIGIN = prior;
  }
  for (const bad of ['http://beta.intafaced.com', 'https://beta.intafaced.com/', 'https://beta.intafaced.com/app', 'beta.intafaced.com'])
    assert.throws(() => publicOrigin({ LOCAL_STACK_PUBLIC_ORIGIN: bad }), /LOCAL_STACK_PUBLIC_ORIGIN must be one https origin/, bad);
});

test('recordLimits keeps the outside limits in status.json and says a new warning once in round.log (#11063, #11567)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-limits-host-'));
  const paths = betaPaths(root);
  fs.mkdirSync(path.join(paths.state, 'logs'), { recursive: true });
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: 'abc', at: '2026-11-27T09:00:00.000Z' }));
  fs.writeFileSync(paths.testnet, JSON.stringify({ funder: '0x47e03ee499ba8efff97d8e6459ae2c64e8b28dc6', accounts: {} }));
  // svc-protocol's log, with no signature at the owner's provider in it (#11063).
  fs.writeFileSync(path.join(paths.state, 'logs', 'protocol.log'), '{"level":30,"time":1,"msg":"request completed"}\n');
  const deps = { spotFree: async () => '68', seatLimit: '', walletProvider: 'test', paidCeiling: null };
  const limits = await recordLimits(paths, deps);
  assert.deepEqual(
    limits.map((l) => l.name),
    ['wallet-provider', 'funder', 'venue-weight', 'login-seats', 'backup'],
  );
  const s = JSON.parse(fs.readFileSync(paths.status, 'utf8'));
  assert.equal(s.state, 'up', "the round's own fields stay");
  assert.equal(s.at, '2026-11-27T09:00:00.000Z');
  assert.deepEqual(s.limits, limits);
  // On the TEST wallet provider (BETA_WALLET_PROVIDER, #11092) with no signature at the owner's provider in svc-protocol's
  // log, the provider's limit is ok; with the paid-signature ceiling blank there is no paid-signature limit to read.
  assert.match(s.limitsLine, /^limits: warn \(funder, backup\); unread \(venue-weight, login-seats\); ok \(wallet-provider\)$/);
  await recordLimits(paths, deps);
  const warned = fs
    .readFileSync(paths.log, 'utf8')
    .split('\n')
    .filter((l) => l.includes('limit: warn'));
  // Two warnings, the funder's and the backup's (none yet, #12400), each said once.
  assert.equal(warned.length, 2, 'the same warning is said once');
  assert.match(warned[0], /covers 2 testers/);
  assert.match(warned[1], /backup: none yet/);
});

// #11092, #11567: the beta's new wallets are made at the owner's paid provider, one setting the stack and status read;
// the automated walkers' accounts stay on the TEST provider, which keeps serving, and the month's paid signatures have a
// ceiling. The mailbox refusal while the TEST provider is on stays, below.
test("the beta runs the owner's provider under its paid-signature ceiling; walkers are kept on TEST under it (#11092, #11567)", () => {
  assert.equal(BETA_PAID_SIGNATURES_PER_MONTH, 400, "the ceiling sits inside the owner's recorded budget (project-state#4094)");
  assert.equal(BETA_WALLET_PROVIDER, 'turnkey', "with the ceiling set, the beta runs the owner's provider");
  const env = stackEnv(betaPaths('/home/x'), {});
  assert.equal(env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET, BETA_WALLET_PROVIDER);
  assert.equal(env.LOCAL_STACK_EMBEDDED_WALLET_WALKERS, AGENTS_INVITE_PREFIX);
  assert.equal(env.LOCAL_STACK_PAID_SIGNATURES_PER_MONTH, '400', 'the ceiling reaches the stack');
  assert.equal(env.LOCAL_STACK_EMBEDDED_WALLET_OWNER_WALK, undefined, 'no walk is opted in by default');
  assert.equal(
    stackEnv(betaPaths('/home/x'), { LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET: 'test' }).LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET,
    'turnkey',
  );
  const protocolEnv = (stack) => {
    const prev = { ...process.env };
    try {
      Object.assign(process.env, stack);
      return protocolService({
        c: () => ({}),
        secrets: { internal: 'x'.repeat(40) },
        dbUrl: () => 'postgres://x',
        urlOf: (n) => `http://127.0.0.1/${n}`,
        PORTS: { protocol: 1, 'test-wallet-provider': 14561 },
        UNUSED: 'http://127.0.0.1:1',
        CUSTOMER_ORIGIN: 'http://127.0.0.1:3210',
        CUSTOMER_LOCALHOST_ORIGIN: 'http://localhost:3210',
      }).env();
    } finally {
      for (const k of Object.keys(stack)) if (prev[k] === undefined) delete process.env[k];
      Object.assign(process.env, prev);
    }
  };
  const beta = protocolEnv({ LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET: 'turnkey', LOCAL_STACK_PAID_SIGNATURES_PER_MONTH: '400' });
  assert.equal(beta.PROTOCOL_EMBEDDED_WALLET_PROVIDER, 'turnkey');
  assert.equal(beta.PROTOCOL_EMBEDDED_WALLET_TEST_URL, 'http://127.0.0.1:14561', 'the TEST provider keeps serving its wallets');
  assert.equal(beta.PROTOCOL_PAID_SIGNATURES_PER_MONTH, '400');
  const journey = protocolEnv({});
  assert.equal(journey.PROTOCOL_EMBEDDED_WALLET_PROVIDER, 'TEST:test', 'a journey stack stays on the TEST provider');
  assert.equal(journey.PROTOCOL_PAID_SIGNATURES_PER_MONTH, undefined);
  const sha = 'a'.repeat(40);
  assert.match(statusLine({ state: 'up', sha, walletProvider: 'test' }), /new wallets at the TEST provider; invites refused/);
  assert.match(statusLine({ state: 'up', sha, walletProvider: 'turnkey' }), /new wallets at the owner's wallet provider/);
  assert.doesNotMatch(statusLine({ state: 'up', sha, walletProvider: 'turnkey' }), /invites refused/);
  assert.match(invitesRefused('test'), /TEST wallet provider/);
  assert.equal(invitesRefused('turnkey'), null);
});

test('while the TEST provider is on, a new invitee is refused at the mailbox and never recorded; one already invited is served (#11092)', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-invite-'));
  const paths = betaPaths(home);
  fs.mkdirSync(path.dirname(paths.invited), { recursive: true });
  const known = 'zen-yoda-0123456789';
  const fresh = 'new-tester-abcdef0123';
  fs.writeFileSync(paths.invited, JSON.stringify({ tokens: { [known]: new Date().toISOString() } }));
  const open = (server) => new Promise((r) => server.on('listening', () => r(server.address().port)));
  const view = (port, token) => fetch(`http://127.0.0.1:${port}/`, { headers: { 'x-beta-viewer': token } });
  const closed = serveMailbox(paths, 0, { walletProvider: 'test' });
  try {
    const port = await open(closed);
    const refused = await view(port, fresh);
    assert.equal(refused.status, 403);
    assert.match(await refused.text(), /not open to new testers yet/);
    assert.ok(!Object.hasOwn(JSON.parse(fs.readFileSync(paths.invited, 'utf8')).tokens, fresh), 'a refused invitee is never recorded');
    const served = await view(port, known);
    assert.equal(served.status, 200, "one already invited (the agents' walk) keeps its mailbox");
    assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 200, "the box's own loopback reads every row");
  } finally {
    closed.close();
  }
  const opened = serveMailbox(paths, 0, { walletProvider: 'turnkey' });
  try {
    const port = await open(opened);
    assert.equal((await view(port, fresh)).status, 200);
    assert.ok(
      Object.hasOwn(JSON.parse(fs.readFileSync(paths.invited, 'utf8')).tokens, fresh),
      'on the real provider the invitee is recorded',
    );
  } finally {
    opened.close();
  }
});

// #11217: a viewer opening the mailbox is first told the address to sign up with, can copy it, and can go back to the app.
test("the mailbox leads with the viewer's sign-up address, a copy control and a link back to the beta", () => {
  const viewer = 'alice-gmail-com-0123456789';
  const page = mailboxPage([], { viewer });
  const address = `${viewer}.1@local-test.invalid`;
  const lead = page.indexOf(`Sign up with <code id="signup-address">${address}</code>`);
  assert.ok(lead > 0, 'names the address to sign up with');
  assert.ok(lead < page.indexOf('<h1>'), 'before anything else but the TEST label');
  assert.match(page, /<button type="button" id="copy-address"[^>]*>Copy<\/button>/);
  assert.ok(page.includes(`navigator.clipboard.writeText(${JSON.stringify(address)})`), 'the button copies that address');
  assert.ok(page.includes(`<a href="${BETA_LINK}">Back to the beta</a>`), 'a link back to the beta app');
  assert.ok(!mailboxPage([]).includes('Sign up with'), 'the box loopback, with no viewer, names no address');
});

// #11567: one walk may use the owner's provider before invites open: the one walker account the opt-in names.
test('the owner-walk opt-in names one walker account, restarts the stack once onto it, and refuses anything but a walker email', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-owner-walk-'));
  const paths = betaPaths(root);
  fs.mkdirSync(paths.root, { recursive: true });
  assert.equal(ownerWalkEmail(paths), null);
  const email = `${AGENTS_INVITE_PREFIX}-0123456789.owner-walk@local-test.invalid`;
  fs.writeFileSync(paths.ownerWalk, `${email.toUpperCase()}\n`);
  assert.equal(ownerWalkEmail(paths), email);
  assert.equal(stackEnv(paths, {}).LOCAL_STACK_EMBEDDED_WALLET_OWNER_WALK, email);
  assert.equal(stackSettings(paths).LOCAL_STACK_EMBEDDED_WALLET_OWNER_WALK, email, 'part of the settings, so a change restarts the stack');
  for (const bad of ['alice-gmail-com-0123456789@local-test.invalid', `${AGENTS_INVITE_PREFIX}@example.com`, '']) {
    fs.writeFileSync(paths.ownerWalk, `${bad}\n`);
    assert.equal(ownerWalkEmail(paths), null, bad);
    assert.equal(stackEnv(paths, {}).LOCAL_STACK_EMBEDDED_WALLET_OWNER_WALK, undefined, bad);
  }
});

// #11567: `beta-host.mjs status` shows "paid signatures this month: N of 400".
test('status shows this month’s paid signatures against the ceiling, from svc-protocol’s log', async () => {
  const now = Date.parse('2026-11-29T12:00:00.000Z');
  const line = (month, count) => ({ month, count, ceiling: 400 });
  assert.deepEqual(paidSignaturesLimit({ last: line('2026-11', 12), ceiling: 400, now }), {
    name: 'paid-signatures',
    state: 'ok',
    line: 'paid signatures this month: 12 of 400',
  });
  assert.equal(paidSignaturesLimit({ last: line('2026-11', 320), ceiling: 400, now }).state, 'warn');
  assert.equal(
    paidSignaturesLimit({ last: line('2026-11', 400), ceiling: 400, now }).line,
    'paid signatures this month: 400 of 400; further signatures are refused until the 1st (UTC)',
  );
  assert.equal(paidSignaturesLimit({ last: line('2026-10', 399), ceiling: 400, now }).line, 'paid signatures this month: 0 of 400');
  assert.equal(paidSignaturesLimit({ last: undefined, ceiling: 400, now }).state, 'unread');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-paid-status-'));
  const paths = betaPaths(root);
  fs.mkdirSync(path.join(paths.state, 'logs'), { recursive: true });
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: 'abc' }));
  const month = new Date().toISOString().slice(0, 7);
  fs.writeFileSync(
    path.join(paths.state, 'logs', 'protocol.log'),
    `${JSON.stringify({ msg: 'protocol.paid_signatures', month, count: 7, ceiling: 400, at: new Date().toISOString() })}\n`,
  );
  const limits = await recordLimits(paths, { spotFree: async () => '1000', seatLimit: '', paidCeiling: 400 });
  assert.equal(limits.find((l) => l.name === 'paid-signatures').line, 'paid signatures this month: 7 of 400');
  assert.match(fs.readFileSync(paths.status, 'utf8'), /paid signatures this month: 7 of 400/);
});

test('a revoked tester is refused at the mailbox and never recorded again (#12398)', async () => {
  const { revokeInvited } = await import('./beta-invited.mjs');
  const paths = betaPaths(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-revoked-')));
  const gone = 'gone-tester-0123456789';
  revokeInvited(paths.invited, gone);
  const open = (server) => new Promise((r) => server.on('listening', () => r(server.address().port)));
  const mailbox = serveMailbox(paths, 0, { walletProvider: 'turnkey' });
  try {
    const port = await open(mailbox);
    const answer = await fetch(`http://127.0.0.1:${port}/`, { headers: { 'x-beta-viewer': gone } });
    assert.equal(answer.status, 403);
    assert.ok(!Object.hasOwn(JSON.parse(fs.readFileSync(paths.invited, 'utf8')).tokens ?? {}, gone), 'never recorded again');
  } finally {
    mailbox.close();
  }
});

test("the stack's logs rotate: one over the limit is copied aside and emptied in place, one under it is left", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-logs-'));
  const big = path.join(dir, 'edge.log');
  const small = path.join(dir, 'trade.log');
  fs.writeFileSync(big, 'x'.repeat(2048));
  fs.writeFileSync(small, 'y'.repeat(10));
  fs.writeFileSync(`${big}.1`, 'old');
  assert.equal(typeof host.rotateLogs, 'function', 'beta-host.mjs rotates the stack logs');
  const { rotateLogs } = host;
  // A writer that holds the file open to append, as the stack's services do, keeps writing after the rotation.
  const fd = fs.openSync(big, 'a');
  assert.deepEqual(rotateLogs(dir, { maxBytes: 1024 }), ['edge.log']);
  fs.writeSync(fd, 'z');
  fs.closeSync(fd);
  assert.equal(fs.readFileSync(`${big}.1`, 'utf8'), 'x'.repeat(2048), 'the old copy replaces the older one');
  assert.equal(fs.readFileSync(big, 'utf8'), 'z', 'emptied, and the open writer appends at its start');
  assert.equal(fs.readFileSync(small, 'utf8'), 'y'.repeat(10));
  assert.equal(fs.existsSync(`${small}.1`), false);
  assert.deepEqual(rotateLogs(path.join(dir, 'missing')), []);
  fs.rmSync(dir, { recursive: true });
});

test("#12399: a viewer's own code stays on their mailbox page however many other rows the outbox holds", async () => {
  const http = await import('node:http');
  const { viewerToken } = await import('./beta-front.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-mailbox-cap-'));
  const paths = { ...betaPaths(dir), state: dir };
  const token = viewerToken('alice@gmail.com');
  const at = (n) => new Date(Date.now() + 3600_000 + n * 1000).toISOString();
  const lines = [`LOCAL-TEST purpose=signup-code email=${token}.1@local-test.invalid expires=${at(0)} code=424242`];
  for (let i = 1; i <= 100; i += 1)
    lines.push(`LOCAL-TEST purpose=signup-code email=other${i}.1@local-test.invalid expires=${at(i)} code=${String(100000 + i)}`);
  fs.writeFileSync(path.join(dir, 'email-outbox.log'), `${lines.join('\n')}\n`);
  const server = serveMailbox(paths, 0, { walletProvider: 'turnkey' });
  await new Promise((r) => (server.listening ? r() : server.on('listening', r)));
  const page = (headers) =>
    new Promise((resolve, reject) =>
      http
        .get({ host: '127.0.0.1', port: server.address().port, path: '/', headers }, (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        })
        .on('error', reject),
    );
  try {
    const mine = await page({ 'x-beta-viewer': token });
    assert.match(mine, /424242/, "the viewer's code, the oldest of 101 rows, is on their page");
    assert.doesNotMatch(mine, /No mail yet/);
    assert.doesNotMatch(mine, /other\d+\.1@/, "no other address's mail");
    assert.equal(mailboxRows(lines.join('\n'), { viewer: token }).length, 1);
    assert.equal(mailboxRows(lines.join('\n')).length, 60, 'the box itself still sees the newest 60');
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true });
  }
});

test('#12399: the round counts a tester seen through the front on any request, not only on a mailbox visit', async () => {
  const { viewerToken } = await import('./beta-front.mjs');
  const { recordInvited } = await import('./beta-invited.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-testers-on-'));
  const paths = betaPaths(dir);
  const now = Date.parse('2026-12-02T06:00:00Z');
  const alice = viewerToken('alice@gmail.com');
  recordInvited(paths.invited, alice, new Date(now - 3 * 24 * 3_600_000));
  assert.equal(testersOn(paths, now), 0);
  fs.writeFileSync(paths.seen, JSON.stringify({ tokens: { [alice]: new Date(now - 60_000).toISOString() } }));
  assert.equal(testersOn(paths, now), 1, 'a passkey sign-in a minute ago holds the beta');
  fs.rmSync(dir, { recursive: true });
});

test("#13948: the agents' own walks (zenyoda… tokens) are never testers, so with only them seen the beta follows main", async () => {
  const { recordInvited } = await import('./beta-invited.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-testers-agents-'));
  const paths = betaPaths(dir);
  const now = Date.parse('2026-12-06T00:32:00Z');
  const walk = `${AGENTS_INVITE_PREFIX}-service-walk-1a2b3c4d5e`;
  const ready = `${AGENTS_INVITE_PREFIX}33-pm-me-4d5e6f7a8b`;
  for (const t of [walk, ready]) recordInvited(paths.invited, t, new Date(now - 3 * 24 * 3_600_000));
  fs.writeFileSync(
    paths.seen,
    JSON.stringify({ tokens: { [walk]: new Date(now - 60_000).toISOString(), [ready]: new Date(now - 3_600_000).toISOString() } }),
  );
  assert.equal(testersOn(paths, now), 0, 'an agent walk seen a minute ago is not a tester');
  const due = host.moveDue({ testers: testersOn(paths, now), now, updatedAt: '2026-12-05T20:06:00Z' });
  assert.equal(due.due, true, `main follows each merge, not the daily slot: ${due.why}`);
  fs.rmSync(dir, { recursive: true });
});

test("a tester's signed venue connection on the beta lasts a day, not the journeys' minute (#14305)", () => {
  const protocolEnvWith = (stack) => {
    const prev = { ...process.env };
    try {
      delete process.env.LOCAL_STACK_VENUE_CONNECTION_TTL_SECONDS;
      Object.assign(process.env, stack);
      return protocolService({
        c: () => ({}),
        secrets: { internal: 'x'.repeat(40) },
        dbUrl: () => 'postgres://x',
        urlOf: (n) => `http://127.0.0.1/${n}`,
        PORTS: { protocol: 1, 'test-wallet-provider': 14561 },
        UNUSED: 'http://127.0.0.1:1',
        CUSTOMER_ORIGIN: 'http://127.0.0.1:3210',
        CUSTOMER_LOCALHOST_ORIGIN: 'http://localhost:3210',
      }).env();
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in prev)) delete process.env[k];
      Object.assign(process.env, prev);
    }
  };
  // The beta's own settings reach svc-protocol: a connection signed at 8:45:04 is live until 8:45:04 the next day.
  const beta = protocolEnvWith(stackSettings(betaPaths('/home/x')));
  const seconds = Number(/^TEST:(\d+)$/.exec(beta.PROTOCOL_VENUE_CONNECTION_TTL_SECONDS)?.[1]);
  assert.equal(seconds, 86_400, 'the beta signs a TEST connection for a day');
  assert.ok(seconds <= 30 * 86_400, "inside svc-protocol's 30-day ceiling");
  // A journey stack keeps its one minute, so J-wallet-09's expiry step still waits only a minute.
  assert.equal(protocolEnvWith({}).PROTOCOL_VENUE_CONNECTION_TTL_SECONDS, 'TEST:60');
  assert.throws(() => venueConnectionTtl('a day'), /whole seconds/);
});
