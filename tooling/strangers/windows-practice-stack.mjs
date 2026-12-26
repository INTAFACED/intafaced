#!/usr/bin/env node
// Cross-platform (Windows & Linux) minimal practice stack launcher for Real Windows Chrome replays.
// Boots the real INTAFACED services needed for sign-in, embedded TEST wallet, practice trading
// with stops, closing, and TEST-chain withdrawals:
//   PostgreSQL + NATS + Anvil (TEST chain) + packages/venue-practice (practice-test)
//   + test-wallet-provider + svc-identity + svc-protocol + svc-trade + svc-ws + svc-edge + Customer dist
// Zero Rust builds required; zero secrets committed; loopback-only TEST money.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bankDef from '../scripts/local-stack-services/bank.mjs';
import edgeDef from '../scripts/local-stack-services/edge.mjs';
import identityDef from '../scripts/local-stack-services/identity.mjs';
import indexerDef from '../scripts/local-stack-services/indexer.mjs';
import ledgerDef from '../scripts/local-stack-services/ledger.mjs';
import notifyDef from '../scripts/local-stack-services/notify.mjs';
import protocolDef from '../scripts/local-stack-services/protocol.mjs';
import supportDef from '../scripts/local-stack-services/support.mjs';
import tradeDef from '../scripts/local-stack-services/trade.mjs';
import wsDef from '../scripts/local-stack-services/ws.mjs';
import { CHAIN_PORTS, STACK_PORTS, TEST_CHAIN_ID, chainRecordPath, localStackState } from '../scripts/local-test-facts.mjs';
import { serveTestVenue } from '../scripts/local-test-venue.mjs';
import { serveTestWalletProvider } from '../scripts/local-test-wallet-provider.mjs';

const SELF = fileURLToPath(import.meta.url);
const REPO = path.resolve(path.dirname(SELF), '..', '..');
const IS_WIN = process.platform === 'win32';
const HOST = '127.0.0.1';
const PORTS = STACK_PORTS;
const UNUSED = `http://${HOST}:1`;

const EDGE_UPSTREAMS = {
  IDENTITY_URL: 'identity',
  TRADE_URL: 'trade',
  BANK_URL: 'bank',
  PAY_URL: 'pay',
  LEDGER_URL: 'ledger',
  AGENTS_URL: 'agents',
  P2P_URL: 'p2p',
  NOTIFY_URL: 'notify',
  SUPPORT_URL: 'support',
  QUANT_URL: 'quant',
  TAX_URL: 'tax',
  OPS_URL: 'ops',
  PROTOCOL_URL: 'protocol',
  INDEXER_URL: 'indexer',
};

function rustServiceBin(name) {
  const exe = IS_WIN ? `svc-${name}.exe` : `svc-${name}`;
  for (const dir of [path.join(REPO, 'target', 'release'), path.join(REPO, 'target', 'debug')]) {
    const full = path.join(dir, exe);
    if (fs.existsSync(full)) return full;
  }
  return null;
}

const HAS_RUST_BANK = Boolean(rustServiceBin('ledger') && rustServiceBin('bank'));
const ACTIVE_SERVICES = new Set([
  'identity',
  'protocol',
  'trade',
  'indexer',
  'notify',
  'support',
  'ws',
  'edge',
  ...(HAS_RUST_BANK ? ['ledger', 'bank'] : []),
]);
const OFF_UPSTREAMS = Object.entries(EDGE_UPSTREAMS)
  .filter(([, svc]) => !ACTIVE_SERVICES.has(svc))
  .map(([k]) => k);

const SECRET_NAMES = [
  'pgAdmin',
  'pgService',
  'jwt',
  'internal',
  'tradeAdmission',
  'payAdmission',
  'edgeAuthority',
  'wsAuthority',
  'identityTotp',
  'identityFlowSubject',
  'identitySigninChallenge',
  'notifyStatusLink',
  'notifySupportService',
  'notifyTelegramWebhook',
  'notifyVerifyCodePepper',
  'supportGuestAddress',
  'identityApiKeySigning',
  'identityKycDoc',
  'identityPayQr',
  'tradeVipProofKey',
  'tradeAgentKeySeed',
  'tradePartnerDesk',
];

const waitMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function edgePublicKey(privB64) {
  const priv = crypto.createPrivateKey({ key: Buffer.from(privB64, 'base64url'), format: 'der', type: 'pkcs8' });
  return crypto.createPublicKey(priv).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');
}

function makeSecrets(stateDir) {
  const file = path.join(stateDir, 'secrets.json');
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const s = {};
  for (const name of SECRET_NAMES) s[name] = crypto.randomBytes(32).toString('hex');
  s.adminSession = crypto.randomBytes(32).toString('base64url');
  s.edgePrincipalPrivateKey = crypto
    .generateKeyPairSync('ed25519')
    .privateKey.export({ format: 'der', type: 'pkcs8' })
    .toString('base64url');
  fs.writeFileSync(file, JSON.stringify(s, null, 2), { mode: 0o600 });
  return s;
}

function findBinary(name, extraDirs = []) {
  const exe = IS_WIN && !name.endsWith('.exe') ? `${name}.exe` : name;
  const searchDirs = [...extraDirs, ...(process.env.PATH ?? '').split(path.delimiter)].filter(Boolean);
  for (const dir of searchDirs) {
    const full = path.join(dir, exe);
    if (fs.existsSync(full)) return full;
  }
  return null;
}

function findPostgresBinDir() {
  if (process.env.PG_BIN && fs.existsSync(process.env.PG_BIN)) return process.env.PG_BIN;
  if (IS_WIN) {
    const roots = ['C:\\Program Files\\PostgreSQL', 'C:\\PostgreSQL'];
    for (const root of roots) {
      if (!fs.existsSync(root)) continue;
      const versions = fs.readdirSync(root).sort().reverse();
      for (const ver of versions) {
        const bin = path.join(root, ver, 'bin');
        if (fs.existsSync(path.join(bin, 'pg_ctl.exe'))) return bin;
      }
    }
  } else {
    for (const dir of ['/usr/lib/postgresql/16/bin', '/usr/lib/postgresql/17/bin', '/usr/bin']) {
      if (fs.existsSync(path.join(dir, 'pg_ctl'))) return dir;
    }
  }
  const psql = findBinary('psql');
  return psql ? path.dirname(psql) : null;
}

function tcpOpen(port, host = HOST) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    s.once('connect', () => {
      s.destroy();
      resolve(true);
    });
    s.once('error', () => resolve(false));
    s.setTimeout(500, () => {
      s.destroy();
      resolve(false);
    });
  });
}

async function waitPort(port, label, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await tcpOpen(port)) return;
    await waitMs(250);
  }
  throw new Error(`${label} did not open port ${port} within ${timeoutMs}ms`);
}

async function waitHttp(url, label, timeoutMs = 60_000, logFile = null) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (res.ok || res.status === 200 || res.status === 204) return;
    } catch {}
    await waitMs(350);
  }
  const tail = logFile && fs.existsSync(logFile) ? `\n--- ${label} log tail ---\n${fs.readFileSync(logFile, 'utf8').slice(-2000)}` : '';
  throw new Error(`${label} failed health check at ${url}${tail}`);
}

