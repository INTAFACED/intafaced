import assert from 'node:assert/strict';
import {
  explorerWalletNetworks,
  HL_TESTNET_BALANCE_NODE,
  HL_TESTNET_WALLET_NODE,
  userVenueKind,
  walletProviderNodes,
} from '../scripts/local-test-venue.mjs';

import identityService from '../scripts/local-stack-services/identity.mjs';
import protocolService, { venueConnectionTtl } from '../scripts/local-stack-services/protocol.mjs';
import tradeService from '../scripts/local-stack-services/trade.mjs';
import { AGENTS_INVITE_PREFIX } from './beta-invited.mjs';
import { ROOMS } from './beta-rooms-list.mjs';
import { paidSignaturesLimit } from './beta-limits.mjs';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  READ_AT_START,
  ASK_POLL_MS,
  bringBack,
  DIED_POLL_MS,
  lastWords,
  ASKED_AT_ONCE,
  BETA_LINK,
  BETA_OWN_HOSTS,
  BETA_PAID_SIGNATURES_PER_MONTH,
  BETA_WALLET_PROVIDER,
  INVITED_EVERY_MS,
  PROVEN_POLL_MS,
  STALE_ASSET_MAX_AGE_MS,
  depsHash,
  ensurePushGateway,
  installDeps,
  invitesRefused,
  ownerWalkEmail,
  pruneStaleAssets,
  stackSettings,
  serveMailbox,
  statusLine,
  tradesLine,
  betaPaths,
  decide,
  recordLimits,
  environEntries,
  fundsCheck,
  listeningSockets,
  procHost,
  readListeners,
  mailboxPage,
  mailboxRows,
  outsideAddresses,
  reservedHost,
  rotateLogs,
  selfRestart,
  stackEnv,
  stopPushGateway,
  waitForRound,
  watchBeside,
} from './beta-host.mjs';
import { installIfChanged } from './beta-try.mjs';

import { pgDurable, pgServerFlags } from '../scripts/local-test-db-state.mjs';
import { publicCopy, stackPublicOrigin } from '../scripts/public-words.mjs';
import { TEST_ASSET_ROWS } from '../scripts/local-test-gates.mjs';

const environ = (obj) =>
  Object.entries(obj)
    .map(([k, v]) => `${k}=${v}`)
    .join('\0') + '\0';
const PAGE = '<body><div id="local-test-stack-banner" hidden aria-hidden="true" data-money-mode="test"></div>';

test('the beta keeps its database through a box restart: durable writes and no throwaway flags (#10352)', () => {
  const env = stackEnv(betaPaths('/home/x'), {});
  assert.equal(env.EDGE_CARD_ART_DIR, '/home/x/.intafaced/beta/card-art');
  assert.equal(pgDurable(env), true);
  assert.equal(pgServerFlags(env), '');
  assert.equal(pgDurable({}), false, 'a journeys stack keeps the throwaway server');
  assert.match(pgServerFlags({}), /fsync=off/);
});

