import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { tsImport } from 'tsx/esm/api';
import { buildCommand } from './build-scope.mjs';
import { edgeUpstreamsOff, profileOff, stackProfile } from './local-stack-profile.mjs';
import ledgerDef from './local-stack-services/ledger.mjs';
import { anvilArgs } from './local-test-chain.mjs';
import { STATEMENT_RAILS, railStatementEnv } from './local-test-rail-statements.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const desk = { LOCAL_STACK_PROFILE: 'launch-desk' };
const offOnBeta = (name) => profileOff(name, desk);

test('a misspelled profile starts nothing, and Edge is told which services the beta leaves off', () => {
  assert.throws(() => stackProfile({ LOCAL_STACK_PROFILE: 'launchdesk' }), /all or one of launch-desk/);
  assert.deepEqual(edgeUpstreamsOff({ TRADE_URL: 'trade', P2P_URL: 'p2p' }, desk), ['P2P_URL']);
  assert.deepEqual(edgeUpstreamsOff({ TRADE_URL: 'trade', BANK_URL: 'bank' }, { LOCAL_STACK_PROFILE: 'phone-desk' }), ['BANK_URL']);
});

const ledgerEnv = () =>
  ledgerDef({
    c: () => ({}),
    secrets: {},
    dbUrl: (db) => `postgres://127.0.0.1/${db}`,
    urlOf: (n) => `http://127.0.0.1/${n}`,
    PORTS: { ledger: 4001 },
  }).env();

test('launch-desk leaves tax and rail sources off while all and unprofiled walks keep them', () => {
  const saved = process.env.LOCAL_STACK_PROFILE;
  try {
    for (const env of [desk, { LOCAL_STACK_PROFILE: 'all' }, {}]) {
      if (env.LOCAL_STACK_PROFILE === undefined) delete process.env.LOCAL_STACK_PROFILE;
      else process.env.LOCAL_STACK_PROFILE = env.LOCAL_STACK_PROFILE;
      const off = env === desk;
      assert.equal(profileOff('tax'), off);
      assert.equal(profileOff('rail-statements'), off);
      assert.deepEqual(edgeUpstreamsOff({ TAX_URL: 'tax', TRADE_URL: 'trade' }), off ? ['TAX_URL'] : []);

      const ledger = ledgerEnv();
      const sources = Object.entries(ledger).filter(([key]) => /^LEDGER_RECONCILE_(RAIL|REPORT)_/.test(key));
      const base = 'http://127.0.0.1/rail-statements';
      assert.deepEqual(
        Object.fromEntries(sources),
        off
          ? {}
          : {
              ...Object.fromEntries(STATEMENT_RAILS.map((rail) => [railStatementEnv(rail), `${base}/statement`])),
              LEDGER_RECONCILE_REPORT_VENUE_URL: `${base}/report`,
              LEDGER_RECONCILE_REPORT_PARTNER_URL: `${base}/report`,
            },
      );
      assert.equal(ledger.LEDGER_RECONCILE_OPEN_ITEMS_CRYPTO_NATIVE_URL, undefined);
    }
  } finally {
    if (saved === undefined) delete process.env.LOCAL_STACK_PROFILE;
    else process.env.LOCAL_STACK_PROFILE = saved;
  }
});