function runSyncOrThrow(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 120_000, ...opts });
  if (r.error || r.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} exited ${r.status}:\n${(r.stderr || r.stdout || String(r.error ?? '')).slice(-2000)}`);
  }
  return r.stdout ?? '';
}

function startPostgres(pgBin, stateDir, secrets) {
  const pgData = path.join(stateDir, 'data', 'postgres');
  const pgLog = path.join(stateDir, 'logs', 'postgres.log');
  const initdb = path.join(pgBin, IS_WIN ? 'initdb.exe' : 'initdb');
  const pgCtl = path.join(pgBin, IS_WIN ? 'pg_ctl.exe' : 'pg_ctl');
  const psql = path.join(pgBin, IS_WIN ? 'psql.exe' : 'psql');

  const pwFile = path.join(stateDir, 'pg-admin.pw');
  fs.writeFileSync(pwFile, secrets.pgAdmin, { mode: 0o600 });

  if (!fs.existsSync(path.join(pgData, 'PG_VERSION'))) {
    fs.mkdirSync(pgData, { recursive: true });
    runSyncOrThrow(initdb, [
      '-D',
      pgData,
      '-U',
      'postgres',
      '--auth=scram-sha-256',
      '--encoding=UTF8',
      `--pwfile=${pwFile}`,
      '--no-locale',
    ]);
    fs.appendFileSync(
      path.join(pgData, 'postgresql.conf'),
      `\nlisten_addresses = '${HOST}'\nport = ${PORTS.postgres}\nfsync = off\nsynchronous_commit = off\nfull_page_writes = off\nmax_connections = 100\n${IS_WIN ? '' : `unix_socket_directories = '${path.join(stateDir, 'data')}'\n`}`,
    );
  }

  // On Windows, pg_ctl start spawns postgres.exe which inherits piped stdout/stderr handles
  // and blocks spawnSync forever unless stdio is 'ignore'. Logs already go to `-l pgLog`.
  const ctlStart = spawnSync(pgCtl, ['-D', pgData, '-l', pgLog, '-w', '-t', '45', 'start'], {
    stdio: 'ignore',
    timeout: 60_000,
  });
  if (ctlStart.error || ctlStart.status !== 0) {
    const tail = fs.existsSync(pgLog) ? fs.readFileSync(pgLog, 'utf8').slice(-2000) : '';
    throw new Error(`pg_ctl start failed (status=${ctlStart.status}, err=${ctlStart.error?.message ?? 'none'}):\n${tail}`);
  }
  const pgEnv = { ...process.env, PGPASSWORD: secrets.pgAdmin };
  const sqlBoot = `
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'intafaced_local_test') THEN
    PERFORM 1;
  END IF;
END $$;
`;
  runSyncOrThrow(psql, ['-h', HOST, '-p', String(PORTS.postgres), '-U', 'postgres', '-d', 'postgres', '-c', sqlBoot], { env: pgEnv });
  const existsDb = runSyncOrThrow(
    psql,
    [
      '-h',
      HOST,
      '-p',
      String(PORTS.postgres),
      '-U',
      'postgres',
      '-d',
      'postgres',
      '-tAc',
      "SELECT 1 FROM pg_database WHERE datname='intafaced_local_test'",
    ],
    { env: pgEnv },
  ).trim();
  if (existsDb !== '1') {
    runSyncOrThrow(
      psql,
      ['-h', HOST, '-p', String(PORTS.postgres), '-U', 'postgres', '-d', 'postgres', '-c', 'CREATE DATABASE intafaced_local_test'],
      { env: pgEnv },
    );
  }
  runSyncOrThrow(
    psql,
    [
      '-h',
      HOST,
      '-p',
      String(PORTS.postgres),
      '-U',
      'postgres',
      '-d',
      'intafaced_local_test',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      'CREATE EXTENSION IF NOT EXISTS citext; CREATE EXTENSION IF NOT EXISTS pgcrypto;',
    ],
    { env: pgEnv },
  );
  const schemas = ['identity', 'trade', 'protocol', 'indexer', 'notify', 'support', ...(HAS_RUST_BANK ? ['ledger', 'bank'] : [])];
  for (const s of schemas) {
    const setupSql = `
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'svc_${s}') THEN
    CREATE ROLE svc_${s} LOGIN PASSWORD '${secrets.pgService}';
  ELSE
    ALTER ROLE svc_${s} WITH PASSWORD '${secrets.pgService}';
  END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS ${s} AUTHORIZATION svc_${s};