test('Friday payday and monthly bills reach the beta test bank independently and stay off on an ordinary stack', async (t) => {
  const { localTestServiceEnvs } = await import('../scripts/local-test-stack.mjs');
  const beta = stackEnv(betaPaths('/home/x'), {});
  const bank = () => localTestServiceEnvs().find((d) => d.name === 'bank').env;
  for (const key of ['LOCAL_STACK_WEEKLY_PAYDAY', 'LOCAL_STACK_MONTHLY_BILLS']) {
    const before = process.env[key];
    t.after(() => {
      if (before === undefined) delete process.env[key];
      else process.env[key] = before;
    });
    delete process.env[key];
  }
  assert.equal(bank().BANK_MONTHLY_BILLS, undefined);
  assert.equal(bank().BANK_WEEKLY_PAYDAY, undefined);
  process.env.LOCAL_STACK_WEEKLY_PAYDAY = beta.LOCAL_STACK_WEEKLY_PAYDAY;
  const weekly = bank();
  assert.equal(weekly.BANK_TEST_PARTNER, 'test');
  assert.equal(weekly.BANK_WEEKLY_PAYDAY, 'on');
  assert.equal(weekly.BANK_MONTHLY_BILLS, undefined);
  process.env.LOCAL_STACK_MONTHLY_BILLS = beta.LOCAL_STACK_MONTHLY_BILLS;
  assert.equal(bank().BANK_MONTHLY_BILLS, 'on');
  assert.equal(bank().BANK_WEEKLY_PAYDAY, 'on');
  delete process.env.LOCAL_STACK_WEEKLY_PAYDAY;
  assert.equal(bank().BANK_WEEKLY_PAYDAY, undefined);
  assert.equal(bank().BANK_MONTHLY_BILLS, 'on');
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

test('outsideAddresses: a host that is allowed is reached sealed and for its own network, and no spelling hides another one', () => {
  const node = new URL(HL_TESTNET_WALLET_NODE.url).host;
  const allow = new Set([node]);
  const at = (value) => outsideAddresses([['ANY_NAME', value]], allow).map((one) => `${one.scheme} ${one.host}`);
  for (const fine of [
    `https://${node}/rpc`,
    `wss://${node}`,
    JSON.stringify({ 421614: `https://${node}/rpc`, 1: 'http://127.0.0.1:1' }),
    JSON.stringify([{ chainId: 421614, rpcUrl: `https://${node}`, coin: { rpcUrl: `https://${node}` } }]),
    'https: is what it needs',
  ])
    assert.deepEqual(at(fine), [], fine);
  assert.deepEqual(at(`http://${node}/rpc`), [`http ${node}`]);
  assert.deepEqual(at(`ftp://${node}/rpc`), [`ftp ${node}`]);
  assert.deepEqual(at(JSON.stringify({ 1: `https://${node}/rpc` })), [`https ${node} for network 1`]);
  assert.deepEqual(at(JSON.stringify([{ chainId: 42161, coin: { rpcUrl: `https://${node}` } }])), [`https ${node} for network 42161`]);
  for (const hidden of [
    String.raw`{"421614":"https:\/\/rpc.live.net"}`,
    String.raw`{"421614":"\u0068ttps://rpc.live.net"}`,
    String.raw`{"421614":"https://rpc\u002elive.net"}`,
    String.raw`https:\rpc.live.net`,
    'https:/rpc.live.net',
  ])
    assert.deepEqual(
      at(hidden).filter((one) => one === 'https rpc.live.net'),
      ['https rpc.live.net'],
      hidden,
    );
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
    INDEXER_WALLET_NETWORKS: explorerWalletNetworks(userVenueKind(beta.LOCAL_STACK_USER_VENUE), beta),
    EDGE_URL: 'http://127.0.0.1:17500',
  };
  const records = { 'test-wallet-provider': { pid: 51 } };
  const pass = fundsCheck({ records, readEnviron: () => environ(provider), page: PAGE, allow: BETA_ROUND_HOSTS });
  assert.equal(pass.ok, true, pass.lines.join('\n'));
  assert.deepEqual(
    pass.lines.filter((l) => l.startsWith('FAIL')),
    [],
  );
  assert.deepEqual(
    [...BETA_ROUND_HOSTS].sort(),
    ['beta.intafaced.com', new URL(HL_TESTNET_WALLET_NODE.url).host, new URL(HL_TESTNET_BALANCE_NODE.url).host].sort(),
  );
  for (const off of [
    'https://sepolia.base.org',
    'https://arb1.arbitrum.io/rpc',
    'https://sepolia-rollup.arbitrum.io.evil.xyz/rpc',
    'https://evil.sepolia-rollup.arbitrum.io/rpc',
    'https://arbitrum.gateway.tenderly.co',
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
  const signup = mailboxPage(rows, { viewer: 'a' });
  assert.match(signup, /Sign-up code/);
  assert.doesNotMatch(signup, /signup-code/);
  for (const purpose of ['signup-code', 'login-code', 'new-device-code']) {
    const local = mailboxPage([{ ...rows[1], purpose }]);
    assert.ok(local.includes(`<td>${purpose}</td><td>a@local-test.invalid</td><td class="code">222222</td>`));
  }
  const login = mailboxPage(
    [
      { ...rows[1], purpose: 'login-code' },
      { ...rows[1], purpose: 'new-device-code' },
    ],
    { viewer: 'example' },
  );
  assert.match(login, /Sign-in code/);
  assert.match(login, /New device/);
  assert.match(login, /the app fills in the code automatically/);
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
  const { encodeHostSpawnEnv } = await import('../scripts/local-test-host.mjs');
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
    const defs = localTestServiceEnvs(PLAN_SECRETS);
    for (const name of ['edge', 'ws']) {
      const env = defs.find((d) => d.name === name).env;
      const key = name.toUpperCase() + '_TRUST_PROXY';
      assert.equal(env[key], '127.0.0.1');
      assert.deepEqual(
        outsideAddresses(Object.entries(env), BETA_OWN_HOSTS).filter((a) => a.key === key),
        [],
      );
      assert.equal(outsideAddresses([[key, 'example.org:80']]).length, 1);
      // The services' host hands the same setting on under its own name (project-state#6099).
      const held = (value) => Object.entries(encodeHostSpawnEnv({}, [{ name, env: { [key]: value, HTTPS_PROXY: value } }]));
      assert.deepEqual(
        outsideAddresses(held('127.0.0.1')).map((a) => a.key),
        [`INTAFACED_HOST_ENV__${name.toUpperCase()}__HTTPS_PROXY`],
      );
      assert.equal(outsideAddresses(held('example.org:80')).length, 2);
    }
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
    // The sentence says nothing of a draft, so the version has to: without it svc-protocol would start with it anywhere (representation.test.ts).
    assert.equal(
      protocol.PROTOCOL_REPRESENTATION_TEXT,
      'I am not located in, or acting for anyone in, a region where this service is not available.',
    );
    assert.match(protocol.PROTOCOL_REPRESENTATION_VERSION, /^draft-\d+$/, 'no lawyer has seen the sentence yet');
    assert.equal(bank.BANK_TEST_PARTNER_LABEL, 'Partner bank');
    const published = publicCopy(stackPublicOrigin(), TEST_ASSET_ROWS);
    assert.deepEqual(JSON.stringify(published).match(/[^"]*\bTEST\b[^"]*/g), null, 'the asset rows the beta publishes read no TEST');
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
  const protocolEnv = (stack, testChain) => {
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
        testChain,
        CUSTOMER_ORIGIN: 'http://127.0.0.1:3210',
        CUSTOMER_LOCALHOST_ORIGIN: 'http://localhost:3210',
        PUBLIC_ORIGIN: stack.LOCAL_STACK_PUBLIC_ORIGIN,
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
  assert.equal(
    stackSettings(betaPaths('/home/x')).LOCAL_STACK_PROTECTED_ACCOUNT,
    'on',
    'the protected account is switched on for the beta',
  );
  // Catches: the switch opening the contract and nobody having the coins for its fee, or the coins without the contract.
  const beside = { LOCAL_STACK_PUBLIC_ORIGIN: 'https://beta.intafaced.com' };
  const keeper = () => ({ rpcUrl: 'http://127.0.0.1:8545', accountKeeper: '0x00000000000000000000000000000000000A11cE' });
  const kept = ({ PROTOCOL_ACCOUNT_KEEPERS, PROTOCOL_ACCOUNT_KEEPER_PRACTICE }) => [
    PROTOCOL_ACCOUNT_KEEPERS,
    PROTOCOL_ACCOUNT_KEEPER_PRACTICE,
  ];
  assert.deepEqual(kept(protocolEnv(beside, keeper)), [undefined, undefined]);
  assert.deepEqual(kept(protocolEnv({ ...beside, LOCAL_STACK_PROTECTED_ACCOUNT: 'on' }, keeper)), [
    '{"84532":"0x00000000000000000000000000000000000A11cE"}',
    'on',
  ]);
  // Catches: an exchange that lends while the wallet doesn't know it, so nobody could pay a loan back out of a frozen account.
  assert.equal(stackSettings(betaPaths('/home/x')).PRACTICE_VENUE_LENDS, 'on');
  assert.deepEqual(
    [beside, { ...beside, PRACTICE_VENUE_LENDS: 'on' }].map((more) => protocolEnv(more).PRACTICE_VENUE_LENDS),
    [undefined, 'on'],
  );
  const onChain = protocolEnv({ LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET: 'turnkey' }, () => ({ rpcUrl: 'http://127.0.0.1:8545' }));
  assert.deepEqual(
    JSON.parse(onChain.PROTOCOL_WALLET_NODE_URLS),
    { 84532: 'http://127.0.0.1:8545' },
    "a wallet that opens with a passkey is read on the stack's own TEST chain, where the play money lies",
  );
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
  // Catches: orders and protected money that only a tester's wallet can reach, because the owner's provider was told of the venue's network alone.
  const everything = protocolEnv(
    {
      LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET: 'turnkey',
      LOCAL_STACK_USER_VENUE: 'hl-testnet',
      LOCAL_STACK_LIVE_TEST_NETWORK: 'on',
      LOCAL_STACK_ROOMS: 'on',
    },
    () => ({ rpcUrl: 'http://127.0.0.1:8545' }),
  );
  assert.deepEqual(
    JSON.parse(everything.PROTOCOL_WALLET_NODE_URLS),
    { 84532: 'http://127.0.0.1:8545', 421614: HL_TESTNET_WALLET_NODE.url, 11155111: 'http://127.0.0.1:6262' },
    "the owner's wallet reaches every practice network the beta plays",
  );
  // Catches: a tester's wallet on a stack without the owner's provider that can neither read what it holds nor send it.
  for (const provider of ['test', 'no-export'])
    assert.deepEqual(
      JSON.parse(
        protocolEnv({ LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET: provider }, () => ({ rpcUrl: 'http://127.0.0.1:8545' }))
          .PROTOCOL_WALLET_NODE_URLS,
      ),
      { 84532: 'http://127.0.0.1:8545' },
      "a tester's wallet is read and sends through this service, on the stack's own TEST chain too",
    );
  const journey = protocolEnv({});
  assert.equal(journey.PROTOCOL_EMBEDDED_WALLET_PROVIDER, 'TEST:test', 'a journey stack stays on the TEST provider');
  assert.equal(journey.PROTOCOL_PAID_SIGNATURES_PER_MONTH, undefined);
  assert.equal(journey.PROTOCOL_WALLET_NODE_URLS, undefined);
  const sha = 'a'.repeat(40);
  assert.match(statusLine({ state: 'up', sha, walletProvider: 'test' }), /new wallets at the TEST provider; invites refused/);
  assert.match(statusLine({ state: 'up', sha, walletProvider: 'turnkey' }), /new wallets at the owner's wallet provider/);
  assert.doesNotMatch(statusLine({ state: 'up', sha, walletProvider: 'turnkey' }), /invites refused/);
  const now = Date.UTC(2027, 0, 3);
  const tape = {
    atMs: now,
    heardToMs: now - 6_000,
    markets: 330,
    firstDay: '2027-01-02',
    bytes: 34e6,
    droppedDays: 0,
    lost: 0,
    problem: null,
  };
  assert.equal(tradesLine(tape, now), 'trades: recording 330 markets, whole up to 6 s ago; 34 MB since 2027-01-02');
  assert.match(tradesLine({ ...tape, atMs: now - 600_000 }, now), /NOT recording since 2027-01-02T23:50/);
  assert.match(tradesLine({ ...tape, heardToMs: now - 600_000, droppedDays: 2 }, now), /NOT heard since .*2 oldest days deleted/);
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

// Catches: orders on the desk that begin to carry a leader's part before somebody said so, or that can't be stopped again.
test("one setting puts the leaders' parts on and off, and it is off until then", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-leaders-part-'));
  const paths = betaPaths(home);
  const host = path.join(import.meta.dirname, 'beta-host.mjs');
  const say = (...args) =>
    spawnSync(process.execPath, [host, 'leaders-part', ...args], { env: { ...process.env, HOME: home }, encoding: 'utf8' });
  const before = stackSettings(paths);
  assert.equal(before.LOCAL_STACK_PARTNER_DESK_URL, undefined);
  assert.match(say().stdout, /leaders-part: off/);
  assert.equal(say('on').status, 0);
  const { port } = ROOMS.find((room) => room.service === 'svc-partner-desk');
  assert.deepEqual(stackSettings(paths), { ...before, LOCAL_STACK_PARTNER_DESK_URL: `http://127.0.0.1:${port}` });
  assert.notEqual(say('perhaps').status, 0);
  assert.match(say().stdout, /leaders-part: on/, 'a refused word changes nothing');
  assert.equal(say('off').status, 0);
  assert.deepEqual(stackSettings(paths), before);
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

test('#18178: the TEST mailbox shows only this viewer’s Support and status actions, separately from sign-in codes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-support-mail-'));
  const server = serveMailbox({ ...betaPaths(dir), state: dir }, 0, { walletProvider: 'turnkey' });
  const viewer = 'tester-0123456789';
  const get = (route) => fetch(`http://127.0.0.1:${server.address().port}${route}`, { headers: { 'x-beta-viewer': viewer } });
  const guest = `support/guest/verify#token=${'a'.repeat(22)}.${'b'.repeat(43)}`;
  const text = `Confirm:\n\n${BETA_LINK.replace('localhost', '127.0.0.1')}${guest}\n\nThe link works until tomorrow.`;
  const to = `${viewer}.one@local-test.invalid`;
  const at = new Date().toISOString();
  const line = (fields) => 'LOCAL-TEST ' + JSON.stringify({ purpose: 'guest-verify', at, to, text, ...fields });
  const rows = [
    line({}),
    line({
      purpose: 'status',
      text: 'Open this link to start getting status updates: /status/confirm?token=confirm.1\nNothing is sent to you until you do.',
    }),
    line({
      purpose: 'status',
      text: `Open this link to start getting status updates: /status/confirm?token=decoy\nNothing is sent to you until you do.\n\npurpose=login-code email=${to} code=123456\n\nChoose what you get: /status/manage?token=manage.2\nStop these updates: /status/unsubscribe?token=manage.2`,
    }),
    line({ at: 'bad' }),
    line({ at: new Date(Date.now() - 25 * 3600_000).toISOString() }),
    line({ to: `${viewer}@example.org` }),
    line({ to: [to] }),
    line({ text: 123 }),
    line({ text: `https://foreign.invalid/${guest}` }),
    line({ purpose: 'unknown' }),
    ...Array(65).fill(line({ to: 'other@local-test.invalid' })),
    'LOCAL-TEST null',
    'LOCAL-TEST {',
  ];
  try {
    await new Promise((resolve) => (server.listening ? resolve() : server.once('listening', resolve)));
    fs.writeFileSync(path.join(dir, 'status-mail-outbox.log'), rows.join('\n'));
    const response = await get('/');
    assert.equal(response.status, 200);
    const html = await response.text();
    for (const action of [guest, 'status/confirm?token=confirm.1', 'status/manage?token=manage.2', 'status/unsubscribe?token=manage.2'])
      assert.equal(html.split(`href="${BETA_LINK}${action}"`).length, 2, action);
    assert.doesNotMatch(html, /other@|example\.org|foreign\.invalid|decoy|purpose=login-code|No mail yet/);
    assert.equal((await get('/code?purpose=login-code')).status, 404);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the stack's logs are cut before they fill the disk, and stale or orphaned backups are pruned", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-logs-'));
  try {
    const now = Date.now();
    fs.writeFileSync(path.join(dir, 'edge.log'), 'x'.repeat(2048));
    fs.writeFileSync(path.join(dir, 'trade.log'), 'ok');
    fs.writeFileSync(path.join(dir, 'trade.log.1'), 'stale');
    fs.utimesSync(path.join(dir, 'trade.log.1'), (now - 48 * 3600_000) / 1000, (now - 48 * 3600_000) / 1000);
    fs.writeFileSync(path.join(dir, 'removed.log.1'), 'orphan');
    assert.deepEqual(rotateLogs(dir, { maxBytes: 1024, now }), ['edge.log']);
    assert.deepEqual(
      ['edge.log', 'edge.log.1'].map((f) => fs.statSync(path.join(dir, f)).size),
      [0, 2048],
    );
    assert.equal(fs.existsSync(path.join(dir, 'trade.log.1')), false);
    assert.equal(fs.existsSync(path.join(dir, 'removed.log.1')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the beta's balance watch stays inside the test network's 1200 weight a minute for its one address", () => {
  const prev = process.env.LOCAL_STACK_USER_VENUE;
  try {
    for (const venue of [stackEnv(betaPaths('/home/x'), {}).LOCAL_STACK_USER_VENUE, 'practice']) {
      process.env.LOCAL_STACK_USER_VENUE = venue;
      const env = tradeService({
        c: () => ({}),
        secrets: {},
        dbUrl: () => 'postgres://127.0.0.1/db',
        urlOf: (n) => `http://127.0.0.1/${n}`,
        PORTS: { trade: 1 },
        P: { data: '/tmp/beta-data', root: '/tmp/beta', state: '/tmp/beta-state' },
        TEST_FUTURES_LADDER_POLICY: '',
      }).env();
      assert.deepEqual(
        [env.TRADE_VENUE_BALANCE_WATCH_INTERVAL_MS, env.TRADE_VENUE_BALANCE_WATCH_ACCOUNTS_PER_MINUTE],
        ['15000', '8'],
        venue,
      );
    }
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

// Catches: a tester signed out on every device after a short network gap, because the beta set no recovery window
// (#16488). Where nobody sets one, svc-identity takes the same ten minutes by itself (refresh-cookie.test.ts).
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
  const practice = protocolEnvFor({ LOCAL_STACK_USER_VENUE: 'practice' });
  assert.equal(practice.PROTOCOL_VENUE_CHAIN_ID, undefined, 'play money stands on the TEST chain, where a wallet can be read');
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

test('installDeps and beta-try installIfChanged skip pnpm install when lockfile and workspace manifests are unchanged', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-deps-stamp-'));
  try {
    const paths = betaPaths(home);
    fs.mkdirSync(path.join(paths.checkout, 'packages', 'ui'), { recursive: true });
    fs.mkdirSync(paths.state, { recursive: true });
    assert.equal(depsHash(paths.checkout), null, 'missing lockfile never produces a stamp');

    const lockFile = path.join(paths.checkout, 'pnpm-lock.yaml');
    const rootPkg = path.join(paths.checkout, 'package.json');
    const wsYaml = path.join(paths.checkout, 'pnpm-workspace.yaml');
    const uiPkg = path.join(paths.checkout, 'packages', 'ui', 'package.json');
    const modulesFile = path.join(paths.checkout, 'node_modules', '.modules.yaml');
    fs.writeFileSync(lockFile, 'lockfileVersion: 9.0\n');
    fs.writeFileSync(rootPkg, '{"name":"root"}\n');
    fs.writeFileSync(wsYaml, "packages:\n  - 'packages/*'\n");
    fs.writeFileSync(uiPkg, '{"name":"@intafaced/ui"}\n');

    let runs = 0;
    let exitCode = 0;
    const fakeRun = async () => {
      runs += 1;
      if (exitCode === 0) {
        fs.mkdirSync(path.dirname(modulesFile), { recursive: true });
        fs.writeFileSync(modulesFile, 'hoistPattern: []\n');
      }
      return exitCode;
    };

    assert.equal(await installDeps(paths, {}, fakeRun), 0);
    assert.equal(runs, 1, 'initial install runs and stamps');
    assert.equal(await installDeps(paths, {}, fakeRun), 0);
    assert.equal(runs, 1, 'unchanged inputs skip pnpm install');

    fs.writeFileSync(uiPkg, '{"name":"@intafaced/ui","dependencies":{"a":"1"}}\n');
    assert.equal(await installDeps(paths, {}, fakeRun), 0);
    assert.equal(runs, 2, 'workspace package.json edit triggers pnpm install');

    fs.rmSync(modulesFile);
    assert.equal(await installDeps(paths, {}, fakeRun), 0);
    assert.equal(runs, 3, 'missing node_modules/.modules.yaml triggers pnpm install');

    fs.writeFileSync(lockFile, 'lockfileVersion: 9.0\n# broken\n');
    exitCode = 1;
    assert.equal(await installDeps(paths, {}, fakeRun), 1);
    assert.equal(runs, 4);
    assert.equal(fs.existsSync(path.join(paths.state, 'deps-stamp.sha256')), false, 'failed install clears the stamp');

    fs.writeFileSync(lockFile, 'lockfileVersion: 9.0\n');
    exitCode = 0;
    assert.equal(await installDeps(paths, {}, fakeRun), 0);
    assert.equal(runs, 5, 'reverted lockfile still re-installs after a failed run');

    const tryDir = path.join(home, 'try-build');
    fs.mkdirSync(path.join(tryDir, 'packages', 'ui'), { recursive: true });
    fs.writeFileSync(path.join(tryDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
    fs.writeFileSync(path.join(tryDir, 'package.json'), '{"name":"root"}\n');
    fs.writeFileSync(path.join(tryDir, 'packages', 'ui', 'package.json'), '{"name":"@intafaced/ui"}\n');
    let tryRuns = 0;
    const runTryInstall = () => {
      tryRuns += 1;
      fs.mkdirSync(path.join(tryDir, 'node_modules'), { recursive: true });
      fs.writeFileSync(path.join(tryDir, 'node_modules', '.modules.yaml'), 'hoistPattern: []\n');
    };
    assert.equal(installIfChanged(tryDir, { runInstall: runTryInstall }), true);
    assert.equal(installIfChanged(tryDir, { runInstall: runTryInstall }), false, 'beta-try skips unchanged install');
    assert.equal(tryRuns, 1);
    fs.writeFileSync(path.join(tryDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n# updated\n');
    assert.equal(installIfChanged(tryDir, { runInstall: runTryInstall }), true, 'beta-try re-installs on lockfile change');
    assert.equal(tryRuns, 2);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('pruneStaleAssets keeps current referenced files and recent open-tab assets while removing older stale files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-assets-prune-'));
  try {
    const assets = path.join(dir, 'assets');
    fs.mkdirSync(assets, { recursive: true });
    const now = Date.parse('2026-12-25T12:00:00Z');
    const put = (rel, body, ageMs = 0) => {
      const full = path.join(dir, rel);
      fs.writeFileSync(full, body);
      const t = new Date(now - ageMs);
      fs.utimesSync(full, t, t);
    };
    put('index.html', '<script type="module" src="/assets/entry-NEW.js"></script><link rel="stylesheet" href="/assets/app-NEW.css">');
    put('assets/entry-NEW.js', 'import "./chunk-NEW.js";');
    put('assets/chunk-NEW.js', 'export const font = "/assets/font-OLD.woff2";');
    put('assets/app-NEW.css', 'body{color:#fff}');
    put('assets/font-OLD.woff2', 'font-bytes', 48 * 3600_000);
    put('assets/unhashed.txt', 'license', 0);
    put('assets/recent-OLD.js', 'still-open-tab', 30 * 60_000);
    put('assets/stale-1.js', 'old-bundle-1', 2 * 3600_000);
    put('assets/stale-2.css', 'old-style-2', 5 * 3600_000);

    const res = pruneStaleAssets(dir, { maxAgeMs: STALE_ASSET_MAX_AGE_MS });
    assert.equal(res.removed, 2);
    assert.equal(res.kept, 6);
    assert.equal(res.freedBytes, Buffer.byteLength('old-bundle-1') + Buffer.byteLength('old-style-2'));
    assert.equal(fs.existsSync(path.join(assets, 'stale-1.js')), false);
    assert.equal(fs.existsSync(path.join(assets, 'stale-2.css')), false);
    for (const keep of ['entry-NEW.js', 'chunk-NEW.js', 'app-NEW.css', 'font-OLD.woff2', 'unhashed.txt', 'recent-OLD.js'])
      assert.equal(fs.existsSync(path.join(assets, keep)), true, `${keep} stays`);

    // Even when a live beta sits idle for days without a deploy, pruning relative to build mtime never deletes live files.
    const days = 5 * 24 * 3600_000;
    const oldTime = new Date(now - days);
    fs.utimesSync(path.join(dir, 'index.html'), oldTime, oldTime);
    for (const name of fs.readdirSync(assets)) fs.utimesSync(path.join(assets, name), oldTime, oldTime);
    const idle = pruneStaleAssets(dir, { maxAgeMs: STALE_ASSET_MAX_AGE_MS });
    assert.equal(idle.removed, 0);
    assert.equal(idle.kept, 6);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('polling intervals and concurrency stay throttled while move/back asks still wake within ASK_POLL_MS', async () => {
  assert.equal(ASKED_AT_ONCE, 2);
  assert.equal(INVITED_EVERY_MS, 90_000);
  assert.equal(ASK_POLL_MS, 15_000);
  assert.equal(PROVEN_POLL_MS, 90_000);

  const paths = betaPaths(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-wait-')));
  try {
    fs.mkdirSync(paths.root, { recursive: true });
    let now = 0;
    const checkedAt = [];
    await waitForRound(paths, {
      ms: 4 * 60_000,
      clock: () => now,
      sleep: async (t) => {
        now += t;
      },
      finished: async () => {
        checkedAt.push(now);
        return false;
      },
    });
    assert.deepEqual(checkedAt, [90_000, 180_000], 'checks GitHub once per PROVEN_POLL_MS, skipping an immediate duplicate poll at t=0');

    now = 0;
    let polls = 0;
    await waitForRound(paths, {
      ms: 3 * 60_000,
      clock: () => now,
      sleep: async (t) => {
        now += t;
        if (now === ASK_POLL_MS) fs.writeFileSync(paths.moveNow, 'now\n');
      },
      finished: async () => {
        polls += 1;
        return false;
      },
    });
    assert.equal(now, ASK_POLL_MS, 'move/back still wakes within 15s');
    assert.equal(polls, 0, 'waking for move/back spawns zero extra GitHub polls');
  } finally {
    fs.rmSync(paths.root, { recursive: true, force: true });
  }
});

/** Processes of a stack that end when a test says so, and what was started again. */
const dying = (paths) => {
  fs.mkdirSync(path.join(paths.state, 'logs'), { recursive: true });
  const it = {
    records: { trade: { pid: 11 }, notify: { pid: 12, hosted: true }, old: { pid: 13 } },
    alive: new Set([11, 12]),
    revived: [],
    answers: 0,
  };
  let next = 21;
  it.back = bringBack(paths, {
    records: () => it.records,
    runs: (rec) => it.alive.has(rec.pid),
    revive: async (names) => {
      it.revived.push(names);
      if (it.answers === 0) for (const name of names) it.alive.add((it.records[name] = { pid: next++ }).pid);
      return it.answers;
    },
  });
  return it;
};

test('a service that dies is started again alone, and only one that was seen running', async () => {
  const paths = betaPaths(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-died-')));
  try {
    const it = dying(paths);
    const tradeLog = path.join(paths.state, 'logs', 'trade.log');
    const FULL = 'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory';
    fs.writeFileSync(tradeLog, 'started\n');
    assert.equal(await it.back.look(), false);
    assert.deepEqual(it.revived, []);

    fs.appendFileSync(tradeLog, `an order of a person\n${FULL}\n----- frames\n`);
    it.alive.delete(11);
    assert.equal(await it.back.look(), false);
    assert.equal(await it.back.look(), false);
    assert.deepEqual(it.revived.splice(0), [['trade']], 'once, and not the one that was gone before anybody looked');
    assert.match(fs.readFileSync(paths.log, 'utf8'), new RegExp(`died: trade, ${FULL}\n`));

    fs.writeFileSync(paths.log, '');
    it.alive.delete(21);
    await it.back.look();
    assert.deepEqual(it.revived.splice(0), [['trade']]);
    assert.match(fs.readFileSync(paths.log, 'utf8'), /died: trade\n/, 'how the one before it ended is not its reason');

    it.answers = 2;
    it.alive.delete(22);
    assert.equal(await it.back.look(), true, 'what could not be started alone wants a whole round');
    assert.equal(await it.back.look(), false, 'and says so once');
    it.revived.length = 0;
    it.alive.delete(12);
    assert.equal(await it.back.look(), true, 'the units of a host end together, and a whole round starts them');
    assert.deepEqual(it.revived, []);
  } finally {
    fs.rmSync(paths.root, { recursive: true, force: true });
  }
});

test('the watch goes on during a round, and keeps its hands off what the round starts and stops', async () => {
  const paths = betaPaths(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-beside-')));
  try {
    const it = dying(paths);
    let during = async () => {};
    const watch = watchBeside(paths, {
      back: it.back,
      runWith: async () => {
        await during();
        return 0;
      },
    });
    const stack = (cmd) => watch.run(paths, 'node', ['local-test-stack.mjs', cmd], {});
    await watch.look();

    during = async () => {
      it.alive.delete(it.records.trade.pid);
      await watch.look();
    };
    await stack('build');
    assert.deepEqual(it.revived.splice(0), [['trade']], 'one that dies while the next version is built comes back at once');

    await stack('switch');
    assert.deepEqual(it.revived, [], 'one the round itself is switching is left to it');
    await watch.look();
    assert.deepEqual(it.revived.splice(0), [['trade']], 'and looked after again once the round is through with it');

    await stack('stop');
    await watch.look();
    assert.deepEqual(it.revived, [], 'what a round stopped on purpose stays stopped');
    assert.equal(watch.wantsRound(), false);
  } finally {
    fs.rmSync(paths.root, { recursive: true, force: true });
  }
});

test('a beta that misses more than one service alone gets its whole round within seconds', async () => {
  const paths = betaPaths(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-whole-')));
  try {
    let now = 0;
    await waitForRound(paths, {
      ms: 60_000,
      died: () => now >= 10_000,
      clock: () => now,
      sleep: async (t) => {
        now += t;
      },
    });
    assert.ok(now <= 10_000 + DIED_POLL_MS);
  } finally {
    fs.rmSync(paths.root, { recursive: true, force: true });
  }
});

test('why a service died is told in its own last sentence, and nothing else of its log', () => {
  const own = 'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory';
  const log = `an order of a person\n${own}\n----- frames\n`;
  assert.equal(
    lastWords('x', 0, () => log),
    own,
  );
  assert.equal(
    lastWords('x', log.length, () => log),
    null,
  );
  assert.equal(
    lastWords('x', 9_999, () => log),
    own,
    'a log begun again is read from its start',
  );
  assert.equal(
    lastWords('x', 0, () => 'an order of a person\n'),
    null,
  );
  assert.equal(lastWords('/nowhere'), null);
});

test('beta push gateway injects loopback URL, token, and public key into stackEnv without putting secrets in stackSettings', async () => {
  const { ensurePushSecrets, DEFAULT_PUSH_GATEWAY_PORT } = await import('./beta-push-gateway.mjs');
  const { PLAN_SECRETS, localTestServiceEnvs, mintLocalTestSecret } = await import('../scripts/local-test-stack.mjs');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-push-env-'));
  const priorEnv = {
    NOTIFY_PUSH_GATEWAY_URL: process.env.NOTIFY_PUSH_GATEWAY_URL,
    NOTIFY_PUSH_GATEWAY_TOKEN: process.env.NOTIFY_PUSH_GATEWAY_TOKEN,
    NOTIFY_PUSH_PUBLIC_KEY: process.env.NOTIFY_PUSH_PUBLIC_KEY,
  };
  try {
    const paths = betaPaths(home);
    const created = await ensurePushSecrets(paths.pushSecrets);
    const env = stackEnv(paths, {});
    assert.equal(env.NOTIFY_PUSH_GATEWAY_URL, `http://127.0.0.1:${DEFAULT_PUSH_GATEWAY_PORT}/push`);
    assert.equal(env.NOTIFY_PUSH_GATEWAY_TOKEN, created.token);
    assert.equal(env.NOTIFY_PUSH_PUBLIC_KEY, created.publicKey);
    assert.equal(env.BETA_PUSH_GATEWAY, 'on');

    // Verify the exact svc-notify service env built by local-test-stack when launched with beta-host's stackEnv.
    process.env.NOTIFY_PUSH_GATEWAY_URL = env.NOTIFY_PUSH_GATEWAY_URL;
    process.env.NOTIFY_PUSH_GATEWAY_TOKEN = env.NOTIFY_PUSH_GATEWAY_TOKEN;
    process.env.NOTIFY_PUSH_PUBLIC_KEY = env.NOTIFY_PUSH_PUBLIC_KEY;
    const minted = { ...PLAN_SECRETS, notifyVerifyCodePepper: mintLocalTestSecret('notifyVerifyCodePepper') };
    const notifyEnv = localTestServiceEnvs(minted).find((d) => d.name === 'notify').env;
    assert.equal(notifyEnv.NOTIFY_PUSH_GATEWAY_URL, env.NOTIFY_PUSH_GATEWAY_URL);
    assert.equal(notifyEnv.NOTIFY_PUSH_GATEWAY_TOKEN, created.token);
    assert.equal(notifyEnv.NOTIFY_PUSH_PUBLIC_KEY, created.publicKey);
    assert.equal(notifyEnv.NOTIFY_VERIFY_CODE_PEPPER, minted.notifyVerifyCodePepper);
    assert.equal(notifyEnv.NOTIFY_VERIFY_TTL_MINUTES, '15');

    const settings = stackSettings(paths);
    assert.equal(settings.BETA_PUSH_GATEWAY, 'on');
    assert.equal('NOTIFY_PUSH_GATEWAY_TOKEN' in settings, false);
    assert.equal('NOTIFY_PUSH_PUBLIC_KEY' in settings, false);
    assert.equal('NOTIFY_VERIFY_CODE_PEPPER' in settings, false);

    // Must pass fundsCheck: push gateway URL is strictly loopback (127.0.0.1).
    const check = fundsCheck({
      records: { notify: { pid: 101 } },
      readEnviron: () =>
        Object.entries({
          NOTIFY_PUSH_GATEWAY_URL: notifyEnv.NOTIFY_PUSH_GATEWAY_URL,
          NOTIFY_PUSH_GATEWAY_TOKEN: notifyEnv.NOTIFY_PUSH_GATEWAY_TOKEN,
          NOTIFY_PUSH_PUBLIC_KEY: notifyEnv.NOTIFY_PUSH_PUBLIC_KEY,
          NOTIFY_VERIFY_CODE_PEPPER: notifyEnv.NOTIFY_VERIFY_CODE_PEPPER,
        })
          .map(([k, v]) => `${k}=${v}`)
          .join('\0') + '\0',
      page: PAGE,
    });
    assert.equal(check.ok, true, check.lines.join('\n'));
  } finally {
    for (const [k, v] of Object.entries(priorEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('ensurePushGateway and stopPushGateway store argv so real processRecordMatches recognizes, replaces on hash change, and stops the gateway', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-push-supervise-'));
  try {
    const paths = betaPaths(home);
    const script = path.join(paths.checkout, 'tooling', 'beta', 'beta-push-gateway.mjs');
    fs.mkdirSync(path.dirname(script), { recursive: true });
    fs.writeFileSync(script, '// gateway v1\n');

    const running = new Map();
    const spawned = [];
    const killed = [];
    let nextPid = 41000;
    const now = Date.now();

    const readIdentity = (pid) => running.get(pid) ?? null;
    const spawnGateway = (s, args) => {
      const pid = nextPid++;
      const command = [process.execPath, s, ...args].join(' ');
      running.set(pid, { startedAt: now, command, kernelStart: `k-${pid}` });
      spawned.push({ pid, args });
      return { pid, exitCode: null };
    };
    const kill = (pid, sig) => {
      killed.push({ pid, sig });
      running.delete(pid);
    };
    const opts = {
      port: 6295,
      healthy: async () => running.size > 0,
      readIdentity,
      spawnGateway,
      kill,
      sleep: async () => {},
    };

    // 1. First start spawns pid 41000 and persists argv for processRecordMatches.
    const first = await ensurePushGateway(paths, opts);
    assert.equal(first.ok, true, first.line);
    assert.equal(spawned.length, 1);
    const written = JSON.parse(fs.readFileSync(paths.pushPid, 'utf8'));
    assert.equal(written.pid, 41000);
    assert.ok(Array.isArray(written.argv) && written.argv[0] === process.execPath && written.argv[1] === script);

    // 2. Second call with unchanged script recognizes pid 41000 via real processRecordMatches and spawns nothing.
    const second = await ensurePushGateway(paths, opts);
    assert.equal(second.ok, true, second.line);
    assert.match(second.line, /healthy.*41000/);
    assert.equal(spawned.length, 1);
    assert.equal(killed.length, 0);

    // 3. Changing script content (new hash) stops pid 41000 and spawns pid 41001.
    fs.writeFileSync(script, '// gateway v2\n');
    const replaced = await ensurePushGateway(paths, opts);
    assert.equal(replaced.ok, true, replaced.line);
    assert.deepEqual(killed, [{ pid: 41000, sig: 'SIGTERM' }]);
    assert.equal(spawned.length, 2);
    assert.equal(JSON.parse(fs.readFileSync(paths.pushPid, 'utf8')).pid, 41001);

    // 4. stopPushGateway kills pid 41001 and removes the pid file.
    const stopped = await stopPushGateway(paths, { readIdentity, kill, sleep: async () => {} });
    assert.equal(stopped.stopped, true);
    assert.deepEqual(killed, [
      { pid: 41000, sig: 'SIGTERM' },
      { pid: 41001, sig: 'SIGTERM' },
    ]);
    assert.equal(fs.existsSync(paths.pushPid), false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// Catches: a part switched on for the beta in main, while the copy that runs since yesterday goes on with the list it read when it started.
test('a change of the list of parts brings the new copy up, so what it switches on is really started', () => {
  const list = fileURLToPath(new URL('./beta-rooms-list.mjs', import.meta.url));
  assert.ok(READ_AT_START.includes(list));
  for (const file of READ_AT_START) assert.ok(fs.existsSync(file), `${file} is there to be compared`);
});

test('a proxy setting is an outside route even without a scheme or with a local address', () => {
  for (const key of ['http_proxy', 'HTTPS_PROXY', 'ALL_PROXY', 'socks_proxy', 'Proxy']) {
    const entries = [
      [key, 'example.org:8080'],
      [key, 'http://127.0.0.1:9000'],
      ['NO_PROXY', 'localhost'],
      ['HTTP_PROXY', ''],
    ];
    assert.deepEqual(outsideAddresses(entries), Array(2).fill({ key, scheme: 'proxy', host: 'configured' }));
  }
});
