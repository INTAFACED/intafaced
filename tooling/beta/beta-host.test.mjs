import assert from 'node:assert/strict';
import { HL_TESTNET_WALLET_NODE, userVenueKind, walletProviderNodes } from '../scripts/local-test-venue.mjs';

import identityService from '../scripts/local-stack-services/identity.mjs';
import protocolService, { venueConnectionTtl } from '../scripts/local-stack-services/protocol.mjs';
import tradeService from '../scripts/local-stack-services/trade.mjs';
import { AGENTS_INVITE_PREFIX, recordInvited } from './beta-invited.mjs';
import { paidSignaturesLimit } from './beta-limits.mjs';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  BETA_CUSTODY,
  BETA_LINK,
  BETA_OWN_HOSTS,
  BETA_PAID_SIGNATURES_PER_MONTH,
  BETA_WALLET_PROVIDER,
  invitesRefused,
  ownerWalkEmail,
  stackSettings,
  serveMailbox,
  statusLine,
  betaPaths,
  decide,
  recordLimits,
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
  rotateLogs,
  selfRestart,
  stackEnv,
  testersOn,
} from './beta-host.mjs';

import { pgDurable, pgServerFlags } from '../scripts/local-test-db-state.mjs';
import { publicCopy, stackPublicOrigin } from '../scripts/public-words.mjs';
import { TEST_ASSET_ROWS, TEST_DEPOSIT_NETWORKS, TEST_DEPOSIT_TERMS } from '../scripts/local-test-gates.mjs';

const environ = (obj) =>
  Object.entries(obj)
    .map(([k, v]) => `${k}=${v}`)
    .join('\0') + '\0';
const PAGE = '<body><div id="local-test-stack-banner" hidden aria-hidden="true" data-money-mode="test"></div>';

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
  const on = Object.fromEntries(Object.entries(off).map(([k, v]) => [k, v.custodyLayer ? { ...v, custodyLayer: 'on' } : v]));
  const before = fundsCheck({ records: on, readEnviron: ok, page: PAGE, custody: BETA_CUSTODY });
  assert.equal(before.ok, false);
  assert.ok(before.lines.includes('FAIL trade (pid 3): runs LEDGER_CUSTODY_LAYER on, not off as launch does'), before.lines.join('\n'));
  assert.equal(
    fundsCheck({ records: { ...off, trade: { pid: 3, custodyLayer: 'on' } }, readEnviron: ok, page: PAGE, custody: 'off' }).ok,
    false,
  );
  const unrecorded = fundsCheck({ records: { ...off, ledger: { pid: 1 } }, readEnviron: ok, page: PAGE, custody: 'off' });
  assert.ok(unrecorded.lines.includes('FAIL ledger (pid 1): runs LEDGER_CUSTODY_LAYER unrecorded (on), not off as launch does'));
  const { ledger: _ledger, ...noLedger } = off;
  assert.equal(fundsCheck({ records: noLedger, readEnviron: ok, page: PAGE, custody: 'off' }).ok, false);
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