GRANT USAGE, CREATE ON SCHEMA ${s} TO svc_${s};
`;
    runSyncOrThrow(
      psql,
      ['-h', HOST, '-p', String(PORTS.postgres), '-U', 'postgres', '-d', 'intafaced_local_test', '-v', 'ON_ERROR_STOP=1', '-c', setupSql],
      { env: pgEnv },
    );
  }
  return { pgData, pgCtl };
}

function dbUrl(user, secrets) {
  return `postgres://${user}:${secrets.pgService}@${HOST}:${PORTS.postgres}/intafaced_local_test`;
}

function runMigrations(secrets) {
  const tsxBin = path.join(REPO, 'node_modules', '.bin', IS_WIN ? 'tsx.cmd' : 'tsx');
  for (const s of ['identity', 'protocol', 'trade', 'indexer', 'notify', 'support']) {
    const cwd = path.join(REPO, 'services', `svc-${s}`);
    const script = path.join(cwd, 'scripts', 'migrate.ts');
    console.log(`[win-stack] migrating svc-${s}...`);
    runSyncOrThrow(tsxBin, [script], {
      cwd,
      shell: IS_WIN,
      env: { ...process.env, DATABASE_URL: dbUrl(`svc_${s}`, secrets), DATABASE_SSL: 'false' },
    });
  }
  if (HAS_RUST_BANK) {
    for (const s of ['ledger', 'bank']) {
      const bin = rustServiceBin(s);
      console.log(`[win-stack] migrating svc-${s} (Rust)...`);
      runSyncOrThrow(bin, ['migrate'], {
        cwd: REPO,
        env: { ...process.env, DATABASE_URL: dbUrl(`svc_${s}`, secrets), DATABASE_SSL: 'false' },
      });
    }
  }
}

async function startAnvilAndSeed(stateDir) {
  const anvil = findBinary('anvil', [
    process.env.LOCAL_STACK_ANVIL_BIN ? path.dirname(process.env.LOCAL_STACK_ANVIL_BIN) : '',
    path.join(os.homedir(), '.foundry', 'bin'),
  ]);
  if (!anvil) {
    console.log('[win-stack] anvil not found — continuing without TEST chain (withdrawals will be practice-only)');
    return { proc: null, chain: null };
  }
  const logFd = fs.openSync(path.join(stateDir, 'logs', 'anvil.log'), 'a');
  const proc = spawn(
    anvil,
    [
      '--host',
      HOST,
      '--port',
      String(CHAIN_PORTS.gate),
      '--chain-id',
      String(TEST_CHAIN_ID),
      '--accounts',
      '1',
      '--silent',
      '--prune-history',
      '100',
    ],
    { stdio: ['ignore', logFd, logFd] },
  );
  fs.closeSync(logFd);
  await waitPort(CHAIN_PORTS.gate, 'anvil', 30_000);

  const protocolDir = path.join(REPO, 'services', 'svc-protocol');
  const tsxBin = path.join(REPO, 'node_modules', '.bin', IS_WIN ? 'tsx.cmd' : 'tsx');
  const rpcUrl = `http://${HOST}:${CHAIN_PORTS.gate}`;
  const recordFile = chainRecordPath(stateDir);
  console.log('[win-stack] seeding TEST chain on anvil...');
  runSyncOrThrow(tsxBin, [path.join(protocolDir, 'scripts', 'seed-test-chain.ts'), 'seed', recordFile], {
    cwd: protocolDir,
    shell: IS_WIN,
    env: { ...process.env, PROTOCOL_RPC_URL: rpcUrl, PROTOCOL_CHAIN_ID: String(TEST_CHAIN_ID) },
  });
  const seeded = fs.existsSync(recordFile) ? JSON.parse(fs.readFileSync(recordFile, 'utf8')) : null;
  const chain = {
    rpcUrl,
    gateUrl: rpcUrl,
    chainId: TEST_CHAIN_ID,
    usdToken: seeded?.tokens?.USD?.address ?? seeded?.usdToken ?? null,
    ...seeded,
  };
  fs.writeFileSync(recordFile, JSON.stringify(chain, null, 2));
  return { proc, chain };
}