test('the beta runs every service the walks use (#13674)', async () => {
  const { UPSTREAMS } = await tsImport('../../services/svc-edge/src/routes.ts', import.meta.url);
  const longestFirst = [...UPSTREAMS].sort((a, b) => b.prefix.length - a.prefix.length);
  const serviceOf = (api) => {
    const route = longestFirst.find((u) => api === u.prefix || api.startsWith(`${u.prefix}/`));
    return route?.envVar.replace(/_URL$/, '').toLowerCase().replaceAll('_', '-');
  };
  const dir = path.join(ROOT, 'apps/customer/tests/real-app');
  // J-home-ia-11 checks the whole tester build.
  const walks = readdirSync(dir).filter((f) => f.endsWith('.pw.mjs') && !f.startsWith('J-home-ia-11'));
  const missing = (off) =>
    walks.flatMap((f) => {
      const text = readFileSync(path.join(dir, f), 'utf8');
      const called = [...text.matchAll(/['"`](\/api\/[A-Za-z0-9/_.-]+)/g)].map((m) => serviceOf(m[1]));
      const restarted = [...text.matchAll(/restartService\(\s*'([^']+)'|'restart',\s*'([^']+)'/g)].map((m) => m[1] ?? m[2]);
      return [...new Set([...called, ...restarted])].filter((name) => name && off(name)).map((name) => `${f}: ${name}`);
    });
  assert.ok(offOnBeta('agents'));
  assert.deepEqual(missing(offOnBeta), []);
  assert.deepEqual(
    missing((name) => name === 'bank').filter((m) => m.startsWith('next-frozen')),
    ['next-frozen.pw.mjs: bank'],
  );
});

test("the beta's builds run behind the desks its testers use, and a failed one fails (#12926)", () => {
  const env = { LOCAL_STACK_BUILD_SCOPE: 'low', XDG_RUNTIME_DIR: '/run/user/1' };
  const [, args] = buildCommand('pnpm', ['build'], { env, systemdRun: () => 'systemd-run' });
  assert.ok(args.includes('--scope'), 'without a scope systemd-run returns before the build ends, as if it had passed');
  assert.ok(Number(/CPUWeight=(\d+)/.exec(args.join(' '))[1]) < 1000, 'a build stays far behind the beta itself');
  assert.deepEqual(args.slice(args.indexOf('--')), ['--', 'pnpm', 'build']);
});

test("the beta's TEST chain keeps only the past it is told to, so it never fills the box's memory (#11282)", () => {
  assert.deepEqual(anvilArgs(1, 84532, undefined).slice(-2), ['--prune-history', '100']);
  assert.equal(anvilArgs(1, 84532, 'off').includes('--prune-history'), false);
  assert.deepEqual(anvilArgs(1, 84532, '3600').slice(-2), ['--prune-history', '3600']);
  assert.throws(() => anvilArgs(1, 84532, '0'), /LOCAL_STACK_CHAIN_HISTORY/);
});

test('beta sets 30s ws heartbeat and quiet edge request logging while local stacks keep test settings', async () => {
  const wsDef = (await import('./local-stack-services/ws.mjs')).default;
  const edgeDef = (await import('./local-stack-services/edge.mjs')).default;
  const wsEnv = (PUBLIC_ORIGIN) =>
    wsDef({
      c: () => ({}),
      secrets: { wsAuthority: 's' },
      urlOf: (n) => `http://127.0.0.1/${n}`,
      PORTS: { ws: 1 },
      CUSTOMER_ORIGIN: 'http://127.0.0.1:3210',
      CUSTOMER_LOCALHOST_ORIGIN: 'http://localhost:3210',
      PUBLIC_ORIGIN,
    }).env();
  const edgeEnv = (PUBLIC_ORIGIN) =>
    edgeDef({
      c: () => ({}),
      secrets: { edgePrincipalPrivateKey: 'k', edgeAuthority: 'a' },
      urlOf: (n) => `http://127.0.0.1/${n}`,
      PORTS: { edge: 1 },
      P: { data: '/x' },
      CUSTOMER_ORIGIN: 'http://127.0.0.1:3210',
      CUSTOMER_LOCALHOST_ORIGIN: 'http://localhost:3210',
      INVITATION_ORIGIN: 'http://127.0.0.1:3211',
      PUBLIC_ORIGIN,
      EDGE_UPSTREAMS: {},
    }).env();

  assert.equal(wsEnv(null).WS_HEARTBEAT_MS, '2000');
  assert.equal(wsEnv('https://beta.intafaced.com').WS_HEARTBEAT_MS, '30000');
  for (const origin of [null, 'https://beta.intafaced.com'])
    assert.ok(edgeEnv(origin).EDGE_UPSTREAMS_OFF.split(',').includes('AGENTS_URL'));
  assert.equal(edgeEnv(null).EDGE_REQUEST_LOGGING, undefined);
  assert.equal(edgeEnv('https://beta.intafaced.com').EDGE_REQUEST_LOGGING, 'false');
  assert.equal(edgeEnv(null).LAB_URL, undefined, 'an ordinary stack runs no rooms, so its door names none');
  process.env.LOCAL_STACK_ROOMS = 'on';
  try {
    assert.equal(edgeEnv(null).LAB_URL, 'http://127.0.0.1:4037');
    assert.equal(edgeEnv(null).EDGE_PAGE_ROOMS, '', 'no page has a name where the app has none');
    const { pageRooms } = await tsImport('../../services/svc-edge/src/rooms-door.ts', import.meta.url);
    const { fundsCheck, BETA_ROUND_HOSTS } = await import('../beta/beta-host.mjs');
    const pages = (origin) =>
      pageRooms(edgeEnv(origin).EDGE_PAGE_ROOMS)
        .map(({ name, page, asks }) => `${name}=${page}|${asks}`)
        .sort();
    // Catches a stack that boots on a walk's reserved domain but is refused on its own host.
    const actual = edgeEnv('https://beta.intafaced.com').EDGE_PAGE_ROOMS;
    const check = (value) =>
      fundsCheck({
        records: { edge: { pid: 1 } },
        readEnviron: () => 'EDGE_PAGE_ROOMS=' + value + '\0',
        page: '<div id="local-stack-banner" hidden aria-hidden="true" data-money-mode="test"></div>',
        allow: BETA_ROUND_HOSTS,
      });
    assert.equal(check(actual).ok, true, check(actual).lines.join('\n'));
    for (const wrong of [actual.replace('127.0.0.1', 'elsewhere.net'), actual.replace('beta.intafaced.com', 'elsewhere.net')]) {
      assert.equal(check(wrong).ok, false, wrong);
    }
    assert.deepEqual(pages('https://beta.intafaced.com'), [
      'desks=https://desks.intafaced.com|http://127.0.0.1:6250',
      'payouts=https://payouts.intafaced.com|http://127.0.0.1:6240',
      'record=https://record.intafaced.com|http://127.0.0.1:6230',
    ]);
    assert.equal(pages('https://app.local-test.invalid')[2], 'record=https://record.local-test.invalid|http://127.0.0.1:6230');
  } finally {
    delete process.env.LOCAL_STACK_ROOMS;
  }
  assert.deepEqual((edgeEnv(null).EDGE_UPSTREAMS_OFF ?? '').split(',').sort(), ['AGENTS_URL', 'P2P_URL', 'PAY_URL']);
});

test('fast reconciliation settle/poll overrides activate only when LOCAL_STACK_FAST_RECON=1 and LOCAL_STACK_PG_DURABLE!=1 (never on beta)', async () => {
  const opsDef = (await import('./local-stack-services/ops.mjs')).default;
  const readEnvs = (overrides) => {
    const saved = {
      LOCAL_STACK_FAST_RECON: process.env.LOCAL_STACK_FAST_RECON,
      LOCAL_STACK_PG_DURABLE: process.env.LOCAL_STACK_PG_DURABLE,
    };
    try {
      for (const [key, value] of Object.entries(overrides)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      const ledger = ledgerEnv();
      const ops = opsDef({
        c: () => ({}),
        secrets: {},
        dbUrl: (db) => `postgres://127.0.0.1/${db}`,
        urlOf: (n) => `http://127.0.0.1/${n}`,
        PORTS: { ops: 4022 },
        opsOutreachEnv: () => ({}),
      }).env();
      return { ledger, ops };
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  };

  const defaults = readEnvs({ LOCAL_STACK_FAST_RECON: undefined, LOCAL_STACK_PG_DURABLE: undefined });
  assert.equal(defaults.ledger.RECONCILE_CRON_MINUTES, '60');
  assert.equal(defaults.ledger.LEDGER_RECON_EVALUATION_SETTLE_SECONDS, undefined);
  assert.equal(defaults.ops.OPS_RECON_POLL_MS, undefined);
  assert.equal(defaults.ops.OPS_RELAY_POLL_MS, undefined);

  const ciJourneys = readEnvs({ LOCAL_STACK_FAST_RECON: '1', LOCAL_STACK_PG_DURABLE: undefined });
  assert.equal(ciJourneys.ledger.RECONCILE_CRON_MINUTES, '60');
  assert.equal(ciJourneys.ledger.LEDGER_RECON_EVALUATION_SETTLE_SECONDS, '1');
  assert.equal(ciJourneys.ops.OPS_RECON_POLL_MS, '500');
  assert.equal(ciJourneys.ops.OPS_RELAY_POLL_MS, '500');

  const betaDurable = readEnvs({ LOCAL_STACK_FAST_RECON: '1', LOCAL_STACK_PG_DURABLE: '1' });
  assert.equal(betaDurable.ledger.RECONCILE_CRON_MINUTES, '60');
  assert.equal(betaDurable.ledger.LEDGER_RECON_EVALUATION_SETTLE_SECONDS, undefined);
  assert.equal(betaDurable.ops.OPS_RECON_POLL_MS, undefined);
  assert.equal(betaDurable.ops.OPS_RELAY_POLL_MS, undefined);
});
