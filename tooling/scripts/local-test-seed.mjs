#!/usr/bin/env node
/**
 * LOCAL TEST CONTENT — labelled rows so P2P and Home show data.
 *
 *   LOCAL_TEST=1 node tooling/scripts/local-test-seed.mjs apply  [--state <dir>]
 *   LOCAL_TEST=1 node tooling/scripts/local-test-seed.mjs home   [--notice-minutes <n>] [--state <dir>]
 *   LOCAL_TEST=1 node tooling/scripts/local-test-seed.mjs status [--state <dir>]
 *   LOCAL_TEST=1 node tooling/scripts/local-test-seed.mjs unseed [--state <dir>]
 *
 * Default state dir: LOCAL_STACK_STATE, else ~/.intafaced/local-test-stack (local-test-state.mjs)
 * Nitro's preview stack: ~/.intafaced/s3-trade-20261015
 *
 * Refuses (exit 2, no file write, no database) unless LOCAL_TEST=1, NODE_ENV is
 * not production, APP_ENV (if set) is dev or test, the marker is a local test
 * stack, and every database URL is built only from that directory's secrets.json
 * and marker (loopback, marker postgres port). DATABASE_URL in the environment
 * is not read.
 *
 * It posts nothing in our ledger: a TEST person's money is where launch keeps it,
 * at the TEST partner or on their own TEST venue account.
 * Docs: docs/LOCAL-TEST-STACK.md (section "Local test content").
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { HOME_NOTICE_DAYS, applyHome, homeStatus } from './local-test-home.mjs';
import { localStackState } from './local-test-state.mjs';
import { GATE_URL, stackUrl } from './local-test-facts.mjs';
import { profileOff } from './local-stack-profile.mjs';

const SCRIPT = fileURLToPath(import.meta.url);
const REPO = path.resolve(path.dirname(SCRIPT), '..', '..');

const MARKER_FILE = 'LOCAL-TEST-STACK.json';
const MARKER_KIND = 'intafaced-local-test-stack';
export const FUNDS_LABEL = 'LOCAL TEST FUNDS — not real money';
export const P2P_METHOD_ID = 'local_test_bank';
const P2P_COUNTRY = '*';
const P2P_LABEL = 'TEST bank transfer (local test, not a real rail)';

const TEST_P2P_FIELDS = [
  { key: 'holder', label: 'TEST holder name' },
  { key: 'reference', label: 'TEST reference' },
];

export class GuardError extends Error {
  constructor(message) {
    super(message);
    this.name = 'GuardError';
  }
}

function defaultStateDir(env = process.env) {
  try {
    return localStackState(os.homedir(), env);
  } catch (err) {
    throw new GuardError(`refusing: ${err.message}`);
  }
}

function codeOf(err) {
  return err && typeof err === 'object' && 'code' in err ? err.code : undefined;
}

const defaultIo = {
  existsSync: (p) => fs.existsSync(p),
  readFileSync: (p, enc) => fs.readFileSync(p, enc),
};

function readJson(io, file, label) {
  let text;
  try {
    text = io.readFileSync(file, 'utf8');
  } catch (err) {
    throw new GuardError(`refusing: cannot read ${label} (${err.message})`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new GuardError(`refusing: ${label} is not valid JSON`);
  }
}

function databaseUrl(role, secrets, marker) {
  const host = marker?.database?.host;
  const markerPort = marker?.ports?.postgres;
  const dbPort = marker?.database?.port;
  const name = marker?.database?.name;
  if (typeof host !== 'string' || host.length === 0) throw new GuardError('refusing: marker has no database host');
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new GuardError(`refusing: database host "${host}" is not loopback (127.0.0.1 or localhost)`);
  }
  if (markerPort == null || String(markerPort).length === 0) throw new GuardError('refusing: marker has no postgres port');
  if (String(dbPort) !== String(markerPort)) {
    throw new GuardError(`refusing: database port ${dbPort} is not the marker postgres port ${markerPort}`);
  }
  if (typeof name !== 'string' || !/^[A-Za-z0-9_]+$/.test(name)) throw new GuardError('refusing: marker database name is missing');
  const password = marker?.runtime === 'compose' ? role : secrets?.pgService;
  if (typeof password !== 'string' || password.length === 0) {
    throw new GuardError('refusing: secrets.json has no pgService password');
  }
  return `postgres://${encodeURIComponent(role)}:${encodeURIComponent(password)}@${host}:${markerPort}/${name}`;
}

export function guardSeed(env, stateDir, io = defaultIo) {
  if (env.LOCAL_TEST === undefined) {
    throw new GuardError('refusing: set LOCAL_TEST=1 to confirm this is the local test stack on this machine.');
  }
  if (env.LOCAL_TEST !== '1') {
    throw new GuardError(`refusing: LOCAL_TEST must be exactly "1" (got ${JSON.stringify(env.LOCAL_TEST)}).`);
  }
  if (env.NODE_ENV === 'production') throw new GuardError('refusing: NODE_ENV is "production". This script is local-only.');
  if (env.APP_ENV !== undefined && env.APP_ENV !== 'dev' && env.APP_ENV !== 'test') {
    const shown = env.APP_ENV === '' ? 'blank' : `"${env.APP_ENV}"`;
    throw new GuardError(`refusing [seed.app_env_not_local]: APP_ENV is ${shown}; if set, it must be exactly "dev" or "test".`);
  }
  if (!stateDir || typeof stateDir !== 'string') throw new GuardError('refusing: state directory is missing');

  const markerPath = path.join(stateDir, MARKER_FILE);
  if (!io.existsSync(markerPath)) {
    throw new GuardError(`refusing: marker ${markerPath} not found. Start the stack first (pnpm local:stack).`);
  }
  const marker = readJson(io, markerPath, 'marker');
  if (!marker || marker.kind !== MARKER_KIND) {
    throw new GuardError('refusing: marker file is not a local test stack marker');
  }

  const secretsPath = path.join(stateDir, 'secrets.json');
  if (!io.existsSync(secretsPath)) throw new GuardError(`refusing: secrets ${secretsPath} not found.`);
  const secrets = readJson(io, secretsPath, 'secrets.json');

  const p2pUrl = databaseUrl('svc_p2p', secrets, marker);
  const parsed = new URL(p2pUrl);
  if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
    throw new GuardError(`refusing: database host "${parsed.hostname}" is not loopback (127.0.0.1 or localhost)`);
  }
  if (parsed.port !== String(marker.ports.postgres)) {
    throw new GuardError(`refusing: database port ${parsed.port} is not the marker postgres port ${marker.ports.postgres}`);
  }
  return { stateDir, marker, p2pUrl };
}

async function applyP2p(deps) {
  const schema = await deps.instruments.registerMethodSchema({
    methodId: P2P_METHOD_ID,
    country: P2P_COUNTRY,
    label: P2P_LABEL,
    fields: TEST_P2P_FIELDS.map((field) => ({ ...field })),
    enabled: true,
  });
  return { methodId: schema.methodId ?? P2P_METHOD_ID, label: schema.label ?? P2P_LABEL };
}

export async function applyAll(deps, { p2pOff = profileOff('p2p') } = {}) {
  const p2p = p2pOff ? null : await applyP2p(deps);
  const lines = [p2p ? `p2p method: ${p2p.methodId}` : 'p2p method: not loaded: svc-p2p is off in this profile', FUNDS_LABEL];
  return { p2p, lines };
}

async function applyHomeContent(deps, { noticeMinutes } = {}) {
  const wired = deps.home ? await deps.home() : null;
  if (!wired) throw new Error('home: no enrolled founder pair on this stack, so Home cannot be seeded (run local-founder-seed.mjs enrol)');
  const lines = await applyHome(wired, noticeMinutes === undefined ? {} : { noticeMs: noticeMinutes * 60_000 });
  return { lines: [...lines, FUNDS_LABEL] };
}

async function unseedAll(deps) {
  let method = 'absent';
  try {
    const row = await deps.instruments.setMethodSchemaEnabled(P2P_METHOD_ID, P2P_COUNTRY, false, 'low_demand');
    method = row?.enabled === false ? 'disabled' : 'updated';
  } catch (err) {
    if (codeOf(err) !== 'p2p.instrument_method_unknown') throw err;
  }
  return { method, lines: [`p2p method ${P2P_METHOD_ID}: ${method}`] };
}

async function statusReport(deps, now = new Date()) {
  const asOf = now.toISOString();
  const method = await deps.instruments.findMethod(P2P_METHOD_ID, P2P_COUNTRY);
  const wired = deps.home ? await deps.home() : null;
  const lines = [method || wired ? 'LOCAL TEST content' : 'LOCAL TEST content — nothing seeded', `as of ${asOf}`, FUNDS_LABEL];
  if (method) lines.push('method:', `  ${method.methodId}  ${method.enabled ? 'enabled' : 'disabled'}  ${method.label}`);
  if (method || wired) lines.push(...(wired ? await homeStatus(wired) : ['home: no enrolled founder pair on this stack']));
  return lines;
}

async function importFromRepo(rel) {
  return import(pathToFileURL(path.join(REPO, rel)).href);
}

function resolvePostgres(repo) {
  const pkg = path.join(repo, 'services', 'svc-p2p', 'package.json');
  try {
    const loaded = createRequire(pkg)('postgres');
    return loaded?.default ?? loaded;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`cannot load postgres from ${pkg}: ${message}`);
  }
}

const HOME_WALLET_FILE = 'home-wallet.json';
const HOME_WALLET_KIND = 'intafaced-local-test-home-wallet';

async function viemAccounts() {
  const req = createRequire(path.join(REPO, 'services', 'svc-protocol', 'package.json'));
  return import(pathToFileURL(req.resolve('viem/accounts')).href);
}

export function readHomeWallet(stateDir) {
  const file = path.join(stateDir, HOME_WALLET_FILE);
  if (!fs.existsSync(file)) return null;
  const wallet = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (
    wallet?.kind !== HOME_WALLET_KIND ||
    !/^0x[0-9a-f]{40}$/.test(wallet.address ?? '') ||
    !/^0x[0-9a-f]{64}$/.test(wallet.privateKey ?? '')
  ) {
    throw new GuardError(`refusing: ${file} is not a TEST home wallet`);
  }
  return wallet;
}

async function testVenue(route, body) {
  const res = await fetch(`${stackUrl('test-venue')}${route}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const out = await res.json().catch(() => null);
  if (res.status !== 200) throw new Error(`the TEST venue refused ${route} (${res.status}): ${JSON.stringify(out).slice(0, 300)}`);
  return out;
}

async function testVenueInfo() {
  const info = await testVenue('/venue');
  if (info?.label !== 'TEST') throw new GuardError('refusing: the venue on the TEST venue port does not say it is TEST');
  return { id: info.venue.id, name: info.venue.displayName };
}

function homeDeps(plan) {
  const vault = path.join(plan.stateDir, 'founders.json');
  if (!fs.existsSync(vault)) return null;
  let wired;
  return () =>
    (wired ??= (async () => {
      const [gates, founders, notice] = await Promise.all([
        import('./local-test-gates.mjs'),
        import('./local-test-founders.mjs'),
        import('./local-test-notice.mjs'),
      ]);
      const enrolled = founders.enrolledFounderPair(JSON.parse(fs.readFileSync(vault, 'utf8')));
      if (!enrolled) return null;
      const ctx = await gates.makeContext({ log: () => {}, keepSignIns: true });
      if (path.resolve(ctx.paths.stateDir) !== path.resolve(plan.stateDir)) {
        throw new GuardError(`refusing: the gates read ${ctx.paths.stateDir}, not ${plan.stateDir}; set LOCAL_STACK_STATE to it`);
      }
      const pair = await gates.approverSessions(ctx);
      if (!founders.isLocalTestFounderHandle(pair.a.op.handle) || !founders.isLocalTestFounderHandle(pair.b.op.handle)) {
        throw new GuardError('refusing: Home is seeded for the founder pair only');
      }
      const userIdOf = (handle) => enrolled.find((f) => f.handle === handle).userId;
      return {
        edge: ctx.edge,
        founder: { handle: pair.a.op.handle, userId: userIdOf(pair.a.op.handle), token: pair.a.token },
        sender: {
          handle: pair.b.op.handle,
          userId: userIdOf(pair.b.op.handle),
          token: pair.b.token,
          totp: () => gates.founderTotp(ctx, 'b', pair.b.op.totpSecret),
          totpRefused: () => gates.founderStepRefused(ctx, 'b'),
        },
        async draftNotice(input, key) {
          const res = await ctx.edge.mutate(
            'notify',
            'notify.draftNotice',
            { ...input, clientRequestId: key },
            await pair.a.tradeOpsToken(),
          );
          const row = res.json?.result?.data;
          if (!row) throw new Error(`notify.draftNotice refused (${res.status}): ${res.text.slice(0, 300)}`);
          return row;
        },
        publishNotice: (row, publishKey) =>
          notice.publishWithApproval({ edge: ctx.edge, pair, policyVersion: gates.MARKERS.policyVersion }, row, publishKey),
        async wallet() {
          const known = readHomeWallet(plan.stateDir);
          if (known) return known;
          const { generatePrivateKey, privateKeyToAccount } = await viemAccounts();
          const privateKey = generatePrivateKey();
          const wallet = {
            kind: HOME_WALLET_KIND,
            label: 'TEST',
            address: privateKeyToAccount(privateKey).address.toLowerCase(),
            privateKey,
          };
          fs.writeFileSync(path.join(plan.stateDir, HOME_WALLET_FILE), `${JSON.stringify(wallet, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
          return wallet;
        },
        knownWallet: async () => readHomeWallet(plan.stateDir),
        async fundWallet(address) {
          const res = await fetch(GATE_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getBalance', params: [address, 'latest'] }),
            signal: AbortSignal.timeout(15_000),
          }).catch((err) => {
            throw new Error(`the stack's TEST chain did not answer (${err.message}), so founder a's TEST wallet is not funded`);
          });
          const balance = (await res.json())?.result;
          if (typeof balance !== 'string') throw new Error(`the stack's TEST chain gave no balance for ${address}`);
          if (BigInt(balance) > 0n) return 'already funded';
          execFileSync(process.execPath, [path.join(REPO, 'tooling/scripts/local-test-chain.mjs'), 'fund', address, 'venue'], {
            cwd: REPO,
            env: { ...process.env, LOCAL_STACK_STATE: plan.stateDir },
            stdio: ['ignore', 'pipe', 'pipe'],
            timeout: 120_000,
          });
          return 'funded with TEST ETH and TEST USD';
        },
        async venueDeposit(address, asset, amount, depositRef) {
          const venue = await testVenueInfo();
          const account = { venueId: venue.id, owner: address, subAccount: null };
          const out = await testVenue('/test/deposit', { account, asset, amount, depositRef });
          return { name: venue.name, credited: out.credited === true };
        },
        async venueBalance(address, asset) {
          const venue = await testVenueInfo().catch((err) => {
            if (err instanceof GuardError) throw err;
            return null;
          });
          if (!venue) return null;
          const out = await testVenue('/balances', { account: { venueId: venue.id, owner: address, subAccount: null } });
          const row = (out.value ?? []).find((b) => b.asset === asset);
          return { name: venue.name, total: row?.total ?? '0' };
        },
        now: () => Date.now(),
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      };
    })());
}

async function openLocal(plan) {
  const postgres = resolvePostgres(REPO);
  let InstrumentService;
  try {
    InstrumentService = (await importFromRepo('services/svc-p2p/dist/instrument-service.js')).InstrumentService;
  } catch (err) {
    throw new Error(`packages are not built (${err.message}). Run: pnpm local:stack --rebuild`);
  }
  const p2pSql = postgres(plan.p2pUrl, {
    max: 1,
    ssl: false,
    onnotice: () => undefined,
    connection: { search_path: 'p2p,public', application_name: 'local-test-seed' },
  });
  const instruments = new InstrumentService(p2pSql);

  return {
    home: homeDeps(plan),
    instruments: {
      registerMethodSchema: (input) => instruments.registerMethodSchema(input),
      setMethodSchemaEnabled: (methodId, country, enabled, reason) =>
        instruments.setMethodSchemaEnabled(methodId, country, enabled, reason),
      enabledMethodKeys: () => instruments.enabledMethodKeys(),
      async findMethod(methodId, country) {
        const rows = await p2pSql`
          SELECT method_id, country, label, enabled
            FROM p2p.payment_method_schemas
           WHERE method_id = ${methodId} AND country = ${country}
        `;
        const row = rows[0];
        if (!row) return null;
        return { methodId: row.method_id, country: row.country, label: row.label, enabled: row.enabled };
      },
    },
    async close() {
      await p2pSql.end({ timeout: 5 });
    },
  };
}

const USAGE = 'Use: apply | home [--notice-minutes <n>] | status | unseed';
const MAX_NOTICE_MINUTES = HOME_NOTICE_DAYS * 24 * 60;

export function parseArgs(argv) {
  const args = [...argv];
  let stateDir;
  let noticeMinutes;
  const at = args.indexOf('--state');
  if (at !== -1) {
    stateDir = args[at + 1];
    if (!stateDir || stateDir.startsWith('--')) throw new GuardError('refusing: --state needs a directory');
    args.splice(at, 2);
  }
  const minutesAt = args.indexOf('--notice-minutes');
  if (minutesAt !== -1) {
    const raw = args[minutesAt + 1];
    if (args[0] !== 'home') throw new GuardError('refusing: --notice-minutes is for home only');
    if (!/^[1-9][0-9]*$/.test(raw ?? '') || Number(raw) > MAX_NOTICE_MINUTES) {
      throw new GuardError(`refusing: --notice-minutes needs a whole number from 1 to ${MAX_NOTICE_MINUTES}`);
    }
    noticeMinutes = Number(raw);
    args.splice(minutesAt, 2);
  }
  const [command, ...rest] = args;
  if (!command) throw new GuardError(`refusing: command required. ${USAGE}`);
  if (rest.length > 0) throw new GuardError(`refusing: unknown argument "${rest[0]}"`);
  return {
    command,
    ...(noticeMinutes === undefined ? {} : { noticeMinutes }),
    stateDir: path.resolve(stateDir ?? defaultStateDir()),
  };
}

async function dispatch(command, deps, hooks, options = {}) {
  const out = hooks.out ?? ((line) => process.stdout.write(`${line}\n`));
  if (command === 'apply') {
    const report = await applyAll(deps);
    for (const line of report.lines) out(line);
    return 0;
  }
  if (command === 'home') {
    const report = await applyHomeContent(deps, { noticeMinutes: options.noticeMinutes });
    for (const line of report.lines) out(line);
    return 0;
  }
  if (command === 'unseed') {
    const report = await unseedAll(deps);
    for (const line of report.lines) out(line);
    return 0;
  }
  if (command === 'status') {
    const lines = await statusReport(deps, hooks.now ?? new Date());
    for (const line of lines) out(line);
    return 0;
  }
  throw new GuardError(`refusing: unknown command "${command}". ${USAGE}`);
}

export async function main(argv, env = process.env, hooks = {}) {
  const log = hooks.log ?? ((line) => process.stderr.write(`${line}\n`));
  const io = hooks.io ?? defaultIo;
  try {
    const parsed = parseArgs(argv);
    const plan = guardSeed(env, parsed.stateDir, io);
    const load = hooks.load ?? openLocal;
    const deps = hooks.deps ?? (await load(plan));
    try {
      return await dispatch(parsed.command, deps, hooks, { noticeMinutes: parsed.noticeMinutes });
    } finally {
      if (!hooks.deps && deps?.close) await deps.close();
    }
  } catch (err) {
    log(err?.message ?? String(err));
    return err instanceof GuardError ? 2 : 1;
  }
}

const invoked = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (invoked) {
  const code = await main(process.argv.slice(2), process.env);
  process.exit(code);
}