function screeningEnvFromProcess(stateDir) {
  if (process.env.INTAFACED_SANCTIONS_REGIONS && process.env.INTAFACED_SANCTIONS_LIST_SOURCE) {
    return {
      INTAFACED_SANCTIONS_REGIONS: process.env.INTAFACED_SANCTIONS_REGIONS,
      INTAFACED_SANCTIONS_LIST_SOURCE: process.env.INTAFACED_SANCTIONS_LIST_SOURCE,
    };
  }
  const file = path.join(stateDir, 'screening.local.json');
  if (fs.existsSync(file)) {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { INTAFACED_SANCTIONS_REGIONS: parsed.regions, INTAFACED_SANCTIONS_LIST_SOURCE: parsed.source };
  }
  throw new Error('INTAFACED_SANCTIONS_REGIONS and INTAFACED_SANCTIONS_LIST_SOURCE are required for Edge.');
}

async function main() {
  const mode = process.argv[2] ?? 'run';
  const stateDir = localStackState();
  fs.mkdirSync(path.join(stateDir, 'logs'), { recursive: true });
  fs.mkdirSync(path.join(stateDir, 'data'), { recursive: true });
  fs.mkdirSync(path.join(stateDir, 'run'), { recursive: true });

  // Configure beta-equivalent short-way-in practice mode so Windows replays match what an invited tester sees
  process.env.LOCAL_STACK_USER_VENUE = 'practice-test';
  process.env.LOCAL_STACK_VENUE_LISTINGS = 'traded';
  process.env.LOCAL_STACK_SHORT_WAY_IN = 'on';
  process.env.LOCAL_STACK_TEST_MARKETS = 'off';
  process.env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET = 'test';
  process.env.LOCAL_STACK_BANK_DEPOSIT_CUSTODY = 'off';
  process.env.LOCAL_STACK_STATE = stateDir;

  if (mode === '__serve-venue') {
    // A restless session proves its eyes on a mistake planted here (restless-plants.mjs). Only this throwaway exchange ever gets one.
    if (process.env.RESTLESS_PLANT) {
      const { PLANTS } = await import('./restless-plants.mjs');
      await PLANTS[process.env.RESTLESS_PLANT]?.venue?.(await import('../../packages/venue-practice/dist/index.js'));
    }
    const chain = fs.existsSync(chainRecordPath(stateDir)) ? JSON.parse(fs.readFileSync(chainRecordPath(stateDir), 'utf8')) : null;
    await serveTestVenue({
      host: HOST,
      port: PORTS['test-venue'],
      appEnv: 'dev',
      betaPosture: null,
      chainId: TEST_CHAIN_ID,
      rpcUrl: chain?.rpcUrl ?? '',
      depositToken: chain?.usdToken ?? '',
      kind: 'practice-test',
      practiceFile: path.join(stateDir, 'practice-accounts.sqlite'),
    });
    return;
  }

  if (mode === '__serve-wallet') {
    const chain = fs.existsSync(chainRecordPath(stateDir)) ? JSON.parse(fs.readFileSync(chainRecordPath(stateDir), 'utf8')) : null;
    await serveTestWalletProvider({
      host: HOST,
      port: PORTS['test-wallet-provider'],
      appEnv: 'dev',
      origins: [`http://${HOST}:${PORTS.customer}`, `http://localhost:${PORTS.customer}`],
      rpcUrl: chain?.rpcUrl ?? null,
      stateFile: path.join(stateDir, 'test-wallet-provider.json'),
      noPasskey: true,
    });
    return;
  }

  const children = [];
  let pg = null;
  const cleanup = () => {
    for (const c of children) {
      try {
        if (IS_WIN && c.pid) spawnSync('taskkill', ['/pid', String(c.pid), '/T', '/F'], { stdio: 'ignore', timeout: 5000 });
        else c.kill();
      } catch {}
    }
    if (pg) {
      spawnSync(pg.pgCtl, ['-D', pg.pgData, '-m', 'fast', 'stop'], { stdio: 'ignore', timeout: 15_000 });
    }
  };
  process.on('SIGINT', () => {
    cleanup();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    cleanup();
    process.exit(0);
  });

  const secrets = makeSecrets(stateDir);
  const screening = screeningEnvFromProcess(stateDir);
  // Keep sanctions screening config out of every non-Edge child process (nats, anvil, postgres, other services, replay).
  delete process.env.INTAFACED_SANCTIONS_REGIONS;
  delete process.env.INTAFACED_SANCTIONS_LIST_SOURCE;
  fs.writeFileSync(
    path.join(stateDir, 'LOCAL-TEST-STACK.json'),
    JSON.stringify({ kind: 'intafaced-local-test-stack', createdAt: new Date().toISOString(), ports: PORTS }, null, 2),
  );
  fs.writeFileSync(
    path.join(stateDir, 'data', 'edge-kill-state.json'),
    JSON.stringify({ killed: [], updatedAt: new Date().toISOString() }, null, 2),
  );

  // 1. PostgreSQL
  const pgBin = findPostgresBinDir();
  if (!pgBin) throw new Error('PostgreSQL binaries (initdb/pg_ctl/psql) not found');
  console.log(`[win-stack] starting PostgreSQL from ${pgBin}...`);
  pg = startPostgres(pgBin, stateDir, secrets);
  runMigrations(secrets);

  // 2. NATS
  const natsBin = findBinary('nats-server', [process.env.LOCAL_STACK_NATS_BIN ? path.dirname(process.env.LOCAL_STACK_NATS_BIN) : '']);
  if (!natsBin) throw new Error('nats-server binary not found');
  const natsConf = path.join(stateDir, 'nats.conf');
  fs.writeFileSync(
    natsConf,
    `host: ${HOST}\nport: ${PORTS.nats}\nhttp_port: ${PORTS.natsMonitor}\njetstream { store_dir: "${path.join(stateDir, 'data', 'nats').replace(/\\/g, '/')}" }\n`,
  );
  const natsFd = fs.openSync(path.join(stateDir, 'logs', 'nats.log'), 'a');
  children.push(spawn(natsBin, ['-c', natsConf], { stdio: ['ignore', natsFd, natsFd] }));
  fs.closeSync(natsFd);
  await waitPort(PORTS.nats, 'nats', 30_000);

  // 3. Anvil TEST chain
  const { proc: anvilProc, chain } = await startAnvilAndSeed(stateDir);
  if (anvilProc) children.push(anvilProc);

  // 4. Practice venue + test wallet provider
  const spawnSub = (name, argv, env, cwd = REPO) => {
    const logFile = path.join(stateDir, 'logs', `${name}.log`);
    const fd = fs.openSync(logFile, 'a');
    const child = spawn(argv[0], argv.slice(1), { cwd, env, stdio: ['ignore', fd, fd] });
    fs.closeSync(fd);
    children.push(child);
    return logFile;
  };

  const venueLog = spawnSub('test-venue', [process.execPath, SELF, '__serve-venue'], { ...process.env });
  const walletLog = spawnSub('test-wallet-provider', [process.execPath, SELF, '__serve-wallet'], { ...process.env });
  await Promise.all([
    waitHttp(`http://${HOST}:${PORTS['test-venue']}/health`, 'test-venue', 45_000, venueLog),
    waitHttp(`http://${HOST}:${PORTS['test-wallet-provider']}/health`, 'test-wallet-provider', 45_000, walletLog),
  ]);

  // 5. Real Node.js services using the repo's exact env definitions
  const urlOf = (name) => `http://${HOST}:${PORTS[name]}`;
  const commonEnv = (svcName, port) => ({
    ...process.env,
    NODE_ENV: 'development',
    APP_ENV: 'dev',
    HTTP_HOST: HOST,
    HTTP_PORT: String(port),
    SERVICE_NAME: svcName,
    LOG_LEVEL: 'info',
    OTEL_ENABLED: 'false',
    DATABASE_SSL: 'false',
    DATABASE_POOL_MAX: '2',
    NATS_URL: `nats://${HOST}:${PORTS.nats}`,
    NATS_STREAM_PREFIX: 'local_test',
    EDGE_PRINCIPAL_PUBLIC_KEY: edgePublicKey(secrets.edgePrincipalPrivateKey),
    EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: '30',
    EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS: '5',
    INTERNAL_SERVICE_SECRET: secrets.internal,
    INTERNAL_SERVICE_BODY_BIND: 'accept-both',
    JWT_ACCESS_SECRET: secrets.jwt,
  });

  const deps = {
    c: commonEnv,
    secrets,
    dbUrl,
    urlOf,
    PORTS,
    STATE: stateDir,
    P: { data: path.join(stateDir, 'data') },
    UNUSED,
    CUSTOMER_ORIGIN: `http://${HOST}:${PORTS.customer}`,
    CUSTOMER_LOCALHOST_ORIGIN: `http://localhost:${PORTS.customer}`,
    PUBLIC_ORIGIN: null,
    INVITATION_ORIGIN: `http://${HOST}:${PORTS.invitation}`,
    vendorKeys: () => ({}),
    identityFounderEnv: () => ({}),
    EDGE_UPSTREAMS,
    testChain: () => chain,
  };

  if (HAS_RUST_BANK) {
    const ledgerLog = spawnSub('ledger', [rustServiceBin('ledger')], ledgerDef(deps).env(), REPO);
    await waitHttp(`http://${HOST}:${PORTS.ledger}/health`, 'svc-ledger', 60_000, ledgerLog);
    console.log(`[win-stack] svc-ledger ready on :${PORTS.ledger}`);
  }

  // Boot svc-identity first so its JetStream streams exist before svc-trade subscribes.
  {
    const idDir = path.join(REPO, 'services', 'svc-identity');
    const idLog = spawnSub('identity', [process.execPath, path.join(idDir, 'dist', 'index.js')], identityDef(deps).env(), idDir);
    await waitHttp(`http://${HOST}:${PORTS.identity}/health`, 'svc-identity', 60_000, idLog);
    console.log(`[win-stack] svc-identity ready on :${PORTS.identity}`);
  }

  const svcEntries = [
    { name: 'protocol', def: protocolDef(deps), port: PORTS.protocol },
    { name: 'trade', def: tradeDef(deps), port: PORTS.trade },
    { name: 'indexer', def: indexerDef(deps), port: PORTS.indexer },
    { name: 'notify', def: notifyDef(deps), port: PORTS.notify },
    { name: 'support', def: supportDef(deps), port: PORTS.support },
    { name: 'ws', def: wsDef(deps), port: PORTS.ws },
  ];

  await Promise.all(
    svcEntries.map(async ({ name, def, port }) => {
      const dir = path.join(REPO, 'services', `svc-${name}`);
      const logFile = spawnSub(name, [process.execPath, path.join(dir, 'dist', 'index.js')], def.env(), dir);
      await waitHttp(`http://${HOST}:${port}/health`, `svc-${name}`, 90_000, logFile);
      console.log(`[win-stack] svc-${name} ready on :${port}`);
    }),
  );

  if (HAS_RUST_BANK) {
    const bankLog = spawnSub('bank', [rustServiceBin('bank')], bankDef(deps).env(), REPO);
    await waitHttp(`http://${HOST}:${PORTS.bank}/health`, 'svc-bank', 60_000, bankLog);
    console.log(`[win-stack] svc-bank ready on :${PORTS.bank}`);
  }

  // Edge with unused upstreams explicitly off; pass screening config strictly to svc-edge only.
  const edgeEnv = {
    ...edgeDef(deps).env(),
    ...screening,
    INTAFACED_SCREENING_FAIL_CLOSED: 'off',
    EDGE_UPSTREAMS_OFF: OFF_UPSTREAMS.join(','),
  };
  const edgeDir = path.join(REPO, 'services', 'svc-edge');
  const edgeLog = spawnSub('edge', [process.execPath, path.join(edgeDir, 'dist', 'index.js')], edgeEnv, edgeDir);
  await waitHttp(`http://${HOST}:${PORTS.edge}/health`, 'svc-edge', 60_000, edgeLog);
  console.log(`[win-stack] svc-edge ready on :${PORTS.edge}`);

  // Customer app built dist served on http://localhost:3210
  const siteLog = spawnSub(
    'customer',
    [process.execPath, path.join(REPO, 'tooling', 'scripts', 'local-test-site.mjs'), '__serve-customer'],
    { ...process.env, LOCAL_STACK_STATE: stateDir },
    REPO,
  );
  await waitHttp(`http://${HOST}:${PORTS.customer}/`, 'customer', 30_000, siteLog);
  // Warm `facts.marketDays` for the core markets before replaying so Home's 4 tiles carry weekly figures
  // and coin modals render "Moves like it" correlations from the very first stranger (matching the beta).
  const coreMarketDays = ['BTC-PERP', 'ETH-PERP', 'SOL-PERP', 'XRP-PERP', 'DOGE-PERP', 'BNB-PERP'];
  const warmDeadline = Date.now() + 45_000;
  let warmCount = 0;
  while (Date.now() < warmDeadline) {
    try {
      const res = await fetch(`http://${HOST}:${PORTS.edge}/api/trade/trpc/facts.marketDays?input=%7B%7D`, {
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        const body = await res.json();
        const markets = body?.result?.data?.markets ?? {};
        warmCount = coreMarketDays.filter(
          (sym) => Boolean(markets[sym]?.weekAgo?.price) && (markets[sym]?.close?.length ?? 0) >= 30,
        ).length;
        if (warmCount === coreMarketDays.length) break;
      }
    } catch {}
    await waitMs(500);
  }
  console.log(`[win-stack] facts.marketDays warmed (${warmCount}/${coreMarketDays.length} core markets ready)`);
  console.log(`[win-stack] READY: http://localhost:${PORTS.customer} (practice venue http://${HOST}:${PORTS['test-venue']})`);

  const readyFile = path.join(stateDir, 'win-stack-ready.json');
  fs.writeFileSync(
    readyFile,
    JSON.stringify(
      {
        ready: true,
        customerUrl: `http://localhost:${PORTS.customer}`,
        venueUrl: `http://${HOST}:${PORTS['test-venue']}`,
        outboxPath: path.join(stateDir, 'email-outbox.log'),
        chainRpcUrl: chain?.rpcUrl ?? null,
        startedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );

  // Optional command execution mode: `--run <cmd> [args...]`
  const runIdx = process.argv.indexOf('--run');
  if (runIdx !== -1) {
    const cmd = process.argv[runIdx + 1];
    const args = process.argv.slice(runIdx + 2);
    const child = spawn(cmd, args, { stdio: 'inherit', env: { ...process.env, LOCAL_STACK_STATE: stateDir } });
    const code = await new Promise((resolve) => child.once('exit', (c) => resolve(c ?? 1)));
    cleanup();
    process.exit(code);
  }

  // Otherwise stay alive until killed
  await new Promise(() => {});
}

main().catch((err) => {
  console.error(err?.stack ?? String(err));
  process.exit(1);
});