test('a new copy of the supervisor starts at once, so the TEST mailbox is never down for the restart delay (#10888)', () => {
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

test("passkeys and wallet messages work on the beta's public name: svc-identity's relying party is its host, svc-protocol accepts its origin, and the TEST funds check still passes", async () => {
  const { localTestServiceEnvs, PLAN_SECRETS, publicOrigin } = await import('../scripts/local-test-stack.mjs');
  const origin = stackEnv(betaPaths('/home/x'), { LOCAL_STACK_PUBLIC_ORIGIN: 'https://other.example.com' }).LOCAL_STACK_PUBLIC_ORIGIN;
  assert.equal(origin, 'https://beta.intafaced.com', 'the beta wins over a shell');
  const identityEnv = () => localTestServiceEnvs(PLAN_SECRETS).find((d) => d.name === 'identity').env;
  const prior = process.env.LOCAL_STACK_PUBLIC_ORIGIN;
  try {
    delete process.env.LOCAL_STACK_PUBLIC_ORIGIN;
    assert.equal(identityEnv().WEBAUTHN_RP_ID, 'localhost', 'unset: the stack keeps its localhost relying party');
    assert.equal(
      localTestServiceEnvs(PLAN_SECRETS).find((d) => d.name === 'bank').env.BANK_TEST_PARTNER_LABEL,
      undefined,
      'unset: the journeys keep the TEST partner bank',
    );
    assert.equal(publicCopy(stackPublicOrigin(), TEST_ASSET_ROWS), TEST_ASSET_ROWS, 'unset: the journeys keep their TEST rows');
    process.env.LOCAL_STACK_PUBLIC_ORIGIN = origin;
    const identity = identityEnv();
    assert.equal(identity.WEBAUTHN_RP_ID, 'beta.intafaced.com');
    assert.equal(identity.WEBAUTHN_ORIGIN, 'https://beta.intafaced.com');
    assert.deepEqual(
      outsideAddresses(Object.entries(identity), BETA_OWN_HOSTS).filter((a) => a.key.startsWith('WEBAUTHN')),
      [],
    );
    const protocol = localTestServiceEnvs(PLAN_SECRETS).find((d) => d.name === 'protocol').env;
    const bank = localTestServiceEnvs(PLAN_SECRETS).find((d) => d.name === 'bank').env;
    const customerReads =
      /^(?:WEBAUTHN_RP_NAME|IDENTITY_KYC_\w*(?:REASONS|TYPES_BY_COUNTRY)|IDENTITY_\w+_REASONS|PROTOCOL_REPRESENTATION_\w+|BANK_TEST_PARTNER_LABEL)$/;
    const read = Object.entries({ ...identity, ...protocol, ...bank }).filter(([name]) => customerReads.test(name));
    assert.equal(read.length, 10);
    assert.deepEqual(
      read.filter(([, words]) => /\bTEST\b/.test(words)),
      [],
      'no beta screen shows the word TEST',
    );
    assert.equal(bank.BANK_TEST_PARTNER_LABEL, 'Partner bank (test)');
    const published = publicCopy(stackPublicOrigin(), [TEST_ASSET_ROWS, TEST_DEPOSIT_NETWORKS, TEST_DEPOSIT_TERMS]);
    assert.deepEqual(
      JSON.stringify(published).match(/[^"]*\bTEST\b[^"]*/g),
      null,
      'the asset and deposit rows the beta publishes read no TEST',
    );
    assert.match(JSON.stringify(published), /"Ethereum \(test\)"/);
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
  assert.equal(beta.PROTOCOL_WALLET_NODE_URLS, undefined, 'no node without the live test network');
  const live = protocolEnv({
    LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET: 'turnkey',
    LOCAL_STACK_USER_VENUE: 'hl-testnet',
    LOCAL_STACK_LIVE_TEST_NETWORK: 'on',
  });
  assert.deepEqual(
    JSON.parse(live.PROTOCOL_WALLET_NODE_URLS),
    { 421614: HL_TESTNET_WALLET_NODE.url },
    "#15498: a wallet made at the owner's provider reads the venue network's node the TEST provider reads",
  );
  const journey = protocolEnv({});
  assert.equal(journey.PROTOCOL_EMBEDDED_WALLET_PROVIDER, 'TEST:test', 'a journey stack stays on the TEST provider');
  assert.equal(journey.PROTOCOL_PAID_SIGNATURES_PER_MONTH, undefined);
  assert.equal(journey.PROTOCOL_WALLET_NODE_URLS, undefined);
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

// Catches: the way back to the test network needing a release, or a setting nobody knows turning practice on.
test('one setting puts the beta on practice and back, and only the exchange changes', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-user-venue-'));
  const paths = betaPaths(home);
  const host = path.join(import.meta.dirname, 'beta-host.mjs');
  const say = (...args) => spawnSync(process.execPath, [host, 'venue', ...args], { env: { ...process.env, HOME: home }, encoding: 'utf8' });
  const before = stackSettings(paths);
  assert.equal(before.LOCAL_STACK_USER_VENUE, 'hl-testnet', 'unset is the test network');
  assert.equal(say('practice').status, 0);
  assert.deepEqual(stackSettings(paths), { ...before, LOCAL_STACK_USER_VENUE: 'practice' });
  assert.equal(stackEnv(paths, {}).LOCAL_STACK_USER_VENUE, 'practice');
  assert.notEqual(say('mainnet').status, 0);
  assert.equal(stackSettings(paths).LOCAL_STACK_USER_VENUE, 'practice', 'a refused name changes nothing');
  assert.equal(say('hl-testnet').status, 0);
  assert.equal(JSON.stringify(stackSettings(paths)), JSON.stringify(before), 'back is the very same line of settings');
  fs.writeFileSync(paths.userVenue, 'something else\n');
  assert.equal(stackSettings(paths).LOCAL_STACK_USER_VENUE, 'hl-testnet');
});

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

test("#13948: only a tester using the app holds the beta, never the agents' own walks", () => {
  const paths = betaPaths(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-testers-on-')));
  const now = Date.parse('2026-12-06T00:32:00Z');
  const using = (token) => {
    recordInvited(paths.invited, token, new Date(now - 3 * 24 * 3_600_000));
    fs.writeFileSync(paths.seen, JSON.stringify({ tokens: { [token]: new Date(now - 60_000).toISOString() } }));
    return testersOn(paths, now);
  };
  assert.deepEqual([using(`${AGENTS_INVITE_PREFIX}-walk-1a2b3c4d5e`), using('alice-0123456789')], [0, 1]);
});

test("the stack's logs are cut before they fill the disk, and the last copy is kept", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-logs-'));
  fs.writeFileSync(path.join(dir, 'edge.log'), 'x'.repeat(2048));
  assert.deepEqual(rotateLogs(dir, { maxBytes: 1024 }), ['edge.log']);
  assert.deepEqual(
    ['edge.log', 'edge.log.1'].map((f) => fs.statSync(path.join(dir, f)).size),
    [0, 2048],
  );
});

test("the beta's balance watch stays inside the test network's 1200 weight a minute for its one address", () => {
  const prev = process.env.LOCAL_STACK_USER_VENUE;
  try {
    process.env.LOCAL_STACK_USER_VENUE = stackEnv(betaPaths('/home/x'), {}).LOCAL_STACK_USER_VENUE;
    const env = tradeService({
      c: () => ({}),
      secrets: {},
      dbUrl: () => 'postgres://127.0.0.1/db',
      urlOf: (n) => `http://127.0.0.1/${n}`,
      PORTS: { trade: 1 },
      P: { data: '/tmp/beta-data', root: '/tmp/beta', state: '/tmp/beta-state' },
      TEST_FUTURES_LADDER_POLICY: '',
    }).env();
    assert.deepEqual([env.TRADE_VENUE_BALANCE_WATCH_INTERVAL_MS, env.TRADE_VENUE_BALANCE_WATCH_ACCOUNTS_PER_MINUTE], ['15000', '24']);
  } finally {
    if (prev === undefined) delete process.env.LOCAL_STACK_USER_VENUE;
    else process.env.LOCAL_STACK_USER_VENUE = prev;
  }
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
  const beta = protocolEnvWith(stackSettings(betaPaths('/home/x')));
  const seconds = Number(/^TEST:(\d+)$/.exec(beta.PROTOCOL_VENUE_CONNECTION_TTL_SECONDS)?.[1]);
  assert.equal(seconds, 86_400, 'the beta signs a TEST connection for a day');
  assert.ok(seconds <= 30 * 86_400, "inside svc-protocol's 30-day ceiling");
  assert.equal(protocolEnvWith({}).PROTOCOL_VENUE_CONNECTION_TTL_SECONDS, 'TEST:60');
  assert.throws(() => venueConnectionTtl('a day'), /whole seconds/);
});

// Catches: a tester signed out on every device after a short network gap, because svc-identity's recovery window is off
// unless a number is set and nothing on the beta set one (#16488).
test('the beta keeps a sign-in whose renewal reply was lost for 10 minutes, and a journeys stack sets no window (#16488)', () => {
  const identityEnvWith = (stack) => {
    const prev = { ...process.env };
    try {
      delete process.env.LOCAL_STACK_IDENTITY_REFRESH_RECOVERY_SECONDS;
      Object.assign(process.env, stack);
      return identityService({
        c: () => ({}),
        secrets: {},
        dbUrl: () => 'postgres://x',
        urlOf: (n) => `http://127.0.0.1/${n}`,
        PORTS: { identity: 1 },
        STATE: '/home/x/state',
        CUSTOMER_LOCALHOST_ORIGIN: 'http://localhost:3210',
        PUBLIC_ORIGIN: stack.LOCAL_STACK_PUBLIC_ORIGIN,
        vendorKeys: () => ({}),
        identityFounderEnv: () => ({}),
      }).env();
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in prev)) delete process.env[k];
      Object.assign(process.env, prev);
    }
  };
  assert.equal(identityEnvWith(stackSettings(betaPaths('/home/x'))).REFRESH_RECOVERY_SECONDS, '600');
  assert.equal('REFRESH_RECOVERY_SECONDS' in identityEnvWith({}), false);
});

// Catches: the beta's Hyperliquid venue left on the protocol's chain id (84532) for wallet connections, so the Connect
// message and the sign sheet name two chains; svc-protocol falls back to PROTOCOL_CHAIN_ID silently, so nothing else fails.
test("#15815: the venue's Connect message names the venue's wallet chain, the chain the Venue account's Network line and the sign sheet name", () => {
  const protocolEnvFor = (stack) => {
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
  const beta = protocolEnvFor(stackSettings(betaPaths('/home/x')));
  assert.equal(beta.PROTOCOL_CHAIN_ID, '84532', "the protocol's own contracts stay on the TEST chain");
  assert.equal(
    beta.PROTOCOL_VENUE_CHAIN_ID,
    String(HL_TESTNET_WALLET_NODE.chainId),
    'the beta venue (Hyperliquid testnet) takes its wallets on Arbitrum Sepolia, so the Connect message names 421614',
  );
  for (const kind of ['hl-testnet', 'hl-recorded'])
    assert.equal(protocolEnvFor({ LOCAL_STACK_USER_VENUE: kind }).PROTOCOL_VENUE_CHAIN_ID, '421614', kind);
  const journey = protocolEnvFor({ LOCAL_STACK_USER_VENUE: 'on' });
  assert.equal(journey.PROTOCOL_VENUE_CHAIN_ID, undefined, "the TEST venue takes wallets on the stack's TEST chain, the protocol's");
});

test('without a sanctions file the beta builds nothing', () => {
  assert.equal(decide({ screening: false, head: 'a', target: 'b' }), 'blocked');
  assert.equal(decide({ screening: true, head: 'a', target: 'b' }), 'update');
});

test('a backup that was never made is a warning in the limits (#11063)', async () => {
  const paths = betaPaths(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-limits-host-')));
  fs.mkdirSync(paths.root, { recursive: true });
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: 'abc' }));
  const limits = await recordLimits(paths, { spotFree: async () => '68', seatLimit: '', walletProvider: 'test', paidCeiling: null });
  assert.equal(limits.find((l) => l.name === 'backup')?.state, 'warn');
  assert.match(fs.readFileSync(paths.log, 'utf8'), /limit: warn.*backup: none yet/);
});
