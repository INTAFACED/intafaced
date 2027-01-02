#!/usr/bin/env node
/**
 * LOCAL TEST STACK — one command, no Docker.
 *
 *   pnpm local:stack                      start (idempotent) and print a health table
 *   pnpm local:stack:stop                 stop only the processes this script started
 *   node tooling/scripts/local-test-stack.mjs status
 *   node tooling/scripts/local-test-stack.mjs chain-missing   name every final payment that the chain no longer holds; only reads
 *   node tooling/scripts/local-test-stack.mjs chain-missing put-right   and they count as paid no longer; nothing is sent
 *   node tooling/scripts/local-test-stack.mjs age-addresses <email> <hours>
 *                                         move a TEST account's saved addresses back in time (the cooling-off wait)
 *
 * What it starts, all bound to 127.0.0.1, state in ~/.intafaced/local-test-stack/:
 *   Postgres 16 (own data dir) · NATS JetStream · svc-ledger · svc-identity ·
 *   svc-trade · svc-bank · the services behind the Customer's
 *   More door and Notifications (svc-support,
 *   -notify) · svc-ops (the outreach intake and CRM) ·
 *   svc-protocol (the Web3 rooms' read side) · a LOCAL TEST chain (anvil, chain id 84532) when anvil is installed ·
 *   svc-ws (the streams behind /ws) ·
 *   svc-edge · a small Customer static server + reverse proxy on http://127.0.0.1:3210 · the same
 *   for the public invitation site (apps/invitation) on http://127.0.0.1:3220 · a TEST apex stand-in page on
 *   http://127.0.0.1:3260 (the host check's apex; the real apex is deployed outside this repo) · the founder console
 *   (apps/admin, a production Next build) on http://127.0.0.1:3100
 *
 *   pnpm local:stack journey <J-id> [--only a,b] [--keep]
 *                                         take a free slot, start and ready the stack, run the journey, print PASS or the
 *                                         failing step, and stop what it started (journey-local.mjs)
 *   pnpm local:stack verify <command>     launch, doctor, drive, look, map, evidence, stop: the verify-intafaced skill's
 *                                         helpers (verify-app.mjs, .claude/skills/verify-intafaced/SKILL.md)
 *   pnpm local:stack plan                 print services, ports and Edge wiring; changes nothing
 *   node tooling/scripts/local-test-stack.mjs build [--rebuild] [--no-admin]   the builds `start` runs (services,
 *                                         Customer, console unless --no-admin, invitation site) and their stamp, and
 *                                         nothing started: the Real-app journeys workflow builds once and its shards
 *                                         start on that build
 *   node tooling/scripts/local-test-stack.mjs csp-report [--fail|--clear]   Content-Security-Policy violations the Customer app reported
 *   pnpm local:stack --only a,b           start only the named services (plus Postgres/NATS)
 *   pnpm local:stack --no-admin           everything but the founder console and its TEST TLS front: neither built nor
 *                                         started (its Next build peaks near 1.6 GB); `journey` passes it when no file
 *                                         it runs reaches the console (journey-local.mjs consoleNeeded)
 *   pnpm local:stack restart edge         stop the named services, then start (idempotent)
 *   node tooling/scripts/local-test-stack.mjs second-worker <service> start|stop   a second process of one running service,
 *                                         same settings, its own port (a journey that two workers do a thing once)
 *   pnpm local:stack customer-dist <abs>  serve a Customer build from another folder (never rebuilt or overwritten)
 *   pnpm local:stack customer-dist --clear   go back to this checkout's own build
 *   node tooling/scripts/local-test-stack.mjs expire-email-confirmations <email>   TEST fixture: open email confirmation links run out
 *
 * Rules this file keeps (AGENTS.md "Money"):
 *   - Value moves ONLY through the ledger (packages/ledger-client recipes -> svc-ledger).
 *   - Amounts are decimal strings on the wire and scaled bigint in memory. No JS number
 *     ever holds money in this file.
 *   - No sanctions list or other owner-published magnitude is invented. The screening
 *     env vars are passed through only when they are already set in the environment,
 *     or in the machine-local file STATE/screening.local.json (never in this repo).
 *
 * Docs: docs/LOCAL-TEST-STACK.md
 */
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APEX_DESCRIPTOR_PATH, APEX_PRODUCT, runHostDispatch } from '../../apps/customer/deployment/host-dispatch.mjs';
import { ensureLocalStreams, streamsAnew } from '../infra/ensure-streams.mjs';
import { fastEmitProjects, listWorkspacePackageDirs } from './fast-emit-ts.mjs';
import {
  anvilBin,
  chainRecordPath,
  chainStatus,
  CHAIN_PORTS,
  GATE_URL,
  PAYIN_AGAIN_URL,
  PQ_RELAY_URL,
  runSeedScript,
  SECOND_CHAIN_ID,
  SECOND_GATE_URL,
  TEST_CHAIN_ID,
} from './local-test-chain.mjs';
import { CHAIN_KEEP_BUDGET_MS, chainKeptPath, keepChain, putChainBack, runFromNow } from './local-test-chain-kept.mjs';
import { chainGapPath, closeGap, gapLine, missingOnChain, openGap, readFromKept, readGap } from './local-test-chain-missing.mjs';
import {
  anotherCheckoutsStack,
  claimSlot,
  dropClaim,
  SLOTS,
  localStackSlot,
  releaseSlot,
  slotClaims,
  slotEnv,
  slotPorts,
  STACK_PORTS,
  STACK_START_SETTINGS,
  stackPids,
  stackRecords,
  stackRecordsFile,
  writeStackRecords,
  LOCAL_TEST_DEVICE_KEY,
} from './local-test-facts.mjs';
import { edgePrincipalPublicKeyFromPrivate, edgeTrust } from './edge-public-key.mjs';
import { agentStart, cloudSession, memoryShort, onGithub, QUEUE_MINUTES, queueTurn, SHARED_SLOTS, startGate } from './stack-rule.mjs';
import { buildCommand } from './build-scope.mjs';
import { buildMarks, partsToSwitch, schemasBehind, shutDoor, sqlFiles, switchParts } from './stack-switch.mjs';
import { keepOlderFiles } from './older-files.mjs';
import { garbledRead } from './read-again.mjs';
import { packScripts } from './static-encoding.mjs';
import { serveRailStatements } from './local-test-rail-statements.mjs';
import { recordOwnReport } from './local-test-own-reports.mjs';
import {
  everyVenuePackage,
  hlSource,
  LIVE_TEST_NETWORK_SWITCH,
  liveTestNetworkRefusal,
  practiceAccountsFile,
  serveTestVenue,
  startedVenueKind,
  testVenueChainId,
  testVenueId,
  testVenueKind,
  userVenueCount,
  userVenueKind,
  userVenueSwitchOn,
  venuePackages,
  VENUE_PRACTICE_DIST,
  venueSimStrictOn,
  walletProviderNodes,
} from './local-test-venue.mjs';
import { builtFileOf, makeOneFiles, oneFileKey, oneFileOf } from './one-file.mjs';
import { edgeRooms, walletNodesWith } from '../beta/beta-rooms-list.mjs';
import { shortWayIn } from './short-way-in.mjs';
import { serveTestWalletProvider, walletNodeUrls } from './local-test-wallet-provider.mjs';
import { ensureTestCert, httpsGetTrusting, serveTeamTls } from './local-test-team-tls.mjs';
import {
  CUSTOMER_DIST_ENV,
  activeCustomerDist,
  apiCacheControl,
  checkCustomerDist,
  cspReportRows,
  customerDistChoice,
  customerSecurityHeaders,
  describeCustomerDist,
  forwardedFor,
  proxyHeaders,
  publicOrigin,
  serveCustomer,
  SITES,
} from './local-test-site.mjs';
import {
  addressesIn,
  besideSocketPath,
  encodeHostSpawnEnv,
  extractUrlValues,
  hostArgv,
  hostRequest,
  hostSocketPath,
  isHostArgv,
} from './local-test-host.mjs';
import bank, { testSite } from './local-stack-services/bank.mjs';
import edge from './local-stack-services/edge.mjs';
import identity, { confirmLocalFounderEmails } from './local-stack-services/identity.mjs';
import { RETRUST_DONE_FILE, retrustDecision, retrustOldTestAccountsSql } from './local-test-retrust.mjs';
import indexer from './local-stack-services/indexer.mjs';
import ledger from './local-stack-services/ledger.mjs';
import notify from './local-stack-services/notify.mjs';
import ops from './local-stack-services/ops.mjs';
import protocol from './local-stack-services/protocol.mjs';
import support from './local-stack-services/support.mjs';
import ws from './local-stack-services/ws.mjs';
import trade from './local-stack-services/trade.mjs';
import { testMoneyLimits } from './test-money-limits.mjs';
import {
  FOUNDER_VAULT_NAME,
  enrolledFounderPair,
  ensureFounderVaultDraft,
  enrolTestStackFounders,
  founderIdentityEnv,
  foundersEnrolled,
  planFounderIdentityRestart,
  readFounderPinStamp,
  writeFounderPinStamp,
} from './local-test-founders.mjs';
import { consoleTreasuryToken, makeContext } from './local-test-gates.mjs';
import {
  localStackState,
  localPgBin,
  assertActiveLocalStack,
  processRecordMatches,
  readKernelStart,
  readProcessIdentity,
  readProcessParent,
  postgresProcessMatches,
  postgresMarkFor,
  readPostgresMark,
  writePostgresMark,
  localPgOsUser,
  DEFAULT_SERVICES,
} from './local-test-state.mjs';
import {
  hasNamedAccountFiles,
  lostAccountFiles,
  pgDurable,
  pgServerFlags,
  pgTuningFlags,
  retireAccountFiles,
} from './local-test-db-state.mjs';
import { BANNER_HTML } from '../../apps/customer/deployment/test-banner.mjs';
import { profileOff, stackProfile } from './local-stack-profile.mjs';

export { apiCacheControl, cspReportRows, customerSecurityHeaders, forwardedFor, proxyHeaders, publicOrigin, serveCustomer, SITES };

const SCRIPT = fileURLToPath(import.meta.url);
const SITE_SCRIPT = path.join(path.dirname(SCRIPT), 'local-test-site.mjs');
const REPO = path.resolve(path.dirname(SCRIPT), '..', '..');
const STATE = localStackState();
const SLOT = localStackSlot();
const P = {
  marker: path.join(STATE, 'LOCAL-TEST-STACK.json'),
  secrets: path.join(STATE, 'secrets.json'),
  procs: stackRecordsFile(STATE),
  s2sMode: path.join(STATE, 'run', 's2s-mode'),
  run: path.join(STATE, 'run'),
  tls: path.join(STATE, 'tls'),
  logs: path.join(STATE, 'logs'),
  data: path.join(STATE, 'data'),
  pgdata: path.join(STATE, 'data', 'postgres'),
  natsdata: path.join(STATE, 'data', 'nats'),
  bin: path.join(STATE, 'bin'),
  nats: path.join(STATE, 'bin', 'nats-server'),
  natsConf: path.join(STATE, 'nats.conf'),
  natsVerified: path.join(STATE, 'nats-verified.json'),
  buildStamp: path.join(STATE, 'build-stamp.json'),
  customerDist: path.join(REPO, 'apps', 'customer', 'dist'),
  invitationDist: path.join(REPO, 'apps', 'invitation', 'dist'),
  customerDistFile: path.join(STATE, 'customer-dist.json'),
  hostReceipt: path.join(STATE, 'host-dispatch.json'),
  apexDist: path.join(STATE, 'apex-test'),
  cspViolations: path.join(STATE, 'csp-violations.jsonl'),
  admin: path.join(REPO, 'apps', 'admin'),
  adminBuildId: path.join(REPO, 'apps', 'admin', '.next', 'BUILD_ID'),
  adminWanted: path.join(STATE, 'admin-wanted'),
  pgRolesStamp: path.join(STATE, 'pg-roles.stamp'),
  chainSeedHash: path.join(STATE, 'chain-seed.hash'),
  chainSeedCache: path.join(STATE, 'chain-seed-cache.json'),
};

const PORTS = STACK_PORTS;
const HOST = '127.0.0.1';
const CUSTOMER_ORIGIN = `http://${HOST}:${PORTS.customer}`;
const CUSTOMER_LOCALHOST_ORIGIN = `http://localhost:${PORTS.customer}`;
const ADMIN_ORIGIN = `http://${HOST}:${PORTS.admin}`;
const TEAM_TLS_ORIGIN = `https://${HOST}:${PORTS['team-tls']}`;
const INVITATION_ORIGIN = `http://${HOST}:${PORTS.invitation}`;
const APEX_ORIGIN = `http://${HOST}:${PORTS.apex}`;
const DB_NAME = 'intafaced_local_test';
const DB_ADMIN = 'local_test_admin';
const SCHEMAS = ['identity', 'ledger', 'trade', 'bank', 'notify', 'support', 'tax', 'ops', 'protocol', 'indexer'];
const STREAM_PREFIX = 'LOCAL_TEST';
const MIN_FREE_GB = 14;

const NATS_PRIOR =
  [path.join(os.homedir(), '.intafaced', 'archive', 'account-test-10-10'), '/tmp/intafaced-product-vitality-2026-10-10/account-test'].find(
    (d) => fs.existsSync(path.join(d, 'NATS-VERIFIED.json')),
  ) ?? '/tmp/intafaced-product-vitality-2026-10-10/account-test';
const NATS_ZIP = 'nats-server-v2.10.24-darwin-arm64.zip';

const PG_BIN = localPgBin();
const PG_OS_USER = localPgOsUser();
const PNPM_PATH = [path.dirname(process.execPath), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].join(':');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CHAIN_START_BUDGET_MS = 120_000;
const say = (line = '') => process.stdout.write(`${line}\n`);
const fail = (msg, code = 1) => {
  process.stderr.write(`\nlocal-test-stack: ${msg}\n`);
  process.exit(code);
};
const portTaken = (port, what, seen) =>
  fail(
    `port ${port} (${what}) is held by a process this stack did not start${seen ? ` (${seen})` : ''}; ` +
      'stop it, or start again without LOCAL_STACK_SLOT: a start takes a free slot',
  );
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const readText = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : null);
/** Written beside the last one and then put in its place: a server that reads it meanwhile gets one of the two whole, and never an empty file. */
function writePrivate(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const next = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(next, text, { mode: 0o600 });
  fs.chmodSync(next, 0o600);
  fs.renameSync(next, file);
}
const sha256File = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
/** The same, on a thread of its own: a start does other things meanwhile. */
const sha256Beside = async (file) => Buffer.from(await crypto.subtle.digest('SHA-256', await fs.promises.readFile(file))).toString('hex');

function baseEnv() {
  return {
    PATH: PNPM_PATH,
    HOME: os.homedir(),
    LANG: 'en_US.UTF-8',
    TMPDIR: path.join(STATE, 'tmp'),
    LOCAL_STACK_STATE: STATE,
    MALLOC_ARENA_MAX: process.env.MALLOC_ARENA_MAX || '2',
    ...slotEnv(),
  };
}

function freeGb() {
  const r = spawnSync('df', ['-k', '/'], { encoding: 'utf8' });
  const cols = r.stdout.trim().split('\n').pop().split(/\s+/);
  return Number(cols[3]) / (1024 * 1024);
}

function portOpen(port) {
  return new Promise((resolve) => {
    const s = net.connect({ host: HOST, port });
    s.once('connect', () => (s.destroy(), resolve(true)));
    s.once('error', () => resolve(false));
    s.setTimeout(800, () => (s.destroy(), resolve(false)));
  });
}

async function httpGet(url, timeoutMs = 4000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { redirect: 'error', signal: ac.signal });
    const text = await res.text();
    return { status: res.status, text };
  } catch (err) {
    return { status: 0, text: String(err?.message ?? err) };
  } finally {
    clearTimeout(t);
  }
}

function psCommand(pid) {
  const r = spawnSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : '';
}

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
  'moneyRooms',
  'chainPays',
];

export const LOCAL_TEST_SECRET_SLOTS = [...SECRET_NAMES, 'adminSession', 'edgePrincipalPrivateKey'];

function isValidEd25519PrivateKey(value) {
  if (typeof value !== 'string' || value.length < 40) return false;
  try {
    return edgePrincipalPublicKeyFromPrivate(value).length === 43;
  } catch {
    return false;
  }
}

export function mintLocalTestSecret(slot) {
  if (slot === 'edgePrincipalPrivateKey') {
    return crypto.generateKeyPairSync('ed25519').privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url');
  }
  return crypto.randomBytes(32).toString(slot === 'adminSession' ? 'base64url' : 'hex');
}

export function loadOrCreateSecrets() {
  if (PG_OS_USER) fs.mkdirSync(path.dirname(STATE), { recursive: true, mode: 0o711 });
  fs.mkdirSync(STATE, { recursive: true, mode: 0o700 });
  fs.chmodSync(STATE, PG_OS_USER ? 0o711 : 0o700);
  for (const d of [P.run, P.logs, P.data, P.bin, path.join(STATE, 'tmp')]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  let s = {};
  if (fs.existsSync(P.secrets)) s = readJson(P.secrets);
  let changed = false;
  for (const n of SECRET_NAMES) {
    if (!s[n]) {
      s[n] = mintLocalTestSecret(n);
      changed = true;
    }
  }
  if (!/^[A-Za-z0-9_-]{43}$/.test(s.adminSession ?? '')) {
    s.adminSession = mintLocalTestSecret('adminSession');
    changed = true;
  }
  if (!isValidEd25519PrivateKey(s.edgePrincipalPrivateKey)) {
    s.edgePrincipalPrivateKey = mintLocalTestSecret('edgePrincipalPrivateKey');
    changed = true;
  }
  s.s2sKeys ??= {};
  for (const svc of S2S_SERVICES) {
    if (!serviceKeyMatches(svc, s.s2sKeys[svc])) {
      s.s2sKeys[svc] = newServiceKey(svc);
      changed = true;
    }
  }
  if (changed) writePrivate(P.secrets, JSON.stringify(s, null, 2));
  return s;
}

export const S2S_SERVICES = [
  'svc-bank',
  'svc-edge',
  'svc-identity',
  'svc-ledger',
  'svc-notify',
  'svc-ops',
  'svc-protocol',
  'svc-support',
  'svc-trade',
  'svc-ws',
];

export function newServiceKey(svc) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return {
    kid: `${svc}.local`,
    x: publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url'),
    key: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url'),
  };
}

export function serviceKeyMatches(svc, k) {
  if (k?.kid !== `${svc}.local` || typeof k.key !== 'string' || typeof k.x !== 'string') return false;
  try {
    const priv = crypto.createPrivateKey({ key: Buffer.from(k.key, 'base64url'), format: 'der', type: 'pkcs8' });
    return crypto.createPublicKey(priv).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url') === k.x;
  } catch {
    return false;
  }
}

const keyrings = new WeakMap();

export function s2sEnv(secrets, name, mode = process.env.LOCAL_STACK_S2S) {
  if (mode === undefined || mode === '' || mode === 'off') return {};
  if (mode !== 'dual') throw new Error(`LOCAL_STACK_S2S must be off or dual (keypair would refuse the seed-own-record script)`);
  const keys = secrets.s2sKeys ?? {};
  const missing = S2S_SERVICES.filter((svc) => !keys[svc]);
  if (missing.length)
    throw new Error(`LOCAL_STACK_S2S=dual: no stack key for ${missing.join(', ')}; run pnpm local:stack once to create them`);
  if (!S2S_SERVICES.includes(name)) return {};
  if (!keyrings.has(keys))
    keyrings.set(keys, JSON.stringify({ keys: S2S_SERVICES.map((svc) => ({ kid: keys[svc].kid, svc, use: 's2s', x: keys[svc].x })) }));
  const keyring = keyrings.get(keys);
  return { S2S_AUTH_MODE: 'dual', S2S_KEYRING: keyring, S2S_SIGNING_KID: keys[name].kid, S2S_SIGNING_KEY: keys[name].key };
}

const dbUrl = (role, secrets) => `postgres://${role}:${secrets.pgService}@${HOST}:${PORTS.postgres}/${DB_NAME}`;
const urlOf = (name) => `http://${HOST}:${PORTS[name]}`;

const PLACEHOLDER_OPERATOR_IDS = '00000000-0000-4000-8000-0000000000a1,00000000-0000-4000-8000-0000000000b2';

function localOperatorIds() {
  let ops = {};
  try {
    ops = JSON.parse(fs.readFileSync(path.join(STATE, 'operators.json'), 'utf8')).operators ?? {};
  } catch {}
  let vault = null;
  try {
    vault = readJson(path.join(STATE, FOUNDER_VAULT_NAME));
  } catch {}
  const founders = enrolledFounderPair(vault) ?? [];
  const ids = [...['a', 'b'].map((k) => ops[k]?.userId), ...founders.map((f) => f.userId)];
  return [...new Set(ids.filter((id) => typeof id === 'string' && /^[0-9a-zA-Z-]{8,64}$/.test(id)))].join(',');
}

const readProcs = () => stackRecords(STATE);
const writeProcs = (procs) => writeStackRecords(STATE, procs);

function ownedAlive(rec) {
  return processRecordMatches(rec, readProcessIdentity(rec?.pid));
}

/** `ownedAlive` for a process we have just seen or started, without a `ps` for every look: its id and its start tick are enough. */
const stillRuns = (rec) => (rec.kernelStart ? readKernelStart(rec.pid) === rec.kernelStart : ownedAlive(rec));

function offOverrides(env = process.env) {
  return Object.keys(env)
    .filter((k) => /^LOCAL_STACK_[A-Z0-9_]+$/.test(k) && env[k] === 'off' && !STACK_START_SETTINGS.has(k))
    .sort();
}

function offOverridden() {
  const restartable = new Set(restartNames());
  const out = {};
  for (const [name, rec] of Object.entries(readProcs()))
    if (restartable.has(name) && rec?.offOverrides?.length && ownedAlive(rec)) out[name] = rec.offOverrides;
  return out;
}

// Well above what each needs in a day of use: a limit is there to end a process that runs away, never one that works. At 384 MB the order
// service ended itself 23 minutes after its start, with 361 MB in use (the beta, 25 December 2026).
export const STANDALONE_V8_HEAP_MB = Object.freeze({
  trade: 1536,
  'test-venue': 1536,
  'test-venue-b': 1536,
  edge: 768,
});

const HAS_MAX_SEMI_SPACE_RE = /(?:^|\s)--max-semi-space-size(?:=|\s|$)/;
const HAS_MAX_OLD_SPACE_RE = /(?:^|\s)--max-old-space-size(?:=|\s|$)/;

export function mergeV8NodeOptions(existing, { maxSemiSpaceMb = 2, maxOldSpaceMb } = {}) {
  const current = String(existing ?? '').trim();
  const extra = [];
  if (Number.isFinite(maxSemiSpaceMb) && maxSemiSpaceMb >= 1 && !HAS_MAX_SEMI_SPACE_RE.test(current)) {
    extra.push(`--max-semi-space-size=${Math.trunc(maxSemiSpaceMb)}`);
  }
  if (Number.isFinite(maxOldSpaceMb) && maxOldSpaceMb >= 64 && !HAS_MAX_OLD_SPACE_RE.test(current)) {
    extra.push(`--max-old-space-size=${Math.trunc(maxOldSpaceMb)}`);
  }
  return [current, ...extra].filter(Boolean).join(' ');
}

export function standaloneNodeEnv(name, argv, env = {}, execPath = process.execPath) {
  if (!Array.isArray(argv) || argv[0] !== execPath) return env;
  const baseName = String(name ?? '').replace(/-\d+$/, '');
  const maxOldSpaceMb = STANDALONE_V8_HEAP_MB[name] ?? STANDALONE_V8_HEAP_MB[baseName];
  if (!maxOldSpaceMb) return env;
  const nodeOptions = mergeV8NodeOptions(env.NODE_OPTIONS, { maxSemiSpaceMb: 2, maxOldSpaceMb });
  return nodeOptions === (env.NODE_OPTIONS ?? '') ? env : { ...env, NODE_OPTIONS: nodeOptions };
}

function spawnProc(name, argv, env, cwd, extra = {}) {
  const logPath = path.join(P.logs, `${name}.log`);
  const fd = fs.openSync(logPath, 'a', 0o600);
  const child = spawn(argv[0], argv.slice(1), { cwd, env: standaloneNodeEnv(name, argv, env), detached: true, stdio: ['ignore', fd, fd] });
  child.unref();
  fs.closeSync(fd);
  const kernelStart = readKernelStart(child.pid) ?? undefined;
  const off = offOverrides();
  return {
    pid: child.pid,
    argv,
    startedAt: new Date().toISOString(),
    kernelStart,
    ...(off.length ? { offOverrides: off } : {}),
    // The beta's host from before 24 December refuses a ledger that doesn't record this, and it runs again when the beta goes back.
    ...(name === 'ledger' ? { custodyLayer: 'off' } : {}),
    ...extra,
  };
}

const keepProc = (name, rec) => writeProcs({ ...readProcs(), [name]: rec });

export function startProc(name, argv, env, cwd, extra = {}) {
  const rec = spawnProc(name, argv, env, cwd, extra);
  keepProc(name, rec);
  return rec.pid;
}

const useSingleHost = (env = process.env) => env.LOCAL_STACK_HOST !== 'off';
/** What every open page asks all day. Where people come in on a public name, these alone are more than one thread can answer. */
const BUSY_PARTS = ['edge', 'trade', 'test-venue', 'test-venue-b'];
/**
 * The page keeps a process of its own. A process takes in one new connection per listener each turn of its loop, and with every
 * service in that loop a turn is long: people arrived faster than the page let them in, and it stopped answering anyone.
 * The TEST chain holds people's test coins, and in the shared process it ended with the services at every new version (#17396).
 */
const runsInHost = (name) =>
  useSingleHost() &&
  name !== 'customer' &&
  name !== ISSUER &&
  name !== TRANSFERS &&
  !([...BUSY_PARTS, 'chain'].includes(name) && publicOrigin());
const isHostedRec = (rec) => Boolean(rec?.hosted) || isHostArgv(rec?.argv, REPO, STATE);

/**
 * The same for every call on one version: a walk switches the TEST venue on for a single restart, and a mark that followed
 * that switch took the whole host down, edge with it (#18826).
 */
export const hostMarkNow = () =>
  (marks ??= buildMarks(REPO)).host(
    serviceDefs(PLAN_SECRETS)
      .filter((d) => !d.rust && runsInHost(d.name))
      .map((d) => d.name),
    runsInHost('test-venue') ? everyVenuePackage() : [],
  );
let cachedHostMark;
const currentHostMark = () => (cachedHostMark ??= hostMarkNow());

async function hostHealth(sock = hostSocketPath(STATE)) {
  if (!fs.existsSync(sock)) return null;
  try {
    const r = await hostRequest(sock, 'GET', '/health', null, 3000);
    return r.status === 200 && r.body?.ok ? r.body : null;
  } catch {
    return null;
  }
}

export function collectPlannedHostUnits(secrets, extraUnit = null) {
  const units = [];
  const on = (name) => !profileOff(name);
  if (secrets) {
    for (const def of serviceDefs(secrets)) {
      if (def.rust || !on(def.name) || !runsInHost(def.name)) continue;
      units.push({ name: def.name, env: def.env() });
    }
  }
  if (on('invitation')) units.push({ name: 'invitation', env: baseEnv() });
  if (on('apex')) units.push({ name: 'apex', env: baseEnv() });
  if (on('rail-statements')) units.push({ name: 'rail-statements', env: baseEnv() });
  if (on('test-wallet-provider')) units.push({ name: 'test-wallet-provider', env: testWalletProviderEnv() });
  if (on('protocol')) {
    units.push({
      name: 'chain',
      env: {
        ...baseEnv(),
        GATE_URL,
        SECOND_GATE_URL,
        PQ_RELAY_URL,
        ANVIL_URL: `http://${HOST}:${CHAIN_PORTS.anvil}`,
        INDEXER_SEARCH_NETWORKS: JSON.stringify([{ chainId: SECOND_CHAIN_ID, rpcUrl: SECOND_GATE_URL }]),
      },
    });
  }
  if (userVenueOn()) {
    units.push({ name: 'test-venue', env: testVenuePart('test-venue').env });
    if (userVenueCount(process.env.LOCAL_STACK_USER_VENUE) === 2) {
      units.push({ name: 'test-venue-b', env: testVenuePart('test-venue-b').env });
    }
  }
  // A walk switches these on while the stack runs. The host knows their addresses from its start, so that restarts only trade.
  units.push({ name: 'test-venues', env: { TEST_VENUE_URL: urlOf('test-venue'), TEST_VENUE_B_URL: urlOf('test-venue-b') } });
  // The wallet asks one of the rooms once the TEST chain says which dollars it has. Learned only then, that address would restart the host halfway.
  units.push({ name: 'rooms', env: edgeRooms() });
  if (extraUnit) units.push(extraUnit);
  return units;
}

/**
 * Whether the host was started with every address these units use (`fundsCheck` reads them from its environment). The addresses
 * count, not the text around them: the TEST chain's own came again inside a list once the chain was up, was taken for a new one,
 * and the host went down with every part that had already started. So a start on a new chain failed on its first try.
 */
function hostCovers(health, units) {
  const known = new Set(addressesIn(health.bootUrlValues ?? []));
  return units.every((unit) => addressesIn(extractUrlValues(unit.env)).every((url) => known.has(url)));
}

/**
 * The host's answer, waited for while its process lives. A full machine's host can take longer than one look, and taken for none
 * it lost its socket to a second host while it kept its ports.
 */
async function answeringHost(knownRec = activeHost) {
  const rec = Object.values(readProcs()).find((r) => isHostedRec(r)) ?? knownRec;
  for (const until = Date.now() + 60_000; ; await sleep(250)) {
    const health = await hostHealth();
    if (health || !rec || Date.now() >= until || !ownedAlive(rec)) return health;
  }
}

/** What the host runs without a record here: a start that broke off halfway left it, and it would hold its port as a stranger (#17363). */
const unrecordedUnits = (health, procs) =>
  (health.units ?? []).filter((name) => !isHostedRec(procs[name]) || procs[name].pid !== health.pid);

/** Why the running host can't go on for these units: other code, a unit without a record, an address it was never told. */
export function whyNewHost(health, procs, units, wantMark = currentHostMark()) {
  const hosted = Object.values(procs).filter(isHostedRec);
  if (hosted.some((rec) => rec.hostMark && rec.hostMark !== wantMark)) return 'onto the new build';
  const left = unrecordedUnits(health, procs);
  if (left.length) return `after a start that broke off (${left.join(', ')})`;
  return hostCovers(health, units) ? null : 'onto new settings';
}

/**
 * Stops a host that can't run this start's settings, before any service is counted as ready: replaced halfway, it would take
 * down services this start had already passed. Returns the names that ran in it, which all have to start again.
 */
export async function settleHost(secrets) {
  if (!useSingleHost()) return [];
  const health = await answeringHost();
  if (!health) return [];
  const procs = readProcs();
  const why = whyNewHost(health, procs, collectPlannedHostUnits(secrets));
  if (!why) return [];
  const hosted = Object.keys(procs).filter((name) => isHostedRec(procs[name]));
  const names = [...new Set([...hosted, ...unrecordedUnits(health, procs)])];
  say(`  host: restarting ${why}, with the ${names.length} parts it runs`);
  await shutdownHost();
  return names;
}

export async function shutdownHost() {
  const procs = readProcs();
  const hostedNames = Object.entries(procs)
    .filter(([, rec]) => isHostedRec(rec))
    .map(([name]) => name);
  const sock = hostSocketPath(STATE);
  const hostRec = (await hostHealth()) ?? (hostedNames.length ? procs[hostedNames[0]] : activeHost);
  const pid = hostRec?.pid ?? null;
  try {
    if (fs.existsSync(sock)) {
      try {
        await hostRequest(sock, 'POST', '/shutdown', {}, 15_000);
      } catch {}
    }
    if (pid && hostRec && ownedAlive(hostRec)) {
      for (const until = Date.now() + 10_000; Date.now() < until; await sleep(50)) if (!stillRuns(hostRec)) break;
      if (ownedAlive(hostRec)) {
        try {
          process.kill(pid, 'SIGTERM');
        } catch {}
        for (const until = Date.now() + 5_000; Date.now() < until; await sleep(50)) if (!stillRuns(hostRec)) break;
        if (ownedAlive(hostRec)) {
          try {
            process.kill(pid, 'SIGKILL');
          } catch {}
          // It holds its ports until it is gone, and the next host asks for them at once.
          for (const until = Date.now() + 10_000; Date.now() < until; await sleep(50)) if (!stillRuns(hostRec)) break;
        }
      }
    }
    fs.rmSync(sock, { force: true });
    if (hostedNames.length) {
      const next = readProcs();
      for (const name of hostedNames) delete next[name];
      writeProcs(next);
    }
    return hostedNames.length;
  } finally {
    activeHost = null;
  }
}

/** `planned`: every unit it may run, because it has to know all their addresses from its start. */
function spawnHost(planned, env = {}) {
  const maxOldMb = Number(process.env.LOCAL_STACK_HOST_MAX_OLD_SPACE_MB || 768);
  const nodeOptions = mergeV8NodeOptions(process.env.NODE_OPTIONS, {
    maxSemiSpaceMb: 2,
    maxOldSpaceMb: Number.isFinite(maxOldMb) && maxOldMb >= 256 ? maxOldMb : undefined,
  });
  const hostBase = {
    ...baseEnv(),
    ...(nodeOptions ? { NODE_OPTIONS: nodeOptions } : {}),
  };
  const argv = hostArgv(STATE);
  const fd = fs.openSync(path.join(P.logs, 'host.log'), 'a', 0o600);
  const child = spawn(argv[0], argv.slice(1), {
    cwd: REPO,
    env: { ...encodeHostSpawnEnv(hostBase, planned), ...env },
    detached: true,
    stdio: ['ignore', fd, fd],
  });
  child.unref();
  fs.closeSync(fd);
  return child;
}

async function hostAnswers(pid, sock = hostSocketPath(STATE)) {
  for (const until = Date.now() + 20_000; Date.now() < until; await sleep(25)) {
    const h = await hostHealth(sock);
    if (h && h.pid === pid) {
      return {
        pid: h.pid,
        argv: h.argv,
        startedAt: h.startedAt,
        kernelStart: h.kernelStart,
        hostMark: currentHostMark(),
        bootUrlValues: h.bootUrlValues ?? [],
      };
    }
    if (!readKernelStart(pid) && !psCommand(pid))
      throw new Error(`local-test-host exited during start. Log ${path.join(P.logs, 'host.log')}:\n${logTail('host')}`);
  }
  throw new Error(`local-test-host did not answer on ${sock} within 20s. Log ${path.join(P.logs, 'host.log')}:\n${logTail('host')}`);
}

/** A host that loads `units` beside the one in charge and takes its place once that one is gone. */
function hostBeside(units, secrets) {
  const child = spawnHost(collectPlannedHostUnits(secrets), { STACK_HOST_BESIDE: '1' });
  const sock = besideSocketPath(STATE, child.pid);
  const ask = async (what, body, ms) => {
    const res = await hostRequest(sock, 'POST', what, body, ms);
    if (res.status !== 200 || !res.body?.ok) throw new Error(`${body.name ?? 'host'}: ${what} refused: ${res.body?.error ?? res.status}`);
  };
  let host;
  return {
    load: async () => {
      host = await hostAnswers(child.pid, sock);
      await Promise.all(units.map((unit) => ask('/load', unit, 240_000)));
    },
    enter: async () => {
      await ask('/enter', {}, 15_000);
      activeHost = host;
    },
    drop: () => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      fs.rmSync(sock, { force: true });
    },
  };
}

let activeHost = null;
let ensureHostLock = null;
async function ensureHost(requiredUnit = null, secrets = null) {
  while (ensureHostLock) await ensureHostLock;
  let release;
  ensureHostLock = new Promise((r) => {
    release = r;
  });
  try {
    const wantMark = currentHostMark();
    if (
      activeHost &&
      stillRuns(activeHost) &&
      fs.existsSync(hostSocketPath(STATE)) &&
      activeHost.hostMark === wantMark &&
      (!requiredUnit || hostCovers(activeHost, [requiredUnit]))
    ) {
      return activeHost;
    }
    const health = await answeringHost(activeHost);
    if (health) {
      const procs = readProcs();
      const existing = Object.values(procs).find((r) => isHostedRec(r) && r.pid === health.pid);
      const liveRec = existing ?? { pid: health.pid, argv: health.argv, startedAt: health.startedAt, kernelStart: health.kernelStart };
      const markOk = !existing?.hostMark || existing.hostMark === wantMark;
      const urlsOk = !requiredUnit || hostCovers(health, [requiredUnit]);
      if (ownedAlive(liveRec) && markOk && urlsOk) {
        activeHost = {
          pid: health.pid,
          argv: health.argv,
          startedAt: health.startedAt,
          kernelStart: health.kernelStart,
          hostMark: wantMark,
          bootUrlValues: health.bootUrlValues ?? [],
        };
        return activeHost;
      }
    }
    await shutdownHost();
    const sec = secrets ?? (fs.existsSync(P.secrets) ? readJson(P.secrets) : null);
    const child = spawnHost(collectPlannedHostUnits(sec, requiredUnit));
    try {
      return (activeHost = await hostAnswers(child.pid));
    } catch (err) {
      fail(err.message);
    }
  } finally {
    const done = release;
    ensureHostLock = null;
    done();
  }
}

export async function startHostedUnit({ name, kind, entry, env, helperArgs = {}, extra = {}, secrets = null }) {
  const host = await ensureHost({ name, env }, secrets);
  let res;
  try {
    res = await hostRequest(hostSocketPath(STATE), 'POST', '/start', { name, kind, entry, env, helperArgs }, 90_000);
  } catch (err) {
    fail(
      `${name} failed to reach host (${err instanceof Error ? err.message : String(err)}). Host log ${path.join(P.logs, 'host.log')}:\n${logTail('host')}`,
    );
  }
  if (res.status !== 200 || !res.body?.ok) {
    fail(
      `${name} failed to start in host: ${res.body?.error ?? `status ${res.status}`}. Log ${path.join(P.logs, `${name}.log`)}:\n${logTail(name)}`,
    );
  }
  const off = offOverrides();
  const rec = {
    pid: res.body.pid,
    argv: res.body.argv,
    startedAt: res.body.startedAt,
    kernelStart: res.body.kernelStart,
    hosted: true,
    hostMark: host.hostMark,
    ...(off.length ? { offOverrides: off } : {}),
    ...extra,
  };
  keepProc(name, rec);
  return rec;
}

async function stopProc(name, rec) {
  if (!ownedAlive(rec)) {
    if (isHostedRec(rec)) {
      const next = readProcs();
      delete next[name];
      writeProcs(next);
    }
    return 'not running';
  }
  if (isHostedRec(rec)) {
    try {
      await hostRequest(hostSocketPath(STATE), 'POST', '/stop', { name }, 15_000);
    } catch {}
    const next = readProcs();
    delete next[name];
    writeProcs(next);
    if (!Object.values(next).some(isHostedRec)) await shutdownHost();
    return 'stopped';
  }
  process.kill(rec.pid, 'SIGTERM');
  for (const until = Date.now() + 10_000; Date.now() < until; await sleep(50)) if (!stillRuns(rec)) return 'stopped';
  if (ownedAlive(rec)) process.kill(rec.pid, 'SIGKILL');
  // It holds its port and its files until it is gone, and whoever takes its place asks for them at once.
  for (const until = Date.now() + 10_000; Date.now() < until; await sleep(50)) if (!stillRuns(rec)) break;
  return 'killed after 10s';
}

function pgEnv(secrets, db = 'postgres', user = DB_ADMIN, password = secrets.pgAdmin) {
  return { ...baseEnv(), PGHOST: HOST, PGPORT: String(PORTS.postgres), PGUSER: user, PGPASSWORD: password, PGDATABASE: db };
}

function psql(secrets, sql, { db = 'postgres', user = DB_ADMIN, password = secrets.pgAdmin, vars = {}, tuples = false } = {}) {
  const args = ['-X', '-v', 'ON_ERROR_STOP=1', ...(tuples ? ['-At'] : [])];
  for (const [k, v] of Object.entries(vars)) args.push('-v', `${k}=${v}`);
  const r = spawnSync(`${PG_BIN}/psql`, args, {
    input: sql,
    encoding: 'utf8',
    env: pgEnv(secrets, db, user, password),
  });
  if (r.status !== 0) throw new Error(`psql failed: ${(r.stderr || r.stdout).trim().slice(0, 600)}`);
  return r.stdout;
}

function pgRunning() {
  const pidFile = path.join(P.pgdata, 'postmaster.pid');
  if (!fs.existsSync(pidFile)) return false;
  const [pid, directory, started] = fs.readFileSync(pidFile, 'utf8').split('\n');
  const mark = postgresMarkFor(readPostgresMark(STATE), Number(pid));
  return directory === P.pgdata && postgresProcessMatches(P.pgdata, Number(started) * 1000, readProcessIdentity(Number(pid)), mark);
}

function markPostgres() {
  const pid = Number(fs.readFileSync(path.join(P.pgdata, 'postmaster.pid'), 'utf8').split('\n')[0]);
  const actual = readProcessIdentity(pid);
  if (!actual?.kernelStart || !postgresProcessMatches(P.pgdata, NaN, actual, actual.kernelStart)) return;
  if (postgresMarkFor(readPostgresMark(STATE), pid) !== actual.kernelStart)
    writePostgresMark(STATE, { pid, kernelStart: actual.kernelStart });
}

function asPgUser(cmd, args, options) {
  const runuser = PG_OS_USER && ['/usr/sbin/runuser', '/sbin/runuser'].find((f) => fs.existsSync(f));
  if (PG_OS_USER && !runuser) fail(`running as root needs runuser to start Postgres as ${PG_OS_USER}`);
  const r = PG_OS_USER
    ? spawnSync(runuser, ['-u', PG_OS_USER, '--', cmd, ...args], { maxBuffer: 256 * 1024 * 1024, ...options })
    : spawnSync(cmd, args, { maxBuffer: 256 * 1024 * 1024, ...options });
  if (r.error) fail(`${path.basename(cmd)} could not start: ${r.error.message}`);
  return r;
}
const pgServerTool = (tool, args, options) => asPgUser(`${PG_BIN}/${tool}`, args, options);

function asPgUserAsync(cmd, args, options = {}) {
  const runuser = PG_OS_USER && ['/usr/sbin/runuser', '/sbin/runuser'].find((f) => fs.existsSync(f));
  if (PG_OS_USER && !runuser) fail(`running as root needs runuser to start Postgres as ${PG_OS_USER}`);
  const bin = PG_OS_USER ? runuser : cmd;
  const argv = PG_OS_USER ? ['-u', PG_OS_USER, '--', cmd, ...args] : args;
  return new Promise((resolve) => {
    const child = spawn(bin, argv, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (d) => (stdout += d));
    child.stderr?.on('data', (d) => (stderr += d));
    child.on('error', (err) => fail(`${path.basename(cmd)} could not start: ${err.message}`));
    child.on('close', (status) => resolve({ status: status ?? 1, stdout, stderr }));
  });
}
const pgServerToolAsync = (tool, args, options) => asPgUserAsync(`${PG_BIN}/${tool}`, args, options);

function psqlAsync(secrets, sql, { db = 'postgres', user = DB_ADMIN, password = secrets.pgAdmin, tuples = false } = {}) {
  const args = ['-X', '-v', 'ON_ERROR_STOP=1', ...(tuples ? ['-At'] : [])];
  return new Promise((resolve, reject) => {
    const child = spawn(`${PG_BIN}/psql`, args, { env: pgEnv(secrets, db, user, password), stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', reject);
    child.on('close', (status) => {
      if (status !== 0) reject(new Error(`psql failed: ${(stderr || stdout).trim().slice(0, 600)}`));
      else resolve(stdout);
    });
    child.stdin.end(sql);
  });
}

function preparePgPaths(extra = []) {
  if (!PG_OS_USER) return;
  const ids = (flag) => Number(spawnSync('id', [flag, PG_OS_USER], { encoding: 'utf8' }).stdout.trim());
  const uid = ids('-u');
  const gid = ids('-g');
  if (!Number.isInteger(uid) || uid <= 0)
    fail(`running as root, but there is no OS user ${PG_OS_USER} to run Postgres as (set LOCAL_STACK_PG_USER)`);
  for (const d of [STATE, P.data, P.logs]) fs.chmodSync(d, 0o711);
  fs.mkdirSync(P.pgdata, { recursive: true, mode: 0o700 });
  const log = path.join(P.logs, 'postgres.log');
  if (!fs.existsSync(log)) fs.writeFileSync(log, '', { mode: 0o600 });
  for (const f of [P.pgdata, P.run, log, ...extra]) fs.chownSync(f, uid, gid);
  if (asPgUser('/usr/bin/test', ['-w', P.pgdata], {}).status !== 0)
    fail(
      `the OS user ${PG_OS_USER} cannot reach ${P.pgdata}; set LOCAL_STACK_STATE to a folder whose parents it can enter, for example /var/lib/intafaced/local-test-stack`,
    );
}

function pgCleanlyStopped() {
  const r = pgServerTool('pg_controldata', ['-D', P.pgdata], { encoding: 'utf8', env: { ...baseEnv(), LC_ALL: 'C' } });
  return r.status === 0 && /^Database cluster state:\s+shut down$/mu.test(r.stdout);
}

async function ensurePostgres(secrets) {
  if (!pgDurable() && fs.existsSync(path.join(P.pgdata, 'PG_VERSION')) && !pgRunning() && !pgCleanlyStopped()) {
    say('  postgres: the data directory was not stopped cleanly; without crash durability it is made again');
    fs.rmSync(P.pgdata, { recursive: true, force: true });
    fs.rmSync(P.pgRolesStamp, { force: true });
  }
  if (!fs.existsSync(path.join(P.pgdata, 'PG_VERSION'))) {
    say('  postgres: first run, initialising a dedicated data directory');
    fs.rmSync(P.pgRolesStamp, { force: true });
    const pwfile = path.join(STATE, 'tmp', 'pg-admin.pw');
    writePrivate(pwfile, `${secrets.pgAdmin}\n`);
    if (PG_OS_USER) fs.chmodSync(path.join(STATE, 'tmp'), 0o711);
    preparePgPaths([pwfile]);
    const r = await pgServerToolAsync(
      'initdb',
      [
        '-D',
        P.pgdata,
        '-U',
        DB_ADMIN,
        `--pwfile=${pwfile}`,
        '--auth-local=scram-sha-256',
        '--auth-host=scram-sha-256',
        '--encoding=UTF8',
        '--locale=C',
        ...(pgDurable() ? [] : ['--no-sync']),
      ],
      { env: baseEnv() },
    );
    fs.rmSync(pwfile, { force: true });
    if (r.status !== 0) fail(`initdb failed: ${(r.stderr || r.stdout).slice(0, 500)}`);
  }
  if (!pgRunning()) {
    preparePgPaths();
    const startPg = (tuning) =>
      pgServerToolAsync(
        'pg_ctl',
        [
          '-D',
          P.pgdata,
          '-l',
          path.join(P.logs, 'postgres.log'),
          '-o',
          `-p ${PORTS.postgres} -h ${HOST} -k ${P.run} ${pgServerFlags()} ${tuning}`.replace(/\s+/g, ' ').trim(),
          '-w',
          'start',
        ],
        { env: baseEnv() },
      );
    const primaryTuning = pgTuningFlags();
    let r = await startPg(primaryTuning);
    if (r.status !== 0 && pgDurable() && !pgRunning()) {
      const fallbackTuning = pgTuningFlags({ LOCAL_STACK_PG_DURABLE: '1' }, { totalMemBytes: 0 });
      if (fallbackTuning !== primaryTuning) {
        say('  postgres: retrying durable start with fallback shared_buffers=32MB work_mem=4MB');
        r = await startPg(fallbackTuning);
      }
    }
    if (r.status !== 0) fail(`pg_ctl start failed (port ${PORTS.postgres} busy?): ${(r.stderr || r.stdout).slice(0, 500)}`);
  }
  markPostgres();
  const rolesHash = crypto
    .createHash('sha256')
    .update(`${DB_NAME}:${DB_ADMIN}:${SCHEMAS.join(',')}:trade_ideas:${secrets.pgService}`)
    .digest('hex');
  if (readText(P.pgRolesStamp) === rolesHash) return;
  const exists = (await psqlAsync(secrets, `SELECT 1 FROM pg_database WHERE datname = '${DB_NAME}'`, { tuples: true })).trim();
  if (!exists) await psqlAsync(secrets, `CREATE DATABASE ${DB_NAME}`);
  const roleSql = SCHEMAS.map(
    (s) => `
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'svc_${s}') THEN
    CREATE ROLE svc_${s} LOGIN PASSWORD '${secrets.pgService}';
  END IF;
END $$;
ALTER ROLE svc_${s} PASSWORD '${secrets.pgService}';
CREATE SCHEMA IF NOT EXISTS ${s} AUTHORIZATION svc_${s};
ALTER ROLE svc_${s} SET search_path TO ${s}, public;
GRANT USAGE ON SCHEMA public TO svc_${s};`,
  ).join('\n');
  // What an idea trades with: no schema of its own, and no right to raise a limit (svc-trade's migrations say what it may do).
  const ideasSql = `
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'svc_trade_ideas') THEN
    CREATE ROLE svc_trade_ideas LOGIN;
  END IF;
END $$;
ALTER ROLE svc_trade_ideas PASSWORD '${secrets.pgService}';
ALTER ROLE svc_trade_ideas SET search_path TO trade, public;`;
  await psqlAsync(secrets, `CREATE EXTENSION IF NOT EXISTS citext; CREATE EXTENSION IF NOT EXISTS pgcrypto;\n${roleSql}${ideasSql}`, {
    db: DB_NAME,
  });
  writePrivate(P.pgRolesStamp, `${rolesHash}\n`);
}

async function ensureNatsBinary() {
  if (process.env.LOCAL_STACK_NATS_BIN) {
    if (!fs.existsSync(P.nats) || sha256File(P.nats) !== sha256File(process.env.LOCAL_STACK_NATS_BIN)) {
      fs.copyFileSync(process.env.LOCAL_STACK_NATS_BIN, P.nats);
      fs.chmodSync(P.nats, 0o755);
    }
    writePrivate(
      P.natsVerified,
      JSON.stringify({ binarySHA256: sha256File(P.nats), copiedFrom: process.env.LOCAL_STACK_NATS_BIN }, null, 2),
    );
    return;
  }
  if (fs.existsSync(P.nats) && fs.existsSync(P.natsVerified)) {
    const rec = readJson(P.natsVerified);
    if ((await sha256Beside(P.nats)) !== rec.binarySHA256) fail(`NATS binary changed since it was verified: ${P.nats}`);
    return;
  }
  const src = path.join(NATS_PRIOR, 'bin', 'nats-server');
  const zip = path.join(NATS_PRIOR, 'downloads', NATS_ZIP);
  const sums = path.join(NATS_PRIOR, 'downloads', 'SHA256SUMS');
  const verified = path.join(NATS_PRIOR, 'NATS-VERIFIED.json');
  for (const f of [src, zip, sums, verified]) if (!fs.existsSync(f)) fail(`cannot verify NATS: missing ${f}`);
  const recordedArchive = readJson(verified).archiveSHA256;
  const archiveSha = sha256File(zip);
  const officialLine = fs
    .readFileSync(sums, 'utf8')
    .split('\n')
    .find((l) => l.trim().split(/\s+/).pop().replace(/^\*/, '') === NATS_ZIP);
  const officialSha = officialLine?.trim().split(/\s+/)[0];
  if (archiveSha !== recordedArchive || archiveSha !== officialSha) {
    fail(`NATS archive checksum mismatch (actual ${archiveSha}, recorded ${recordedArchive}, official ${officialSha})`);
  }
  const list = spawnSync('unzip', ['-Z1', zip], { encoding: 'utf8' }).stdout.split('\n');
  const member = list.find((n) => n.endsWith('/nats-server'));
  const extracted = spawnSync('unzip', ['-p', zip, member], { maxBuffer: 64 * 1024 * 1024 });
  const extractedSha = crypto.createHash('sha256').update(extracted.stdout).digest('hex');
  const srcSha = sha256File(src);
  if (extractedSha !== srcSha) fail(`NATS binary in ${src} does not match the verified archive`);
  fs.copyFileSync(src, P.nats);
  fs.chmodSync(P.nats, 0o755);
  writePrivate(
    P.natsVerified,
    JSON.stringify(
      {
        release: 'v2.10.24',
        archiveSHA256: archiveSha,
        matchedOfficialSHA256SUMS: true,
        binarySHA256: sha256File(P.nats),
        copiedFrom: src,
      },
      null,
      2,
    ),
  );
  say(`  nats: binary copied and verified (archive ${archiveSha.slice(0, 12)}…, binary ${srcSha.slice(0, 12)}…)`);
}

const BACKEND_PKGS = [
  'svc-edge',
  'svc-identity',
  'svc-trade',
  'svc-notify',
  'svc-support',
  'svc-ops',
  'svc-protocol',
  'svc-indexer',
  'svc-ws',
];

function gitHead() {
  const r = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: REPO, encoding: 'utf8' });
  return r.stdout.trim();
}

function pnpmRun(spawner, args, label, extraEnv, cmd = 'pnpm', cwd = REPO) {
  const logPath = path.join(P.logs, `${label}.log`);
  const fd = fs.openSync(logPath, 'w', 0o600);
  const result = spawner(cmd, args, { cwd, env: { ...baseEnv(), ...extraEnv }, stdio: ['ignore', fd, fd] });
  const failed = (status) => {
    const tail = fs.readFileSync(logPath, 'utf8').split('\n').slice(-25).join('\n');
    fail(`${label} failed (exit ${status}). Log: ${logPath}\n${tail}`);
  };
  return { fd, result, failed };
}

function runPnpm(args, label, extraEnv = {}) {
  const { fd, result: r, failed } = pnpmRun((c, a, o) => spawnSync(...buildCommand(c, a), o), args, label, extraEnv);
  fs.closeSync(fd);
  if (r.status !== 0) failed(r.status);
}

const livePnpm = new Set();
process.on('exit', () => {
  for (const child of livePnpm) child.kill('SIGTERM');
});

function runPnpmAsync(args, label, extraEnv = {}, cmd = 'pnpm', cwd = REPO) {
  const { fd, result: child, failed } = pnpmRun(spawn, args, label, extraEnv, cmd, cwd);
  livePnpm.add(child);
  return new Promise((resolve) => {
    let finished = false;
    const done = (status) => {
      if (finished) return;
      finished = true;
      livePnpm.delete(child);
      fs.closeSync(fd);
      if (status !== 0) failed(status);
      resolve();
    };
    child.on('error', () => done(-1));
    child.on('exit', (code, signal) => done(signal ? -1 : code));
  });
}

function runBuildAsync(cmd, args, label, extraEnv = {}, cwd = REPO) {
  const [bCmd, bArgs] = buildCommand(cmd, args);
  return runPnpmAsync(bArgs, label, extraEnv, bCmd, cwd);
}

async function inPool(items, limit, task) {
  const queue = [...items];
  const lane = async () => {
    while (queue.length) await task(queue.shift());
  };
  await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, lane));
}

const SOURCE_PATHS = ['services', 'packages', 'apps/customer', 'pnpm-lock.yaml'];
const BACKEND_SOURCE_PATHS = ['services', 'packages', 'pnpm-lock.yaml'];
const CUSTOMER_SOURCE_PATHS = ['apps/customer', 'packages', 'pnpm-lock.yaml'];
const RUST_SOURCE_PATHS = ['crates', 'Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml'];

function sourceUnchangedSince(oldHead, head, paths = SOURCE_PATHS, repo = REPO) {
  if (!oldHead) return false;
  if (oldHead === head) return true;
  const r = spawnSync('git', ['diff', '--quiet', oldHead, head, '--', ...paths], { cwd: repo });
  return r.status === 0;
}

const RUNTIME_STATE = ['services/*/.data/**', 'packages/venue-hyperliquid/recordings/**'];

const gitStatusCache = new Map();

function cachedGitStatus(repo = REPO) {
  if (gitStatusCache.has(repo)) return gitStatusCache.get(repo);
  const status = spawnSync('git', ['status', '--porcelain=v1', '-z', '--untracked-files=all'], {
    cwd: repo,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (status.status !== 0 || status.error) {
    gitStatusCache.set(repo, null);
    return null;
  }
  const entries = [];
  const raw = status.stdout.toString('utf8').split('\0');
  for (let i = 0; i < raw.length; i++) {
    const rec = raw[i];
    if (rec.length < 4) continue;
    const xy = rec.slice(0, 2);
    const file = rec.slice(3);
    entries.push({ xy, file });
    if (xy[0] === 'R' || xy[0] === 'C') i += 1;
  }
  gitStatusCache.set(repo, entries);
  return entries;
}

const pathMatchesAny = (file, paths) => paths.some((p) => file === p || file.startsWith(`${p}/`));

function changedRepoFilesSince(oldHead, head, paths, repo = REPO) {
  if (!oldHead) return null;
  const files = new Set();
  if (oldHead !== head) {
    const r = spawnSync('git', ['diff', '--name-only', oldHead, head, '--', ...paths], {
      cwd: repo,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (r.status !== 0 || r.error) return null;
    for (const line of r.stdout.split('\n')) if (line) files.add(line);
  }
  const dirty = cachedGitStatus(repo);
  if (dirty === null) return null;
  for (const e of dirty) if (pathMatchesAny(e.file, paths)) files.add(e.file);
  return [...files];
}

const worktreeEditsCache = new Map();

function worktreeEdits(paths, exclude = [], repo = REPO) {
  const dirty = cachedGitStatus(repo);
  let cacheKey = null;
  if (dirty !== null) {
    const matched = dirty.filter((e) => pathMatchesAny(e.file, paths));
    if (matched.length === 0) return '';
    if (exclude.length === 0) {
      cacheKey = `${repo}\0${matched.map((e) => `${e.xy}:${e.file}`).join('\0')}`;
      if (worktreeEditsCache.has(cacheKey)) return worktreeEditsCache.get(cacheKey);
    }
  }
  const spec = [...paths, ...[...exclude, ...RUNTIME_STATE].map((p) => `:(exclude,glob)${p}`)];
  const status = spawnSync('git', ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', ...spec], { cwd: repo });
  if (status.status !== 0 || status.error) return `unreadable:${Date.now()}`;
  if (status.stdout.length === 0) {
    if (cacheKey) worktreeEditsCache.set(cacheKey, '');
    return '';
  }
  const diff = spawnSync('git', ['diff', 'HEAD', '--binary', '--', ...spec], { cwd: repo, maxBuffer: 256 * 1024 * 1024 });
  if (diff.status !== 0 || diff.error) return `unreadable:${Date.now()}`;
  const hash = crypto
    .createHash('sha256')
    .update(status.stdout)
    .update(diff.stdout ?? '');
  for (const entry of status.stdout.toString('utf8').split('\0')) {
    if (entry.startsWith('?? ')) {
      try {
        hash.update(fs.readFileSync(path.join(repo, entry.slice(3))));
      } catch {
        hash.update(`unreadable:${entry}`);
      }
    }
  }
  const digest = hash.digest('hex');
  if (cacheKey) worktreeEditsCache.set(cacheKey, digest);
  return digest;
}

export function buildStillFresh({ stampRepo, stampHead, stampEdits }, { repo, head, edits }, unchanged = sourceUnchangedSince) {
  return stampRepo === repo && stampEdits === edits && unchanged(stampHead, head);
}

const newBuildId = () => `${new Date().toISOString()}-${crypto.randomBytes(4).toString('hex')}`;

function backendDecision({ rebuild = false, stamp, repo, head, edits, customerOk = true, missing = [] }, unchanged) {
  const fresh =
    !rebuild &&
    buildStillFresh({ stampRepo: stamp.repo, stampHead: stamp.head, stampEdits: stamp.edits }, { repo, head, edits }, unchanged);
  return fresh && customerOk ? (missing.length === 0 ? 'none' : 'missing') : 'full';
}

export function settingsMark(env) {
  const entries = Object.entries(env ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return crypto.createHash('sha256').update(JSON.stringify(entries)).digest('hex');
}

function onCurrentSettings(rec, settings) {
  return rec?.settings === settings;
}

const restartsOnSettings = (env = process.env) => env.LOCAL_STACK_RESTART_ON_SETTINGS === 'on';

export function restartReason(rec, build, settings) {
  if (!onCurrentBuild(rec, build)) return 'the new build';
  if (settings !== undefined && !onCurrentSettings(rec, settings)) return 'new settings';
  return null;
}

export function onCurrentBuild(rec, wanted) {
  return !wanted || rec?.build === wanted;
}

function currentBuild(part) {
  return fs.existsSync(P.buildStamp) ? readJson(P.buildStamp)[part] : undefined;
}

// Read after the build, when the files are the ones a part will run on.
let marks;
const markOf = (def) => (marks ??= buildMarks(REPO))[def.rust ? 'rust' : 'service'](def.name);
const scriptMark = (runsOn) => (marks ??= buildMarks(REPO)).script(runsOn);

async function stopForNewBuild(name, rec, build, port, settings) {
  if (!ownedAlive(rec)) return;
  const why = restartReason(rec, build, settings);
  if (!why) return;
  say(`  ${name}: restarting onto ${why}`);
  await stopProc(name, rec);
  for (let i = 0; i < 50 && (await portOpen(port)); i++) await sleep(200);
}

const distOf = (pkg) => path.join(REPO, 'services', pkg, 'dist', 'index.js');

const startsPractice = (kind) => venuePackages(kind).includes('packages/venue-practice');
/** Each server in one file (one-file.mjs). `LOCAL_STACK_ONE_FILE=off` starts them from their built files. */
const oneFiles = { on: process.env.LOCAL_STACK_ONE_FILE !== 'off', plan: undefined, made: Promise.resolve() };
function oneFilePlan() {
  if (!oneFiles.on) return { key: '', built: [] };
  return (oneFiles.plan ??= (() => {
    const dirs = activeBackendPkgs().map((pkg) => `services/${pkg}`);
    if (startsPractice(startedVenueKind(process.env.LOCAL_STACK_USER_VENUE))) dirs.push('packages/venue-practice');
    const built = dirs.map((dir) => path.join(REPO, dir, 'dist', 'index.js')).filter((file) => fs.existsSync(file));
    return { key: oneFileKey(REPO, [(marks ??= buildMarks(REPO)).built(dirs)]), built };
  })());
}
/** What a process starts from: the one file made of `built`, or `built` itself. */
const startsFrom = (built) => oneFileOf(REPO, oneFilePlan().key, built);
/**
 * Puts them together beside whatever else a start does; a server that starts waits for it. Where only some of a running stack starts
 * again after an edit, that would take longer than it saves, so there they start from their built files.
 */
function makeOneFilesReady() {
  const running = Object.values(readProcs()).filter((rec) => rec.from && ownedAlive(rec));
  if (!oneFiles.on || (running.length && !pgDurable())) return;
  const { key, built } = oneFilePlan();
  oneFiles.made = makeOneFiles({ repo: REPO, key, built, inUse: running.map((rec) => rec.from) }).catch((err) =>
    say(`  one file per server: not made, they start from their built files (${String(err?.message ?? err).split('\n')[0]})`),
  );
}

function adoptEnvCustomerDist() {
  const c = customerDistChoice();
  if (c.source !== 'env') return;
  const v = checkCustomerDist(c.raw);
  if (v.error) fail(`${CUSTOMER_DIST_ENV}: ${v.error}`);
  writePrivate(P.customerDistFile, JSON.stringify({ path: v.dir, setAt: new Date().toISOString(), from: 'env' }, null, 2));
}

function cmdCustomerDist(args) {
  if (args.length === 0) return say(`  ${describeCustomerDist()}`);
  const envSet = (process.env[CUSTOMER_DIST_ENV] ?? '') !== '';
  if (args[0] === '--clear') {
    fs.rmSync(P.customerDistFile, { force: true });
    say("  customer-dist: cleared; the Customer app is this checkout's own build again.");
    if (envSet) say(`  Note: ${CUSTOMER_DIST_ENV} is still set in your shell and wins until you unset it.`);
    return;
  }
  if (args.length !== 1) fail('usage: customer-dist <absolute folder> | customer-dist --clear', 2);
  const v = checkCustomerDist(args[0]);
  if (v.error) fail(`refusing: ${v.error}`);
  writePrivate(P.customerDistFile, JSON.stringify({ path: v.dir, setAt: new Date().toISOString(), from: 'command' }, null, 2));
  say(`  customer-dist: saved ${v.dir}`);
  say(
    '  restart, start and the build step will leave it alone. A running Customer server reads this per request, so no restart is needed.',
  );
  if (envSet) say(`  Note: ${CUSTOMER_DIST_ENV} is set in your shell and wins over the saved folder.`);
}

function ownCustomerDistOk(stamp, { indexExists }) {
  return indexExists && stamp.customerBuilt !== false;
}

function activeBackendPkgs() {
  return BACKEND_PKGS.filter((s) => !profileOff(s.replace(/^svc-/, '')));
}

function buildPlan(rebuild, act = activeCustomerDist()) {
  const head = gitHead();
  const stamp = fs.existsSync(P.buildStamp) ? readJson(P.buildStamp) : {};
  const override = act.source !== 'own';
  const customerOk = override
    ? !act.error
    : ownCustomerDistOk(stamp, { indexExists: fs.existsSync(path.join(P.customerDist, 'index.html')) });
  const edits = worktreeEdits(SOURCE_PATHS);
  const missing = activeBackendPkgs().filter((s) => !fs.existsSync(distOf(s)));
  const backend = backendDecision({ rebuild, stamp, repo: REPO, head, edits, customerOk, missing });
  return { head, edits, stamp, override, missing, backend, customer: backend === 'full' && !override };
}

/** A build that ends early leaves files of two versions behind, so what it builds counts as not built from its first step to its last. */
function forgetBuild(...heads) {
  if (!fs.existsSync(P.buildStamp)) return;
  const stamp = readJson(P.buildStamp);
  // The services run on the packages, and every app's build writes those too.
  if (!sourceUnchangedSince(stamp.head, gitHead(), ['packages', 'pnpm-lock.yaml'])) heads.push('head');
  writePrivate(P.buildStamp, JSON.stringify({ ...stamp, ...Object.fromEntries(heads.map((h) => [h, null])) }, null, 2));
}

const ADMIN_SOURCE_PATHS = ['apps/admin', 'packages', 'pnpm-lock.yaml'];

function ensureAdminBuilt(rebuild) {
  const head = gitHead();
  const stamp = fs.existsSync(P.buildStamp) ? readJson(P.buildStamp) : {};
  const edits = worktreeEdits(ADMIN_SOURCE_PATHS, ['apps/admin/next-env.d.ts']);
  const unchanged = (a, b) => sourceUnchangedSince(a, b, ADMIN_SOURCE_PATHS);
  const now = { repo: REPO, head, edits };
  if (
    !rebuild &&
    fs.existsSync(P.adminBuildId) &&
    buildStillFresh({ stampRepo: stamp.adminRepo, stampHead: stamp.adminHead, stampEdits: stamp.adminEdits }, now, unchanged)
  )
    return;
  say('  build: founder console (apps/admin)…');
  forgetBuild('adminHead');
  runPnpm(['--filter', '@intafaced/admin...', 'build'], 'build-admin');
  const after = fs.existsSync(P.buildStamp) ? readJson(P.buildStamp) : {};
  writePrivate(
    P.buildStamp,
    JSON.stringify({ ...after, adminHead: head, adminRepo: REPO, adminEdits: edits, adminBuild: newBuildId() }, null, 2),
  );
}

function swapBuild(next, dist) {
  if (!fs.existsSync(path.join(next, 'index.html'))) throw new Error(`no finished build in ${next}; ${dist} is unchanged`);
  const old = `${dist}-old`;
  fs.rmSync(old, { recursive: true, force: true });
  // A page that is still open asks for its rooms by their old names. The beta keeps the files of a week; a stack of one's own only the latest few.
  const home = path.join(STATE, 'older-files', path.basename(path.dirname(dist)));
  keepOlderFiles(home, dist, next, pgDurable() ? {} : { bytes: 30 * 1024 * 1024 });
  if (fs.existsSync(dist)) fs.renameSync(dist, old);
  fs.renameSync(next, dist);
  fs.rmSync(old, { recursive: true, force: true });
}

/** The page GitHub built beside this version's walks, taken only when it is this very version on this stack's own settings. */
function testedFront(app) {
  const from = process.env.LOCAL_STACK_FRONTS_PREBUILT;
  if (!from || !fs.existsSync(path.join(from, 'build-stamp.json')) || !fs.existsSync(path.join(from, app, 'index.html'))) return null;
  const stamp = readJson(path.join(from, 'build-stamp.json'));
  return stamp.head === gitHead() && ownCustomerDistOk(stamp, { indexExists: true }) ? path.join(from, app) : null;
}

function viteBinFor(app) {
  const candidate = path.join(REPO, 'apps', app, 'node_modules', 'vite', 'bin', 'vite.js');
  return fs.existsSync(candidate) ? candidate : null;
}

function appHasWorkspaceDeps(app) {
  const pkgPath = path.join(REPO, 'apps', app, 'package.json');
  if (!fs.existsSync(pkgPath)) return true;
  try {
    const pkg = readJson(pkgPath);
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    return Object.values(deps).some((v) => typeof v === 'string' && v.startsWith('workspace:'));
  } catch {
    return true;
  }
}

async function buildBeside(app, dist, env = {}, { packagesReady = false } = {}) {
  const next = `${dist}-next`;
  const tested = testedFront(app);
  if (tested) {
    say(`  build: ${app}: the files GitHub built for this version`);
    fs.rmSync(next, { recursive: true, force: true });
    fs.cpSync(tested, next, { recursive: true });
    return swapBuild(next, dist);
  }
  if (!packagesReady && process.env.LOCAL_STACK_BACKEND_PREBUILT !== '1' && appHasWorkspaceDeps(app)) {
    const ok = await fastEmitProjects(REPO, listWorkspacePackageDirs(REPO));
    if (!ok) runPnpm(['--filter', `@intafaced/${app}^...`, 'build'], `build-${app}-packages`, env);
  }
  const viteBin = process.env.LOCAL_STACK_BUILD_TSC === '1' ? null : viteBinFor(app);
  if (viteBin) {
    await runBuildAsync(
      process.execPath,
      [viteBin, 'build', `--outDir=${next}`, '--emptyOutDir'],
      `build-${app}`,
      { VITE_CONFIG_NATIVE_IGNORE_WARNING: 'true', ...env },
      path.join(REPO, 'apps', app),
    );
  } else {
    runPnpm(['--filter', `@intafaced/${app}`, 'run', 'build', `--outDir=${next}`, '--emptyOutDir'], `build-${app}`, env);
  }
  if (app === 'customer' && pgDurable() && process.env.GITHUB_ACTIONS === 'true') {
    const packed = await packScripts(path.join(next, 'assets')).catch(() => 0);
    say(`  build: ${packed} customer scripts compressed for the beta`);
  }
  swapBuild(next, dist);
}

const INVITATION_SOURCE_PATHS = ['apps/invitation', 'pnpm-lock.yaml'];

function invitationBuildState(rebuild, head = gitHead(), stamp = fs.existsSync(P.buildStamp) ? readJson(P.buildStamp) : {}) {
  const built = fs.existsSync(path.join(P.invitationDist, 'index.html'));
  const edits = worktreeEdits(INVITATION_SOURCE_PATHS);
  const unchanged = (a, b) => sourceUnchangedSince(a, b, INVITATION_SOURCE_PATHS);
  const stamped = { stampRepo: stamp.invitationRepo, stampHead: stamp.invitationHead, stampEdits: stamp.invitationEdits };
  const fresh = !rebuild && built && buildStillFresh(stamped, { repo: REPO, head, edits }, unchanged);
  return { head, edits, fresh };
}

async function ensureInvitationBuilt(rebuild, { forget = true } = {}) {
  const { head, edits, fresh } = invitationBuildState(rebuild);
  if (fresh) return;
  say('  build: invitation site (apps/invitation)…');
  if (forget) forgetBuild();
  await buildBeside('invitation', P.invitationDist, {}, { packagesReady: !appHasWorkspaceDeps('invitation') });
  const now = fs.existsSync(P.buildStamp) ? readJson(P.buildStamp) : {};
  writePrivate(P.buildStamp, JSON.stringify({ ...now, invitationHead: head, invitationRepo: REPO, invitationEdits: edits }, null, 2));
}

function rustServices() {
  return serviceDefs(PLAN_SECRETS)
    .filter((d) => d.rust)
    .map((d) => d.name);
}
const rustCrate = (name, repo = REPO) => path.join(repo, 'crates', `svc-${name}`);
export const rustBin = (name) => path.join(rustCrate(name), 'dist', `svc-${name}`);
const rustBinInputsFile = (name) => path.join(rustCrate(name), 'dist', 'stack-bin-inputs.sha256');

function crateAndPathDeps(dir, seen = new Set()) {
  const resolved = path.resolve(dir);
  if (seen.has(resolved) || !fs.existsSync(path.join(resolved, 'Cargo.toml'))) return [...seen];
  seen.add(resolved);
  const manifest = fs.readFileSync(path.join(resolved, 'Cargo.toml'), 'utf8');
  for (const m of manifest.matchAll(/path\s*=\s*"([^"]+)"/g)) crateAndPathDeps(path.join(resolved, m[1]), seen);
  return [...seen];
}

function rustBinInputs(name, repo = REPO) {
  const walk = (dir) =>
    fs.existsSync(dir)
      ? fs
          .readdirSync(dir, { withFileTypes: true })
          .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]))
      : [];
  const files = [
    path.join(repo, 'Cargo.toml'),
    path.join(repo, 'Cargo.lock'),
    path.join(repo, 'rust-toolchain.toml'),
    ...crateAndPathDeps(rustCrate(name, repo)).flatMap((crate) => [
      path.join(crate, 'Cargo.toml'),
      ...walk(path.join(crate, 'src')),
      ...walk(path.join(crate, 'migrations')),
    ]),
  ]
    .filter((f) => fs.existsSync(f))
    .sort();
  const hash = crypto.createHash('sha256');
  for (const f of files) hash.update(path.relative(repo, f)).update('\0').update(fs.readFileSync(f)).update('\0');
  return hash.digest('hex');
}

function cargoBin(names) {
  const found = spawnSync('sh', ['-c', 'command -v cargo'], { encoding: 'utf8' }).stdout.trim();
  if (found) return found;
  const own = path.join(os.homedir(), '.cargo', 'bin', 'cargo');
  if (fs.existsSync(own)) return own;
  return fail(
    `${names.map((n) => `svc-${n}`).join(' and ')} ${names.length === 1 ? 'is' : 'are'} Rust and cargo is not installed: install rustup (https://rustup.rs), then start again`,
  );
}

function ensureRustBinaries(rebuild) {
  const activeRust = rustServices().filter((name) => !profileOff(name));
  const head = gitHead();
  const stamp = fs.existsSync(P.buildStamp) ? readJson(P.buildStamp) : {};
  const rustEdits = worktreeEdits(RUST_SOURCE_PATHS);
  const stampedServices = Array.isArray(stamp.rustServices) ? new Set(stamp.rustServices) : null;
  if (
    !rebuild &&
    stamp.repo === REPO &&
    stamp.rustHead &&
    stampedServices &&
    activeRust.every((n) => stampedServices.has(n) && fs.existsSync(rustBin(n)) && fs.existsSync(rustBinInputsFile(n))) &&
    stamp.rustEdits === rustEdits &&
    sourceUnchangedSince(stamp.rustHead, head, RUST_SOURCE_PATHS)
  ) {
    return { rustHead: head, rustEdits, rustServices: activeRust, rustChanged: stamp.rustHead !== head };
  }
  const stale = activeRust
    .map((name) => ({ name, want: rustBinInputs(name) }))
    .filter(({ name, want }) => {
      const file = rustBinInputsFile(name);
      const have = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '';
      return rebuild || !fs.existsSync(rustBin(name)) || have !== want;
    });
  if (stale.length === 0) return { rustHead: head, rustEdits, rustServices: activeRust, rustChanged: true };
  const names = stale.map((s) => s.name);
  say(`  build: ${names.map((n) => `svc-${n}`).join(', ')} (Rust)…`);
  const cargo = cargoBin(names);
  const target = path.join(STATE, 'cargo-target');
  const logPath = path.join(P.logs, 'build-rust.log');
  const fd = fs.openSync(logPath, 'w', 0o600);
  const r = spawnSync(...buildCommand(cargo, ['build', '--release', '--locked', ...names.flatMap((n) => ['-p', `svc-${n}`])]), {
    cwd: REPO,
    env: { ...baseEnv(), PATH: `${path.dirname(cargo)}:${process.env.PATH ?? ''}:${PNPM_PATH}`, CARGO_TARGET_DIR: target },
    stdio: ['ignore', fd, fd],
  });
  fs.closeSync(fd);
  for (const { name, want } of stale) {
    const built = path.join(target, 'release', `svc-${name}`);
    if (r.status !== 0 || !fs.existsSync(built)) {
      const tail = fs.readFileSync(logPath, 'utf8').split('\n').slice(-25).join('\n');
      fail(`svc-${name} did not build (see ${logPath})\n${tail}`);
    }
    fs.mkdirSync(path.dirname(rustBin(name)), { recursive: true });
    const next = `${rustBin(name)}.${process.pid}.next`;
    fs.copyFileSync(built, next);
    fs.chmodSync(next, 0o755);
    fs.renameSync(next, rustBin(name));
    fs.writeFileSync(rustBinInputsFile(name), `${want}\n`);
  }
  return { rustHead: head, rustEdits, rustServices: activeRust, rustChanged: true };
}

async function ensureBuilt(rebuild, { admin = true, parallelInvitation = false } = {}) {
  const act = activeCustomerDist();
  if (act.error) fail(`customer folder override is unusable: ${act.error}\n  Fix it, or run: pnpm local:stack customer-dist --clear`);
  const rustState = ensureRustBinaries(rebuild);
  const { head, edits, stamp, override, missing, backend } = buildPlan(rebuild, act);
  if (override) say(`  build: customer app is ${act.dir} (override); not building it`);
  const customerOk = override
    ? !act.error
    : ownCustomerDistOk(stamp, { indexExists: fs.existsSync(path.join(P.customerDist, 'index.html')) });
  const backendEdits = worktreeEdits(BACKEND_SOURCE_PATHS);
  const customerEdits = worktreeEdits(CUSTOMER_SOURCE_PATHS);
  const backendHead = stamp.backendHead ?? stamp.head;
  const customerHead = stamp.customerHead ?? stamp.head;
  const backendStampEdits = stamp.backendEdits ?? stamp.edits;
  const customerStampEdits = stamp.customerEdits ?? stamp.edits;
  const backendFresh =
    !rebuild &&
    missing.length === 0 &&
    stamp.repo === REPO &&
    backendStampEdits === backendEdits &&
    sourceUnchangedSince(backendHead, head, BACKEND_SOURCE_PATHS);
  const customerFresh =
    override ||
    (!rebuild &&
      customerOk &&
      stamp.repo === REPO &&
      customerStampEdits === customerEdits &&
      sourceUnchangedSince(customerHead, head, CUSTOMER_SOURCE_PATHS));
  const invState = parallelInvitation ? invitationBuildState(rebuild, head, stamp) : { fresh: true };

  if (backendFresh && customerFresh && invState.fresh) {
    say('  build: up to date (use --rebuild to force)');
    if (stamp.head !== head || rustState.rustChanged) {
      writePrivate(
        P.buildStamp,
        JSON.stringify(
          { ...stamp, head, rustHead: rustState.rustHead, rustEdits: rustState.rustEdits, rustServices: rustState.rustServices },
          null,
          2,
        ),
      );
    }
    if (admin) ensureAdminBuilt(rebuild);
    return { backendFresh: true, customerFresh: true, invitationFresh: true };
  }

  if (!backendFresh || !customerFresh) forgetBuild('head');
  let packagesReady = backendFresh;
  const backendPkgs = activeBackendPkgs();
  if (!backendFresh) {
    if (process.env.LOCAL_STACK_BACKEND_PREBUILT === '1' && missing.length === 0) {
      say(`  build: ${backendPkgs.length} backend service(s) already prebuilt`);
      packagesReady = true;
    } else if (backendPkgs.length) {
      const changed =
        !rebuild && missing.length === 0 && stamp.repo === REPO ? changedRepoFilesSince(backendHead, head, BACKEND_SOURCE_PATHS) : null;
      const activeSet = new Set(backendPkgs);
      if (changed !== null && !changed.includes('pnpm-lock.yaml')) {
        const changedDirs = new Set();
        for (const file of changed) {
          const m = file.match(/^(packages\/[^/]+|services\/(svc-[^/]+))\//);
          if (!m) continue;
          if (m[2] && !activeSet.has(m[2])) continue;
          if (fs.existsSync(path.join(REPO, m[1], 'src'))) changedDirs.add(m[1]);
        }
        const targets = [...changedDirs];
        if (targets.length === 0) {
          packagesReady = true;
        } else {
          say(`  build: ${targets.length} changed backend package(s)…`);
          const fastOk = await fastEmitProjects(REPO, targets, { changedFiles: changed });
          if (fastOk) {
            packagesReady = true;
          } else {
            runPnpm([...backendPkgs.flatMap((s) => ['--filter', `@intafaced/${s}...`]), 'build'], 'build-backend');
          }
        }
      } else {
        const list = backend === 'missing' ? missing : backendPkgs;
        const label = backend === 'missing' ? 'build-backend-missing' : 'build-backend';
        say(
          backend === 'missing'
            ? `  build: ${missing.length} service(s) not built yet (${missing.map((m) => m.replace('svc-', '')).join(', ')})…`
            : `  build: ${backendPkgs.length} backend service(s) and packages…`,
        );
        const fastOk = await fastEmitProjects(REPO, [...listWorkspacePackageDirs(REPO), ...list.map((s) => `services/${s}`)]);
        if (fastOk) {
          packagesReady = true;
        } else {
          runPnpm([...list.flatMap((s) => ['--filter', `@intafaced/${s}...`]), 'build'], label);
        }
      }
    }
  }
  if (packagesReady) packagesReady = fs.existsSync(path.join(REPO, 'packages', 'ui', 'dist', 'index.js'));

  const frontTasks = [];
  if (!customerFresh && !override) {
    frontTasks.push(
      (async () => {
        say('  build: customer app…');
        await buildBeside('customer', P.customerDist, pgDurable() ? {} : { LOCAL_STACK_FAST_FRONT: '1' }, { packagesReady });
      })(),
    );
  }
  if (parallelInvitation && !invState.fresh) {
    frontTasks.push(ensureInvitationBuilt(rebuild, { forget: false }));
  }
  if (frontTasks.length) await Promise.all(frontTasks);

  marks = undefined;
  oneFiles.plan = undefined;
  cachedHostMark = undefined;
  const after = fs.existsSync(P.buildStamp) ? readJson(P.buildStamp) : stamp;
  writePrivate(
    P.buildStamp,
    JSON.stringify(
      {
        ...after,
        head,
        repo: REPO,
        edits,
        backendHead: head,
        backendEdits,
        rustHead: rustState.rustHead,
        rustEdits: rustState.rustEdits,
        rustServices: rustState.rustServices,
        customerHead: override ? after.customerHead : head,
        customerEdits: override ? after.customerEdits : customerEdits,
        builtAt: new Date().toISOString(),
        customerBuilt: !override,
      },
      null,
      2,
    ),
  );
  if (admin) ensureAdminBuilt(rebuild);
  return { backendFresh, customerFresh, invitationFresh: invState.fresh };
}

let dbModulesCache = null;
async function loadDbModules() {
  if (dbModulesCache !== null) return dbModulesCache;
  const dbEntry = path.join(REPO, 'packages', 'db', 'dist', 'index.js');
  const dbPkg = path.join(REPO, 'packages', 'db', 'package.json');
  if (!fs.existsSync(dbEntry) || !fs.existsSync(dbPkg)) return null;
  try {
    const [{ applyMigrations }, postgresMod] = await Promise.all([
      import(pathToFileURL(dbEntry).href),
      import(pathToFileURL(createRequire(dbPkg).resolve('postgres')).href),
    ]);
    dbModulesCache = { applyMigrations, postgres: postgresMod.default ?? postgresMod };
    return dbModulesCache;
  } catch {
    return null;
  }
}

async function findSchemasBehindFast(secrets, schemas, postgresMod) {
  if (schemas.length === 0) return [];
  const sql = postgresMod(`postgres://${DB_ADMIN}:${secrets.pgAdmin}@${HOST}:${PORTS.postgres}/${DB_NAME}`, {
    max: 1,
    onnotice: () => undefined,
  });
  try {
    const rustSet = new Set(rustServices());
    const entries = schemas.map((s) => ({
      schema: s,
      table: s === 'ops' ? 'ops.crm_migrations' : `${s}.__migrations`,
      files: sqlFiles(
        path.join(rustSet.has(s) ? rustCrate(s) : path.join(REPO, 'services', `svc-${s}`), rustSet.has(s) ? 'migrations' : 'drizzle'),
      ),
    }));
    const tables = entries.map((e) => e.table);
    const existing = new Set(
      (await sql`SELECT t, to_regclass(t) IS NOT NULL AS ok FROM unnest(${tables}::text[]) AS t`)
        .filter((r) => r.ok)
        .map((r) => String(r.t)),
    );
    const unionParts = entries
      .filter((e) => existing.has(e.table))
      .map((e) => `SELECT '${e.schema}'::text AS s, name::text AS name FROM ${e.table}`);
    const recordedBySchema = new Map(schemas.map((s) => [s, []]));
    if (unionParts.length > 0) {
      for (const row of await sql.unsafe(unionParts.join(' UNION ALL '))) {
        recordedBySchema.get(String(row.s))?.push(String(row.name));
      }
    }
    const fileMap = new Map(entries.map((e) => [e.schema, e.files]));
    return schemasBehind(schemas, {
      filesOf: (s) => fileMap.get(s) ?? [],
      recorded: (s) => recordedBySchema.get(s) ?? [],
    });
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function migrateTsSchemaInProcess(secrets, schema, { applyMigrations, postgres }) {
  const sql = postgres(dbUrl(`svc_${schema}`, secrets), { max: 1, onnotice: () => undefined });
  try {
    const dir = path.join(REPO, 'services', `svc-${schema}`, 'drizzle');
    if (schema === 'ops') {
      await applyMigrations(sql, {
        schema: 'ops',
        dir,
        table: 'ops.crm_migrations',
        recordedAs: (file) => file.replace(/\.sql$/, ''),
        log: () => undefined,
      });
    } else {
      await applyMigrations(sql, { schema, dir, log: () => undefined });
    }
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function migrate(secrets, schemas = SCHEMAS) {
  if (schemas.length === 0) {
    say('  migrations: none needed applied (idempotent)');
    return;
  }
  const dbMods = await loadDbModules();
  if (dbMods) {
    const behind = await findSchemasBehindFast(secrets, schemas, dbMods.postgres);
    if (behind.length === 0) {
      say(`  migrations: ${schemas.join(', ')} already up to date`);
      return;
    }
    const rustSet = new Set(rustServices());
    await inPool(behind, os.availableParallelism(), (s) =>
      rustSet.has(s)
        ? runPnpmAsync(['migrate'], `migrate-${s}`, { DATABASE_URL: dbUrl(`svc_${s}`, secrets) }, rustBin(s))
        : migrateTsSchemaInProcess(secrets, s, dbMods),
    );
    say(`  migrations: ${behind.join(', ')} applied (idempotent)`);
    return;
  }
  await inPool(schemas, os.availableParallelism(), (s) =>
    rustServices().includes(s)
      ? runPnpmAsync(['migrate'], `migrate-${s}`, { DATABASE_URL: dbUrl(`svc_${s}`, secrets) }, rustBin(s))
      : runPnpmAsync(['--filter', `@intafaced/svc-${s}`, 'db:migrate'], `migrate-${s}`, {
          DATABASE_URL: dbUrl(`svc_${s}`, secrets),
        }),
  );
  say(`  migrations: ${schemas.length ? schemas.join(', ') : 'none needed'} applied (idempotent)`);
}

export const PLAN_SECRETS = {
  ...Object.fromEntries(SECRET_NAMES.map((n) => [n, 'x'.repeat(64)])),
  edgePrincipalPrivateKey: mintLocalTestSecret('edgePrincipalPrivateKey'),
  s2sKeys: Object.fromEntries(S2S_SERVICES.map((svc) => [svc, { kid: `${svc}.local`, x: 'x'.repeat(43), key: 'x' }])),
};

function validS2sMode() {
  const raw = process.env.LOCAL_STACK_S2S;
  const mode = raw === undefined || raw === '' ? 'off' : raw;
  if (mode !== 'off' && mode !== 'dual')
    fail(`LOCAL_STACK_S2S must be off or dual, not "${raw}" (keypair would refuse the seed-own-record script)`, 2);
  return mode;
}

function checkedS2sMode() {
  const mode = validS2sMode();
  const procs = readProcs();
  const running = serviceNames().filter((n) => ownedAlive(procs[n]));
  const was = fs.existsSync(P.s2sMode) ? fs.readFileSync(P.s2sMode, 'utf8').trim() : 'off';
  if (running.length && was !== mode)
    fail(
      `this stack's services run with LOCAL_STACK_S2S=${was} (${running.join(', ')}); set the same value, or stop the stack first (pnpm local:stack:stop)`,
      2,
    );
  return mode;
}
const UNUSED = `http://${HOST}:1`;

// Session-level advisory locks (`svc-bank` locks.rs, `svc-ledger` reconcile) require >= 2 pool slots.
const TWO_CONN_SERVICES = new Set(['svc-bank', 'svc-ledger']);

function commonEnv(secrets, name, port) {
  return {
    ...baseEnv(),
    NODE_ENV: 'development',
    APP_ENV: 'dev',
    HTTP_HOST: HOST,
    HTTP_PORT: String(port),
    SERVICE_NAME: name,
    LOG_LEVEL: 'info',
    OTEL_ENABLED: 'false',
    DATABASE_SSL: 'false',
    // A personal freeze and a balance read have room beside a bank transaction on the durable stack.
    DATABASE_POOL_MAX: pgDurable() && name === 'svc-bank' ? '4' : pgDurable() || TWO_CONN_SERVICES.has(name) ? '2' : '1',
    NATS_URL: `nats://${HOST}:${PORTS.nats}`,
    NATS_STREAM_PREFIX: STREAM_PREFIX,
    ...edgeTrust(secrets.edgePrincipalPrivateKey),
    INTERNAL_SERVICE_SECRET: secrets.internal,
    ...s2sEnv(secrets, name),
    INTERNAL_SERVICE_BODY_BIND: 'accept-both',
    JWT_ACCESS_SECRET: secrets.jwt,
    ...screeningEnv(),
    // LOCAL TEST ONLY, option B approved by the owner on 2026-10-13: the stack may stand in for the compliance
    // officer who accepts a sanctions list. The list stays the labelled test fixture kept outside this repo
    // (STATE/screening.local.json); turning the fail-closed refusal off lets that fixture be read as "a list
    // exists" so Bank, Pay and Trade answer test accounts. packages/config/src/jurisdiction.ts
    // (screeningFailClosedFromEnv). This is not a counsel-approved list and nothing here makes it one.
    // The production-side guard against this value lives with the shared config check, not here.
    INTAFACED_SCREENING_FAIL_CLOSED: 'off',
  };
}

const EDGE_UPSTREAMS = {
  IDENTITY_URL: 'identity',
  TRADE_URL: 'trade',
  BANK_URL: 'bank',
  LEDGER_URL: 'ledger',
  NOTIFY_URL: 'notify',
  SUPPORT_URL: 'support',
  OPS_URL: 'ops',
  PROTOCOL_URL: 'protocol',
  INDEXER_URL: 'indexer',
};

const SERVICES = [ledger, identity, trade, bank, support, ops, notify, protocol, indexer, ws, edge];

function startDependencies(defs, def) {
  return def.name === 'edge' ? defs.filter((d) => d.name !== 'edge') : [];
}

function absentWhy(name, chain) {
  if (name === 'indexer' && !chain)
    return 'no TEST chain to follow (no anvil binary, or the chain is not running); the explorer reads answer as a service that did not answer';
  return null;
}

async function startServices(all, { chain = testChain(), start = startNodeService } = {}) {
  const defs = all.filter((d) => {
    const why = absentWhy(d.name, chain);
    if (why) say(`  ${d.name}: not started, ${why}`);
    return !why;
  });
  const envs = new Map(defs.map((d) => [d, d.env()]));
  const envOf = (d) => envs.get(d);
  const started = new Map();
  for (const def of defs) {
    const waits = startDependencies(defs, def, envOf).map((d) => started.get(d));
    started.set(
      def,
      Promise.all(waits).then(() => start(def)),
    );
  }
  await Promise.all(started.values());
}

// The issuer is another TEST adapter. Its address and files come only from this stack.
const ISSUER = 'test-card-issuer';
const TRANSFERS = 'test-transfer-bank';
const transferUrl = urlOf(TRANSFERS);
/** The dollars in everybody's practice wallet, as the rooms in beta-rooms-list.mjs have them. */
const PRACTICE_DOLLAR = '0x000000000000000000000000000000000000d011';
const transferSettings = () => ({
  RAIL_BANK: 'stand-in',
  RAIL_BANK_URL: transferUrl,
  RAIL_BANK_SECRET_FILE: path.join(P.data, TRANSFERS + '.signing'),
});
const issuerFile = path.join(P.data, ISSUER + '.signing');
const issuerUrl = urlOf(ISSUER);
const issuerHere = (origin, env = process.env) => !profileOff('bank', env) && (origin === null || testSite(origin));
const issuerSettings = () => ({
  RAIL_ISSUER: 'stand-in',
  RAIL_MAKER: 'stand-in',
  RAIL_ISSUER_URL: issuerUrl,
  RAIL_ISSUER_SECRET_FILE: issuerFile,
});

export function testCardBank(bank, origin) {
  if (!issuerHere(origin)) return {};
  if (
    bank.APP_ENV !== 'dev' ||
    bank.NODE_ENV !== 'development' ||
    bank.BANK_TEST_PARTNER !== 'test' ||
    bank.BANK_CARD_ISSUER !== 'card-sim' ||
    (origin && bank.BANK_TEST_PARTNER_WRITES !== 'tools') ||
    bank.HTTP_HOST !== '127.0.0.1' ||
    bank.HTTP_PORT !== String(PORTS.bank) ||
    Object.keys(issuerSettings()).some((k) => bank[k] !== undefined)
  )
    throw new Error('The card company requires this stack’s TEST bank.');
  return issuerSettings();
}

// Check the database before including this adapter in a start or switch.
// A broken file stays intact. The bank is started with this feature closed.
function checkAdapterDatabase(file) {
  if (!fs.existsSync(file)) return;
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    if (db.prepare('PRAGMA quick_check(1)').get()?.quick_check !== 'ok') throw new Error('Unreadable TEST database.');
  } finally {
    db.close();
  }
}

// Check the entire path, including the private directory and SQLite side files.
// Planning the stack never creates or opens a key.
export function prepareCardFiles(state, create = true) {
  prepareAdapterFiles(state, ISSUER, create);
}
function prepareAdapterFiles(state, name, create) {
  const data = path.join(state, 'data');
  for (const dir of [state, data]) {
    const st = fs.lstatSync(dir);
    if (!st.isDirectory() || fs.realpathSync(dir) !== dir || st.uid !== process.getuid() || st.mode & 0o022)
      throw new Error('Use the stack’s own TEST state.');
  }
  const books = ['.sqlite', '-straight.sqlite'];
  for (const suffix of ['.signing', ...books.flatMap((book) => ['', '-wal', '-shm', '-journal'].map((side) => book + side))]) {
    const file = path.join(data, name + suffix);
    const st = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!st) {
      if (suffix === '.signing') {
        if (!create || fs.existsSync(path.join(data, name + '.sqlite'))) throw new Error('No signing file for the TEST adapter.');
        fs.writeFileSync(file, crypto.randomBytes(32), { flag: 'wx', mode: 0o600 });
      }
      continue;
    }
    if (!st.isFile() || st.nlink !== 1 || st.uid !== process.getuid() || st.mode & 0o077 || (suffix === '.signing' && st.size !== 32))
      throw new Error('The TEST adapter files must belong to this stack.');
  }
  for (const book of books) checkAdapterDatabase(path.join(data, name + book));
}

// A broken adapter is temporary. Removing it permanently is a separate bank action.
export function cardBankEnv(bank, origin, state) {
  const env = { ...bank };
  for (const key of Object.keys(issuerSettings())) delete env[key];
  try {
    const settings = testCardBank(bank, origin);
    if (state && settings.RAIL_ISSUER) prepareCardFiles(state);
    return { ...env, ...settings };
  } catch {
    return { ...env, RAIL_ISSUER_STATUS: 'unavailable' };
  }
}

export function transferBankEnv(bank, origin, state) {
  const env = { ...bank };
  const settings = transferSettings();
  for (const key of Object.keys(settings)) delete env[key];
  if (!issuerHere(origin)) return env;
  const blocked = { ...env, RAIL_BANK_STATUS: 'unavailable' };
  if (
    bank.APP_ENV !== 'dev' ||
    bank.NODE_ENV !== 'development' ||
    bank.BANK_TEST_PARTNER !== 'test' ||
    bank.HTTP_HOST !== '127.0.0.1' ||
    bank.HTTP_PORT !== String(PORTS.bank) ||
    bank.LOCAL_STACK_PUBLIC_ORIGIN ||
    (origin ? bank.BANK_TEST_PARTNER_WRITES !== 'tools' : !!bank.BANK_TEST_PARTNER_WRITES) ||
    Object.keys(settings).some((key) => bank[key] !== undefined) ||
    bank.RAIL_BANK_STATUS !== undefined
  )
    return blocked;
  try {
    if (state) prepareAdapterFiles(state, TRANSFERS, true);
    return { ...env, ...settings };
  } catch {
    return blocked;
  }
}

export async function syncTransfers(
  bank,
  { start = () => startAdapter(transferPart()), stop = stopProc, rec = readProcs()[TRANSFERS] } = {},
) {
  if (bank?.RAIL_BANK_URL === transferUrl) return start();
  if (rec) await stop(TRANSFERS, rec);
  return false;
}

function transferPart() {
  // Beside it stands one that takes a guest's dollars straight from their wallet: practice dollars, on the TEST chain of this computer and no other.
  const straight = !profileOff('protocol') &&
    anvilBin(process.env) && {
      PARTNER_NODE: `http://${HOST}:${CHAIN_PORTS.anvil}/`,
      PARTNER_TOKEN: PRACTICE_DOLLAR,
      PARTNER_FILE: path.join(P.data, TRANSFERS + '-straight.sqlite'),
    };
  const settings = { ...transferSettings(), TEST_BANK_FILE: path.join(P.data, TRANSFERS + '.sqlite'), ...straight };
  return paymentPart(TRANSFERS, settings, transferUrl, [
    'bank',
    'bank-book',
    'connect/code',
    'connect/core',
    'connect/formats/from-guest',
    'connect/line',
    'connect/stand-ins/from-guest',
    'connect/stand-ins/practice-chain',
    'connect/tills',
    'incoming',
    'refunds',
    'rehearsal',
    'rupiah',
    'shops',
    'straight',
    'tills',
  ]);
}

export async function syncIssuer(bank, { start = () => startAdapter(issuerPart()), stop = stopProc, rec = readProcs()[ISSUER] } = {}) {
  if (bank?.RAIL_ISSUER_URL === issuerUrl) return start();
  if (rec) await stop(ISSUER, rec);
  return false;
}

function issuerPart() {
  return paymentPart(
    ISSUER,
    { ...issuerSettings(), TEST_CARD_BANK_URL: urlOf('bank'), TEST_ISSUER_FILE: path.join(P.data, ISSUER + '.sqlite') },
    issuerUrl,
    ['issuer', 'maker', 'supplier', 'issuer-recovery'],
  );
}

function paymentPart(name, settings, url, sources) {
  const part = scriptPart(name, { ...baseEnv(), ...settings, APP_ENV: 'test' }, url + '/health');
  const src = path.join(REPO, 'packages/pretend-rails/src');
  part.extra.build = crypto
    .createHash('sha256')
    .update(part.extra.build)
    .update(sources.map((x) => sha256File(path.join(src, x + '.mjs'))).join(''))
    .digest('hex');
  return part;
}

function serviceDefs(secrets, { compose = false } = {}) {
  const ctx = {
    c: (name, port) => commonEnv(secrets, name, port),
    secrets,
    dbUrl,
    urlOf,
    PORTS,
    STATE,
    P,
    UNUSED,
    CUSTOMER_ORIGIN,
    CUSTOMER_LOCALHOST_ORIGIN,
    PUBLIC_ORIGIN: publicOrigin(),
    INVITATION_ORIGIN,
    vendorKeys,
    identityFounderEnv,
    opsOutreachEnv,
    localOperatorIds,
    PLACEHOLDER_OPERATOR_IDS,
    EDGE_UPSTREAMS,
    testChain,
  };
  return SERVICES.map((service) => {
    const def = service(ctx);
    return {
      ...def,
      env: () => {
        const env = { ...def.env(), ...testMoneyLimits(def.name, ctx.PUBLIC_ORIGIN) };
        if (compose || def.name !== 'bank') return env;
        const state = secrets === PLAN_SECRETS ? null : STATE;
        return transferBankEnv(cardBankEnv(env, ctx.PUBLIC_ORIGIN, state), ctx.PUBLIC_ORIGIN, state);
      },
    };
  });
}

const SCREENING_FILE = path.join(STATE, 'screening.local.json');
function screeningEnv() {
  const fromEnv = {
    INTAFACED_SANCTIONS_REGIONS: process.env.INTAFACED_SANCTIONS_REGIONS,
    INTAFACED_SANCTIONS_LIST_SOURCE: process.env.INTAFACED_SANCTIONS_LIST_SOURCE,
  };
  if (fromEnv.INTAFACED_SANCTIONS_REGIONS && fromEnv.INTAFACED_SANCTIONS_LIST_SOURCE) return fromEnv;
  if (!fs.existsSync(SCREENING_FILE)) return {};
  const file = JSON.parse(fs.readFileSync(SCREENING_FILE, 'utf8'));
  if (typeof file.regions !== 'string' || typeof file.source !== 'string' || !file.regions || !file.source) {
    throw new Error(`${SCREENING_FILE} needs non-empty string fields "regions" and "source"`);
  }
  return { INTAFACED_SANCTIONS_REGIONS: file.regions, INTAFACED_SANCTIONS_LIST_SOURCE: file.source };
}
const screeningSet = () => Boolean(screeningEnv().INTAFACED_SANCTIONS_REGIONS);

export function vendorKeys(names, file = path.join(STATE, 'vendors.local.json'), why = 'this start') {
  let parsed = null;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {}
  const missing = names.filter((n) => typeof parsed?.[n] !== 'string' || parsed[n].trim() === '');
  if (missing.length) throw new Error(`${why} needs ${missing.join(', ')} in ${file} (the owner's keys, sealed onto this box)`);
  return Object.fromEntries(names.map((n) => [n, parsed[n].trim()]));
}

function logTail(name, lines = 20) {
  const file = path.join(P.logs, `${name}.log`);
  try {
    return fs.readFileSync(file, 'utf8').split('\n').slice(-lines).join('\n');
  } catch (err) {
    return `(could not read ${file}: ${err.code ?? err.message})`;
  }
}

async function waitHealthy(name, url, pid, timeoutMs = 90_000, everyMs = 50) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (!readKernelStart(pid) && !psCommand(pid))
      fail(`${name} exited during start. Log ${path.join(P.logs, `${name}.log`)}:\n${logTail(name)}`);
    const r = await httpGet(url, 2000);
    if (r.status === 200) return r;
    await sleep(everyMs);
  }
  const rec = readProcs()[name];
  if (rec?.pid === pid && Object.hasOwn(adaptersWanted(), name) && !isHostedRec(rec)) {
    const result = await stopProc(name, rec);
    fail(`${name} did not become healthy at ${url} within ${timeoutMs / 1000}s (${result}).\n${logTail(name)}`);
  }
  fail(
    `${name} did not become healthy at ${url} within ${timeoutMs / 1000}s; it is still running (pid ${pid}). Log ${path.join(P.logs, `${name}.log`)}:\n${logTail(name)}`,
  );
}

/** The answer of this stack's own live process, or null when it runs none. On a full machine it can come late: that is no stranger on its port. */
const ownAnswer = async (name, rec, url) => (ownedAlive(rec) ? waitHealthy(name, url, rec.pid) : null);

async function startNats() {
  const procs = readProcs();
  if (await ownAnswer('nats', procs.nats, `http://${HOST}:${PORTS.natsMonitor}/healthz`)) return;
  if (await portOpen(PORTS.nats)) portTaken(PORTS.nats, 'nats');
  fs.mkdirSync(P.natsdata, { recursive: true, mode: 0o700 });
  writePrivate(
    P.natsConf,
    `host: ${HOST}\nport: ${PORTS.nats}\nhttp: ${HOST}:${PORTS.natsMonitor}\nserver_name: local-test-stack\njetstream {\n  store_dir: "${P.natsdata}"\n}\n`,
  );
  const natsEnv = {
    ...baseEnv(),
    GOMAXPROCS: '2',
    GOGC: '30',
    GOMEMLIMIT: pgDurable() ? '32MiB' : '14MiB',
  };
  const pid = startProc('nats', [P.nats, '-c', P.natsConf], natsEnv, STATE);
  await waitHealthy('nats', `http://${HOST}:${PORTS.natsMonitor}/healthz`, pid, 30_000);
}

function testChain() {
  if (!ownedAlive(readProcs().chain) || !fs.existsSync(chainRecordPath(STATE))) return null;
  const record = readJson(chainRecordPath(STATE));
  return {
    rpcUrl: GATE_URL,
    factory: record.factory,
    router: record.router,
    usdToken: record.tokens?.USD?.address ?? null,
    pqFactory: record.pqFactory ?? null,
    accountKeeper: record.accountKeeper ?? null,
    accountFactory: record.accountFactory ?? null,
    accountImplementation: record.accountImplementation ?? null,
    wrappedNative: record.wrappedNative ?? null,
    navigatorPool: record.v2Pools?.find((p) => p.label === 'TEST WETH/B 0.30%')?.pool ?? null,
  };
}

const CHAIN_DERIVED = [{ service: 'indexer', schema: 'indexer' }];

function emptySchemaSql(schema) {
  if (!/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error(`not a schema name: ${schema}`);
  return `SET lock_timeout = '10s';
DO $$ DECLARE t text; BEGIN
  SELECT string_agg(format('%I.%I', schemaname, tablename), ', ') INTO t FROM pg_tables
    WHERE schemaname = '${schema}' AND tablename <> '__migrations';
  IF t IS NOT NULL THEN EXECUTE 'TRUNCATE ' || t || ' RESTART IDENTITY CASCADE'; END IF;
END $$;`;
}

export async function forgetOldChain(secrets, { procs = readProcs(), alive = ownedAlive, stop = stopProc, run = psql } = {}) {
  const stopped = [];
  const dbMods = run === psql ? await loadDbModules() : null;
  for (const { service, schema } of CHAIN_DERIVED) {
    if (alive(procs[service])) {
      say(`  ${service}: ${await stop(service, procs[service])} (a new TEST chain)`);
      stopped.push(service);
    }
    if (dbMods) {
      const sql = dbMods.postgres(`postgres://${DB_ADMIN}:${secrets.pgAdmin}@${HOST}:${PORTS.postgres}/${DB_NAME}`, {
        max: 1,
        onnotice: () => undefined,
      });
      try {
        await sql.unsafe(emptySchemaSql(schema));
      } finally {
        await sql.end({ timeout: 2 }).catch(() => {});
      }
    } else {
      run(secrets, emptySchemaSql(schema), { db: DB_NAME });
    }
    say(`  ${service}: rows from the earlier TEST chain emptied (schema ${schema}); it reads the new chain from block 0`);
  }
  return stopped;
}

const DEFAULT_CHAIN_BLOCK_SECONDS = 5;
function chainBlockSeconds(env = process.env) {
  const parsed = Number(env.LOCAL_STACK_CHAIN_BLOCK_SECONDS ?? DEFAULT_CHAIN_BLOCK_SECONDS);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : DEFAULT_CHAIN_BLOCK_SECONDS;
}

const CHAIN_SEED_MAX_AGE_MS = 12 * 3600_000;
const CHAIN_IMPERSONATE = [
  '0x0000000000000000000000000000000000fee5e1',
  '0x00000000000000000000000000000000000a7e0a',
  '0x00000000000000000000000000000000000a7e0b',
];

function chainSeedHash() {
  const protocolDir = path.join(REPO, 'services', 'svc-protocol');
  const hash = crypto.createHash('sha256');
  const scriptFile = path.join(protocolDir, 'scripts', 'seed-test-chain.ts');
  if (fs.existsSync(scriptFile)) hash.update('seed-test-chain.ts\0').update(fs.readFileSync(scriptFile)).update('\0');
  const outDir = path.join(protocolDir, 'contracts', 'out');
  if (fs.existsSync(outDir)) {
    for (const name of fs
      .readdirSync(outDir)
      .filter((f) => f.endsWith('.json'))
      .sort()) {
      hash
        .update(name)
        .update('\0')
        .update(fs.readFileSync(path.join(outDir, name)))
        .update('\0');
    }
  }
  return hash.digest('hex');
}

async function rpcCall(method, params = [], timeoutMs = 15_000) {
  const res = await fetch(GATE_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const body = await res.json();
  if (body.error) throw new Error(body.error.message ?? JSON.stringify(body.error));
  return body.result;
}

/**
 * A TEST chain stays up across updates, so one that an earlier start left behind the real time is put right here, not only at
 * its next restart (#17439). Only ever forward: a chain's blocks can't go back in time.
 */
async function catchUpChainClock() {
  try {
    const latest = await rpcCall('eth_getBlockByNumber', ['latest', false]);
    const seconds = Math.floor(Date.now() / 1000);
    const behind = seconds - Number(latest.timestamp);
    if (behind <= Math.max(5, chainBlockSeconds() + 2)) return;
    await rpcCall('evm_setTime', [seconds]);
    say(`  chain: its latest block was ${behind} s old; its clock is set to the current time`);
  } catch (err) {
    say(`  chain: its clock could not be checked or set (${err.message}); a wallet may read as stale`);
  }
}

async function chainHasCode(address) {
  if (!address) return false;
  try {
    const code = await rpcCall('eth_getCode', [address, 'latest'], 2000);
    return typeof code === 'string' && code.length > 2;
  } catch {
    return false;
  }
}

function runSeedScriptAsync(args) {
  const protocolDir = path.join(REPO, 'services', 'svc-protocol');
  const tsx = path.join(protocolDir, 'node_modules', '.bin', 'tsx');
  if (!fs.existsSync(tsx)) return Promise.resolve(runSeedScript(args));
  return new Promise((resolve) => {
    const child = spawn(tsx, [path.join(protocolDir, 'scripts', 'seed-test-chain.ts'), ...args], {
      cwd: protocolDir,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        PROTOCOL_RPC_URL: GATE_URL,
        PROTOCOL_CHAIN_ID: String(TEST_CHAIN_ID),
        ...(process.env.LOCAL_STACK_CHAIN_BLOCK_SECONDS
          ? { LOCAL_STACK_CHAIN_BLOCK_SECONDS: process.env.LOCAL_STACK_CHAIN_BLOCK_SECONDS }
          : {}),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    const timer = setTimeout(() => child.kill('SIGTERM'), 120_000);
    timer.unref();
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ status: 1, output: `${out}${String(err)}`.trim() });
    });
    child.on('close', (status) => {
      clearTimeout(timer);
      resolve({ status: status ?? 1, output: out.trim() });
    });
  });
}

async function startTestChain(secrets, { afterPostgres = Promise.resolve() } = {}) {
  const bin = anvilBin(process.env);
  let renewed;
  const procs = readProcs();
  if (!bin) {
    if (!ownedAlive(procs.chain)) {
      fs.rmSync(chainRecordPath(STATE), { force: true });
      if (procs.chain) {
        delete procs.chain;
        writeProcs(procs);
      }
    }
    say(
      '  chain: no anvil binary (LOCAL_STACK_ANVIL_BIN unset, none on PATH); svc-protocol keeps no node (UNUSED), and svc-indexer is not started',
    );
    return [];
  }
  const chainEnv = {
    ...baseEnv(),
    LOCAL_STACK_ANVIL_BIN: bin,
    LOCAL_STACK_CHAIN_PAYS_KEY: secrets.chainPays,
    ...(process.env.LOCAL_STACK_CHAIN_HISTORY ? { LOCAL_STACK_CHAIN_HISTORY: process.env.LOCAL_STACK_CHAIN_HISTORY } : {}),
  };
  renewed = await startNewAnvil(
    procs,
    bin,
    runsInHost('chain') ? { start: () => startHostedUnit({ name: 'chain', kind: 'helper', env: chainEnv, secrets }) } : { env: chainEnv },
  );
  await waitForChain();
  const wentOn = renewed ? await goOnWithKeptChain() : null;
  if (wentOn) renewed = false;
  else if (!renewed) await catchUpChainClock();
  // Its rows are of this chain, unless a crash took the blocks after the last time it was kept.
  const fromBefore = async () => {
    const gap = readGap(chainGapPath(STATE));
    if (!wentOn && !gap?.open) return [];
    await afterPostgres;
    if (gap?.open) await putRight(secrets, gap);
    return (await indexerIsOnThisChain(secrets)) ? [] : forgetOldChain(secrets);
  };
  const hash = chainSeedHash();
  const recordFile = chainRecordPath(STATE);
  if (!renewed && fs.existsSync(recordFile) && fs.existsSync(P.chainSeedHash)) {
    try {
      const stamp = readJson(P.chainSeedHash);
      const record = readJson(recordFile);
      // What was seeded after the last time it was kept isn't in it.
      const isIn = wentOn === null || wentOn.savedAt >= Number(stamp?.at);
      if (stamp?.hash === hash && isIn && Date.now() - Number(stamp.at) < CHAIN_SEED_MAX_AGE_MS && (await chainHasCode(record?.factory))) {
        say(`  chain: already seeded: factory ${record.factory}`);
        return await fromBefore();
      }
    } catch {}
  }
  if (renewed && fs.existsSync(P.chainSeedCache)) {
    try {
      const cache = readJson(P.chainSeedCache);
      if (
        cache?.hash === hash &&
        typeof cache.state === 'string' &&
        cache.record?.factory &&
        Date.now() - Number(cache.savedAt) < CHAIN_SEED_MAX_AGE_MS
      ) {
        await rpcCall('anvil_loadState', [cache.state]);
        await runLoadedChain(cache.record);
        if (await chainHasCode(cache.record.factory)) {
          writeChainRecord(cache.record);
          writePrivate(P.chainSeedHash, JSON.stringify({ hash, at: cache.savedAt }));
          say(`  chain: restored seeded snapshot: factory ${cache.record.factory}`);
          await afterPostgres;
          return forgetOldChain(secrets);
        }
      }
    } catch {}
  }
  let seeded = await runSeedScriptAsync(['seed', recordFile]);
  const garbled = seeded.status === 0 ? null : garbledRead(seeded.output);
  if (garbled) {
    say(`  chain: Node read ${path.relative(REPO, garbled)} garbled and the file is sound, so the seed, which had not begun, starts anew`);
    seeded = await runSeedScriptAsync(['seed', recordFile]);
  }
  say(`  chain: ${seeded.output.split('\n').pop()}`);
  if (seeded.status === 0 && fs.existsSync(recordFile)) {
    const now = Date.now();
    writePrivate(P.chainSeedHash, JSON.stringify({ hash, at: now }));
    try {
      const state = await rpcCall('anvil_dumpState', []);
      if (typeof state === 'string' && state.length > 2) {
        writePrivate(P.chainSeedCache, JSON.stringify({ hash, savedAt: now, state, record: readJson(recordFile) }));
      }
    } catch {}
  }
  await afterPostgres;
  const forgotten = await afterSeed({ seeded, renewed, forget: () => forgetOldChain(secrets) });
  return [...forgotten, ...(await fromBefore())];
}

const askChainLong = (method, params) => rpcCall(method, params, CHAIN_KEEP_BUDGET_MS);
const writeChainRecord = (record) =>
  fs.writeFileSync(chainRecordPath(STATE), `${JSON.stringify({ ...record, rpcUrl: GATE_URL }, null, 2)}\n`);

/** A chain that was loaded has the accounts and blocks of the saved one, and none of its settings. */
async function runLoadedChain(record) {
  const impersonateAddrs = [...new Set([record.feeRelayer, ...CHAIN_IMPERSONATE].filter(Boolean))];
  for (const addr of impersonateAddrs) await rpcCall('anvil_impersonateAccount', [addr]);
  await rpcCall('evm_setAutomine', [false]);
  await runFromNow({ ask: askChainLong });
  await rpcCall('evm_setIntervalMining', [chainBlockSeconds()]);
}

/** A new chain goes on as the last one: the wallets, what arrived in them and every block. Null: nothing was kept, or it can't be put back. */
async function goOnWithKeptChain() {
  const record = seededRecord();
  if (record === null) return null;
  const kept = await putChainBack({ ask: askChainLong, file: chainKeptPath(STATE), say });
  if (kept === null) return null;
  await runLoadedChain(record);
  // Without its contracts it isn't recorded, and is seeded like one that has them no more.
  if (await chainHasCode(record.factory)) writeChainRecord(record);
  say(`  chain: goes on at block ${kept.block}, with what every wallet held at ${new Date(kept.savedAt).toISOString()}`);
  const gap = openGap(chainGapPath(STATE), kept);
  say(gapLine(gap, gap.until));
  await payForgotten();
  return kept;
}

/** Before the rooms read on: savings counts itself anew once it sees another chain, and then nobody could say any more what was lost. */
async function putRight(secrets, gap) {
  const lost = await sayMissing(secrets, { block: gap.block, mends: true });
  // Without a database client nothing was put right, so the next start tries again.
  if (lost === null) return;
  const read = await withRooms(secrets, { writes: true }, (run) => readFromKept({ block: gap.block, ask: rpcCall, write: run })).catch(
    (err) => ({ ahead: 0, lines: [`  chain: how far the rooms have read could not be put back (${err.message})`] }),
  );
  for (const line of read.lines) say(line);
  const isLong = gap.until - gap.savedAt > 60_000;
  closeGap(chainGapPath(STATE), gap, {
    anew: lost.lines.length > 0 || read.ahead > 0 || isLong,
    failed: lost.failed || read.lines.length > 0,
  });
}

/** The rooms' own databases. `run` gives null where that room has no tables here. */
async function withRooms(secrets, { writes }, work) {
  const dbMods = await loadDbModules();
  if (!dbMods) return null;
  const open = new Map();
  const at = (database) => {
    if (!open.has(database))
      open.set(
        database,
        dbMods.postgres(`postgres://${DB_ADMIN}:${secrets.pgAdmin}@${HOST}:${PORTS.postgres}/${database}`, {
          max: 1,
          onnotice: () => undefined,
          connection: { default_transaction_read_only: !writes, statement_timeout: 15_000 },
        }),
      );
    return open.get(database);
  };
  let names = null;
  const run = async ({ sql, table, database, practice }, values) => {
    names ??= (await at(DB_NAME)`SELECT datname FROM pg_database`).map((row) => row.datname);
    // Each is named after when its practice began, so the longest and then the last is the newest.
    const [newest] = practice
      ? names
          .filter((name) => name.startsWith(practice) && /^\d+$/.test(name.slice(practice.length)))
          .sort((a, b) => b.length - a.length || (a < b ? 1 : -1))
      : [];
    const its = newest ?? database ?? DB_NAME;
    if (!names.includes(its)) return null;
    const [{ there }] = await at(its)`SELECT to_regclass(${table}) IS NOT NULL AS there`;
    return there ? at(its).unsafe(sql, values) : null;
  };
  try {
    return await work(run);
  } finally {
    await Promise.all([...open.values()].map((sql) => sql.end({ timeout: 2 }).catch(() => {})));
  }
}

/** Gives what the rooms had to say. Null: nobody could look. */
async function sayMissing(secrets, { block, mends = false }) {
  const lost = await withRooms(secrets, { writes: mends }, (run) =>
    missingOnChain({ block, read: run, ask: rpcCall, reopen: mends ? run : null }),
  );
  if (lost === null) say('  chain: what the rooms count as final could not be compared with it (no database client)');
  for (const line of lost?.lines ?? []) say(line);
  return lost;
}

/** What the partner had paid after the chain was kept last is paid again, each payment under its own name. The beta's own round asks for it too. */
async function payForgotten() {
  try {
    const res = await fetch(PAYIN_AGAIN_URL, { method: 'POST', signal: AbortSignal.timeout(60_000) });
    const said = await res.json();
    if (said.again || said.failed || said.error)
      say(
        `  chain: ${said.again ?? 0} payments it had forgotten are made again${said.failed ? `, ${said.failed} not yet` : ''}${said.error ? ` (${said.error})` : ''}`,
      );
  } catch (err) {
    say(`  chain: what it may have forgotten could not be paid again yet (${err.message})`);
  }
}

/** Where the contracts of the chain that was seeded last stand. */
function seededRecord() {
  try {
    return readJson(P.chainSeedCache).record ?? null;
  } catch {
    return null;
  }
}

/** Before a stop. One that can't be kept now is no reason to stay up: the next start goes on from the last time it was. */
async function keepChainNow(rec) {
  if (!ownedAlive(rec) || !fs.existsSync(chainRecordPath(STATE))) return;
  try {
    const { block } = await keepChain({ ask: askChainLong, file: chainKeptPath(STATE) });
    say(`  chain: kept at block ${block}`);
  } catch (err) {
    say(`  chain: could not be kept now (${err.message}); the next start goes on from the last time it was`);
  }
}

/** Whether the newest block the indexer has read stands on this chain too. */
async function indexerIsOnThisChain(secrets) {
  const dbMods = await loadDbModules();
  if (!dbMods) return false;
  const sql = dbMods.postgres(`postgres://${DB_ADMIN}:${secrets.pgAdmin}@${HOST}:${PORTS.postgres}/${DB_NAME}`, {
    max: 1,
    onnotice: () => undefined,
  });
  try {
    const [top] = await sql`SELECT height, hash FROM indexer.blocks
      WHERE chain_id = ${TEST_CHAIN_ID} AND status = 'canonical' ORDER BY height DESC LIMIT 1`;
    if (!top) return true;
    const here = await rpcCall('eth_getBlockByNumber', [`0x${Number(top.height).toString(16)}`, false]);
    return here?.hash === top.hash;
  } catch {
    return false;
  } finally {
    await sql.end({ timeout: 2 }).catch(() => {});
  }
}

export async function startNewAnvil(
  procs,
  bin,
  {
    alive = ownedAlive,
    open = portOpen,
    taken = portTaken,
    dropRecord = () => fs.rmSync(chainRecordPath(STATE), { force: true }),
    env,
    start = () =>
      startProc(
        'chain',
        [process.execPath, path.join(path.dirname(SCRIPT), 'local-test-chain.mjs'), 'serve'],
        env ?? { ...baseEnv(), LOCAL_STACK_ANVIL_BIN: bin },
        REPO,
      ),
  } = {},
) {
  if (alive(procs.chain)) return false;
  for (const port of Object.values(CHAIN_PORTS)) if (await open(port)) taken(port, 'TEST chain');
  dropRecord();
  await start();
  return true;
}

async function waitForChain({
  ask = rpcChainId,
  alive = () => ownedAlive(readProcs().chain),
  pause = sleep,
  now = Date.now,
  budgetMs = CHAIN_START_BUDGET_MS,
  stop = fail,
} = {}) {
  const want = `0x${TEST_CHAIN_ID.toString(16)}`;
  const log = path.join(P.logs, 'chain.log');
  const deadline = now() + budgetMs;
  for (;;) {
    if ((await ask()) === want) return;
    if (!alive()) return stop(`the TEST chain stopped before it answered chain id ${want} on ${GATE_URL} (see ${log})`);
    if (now() >= deadline)
      return stop(
        `the TEST chain never answered chain id ${want} on ${GATE_URL} in ${budgetMs / 1000} s (see ${log}); a journey may have left its gate shut (local-test-chain.mjs gate open)`,
      );
    await pause(50);
  }
}

function afterSeed({ seeded, renewed, forget, stop = fail }) {
  if (seeded.status !== 0) stop(`seeding the TEST chain failed:\n${seeded.output}`);
  return renewed ? forget() : [];
}

async function rpcChainId() {
  try {
    const res = await fetch(GATE_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId' }),
      signal: AbortSignal.timeout(2000),
    });
    return (await res.json()).result;
  } catch {
    return null;
  }
}

async function ensureStreams() {
  const where = { url: `nats://${HOST}:${PORTS.nats}`, prefix: STREAM_PREFIX, monitorUrl: `http://${HOST}:${PORTS.natsMonitor}` };
  try {
    const modules = await ensureLocalStreams(where).catch((err) => {
      // A file that didn't parse: no stream was asked for yet. Another process reads the same files. What is really broken fails there too.
      if (!(err instanceof SyntaxError)) throw err;
      say(`  nats streams: a file didn't parse (${err.message}); a new process reads them again (read-again.mjs says why)`);
      return streamsAnew(where);
    });
    say(`  nats streams: ${modules.join(',')}`);
  } catch (err) {
    fail(`creating NATS streams failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function identityFounderEnv() {
  const file = path.join(STATE, 'founders.json');
  if (!fs.existsSync(file)) return {};
  let vault;
  try {
    vault = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    fail(`local test founder vault is unreadable: ${err instanceof Error ? err.message : err}`);
  }
  return founderIdentityEnv(vault);
}

function opsOutreachEnv() {
  const pinned = identityFounderEnv();
  const founders = [pinned.IDENTITY_FOUNDER_NITRO_USER_ID, pinned.IDENTITY_FOUNDER_PHANTOM_USER_ID];
  if (!founders.every(Boolean)) return {};
  return {
    OPS_OUTREACH_CONFIG: JSON.stringify({
      founders,
      initialOwnerUserId: founders[0],
      continuationTtlSeconds: 86_400,
      timeZone: 'Europe/London',
      businessWeekdays: [1, 2, 3, 4, 5],
      reviewHour: 9,
      reviewMinute: 0,
    }),
    OPS_TRUSTED_PROXY_CIDRS: '127.0.0.0/8,::1/128',
  };
}

export function portDecision({ owned, healthy, portInUse }) {
  if (owned) return healthy ? 'ready' : 'wait';
  return portInUse ? 'refuse' : 'start';
}

async function startNodeService(def, { stop = stopForNewBuild, standalone = false } = {}) {
  const env = def.env();
  const port = Number(env.HTTP_PORT);
  const procs = readProcs();
  const url = `http://${HOST}:${port}/health`;
  const build = markOf(def);
  const settings = settingsMark(env);
  await stop(def.name, procs[def.name], build, port, restartsOnSettings() || def.name === 'bank' ? settings : undefined);
  const rec = readProcs()[def.name];
  const owned = ownedAlive(rec);
  const healthy = owned && (await httpGet(url, 2000)).status === 200;
  const decision = portDecision({ owned, healthy, portInUse: !owned && (await portOpen(port)) });
  if (decision === 'ready') return;
  if (decision === 'wait') return waitHealthy(def.name, url, rec.pid);
  if (decision === 'refuse') {
    const seen = rec?.pid
      ? psCommand(rec.pid)
        ? `pid ${rec.pid} does not match its record`
        : `recorded pid ${rec.pid} is gone`
      : 'no record';
    portTaken(port, def.name, seen);
  }
  if (def.name === 'identity') writeFounderPinStamp(STATE, env);
  await oneFiles.made;
  const { argv, cwd, extra } = servicePart(def, env);
  if (!def.rust && !standalone && runsInHost(def.name)) {
    const rec = await startHostedUnit({ name: def.name, kind: 'service', entry: argv[1], env, extra });
    await waitHealthy(def.name, url, rec.pid);
    return;
  }
  const pid = startProc(def.name, argv, env, cwd, extra);
  await waitHealthy(def.name, url, pid);
}

/** How a service of ours runs: the same for a start and for a switch. */
function servicePart(def, env = def.env()) {
  const own = path.join(REPO, 'services', `svc-${def.name}`);
  const from = def.rust ? null : startsFrom(path.join(own, 'dist', def.entry ?? 'index.js'));
  return {
    name: def.name,
    rust: Boolean(def.rust),
    argv: def.rust ? [rustBin(def.name)] : [process.execPath, from],
    env,
    cwd: def.rust ? rustCrate(def.name) : own,
    url: `http://${HOST}:${env.HTTP_PORT}/health`,
    extra: {
      build: markOf(def),
      settings: settingsMark(env),
      ...(env.RAIL_ISSUER_STATUS === 'unavailable' && { cardClosed: true }),
      ...(env.RAIL_BANK_STATUS === 'unavailable' && { transfersClosed: true }),
      ...(from && { from }),
      ...(def.name === 'ops' ? { outreachConfig: env.OPS_OUTREACH_CONFIG ?? null } : {}),
    },
  };
}

/** What brings one schema's tables to this version: the service's own `db:migrate`, without pnpm and tsx around it. */
function migrationStep(schema, secrets) {
  const name = schema;
  const rust = rustServices().includes(name);
  const cwd = rust ? rustCrate(name) : path.join(REPO, 'services', `svc-${name}`);
  const script = () => readJson(path.join(cwd, 'package.json')).scripts['db:migrate'].split(' ').at(-1);
  const entry = () => path.join(cwd, script().replace(/^src\/(.+)\.ts$/, 'dist/$1.js'));
  return {
    name: `migrate-${schema}`,
    rust,
    argv: rust ? [rustBin(name), 'migrate'] : [process.execPath, entry()],
    env: { ...baseEnv(), DATABASE_URL: dbUrl(`svc_${schema}`, secrets) },
    cwd,
  };
}

/** One of the stack's own servers, which this script runs itself. `runsOn`: the packages it loads. */
const scriptPart = (name, env, url, runsOn) => ({
  name,
  argv: [process.execPath, SCRIPT, `__serve-${name}`],
  env,
  cwd: REPO,
  url,
  extra: { build: scriptMark(runsOn) },
});

const SECOND_WORKER_PORT_BASE = PORTS.edge + 400;

async function cmdSecondWorker([name, action]) {
  if (!serviceNames().includes(name) || !['start', 'stop'].includes(action))
    fail(`second-worker needs a service from: ${serviceNames().join(', ')} and start or stop`, 2);
  const worker = `${name}-2`;
  if (action === 'stop') {
    const rec = readProcs()[worker];
    say(`  ${worker}: ${rec ? await stopProc(worker, rec) : 'not running'}`);
    return;
  }
  checkedS2sMode();
  const def = serviceDefs(readJson(P.secrets)).find((d) => d.name === name);
  const env = def.env();
  if ((await httpGet(`http://${HOST}:${env.HTTP_PORT}/health`, 2000)).status !== 200) fail(`${name} is not running; start it first`);
  if (ownedAlive(readProcs()[worker])) return say(`  ${worker}: already running`);
  let port = SECOND_WORKER_PORT_BASE;
  while (await portOpen(port)) port += 1;
  const entry = path.join(REPO, 'services', `svc-${name}`, 'dist', def.entry ?? 'index.js');
  const cwd = path.join(REPO, 'services', `svc-${name}`);
  const pid = startProc(worker, [process.execPath, entry], { ...env, HTTP_PORT: String(port) }, cwd);
  await waitHealthy(worker, `http://${HOST}:${port}/health`, pid);
  say(`  ${worker}: running on port ${port} (pid ${pid})`);
}

async function restartIdentity() {
  say('  identity: restarting so the local test founder pair is the configured pair');
  const def = serviceDefs(readJson(P.secrets)).find((d) => d.name === 'identity');
  const port = Number(def.env().HTTP_PORT);
  await stopProc('identity', readProcs().identity);
  for (let i = 0; i < 25 && (await portOpen(port)); i++) await sleep(50);
  await startNodeService(def);
}

async function retireLostAccountFiles() {
  if (!hasNamedAccountFiles(STATE)) return;
  const secrets = readJson(P.secrets);
  let ids;
  const dbMods = await loadDbModules();
  if (dbMods) {
    const sql = dbMods.postgres(`postgres://${DB_ADMIN}:${secrets.pgAdmin}@${HOST}:${PORTS.postgres}/${DB_NAME}`, {
      max: 1,
      onnotice: () => undefined,
    });
    try {
      ids = (await sql`SELECT id::text AS id FROM identity.users`).map((r) => String(r.id).trim().toLowerCase());
    } finally {
      await sql.end({ timeout: 2 }).catch(() => {});
    }
  } else {
    ids = psql(secrets, 'SELECT id FROM identity.users', { db: DB_NAME, tuples: true })
      .split('\n')
      .map((l) => l.trim().toLowerCase())
      .filter(Boolean);
  }
  const present = new Set(ids);
  const lost = lostAccountFiles(STATE, present);
  if (lost.length === 0) return;
  for (const moved of retireAccountFiles(STATE, lost))
    say(`  accounts: identity holds none of the accounts this file named, so it was moved aside: ${moved}`);
}

function retrustOldTestAccounts() {
  const doneFile = path.join(STATE, RETRUST_DONE_FILE);
  const decision = retrustDecision({
    publicOrigin: publicOrigin(),
    durable: process.env.LOCAL_STACK_PG_DURABLE === '1',
    done: fs.existsSync(doneFile),
  });
  if (decision !== 'run') return;
  const secrets = readJson(P.secrets);
  const trusted = psql(secrets, retrustOldTestAccountsSql(LOCAL_TEST_DEVICE_KEY), {
    db: DB_NAME,
    user: 'svc_identity',
    password: secrets.pgService,
    tuples: true,
  })
    .split('\n')
    .filter((line) => /^[0-9a-f-]{36}$/.test(line.trim()));
  writePrivate(doneFile, `${JSON.stringify({ at: new Date().toISOString(), trusted: trusted.length })}\n`);
  if (trusted.length > 0)
    say(`  accounts: ${trusted.length} account(s) from before the new-device check now trust this stack's TEST browser (LOCAL TEST)`);
}

async function ensureLocalTestFounders() {
  const identityUp = (await httpGet(`${urlOf('identity')}/health`, 2000)).status === 200;
  const edgeUp = (await httpGet(`${urlOf('edge')}/health`, 2000)).status === 200;
  if (!identityUp || !edgeUp) {
    say('  founders: identity or edge is not up, so the local test founder pair was not enrolled on this run');
    return;
  }
  retrustOldTestAccounts();
  await retireLostAccountFiles();
  const marker = readJson(P.marker);
  const edgeUrl = urlOf('edge');
  const { vaultPath } = ensureFounderVaultDraft({ stateDir: STATE, marker, edgeUrl, log: say });
  const readVault = () => JSON.parse(fs.readFileSync(vaultPath, 'utf8'));
  let vault = readVault();
  const plan = planFounderIdentityRestart({ enrolled: foundersEnrolled(vault), stamp: readFounderPinStamp(STATE), vault });
  if (plan.restartBeforeEnrol) await restartIdentity();
  if (!foundersEnrolled(vault)) {
    say('  founders: enrolling local_test_founder_a and local_test_founder_b on this stack');
    await enrolTestStackFounders({ stateDir: STATE, marker, edgeUrl, log: say });
    vault = readVault();
    await restartIdentity();
  } else if (plan.restartToPin) {
    await restartIdentity();
  }
  if (!foundersEnrolled(readVault())) fail('local test founder pair did not enrol');
  await confirmLocalFounderEmails({ STATE, marker, edgeUrl, say });
}

async function pinOpsFounders() {
  const procs = readProcs();
  const wanted = opsOutreachEnv().OPS_OUTREACH_CONFIG;
  if (!ownedAlive(procs.ops) || !wanted || procs.ops.outreachConfig === wanted) return;
  say('  ops: restarting so the outreach intake knows the local test founder pair');
  await stopProc('ops', procs.ops);
  await startNodeService(serviceDefs(readJson(P.secrets)).find((d) => d.name === 'ops'));
}

export function bannerSiteDecision({ owned, status, text }, banner = BANNER_HTML) {
  if (!owned || status !== 200) return 'start';
  return text.includes(banner) ? 'ready' : 'restart';
}

async function bannerSiteReady(name, rec, url, port, io = {}) {
  const { alive = ownedAlive, get = (at) => waitHealthy(name, at, rec.pid), stop = stopProc, open = portOpen } = io;
  const owned = alive(rec);
  const res = owned ? await get(url) : { status: 0, text: '' };
  const decision = bannerSiteDecision({ owned, ...res });
  if (decision === 'ready') return true;
  if (decision === 'restart') {
    say(`  ${name}: restarting, its page lacks the current TEST banner`);
    await stop(name, rec);
    for (let i = 0; i < 50 && (await open(port)); i++) await sleep(200);
  }
  return false;
}

function customerSiteEnv(env = process.env) {
  const origin = publicOrigin(env);
  const base = baseEnv();
  return {
    ...base,
    NODE_OPTIONS: mergeV8NodeOptions(base.NODE_OPTIONS, { maxSemiSpaceMb: 1, maxOldSpaceMb: 64 }),
    CUSTOMER_WS_URL: customerWsUpstream(),
    ...(origin ? { LOCAL_STACK_PUBLIC_ORIGIN: origin } : {}),
    ...(env.LOCAL_STACK_USER_VENUE ? { LOCAL_STACK_USER_VENUE: env.LOCAL_STACK_USER_VENUE } : {}),
  };
}

// These two read the built app on every request, so a new build of it needs no restart.
const customerPart = () => {
  const part = scriptPart('customer', customerSiteEnv(), `${CUSTOMER_ORIGIN}/`);
  return { ...part, argv: [process.execPath, SITE_SCRIPT, '__serve-customer'] };
};
const invitationPart = () => scriptPart('invitation', baseEnv(), `${INVITATION_ORIGIN}/`);
const railStatementsPart = () => scriptPart('rail-statements', baseEnv(), `${urlOf('rail-statements')}/health`);
const walletProviderPart = () => scriptPart('test-wallet-provider', testWalletProviderEnv(), `${urlOf('test-wallet-provider')}/health`);

/** Whom the wallet asks before it sends something to a protected account. The word stays on this machine: it is no part of what the process is started with. */
const walletAsks = () => ({ url: urlOf('protocol'), secret: readJson(P.secrets).internal });

function helperArgsFor(name, env) {
  if (name === 'invitation') return { port: PORTS.invitation };
  if (name === 'apex') return { port: PORTS.apex };
  if (name === 'rail-statements') return { host: HOST, port: PORTS['rail-statements'], stateDir: STATE };
  if (name === 'test-wallet-provider') {
    return {
      host: HOST,
      port: PORTS['test-wallet-provider'],
      appEnv: env.APP_ENV,
      origins: [CUSTOMER_ORIGIN, CUSTOMER_LOCALHOST_ORIGIN, ...(publicOrigin(env) ? [publicOrigin(env)] : [])],
      stateFile: path.join(STATE, 'test-wallet-provider.json'),
      rpcUrl: `http://${HOST}:${CHAIN_PORTS.anvil}`,
      rpcUrls: walletNodeUrls(env.TEST_WALLET_PROVIDER_RPC_URLS),
      noPasskey: env.TEST_WALLET_PROVIDER_NO_PASSKEY === 'on',
      asks: walletAsks(),
    };
  }
  if (name === 'test-venue') {
    return {
      host: HOST,
      port: PORTS['test-venue'],
      appEnv: env.APP_ENV,
      chainId: testVenueChainId(env.TEST_VENUE_CHAIN_ID),
      rpcUrl: env.TEST_VENUE_RPC_URL,
      depositToken: env.TEST_VENUE_DEPOSIT_TOKEN,
      id: testVenueId(env.TEST_VENUE_ID),
      kind: testVenueKind(env.TEST_VENUE_KIND),
      strict: venueSimStrictOn(env.TEST_VENUE_STRICT),
      hl: hlSource(env),
      practiceFile: practiceAccountsFile(STATE),
      // Local to this stack, passed privately to the helper. Never take a database URL from the venue environment.
      ...(env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET === 'turnkey' && startsPractice(env.TEST_VENUE_KIND) && env.TEST_VENUE_DEPOSIT_TOKEN
        ? { protocolDb: dbUrl('svc_protocol', readJson(P.secrets)) }
        : {}),
    };
  }
  if (name === 'test-venue-b') {
    return {
      host: HOST,
      port: PORTS['test-venue-b'],
      appEnv: env.APP_ENV,
      chainId: testVenueChainId(env.TEST_VENUE_CHAIN_ID),
      second: true,
      id: testVenueId(env.TEST_VENUE_ID),
    };
  }
  return {};
}

async function startCustomer({ stop = stopForNewBuild, ready = bannerSiteReady } = {}) {
  const { argv, env, cwd, url, extra } = customerPart();
  await stop('customer', readProcs().customer, extra.build, PORTS.customer);
  const procs = readProcs();
  if (await ready('customer', procs.customer, url, PORTS.customer)) return false;
  if (await portOpen(PORTS.customer)) portTaken(PORTS.customer, 'customer');
  const pid = startProc('customer', argv, env, cwd, extra);
  await waitHealthy('customer', url, pid, 20_000);
  return true;
}

async function startRailStatements({ stop = stopForNewBuild } = {}) {
  const { argv, env, cwd, url, extra } = railStatementsPart();
  await stop('rail-statements', readProcs()['rail-statements'], extra.build, PORTS['rail-statements']);
  const procs = readProcs();
  if (await ownAnswer('rail-statements', procs['rail-statements'], url)) return;
  if (await portOpen(PORTS['rail-statements'])) portTaken(PORTS['rail-statements'], 'rail-statements');
  if (useSingleHost()) {
    const rec = await startHostedUnit({
      name: 'rail-statements',
      kind: 'helper',
      env,
      helperArgs: helperArgsFor('rail-statements', env),
      extra,
    });
    await waitHealthy('rail-statements', url, rec.pid, 20_000);
    return;
  }
  const pid = startProc('rail-statements', argv, env, cwd, extra);
  await waitHealthy('rail-statements', url, pid, 20_000);
}

function testWalletProviderEnv(env = process.env) {
  const origin = publicOrigin(env);
  return {
    ...baseEnv(),
    APP_ENV: 'dev',
    ...(origin ? { LOCAL_STACK_PUBLIC_ORIGIN: origin } : {}),
    TEST_WALLET_PROVIDER_RPC_URLS: walletNodesWith(walletProviderNodes(userVenueKind(env.LOCAL_STACK_USER_VENUE) ?? '', env)),
    ...(shortWayIn(origin, env) ? { TEST_WALLET_PROVIDER_NO_PASSKEY: 'on' } : {}),
  };
}

const startTestWalletProvider = (options) => startAdapter(walletProviderPart(), options);

function userVenueOn(env = process.env) {
  try {
    return userVenueSwitchOn(env.LOCAL_STACK_USER_VENUE);
  } catch (err) {
    fail(err.message, 2);
  }
}

export function testVenueEnv({ kind, hl, venueId, chain, strict, env = process.env }) {
  const strictOn = typeof strict === 'boolean' ? strict : venueSimStrictOn(env.LOCAL_STACK_VENUE_SIM_STRICT, true);
  return {
    ...baseEnv(),
    APP_ENV: 'dev',
    TEST_VENUE_ID: venueId,
    TEST_VENUE_CHAIN_ID: String(testVenueChainId(env.TEST_VENUE_CHAIN_ID)),
    TEST_VENUE_RPC_URL: chain?.usdToken ? `http://${HOST}:${CHAIN_PORTS.anvil}` : '',
    TEST_VENUE_DEPOSIT_TOKEN: chain?.usdToken ?? '',
    TEST_VENUE_KIND: kind,
    ...(startsPractice(kind) && env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET === 'turnkey'
      ? { LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET: 'turnkey' }
      : {}),
    ...(startsPractice(kind) && env.PRACTICE_VENUE_LENDS === 'on' ? { PRACTICE_VENUE_LENDS: 'on' } : {}),
    ...(kind === 'practice-test' && env.TEST_VENUE_LIKE_REAL === 'on' ? { TEST_VENUE_LIKE_REAL: 'on' } : {}),
    TEST_VENUE_STRICT: strictOn ? 'on' : 'off',
    LOCAL_STACK_HL_RECORDING: hl.recording ?? '',
    LOCAL_STACK_HL_TRADER: hl.trader ?? '',
    [LIVE_TEST_NETWORK_SWITCH]: env[LIVE_TEST_NETWORK_SWITCH] ?? '',
  };
}

function testVenuePart(name = 'test-venue') {
  const kind = userVenueOn() ? startedVenueKind(process.env.LOCAL_STACK_USER_VENUE) : '';
  let strict = false;
  try {
    strict = name === 'test-venue' && venueSimStrictOn(process.env.LOCAL_STACK_VENUE_SIM_STRICT, true);
  } catch (err) {
    fail(err.message, 2);
  }
  const liveRefused = liveTestNetworkRefusal(kind, process.env);
  if (liveRefused) fail(liveRefused, 2);
  let hl;
  try {
    hl = hlSource(process.env);
  } catch (err) {
    fail(err.message, 2);
  }
  const chain = name === 'test-venue' ? testChain() : null;
  let venueId;
  try {
    venueId = testVenueId(process.env.LOCAL_STACK_TEST_VENUE_ID) ?? '';
  } catch (err) {
    fail(`LOCAL_STACK_${err.message}`, 2);
  }
  const from = startsPractice(kind) ? startsFrom(VENUE_PRACTICE_DIST) : undefined;
  const env = { ...testVenueEnv({ kind, hl, venueId, chain, strict }), ...(from && { LOCAL_STACK_ONE_FILE_KEY: oneFilePlan().key }) };
  const part = scriptPart(name, env, `${urlOf(name)}/health`, venuePackages(kind));
  if (from) part.extra.from = from;
  // The practice exchange is loaded only when it starts, two seconds on a full machine: a switch loads it before the door shuts.
  const loads = from && pathToFileURL(from).href;
  return { ...part, loads, answers: (health) => name !== 'test-venue' || venueAnswersFor(health.text, kind, hl, strict) };
}

export async function startTestVenue(name = 'test-venue', { stop = stopForNewBuild } = {}) {
  await oneFiles.made;
  return startAdapter(testVenuePart(name), { stop });
}

async function startAdapter({ name, argv, env, cwd, url, extra, answers = () => true }, { stop = stopForNewBuild } = {}) {
  await stop(name, readProcs()[name], extra.build, PORTS[name]);
  const procs = readProcs();
  const health = await ownAnswer(name, procs[name], url);
  if (health) {
    if (answers(health)) return;
    await stopProc(name, procs[name]);
    for (let i = 0; i < 50 && (await portOpen(PORTS[name])); i++) await sleep(200);
  }
  if (await portOpen(PORTS[name])) portTaken(PORTS[name], name);
  if (runsInHost(name)) {
    const rec = await startHostedUnit({ name, kind: 'helper', env, helperArgs: helperArgsFor(name, env), extra });
    await waitHealthy(name, url, rec.pid);
    return;
  }
  const pid = startProc(name, argv, env, cwd, extra);
  await waitHealthy(name, url, pid);
}

function venueAnswersFor(healthText, kind, hl, strict = false) {
  let parsed = null;
  try {
    parsed = JSON.parse(healthText);
  } catch {
    parsed = null;
  }
  const source = parsed?.source ?? null;
  // A stack never changes between live and TEST prices while it runs: its own start names one of them.
  if (kind === 'practice' || kind === 'practice-test') return source?.kind === 'practice';
  if (kind !== 'hl-recorded' && kind !== 'hl-testnet') return source === null && (parsed?.strict === true) === strict;
  return source !== null && source.kind === kind && source.recording === hl.recording && source.trader === hl.trader;
}

async function startInvitation({ stop = stopForNewBuild, ready = bannerSiteReady } = {}) {
  const { argv, env, cwd, url, extra } = invitationPart();
  await stop('invitation', readProcs().invitation, extra.build, PORTS.invitation);
  const procs = readProcs();
  if (await ready('invitation', procs.invitation, url, PORTS.invitation)) return false;
  if (!fs.existsSync(path.join(P.invitationDist, 'index.html'))) fail('invitation build missing; run with --rebuild');
  if (await portOpen(PORTS.invitation)) portTaken(PORTS.invitation, 'invitation');
  if (useSingleHost()) {
    const rec = await startHostedUnit({ name: 'invitation', kind: 'helper', env, helperArgs: helperArgsFor('invitation', env), extra });
    await waitHealthy('invitation', url, rec.pid, 20_000);
    return true;
  }
  const pid = startProc('invitation', argv, env, cwd, extra);
  await waitHealthy('invitation', url, pid, 20_000);
  return true;
}

function writeApexStandIn() {
  fs.mkdirSync(P.apexDist, { recursive: true });
  const descriptor = { product: APEX_PRODUCT, schemaVersion: 1, test: true };
  fs.writeFileSync(path.join(P.apexDist, APEX_DESCRIPTOR_PATH.slice(1)), `${JSON.stringify(descriptor, null, 2)}\n`);
  fs.writeFileSync(
    path.join(P.apexDist, 'index.html'),
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>TEST apex stand-in</title></head>' +
      "<body><main><h1>TEST apex stand-in</h1><p>This machine's local test stack. No deployment is shown.</p></main></body></html>\n",
  );
}

async function startApex({ stop = stopForNewBuild, ready = bannerSiteReady } = {}) {
  const build = scriptMark();
  await stop('apex', readProcs().apex, build, PORTS.apex);
  const procs = readProcs();
  const url = `${APEX_ORIGIN}/`;
  const serving = await ready('apex', procs.apex, url, PORTS.apex);
  writeApexStandIn();
  if (serving) return false;
  if (await portOpen(PORTS.apex)) portTaken(PORTS.apex, 'apex');
  if (useSingleHost()) {
    const env = baseEnv();
    const rec = await startHostedUnit({ name: 'apex', kind: 'helper', env, helperArgs: helperArgsFor('apex', env), extra: { build } });
    await waitHealthy('apex', url, rec.pid, 20_000);
    return true;
  }
  const pid = startProc('apex', [process.execPath, SCRIPT, '__serve-apex'], baseEnv(), REPO, { build });
  await waitHealthy('apex', url, pid, 20_000);
  return true;
}

function adminEnv(secrets) {
  return {
    ...baseEnv(),
    NODE_ENV: 'production',
    APP_ENV: 'dev',
    EDGE_URL: urlOf('edge'),
    ADMIN_ORIGIN,
    ADMIN_SESSION_SECRET: secrets.adminSession,
  };
}

const TREASURY_TTL_SECONDS = 24 * 60 * 60;
const TREASURY_RENEW_MS = 60 * 60 * 1000;

async function consoleTreasuryEnv() {
  try {
    const minted = await consoleTreasuryToken(await makeContext({ log: () => {}, keepSignIns: true }), {
      ttlSeconds: TREASURY_TTL_SECONDS,
    });
    if (minted) return { env: { ADMIN_TREASURY_TOKEN: minted.token }, expiresAt: minted.expiresAt.toISOString() };
    say('  admin: the founder pair is not enrolled, so the console keeps its treasury doors parked');
  } catch (err) {
    say(`  admin: no LOCAL TEST treasury token (${err instanceof Error ? err.message : String(err)}); treasury doors stay parked`);
  }
  return { env: {}, expiresAt: null };
}

function treasuryHeldUntil(rec) {
  const until = typeof rec?.treasuryExpiresAt === 'string' ? Date.parse(rec.treasuryExpiresAt) : NaN;
  return Number.isFinite(until) && until > Date.now() ? until : null;
}

async function startAdmin(secrets, { stop = stopForNewBuild } = {}) {
  let procs = readProcs();
  const url = `${ADMIN_ORIGIN}/login`;
  let treasury = null;
  const build = currentBuild('adminBuild');
  await stop('admin', procs.admin, build, PORTS.admin);
  procs = readProcs();
  if (ownedAlive(procs.admin)) {
    const until = treasuryHeldUntil(procs.admin);
    if (until !== null && until - Date.now() >= TREASURY_RENEW_MS) return waitHealthy('admin', url, procs.admin.pid, 60_000);
    treasury = await consoleTreasuryEnv();
    if (!treasury.expiresAt) return waitHealthy('admin', url, procs.admin.pid, 60_000);
    say('  admin: restarting so the console holds a fresh LOCAL TEST treasury token');
    await stopProc('admin', procs.admin);
  }
  if (await portOpen(PORTS.admin)) portTaken(PORTS.admin, 'admin');
  if (!fs.existsSync(P.adminBuildId)) fail('founder console build missing; run with --rebuild');
  treasury ??= await consoleTreasuryEnv();
  const pid = startProc('admin', [process.execPath, SCRIPT, '__serve-admin'], { ...adminEnv(secrets), ...treasury.env }, P.admin, {
    treasuryExpiresAt: treasury.expiresAt,
    build,
  });
  await waitHealthy('admin', url, pid, 60_000);
}

async function teamTlsAnswers(cert, timeoutMs = 2000) {
  const r = await httpsGetTrusting(`${TEAM_TLS_ORIGIN}/login`, cert, timeoutMs);
  return r.status === 308 && r.location === `${ADMIN_ORIGIN}/login`;
}

export async function startTeamTls({ stop = stopForNewBuild } = {}) {
  const build = currentBuild('adminBuild');
  await stop('team-tls', readProcs()['team-tls'], build, PORTS['team-tls']);
  const procs = readProcs();
  let cert;
  try {
    ({ cert } = ensureTestCert(P.tls));
  } catch (err) {
    say(`  team-tls: not started: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  if (ownedAlive(procs['team-tls']) && (await teamTlsAnswers(cert))) return;
  if (ownedAlive(procs['team-tls'])) await stopProc('team-tls', procs['team-tls']);
  if (await portOpen(PORTS['team-tls'])) portTaken(PORTS['team-tls'], 'team-tls');
  const pid = startProc('team-tls', [process.execPath, SCRIPT, '__serve-team-tls'], baseEnv(), REPO, { build });
  const t0 = Date.now();
  while (Date.now() - t0 < 20_000) {
    if (!psCommand(pid)) fail(`team-tls exited during start. Log ${path.join(P.logs, 'team-tls.log')}`);
    if (await teamTlsAnswers(cert)) return;
    await sleep(500);
  }
  fail(`team-tls did not answer at ${TEAM_TLS_ORIGIN}/login within 20s (see ${path.join(P.logs, 'team-tls.log')})`);
}

const consoleServer = (handle) => http.createServer({ keepAliveTimeout: 0 }, (rq, rs) => handle(rq, rs));

async function serveAdmin(port = PORTS.admin) {
  const req = createRequire(path.join(P.admin, 'package.json'));
  const next = (await import(pathToFileURL(req.resolve('next')).href)).default;
  const app = next({ dev: false, dir: P.admin, hostname: HOST, port });
  const exit = (what, err) => {
    console.error(`admin: ${what}: ${err?.message ?? err}`);
    process.exit(1);
  };
  await app.prepare().catch((err) => exit('the build in apps/admin/.next could not be loaded (pnpm local:stack --rebuild)', err));
  const handle = app.getRequestHandler();
  const server = consoleServer(handle);
  server.on('error', (err) => exit(`cannot listen on ${HOST}:${port}`, err));
  server.listen(port, HOST);
}

function serviceNames() {
  return serviceDefs(PLAN_SECRETS).map((d) => d.name);
}

async function indexerHalt(get = httpGet) {
  const r = await get(`${urlOf('indexer')}/ready`, 2500);
  try {
    const body = JSON.parse(r.text);
    return body?.haltedAt ? String(body.reason ?? 'no reason given').slice(0, 120) : null;
  } catch {
    return null;
  }
}

async function settledHealth(
  read,
  { alive, again = (r) => r.status === 0, windowMs = 20_000, pauseMs = 500, now = Date.now, pause = sleep },
) {
  const t0 = now();
  let r = await read();
  while (again(r) && alive() && now() - t0 < windowMs) {
    await pause(pauseMs);
    r = await read();
  }
  return r;
}

async function pgHealthOk() {
  if (!pgRunning()) return false;
  const secrets = readJson(P.secrets);
  const dbMods = await loadDbModules();
  if (dbMods) {
    const sql = dbMods.postgres(`postgres://${DB_ADMIN}:${secrets.pgAdmin}@${HOST}:${PORTS.postgres}/${DB_NAME}`, {
      max: 1,
      connect_timeout: 3,
      onnotice: () => undefined,
    });
    try {
      await sql`SELECT 1`;
      return true;
    } catch {
      return false;
    } finally {
      await sql.end({ timeout: 2 }).catch(() => {});
    }
  }
  try {
    await psqlAsync(secrets, 'SELECT 1', { db: DB_NAME, tuples: true });
    return true;
  } catch {
    return false;
  }
}

/** One late answer is not a part that is down: a full machine's Customer site sent a whole version of the beta back (#17381). */
const ownHealth = (name, procs, url, get = httpGet) => settledHealth(() => get(url, 2500), { alive: () => ownedAlive(procs[name]) });

async function healthTable() {
  const procs = readProcs();
  const chain = testChain();
  const wanted = adaptersWanted();
  const adminWanted = readText(P.adminWanted) !== 'off';
  const teamCert = path.join(P.tls, 'team-tls.crt');
  const [pgOk, natsRow, serviceRows, chainRow, statements, adapterRows, cust, invitation, apex, admin, teamTlsOk] = await Promise.all([
    pgHealthOk(),
    natsHealthRow({ procs }),
    Promise.all(serviceNames().map((n) => serviceHealthRow(n, { procs, chain }))),
    procs.chain
      ? settledHealth(
          async () => {
            const [{ gate }, answer] = await Promise.all([chainStatus(), rpcChainId()]);
            return { status: answer || gate === 'closed' ? 200 : 0, gate, answer };
          },
          { alive: () => ownedAlive(procs.chain) },
        ).then(({ gate, answer }) => [
          'chain (TEST)',
          `${CHAIN_PORTS.gate}`,
          procs.chain.pid ?? '-',
          answer === `0x${TEST_CHAIN_ID.toString(16)}`
            ? `ok (anvil ${TEST_CHAIN_ID}, gate open)`
            : gate === 'closed'
              ? 'ok (gate closed by a journey)'
              : 'DOWN',
        ])
      : Promise.resolve(null),
    ownHealth('rail-statements', procs, `${urlOf('rail-statements')}/health`),
    Promise.all(
      [ISSUER, TRANSFERS, 'test-venue', 'test-venue-b', 'test-wallet-provider'].map((name) => adapterHealthRow(name, { procs, wanted })),
    ),
    ownHealth('customer', procs, `${CUSTOMER_ORIGIN}/`),
    ownHealth('invitation', procs, `${INVITATION_ORIGIN}/`),
    ownHealth('apex', procs, `${APEX_ORIGIN}/`),
    adminWanted || ownedAlive(procs.admin) ? httpGet(`${ADMIN_ORIGIN}/login`, 4000) : Promise.resolve({ status: 0, text: '' }),
    (adminWanted || ownedAlive(procs['team-tls'])) && fs.existsSync(teamCert) ? teamTlsAnswers(teamCert, 4000) : Promise.resolve(false),
  ]);
  const rows = [
    ['postgres', PORTS.postgres, pgRunning() ? 'owned' : '-', pgOk ? 'ok' : 'DOWN'],
    natsRow,
    ...serviceRows,
    ...(chainRow ? [chainRow] : []),
    siteRow(
      'rail-statements',
      PORTS['rail-statements'],
      procs['rail-statements']?.pid,
      statements.status === 200 ? 'ok (TEST)' : `DOWN (${statements.status})`,
    ),
    ...adapterRows,
    siteRow(
      'customer',
      PORTS.customer,
      procs.customer?.pid,
      cust.status === 200 && cust.text.includes(BANNER_HTML) ? 'ok (banner on)' : `DOWN (${cust.status})`,
    ),
    siteRow(
      'invitation',
      PORTS.invitation,
      procs.invitation?.pid,
      invitation.status === 200 && invitation.text.includes(BANNER_HTML) ? 'ok (banner on)' : `DOWN (${invitation.status})`,
    ),
    siteRow(
      'apex',
      PORTS.apex,
      procs.apex?.pid,
      apex.status === 200 && apex.text.includes(BANNER_HTML) ? 'ok (TEST)' : `DOWN (${apex.status})`,
    ),
    ...consoleRows({
      adminWanted,
      admin: { port: PORTS.admin, pid: procs.admin?.pid, status: admin.status },
      teamTls: { port: PORTS['team-tls'], pid: procs['team-tls']?.pid, ok: teamTlsOk },
    }),
  ];
  const w = [Math.max(17, ...rows.map((r) => String(r[0]).length + 1)), 12, 8];
  say(`  ${'SERVICE'.padEnd(w[0])}${'PORT'.padEnd(w[1])}${'PID'.padEnd(w[2])}HEALTH`);
  for (const r of rows) say(`  ${String(r[0]).padEnd(w[0])}${String(r[1]).padEnd(w[1])}${String(r[2]).padEnd(w[2])}${r[3]}`);
  return healthAllOk(rows);
}

/** A running nats answers 503 for an instant while a stream is made or taken away, so any answer but a healthy one is asked again. One that stays so is down. */
export async function natsHealthRow({
  procs,
  alive = () => ownedAlive(procs.nats),
  get = () => httpGet(`http://${HOST}:${PORTS.natsMonitor}/healthz`, 2000),
  ...timing
}) {
  const r = await settledHealth(get, { alive, again: (it) => it.status !== 200, ...timing }),
    why = [
      r.status,
      String(r.text ?? '')
        .replace(/\s+/g, ' ')
        .slice(0, 160),
    ]
      .filter((it) => it !== '')
      .join(': ');
  return ['nats', `${PORTS.nats}/${PORTS.natsMonitor}`, procs.nats?.pid ?? '-', r.status === 200 ? 'ok' : `DOWN (${why})`];
}

export async function serviceHealthRow(
  n,
  {
    procs,
    chain,
    read = () => settledHealth(() => httpGet(`${urlOf(n)}/health`, 2500), { alive: () => ownedAlive(procs[n]) }),
    halt = indexerHalt,
    off = profileOff,
  },
) {
  if (off(n)) return [`svc-${n}`, PORTS[n], procs[n]?.pid ?? '-', PROFILE_OFF];
  const r = await read();
  const halted = r.status === 200 && n === 'indexer' ? await halt() : null;
  const absent = r.status !== 200 ? absentWhy(n, chain) : null;
  const state = absent ? 'absent (no TEST chain)' : r.status !== 200 ? `DOWN (${r.status})` : halted ? `HALTED (${halted})` : 'ok';
  return [`svc-${n}`, PORTS[n], procs[n]?.pid ?? '-', state];
}

function adaptersWanted(env = process.env) {
  const venues = userVenueOn(env) ? userVenueCount(env.LOCAL_STACK_USER_VENUE) : 0;
  return {
    [ISSUER]: issuerHere(publicOrigin(env), env),
    [TRANSFERS]: issuerHere(publicOrigin(env), env),
    'test-venue': venues >= 1,
    'test-venue-b': venues === 2,
    'test-wallet-provider': !profileOff('test-wallet-provider', env),
  };
}

const PROFILE_OFF = 'off (not in this profile)';

const siteRow = (name, port, pid, state) => [name, port, pid ?? '-', profileOff(name.split(' ')[0]) ? PROFILE_OFF : state];

export async function adapterHealthRow(name, { procs, wanted, alive = ownedAlive, get = httpGet, state = STATE }) {
  if ((name === ISSUER || name === TRANSFERS) && wanted[name]) {
    const card = name === ISSUER;
    const disabled = card ? procs.bank?.cardClosed : procs.bank?.transfersClosed;
    const closed = (why) => {
      const running = alive(procs[name]);
      const adapter = card ? 'card company' : 'transfer bank';
      const feature = card ? 'cards' : 'transfers';
      return [
        name + ' (TEST)',
        PORTS[name],
        running ? procs[name].pid : '-',
        running
          ? 'DOWN (TEST ' + adapter + ' still running with rejected ' + why + ')'
          : !disabled
            ? 'DOWN (bank has not closed ' + feature + ')'
            : 'off (' + feature + ' closed: check TEST ' + why + ')',
      ];
    };
    try {
      prepareAdapterFiles(state, name, false);
    } catch {
      return closed('files');
    }
    if (disabled) return closed('settings');
    if (!alive(procs[name])) return [name + ' (TEST)', PORTS[name], '-', 'DOWN'];
  }
  if ((name === ISSUER || name === TRANSFERS) && !wanted[name] && alive(procs[name]))
    return [name + ' (TEST)', PORTS[name], procs[name].pid, 'DOWN (unexpected adapter)'];
  if (!procs[name] && wanted[name]) return [name + ' (TEST)', PORTS[name], '-', 'DOWN'];
  if (!procs[name] || (!wanted[name] && !alive(procs[name]))) return [`${name} (TEST)`, PORTS[name], '-', 'off (not started)'];
  const adapter = await ownHealth(name, procs, `${urlOf(name)}/health`, get);
  return [`${name} (TEST)`, PORTS[name], procs[name].pid ?? '-', adapter.status === 200 ? 'ok (TEST)' : `DOWN (${adapter.status})`];
}

function adminWantedBy(flags, only, recorded) {
  if (flags.includes('--no-admin')) return false;
  if (!only || only.includes('admin') || only.includes('team-tls')) return true;
  return recorded !== 'off';
}

function consoleRows({ adminWanted, admin, teamTls }) {
  const off = 'off (--no-admin; bring it up: pnpm local:stack restart admin)';
  const adminUp = admin.status === 200;
  return [
    ['admin', admin.port, admin.pid ?? '-', adminUp ? 'ok' : adminWanted ? `DOWN (${admin.status})` : off],
    ['team-tls (TEST)', teamTls.port, teamTls.pid ?? '-', teamTls.ok ? 'ok' : adminWanted ? 'DOWN' : off],
  ];
}

export function healthAllOk(rows) {
  return rows.every((r) => /^(ok|absent|off)\b/.test(String(r[3])));
}

export async function stopThenMigrate({
  wanted,
  procs,
  buildOf = markOf,
  secrets,
  alive = ownedAlive,
  stop = stopForNewBuild,
  migrateSchemas = migrate,
}) {
  const toStart = wanted.filter((d) => !alive(procs[d.name]) || !onCurrentBuild(procs[d.name], buildOf(d)));
  await Promise.all(toStart.map((d) => stop(d.name, procs[d.name], buildOf(d), PORTS[d.name])));
  await migrateSchemas(
    secrets,
    SCHEMAS.filter((s) => toStart.some((d) => d.name === s)),
  );
  return toStart;
}

async function migrateRenewed({ renewed, toStart, secrets, migrateSchemas = migrate }) {
  const extra = renewed.filter((name) => !toStart.some((d) => d.name === name));
  if (extra.length)
    await migrateSchemas(
      secrets,
      SCHEMAS.filter((s) => extra.includes(s)),
    );
  return extra;
}

function withRenewed(wanted, defs, renewed) {
  return [...wanted, ...defs.filter((d) => renewed.includes(d.name) && !wanted.some((w) => w.name === d.name))];
}

function onlyFlag(flags) {
  const at = flags.indexOf('--only');
  if (at === -1) return null;
  const names = (flags[at + 1] ?? '').split(',').filter(Boolean);
  const known = [
    ...serviceNames(),
    'rail-statements',
    'test-venue',
    'test-wallet-provider',
    ISSUER,
    TRANSFERS,
    'customer',
    'invitation',
    'apex',
    'admin',
    'team-tls',
  ];
  const bad = names.filter((n) => !known.includes(n));
  if (names.length === 0 || bad.length)
    fail(`--only needs a comma list of: ${known.join(', ')}${bad.length ? ` (unknown: ${bad.join(', ')})` : ''}`, 2);
  return names;
}

async function cmdBuild(flags) {
  await takeSlot();
  say('INTAFACED local test stack: build only');
  say(`  repo ${REPO}`);
  say(`  state ${STATE}`);
  const running = Object.entries(readProcs())
    .filter(([, rec]) => ownedAlive(rec))
    .map(([name]) => name);
  if (running.length && !flags.includes('--beside'))
    fail(`the stack is running (${running.join(', ')}): use \`start\`, which builds and restarts what moved, or build --beside it`, 2);
  // `start` would refuse after the beta closed for it.
  if (flags.includes('--beside')) refuseFullDisk();
  for (const d of [P.logs, path.join(STATE, 'tmp')]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  adoptEnvCustomerDist();
  const rebuild = flags.includes('--rebuild');
  if (!flags.includes('--no-admin') && !profileOff('admin')) ensureAdminBuilt(rebuild);
  if (!profileOff('invitation')) await ensureInvitationBuilt(rebuild);
  // The Customer app goes last: beside a running stack, its pages find their files until just before the restart.
  await ensureBuilt(rebuild, { admin: false });
  say(`  build: stamp ${P.buildStamp}`);
}

/**
 * Moves a running stack to the build that lies beside it, with its door shut for seconds (stack-switch.mjs). `--pause <file>` is
 * written when the door shuts; whoever asked opens it again. Exit 3: nothing was stopped, the old version still serves.
 */
async function cmdSwitch(flags) {
  const pauseFile = flags[flags.indexOf('--pause') + 1];
  if (!flags.includes('--pause') || !pauseFile) fail('switch needs --pause <file>', 2);
  await takeSlot();
  await refuseOtherStack();
  checkedS2sMode();
  const secrets = readJson(P.secrets);
  const procs = readProcs();
  const on = (name) => !profileOff(name);
  const chain = testChain();
  const defs = serviceDefs(secrets).filter((d) => on(d.name) && !absentWhy(d.name, chain));
  makeOneFilesReady();
  await oneFiles.made;
  const services = defs.map((d) => ({ ...servicePart(d), after: startDependencies(defs, d).map((b) => b.name) }));
  const sides = [
    ...(on('rail-statements') ? [railStatementsPart()] : []),
    ...(userVenueOn() ? [testVenuePart()] : []),
    ...(on('test-wallet-provider') ? [walletProviderPart()] : []),
    ...(services.some((s) => s.name === 'bank' && s.env.RAIL_BANK_URL === transferUrl) ? [transferPart()] : []),
    ...(services.some((s) => s.name === 'bank' && s.env.RAIL_ISSUER_URL === issuerUrl) ? [issuerPart()] : []),
  ];
  const sites = [...(on('customer') ? [customerPart()] : []), ...(on('invitation') ? [invitationPart()] : [])];
  const all = [...sides, ...services.map((p) => ({ ...p, after: [...p.after, ...sides.map((s) => s.name)] })), ...sites];
  const hostedSwitch = useSingleHost();
  const isHostedPart = (p) => runsInHost(p.name) && !p.rust;
  const wantArgv = (p) => (isHostedPart(p) ? hostArgv(STATE) : p.argv);
  // The stack's tools know a service by its exact command, so one that runs under another is as good as down.
  const asBuilt = (argv) => argv.map((arg) => builtFileOf(REPO, arg)).join(' ');
  const runsAs = (rec, part) => ownedAlive(rec) && asBuilt(rec.argv) === asBuilt(wantArgv(part));
  const moved = all.filter((p) => !runsAs(procs[p.name], p) || restartReason(procs[p.name], p.extra.build, p.extra.settings));
  // A service this version no longer has may not go on writing beside it.
  // Helper units hosted outside `all` (`chain`, `apex`) stay up across switches.
  const HOSTED_HELPERS = new Set(['chain', 'apex']);
  const gone = Object.entries(procs)
    .filter(
      ([name, rec]) =>
        !all.some((p) => p.name === name) &&
        !HOSTED_HELPERS.has(name) &&
        ownedAlive(rec) &&
        (name === ISSUER || name === TRANSFERS || isHostedRec(rec) || rec.argv.some((a) => /\/(services|crates)\/svc-/.test(a))),
    )
    .map(([name]) => ({ name }));
  // The host's own reasons to start again count here too: left to the start after the switch, it took the sign-in and eight other
  // parts down with the door open.
  const health = hostedSwitch ? await answeringHost() : null;
  const hostWhy = health ? whyNewHost(health, procs, collectPlannedHostUnits(secrets)) : null;
  if (!moved.length && !gone.length && !hostWhy) return say('  switch: nothing that runs has changed, so nothing restarts');
  // Edge stops first, and only once everything it passed on is answered.
  let parts = partsToSwitch(all, moved);
  const knownHost = health && Object.values(procs).some(isHostedRec);
  const recycleHost = Boolean(hostWhy) || (!knownHost && parts.some(isHostedPart));
  if (recycleHost) parts = partsToSwitch(all, [...moved, ...all.filter(isHostedPart)]);
  say(`  switch: ${parts.map((p) => p.name).join(', ')}${gone.length ? `; ends: ${gone.map((p) => p.name).join(', ')}` : ''}`);
  await Promise.all([ensurePostgres(secrets), ensureStreams()]);
  const schemas = SCHEMAS.filter((s) => parts.some((p) => p.name === s));
  const dbMods = await loadDbModules();
  const schemasLeft = async (among) => {
    if (dbMods) return findSchemasBehindFast(secrets, among, dbMods.postgres);
    return schemasBehind(among, {
      filesOf: (s) => sqlFiles(path.join(migrationStep(s, secrets).cwd, rustServices().includes(s) ? 'migrations' : 'drizzle')),
      recorded: (s) => {
        const table = s === 'ops' ? 'ops.crm_migrations' : `${s}.__migrations`;
        const there = psql(secrets, `SELECT to_regclass('${table}') IS NOT NULL`, { db: DB_NAME, tuples: true }).trim() === 't';
        return there ? psql(secrets, `SELECT name FROM ${table}`, { db: DB_NAME, tuples: true }).trim().split('\n') : [];
      },
    });
  };
  const behind = await schemasLeft(schemas);
  const identityPart = parts.find((p) => p.name === 'identity');
  const serviceSet = new Set(defs.map((d) => d.name));
  const unitOf = (part) =>
    serviceSet.has(part.name)
      ? { name: part.name, kind: 'service', entry: part.argv[1], env: part.env }
      : { name: part.name, kind: 'helper', env: part.env, helperArgs: helperArgsFor(part.name, part.env) };
  const hosted = parts.filter(isHostedPart);
  const letIn = (part) => ({ ...part, letIn: () => startHostedUnit({ ...unitOf(part), extra: part.extra, secrets }) });
  const apexToo = recycleHost && isHostedRec(procs.apex) && ownedAlive(procs.apex);
  let hostGone;
  const stopHost = () => (hostGone ??= shutdownHost());
  const beside = recycleHost ? hostBeside(hosted.map(unitOf), secrets) : null;
  try {
    const ms = await switchParts(
      parts.map((part) => (isHostedPart(part) ? letIn(part) : part)),
      {
        dir: path.join(P.run, 'warm'),
        drain: 'edge',
        spawn: (part, argv, env) => spawnProc(part.name, argv, env, part.cwd, part.extra),
        alive: stillRuns,
        stop: (part) => (recycleHost && isHostedRec(procs[part.name]) ? stopHost() : stopProc(part.name, procs[part.name])),
        host: beside && { ...beside, enter: () => stopHost().then(beside.enter) },
        keep: (part, rec) => keepProc(part.name, rec),
        pause: async () => {
          shutDoor(pauseFile);
          await sleep(300);
        },
        gone,
        steps: behind.map((s) => migrationStep(s, secrets)),
        migrated: async () => {
          const left = await schemasLeft(behind);
          if (left.length) throw new Error(`new tables missing: ${left.join(', ')} (${P.logs}/migrate-<name>.log)`);
          if (identityPart) writeFounderPinStamp(STATE, identityPart.env);
        },
        healthy: (part, rec) => waitHealthy(part.name, part.url, rec.pid, 45_000, 50),
      },
    );
    if (apexToo) await startApex();
    say(`  switch: the door was shut for ${(ms / 1000).toFixed(1)} s${behind.length ? `, new tables: ${behind.join(', ')}` : ''}`);
  } catch (err) {
    fail(`switch: ${err.message}`, err.shut ? 1 : 3);
  }
}

async function refuseOtherStack() {
  const was = fs.existsSync(P.marker) ? readJson(P.marker).repo : undefined;
  const procs = readProcs();
  if (was && was !== REPO && Object.values(procs).some(ownedAlive))
    fail(`the stack in ${STATE} runs from ${was}; give this checkout its own LOCAL_STACK_STATE, or leave it unset`);
  for (const [name, ours] of [
    ['postgres', pgRunning()],
    ['nats', ownedAlive(procs.nats)],
    ['edge', ownedAlive(procs.edge)],
    ['customer', ownedAlive(procs.customer)],
  ])
    if (!ours && (await portOpen(PORTS[name]))) portTaken(PORTS[name], name);
}

function stopGoneOwner({ slot, claim }) {
  say(
    `  slot ${slot}: its owner ${claim.repo} is gone (start pid ${claim.pid} ended, no process left in that checkout but its stack); stopping that stack`,
  );
  const env = { ...process.env, LOCAL_STACK_SLOT: String(slot), ...(claim.state ? { LOCAL_STACK_STATE: claim.state } : {}) };
  const r = spawnSync(process.execPath, [SCRIPT, 'stop'], { stdio: 'inherit', env });
  const left = slotClaims()[slot];
  if (!left.live) dropClaim(slot, claim);
  return r.status === 0 && !left.live;
}

function cmdReap(args) {
  const dry = args.includes('--dry-run');
  const json = args.includes('--json');
  const at = args.indexOf('--slot');
  const only = at >= 0 ? Number(args[at + 1]) : null;
  if (at >= 0 && !SLOTS.includes(only)) fail(`--slot must be one of ${SLOTS.join(', ')}`, 2);
  const out = [];
  for (const c of slotClaims()) {
    if (!c.claim || !c.live || (only !== null && c.slot !== only) || !ownerGone(c.claim)) continue;
    const row = { slot: c.slot, repo: c.claim.repo, pid: c.claim.pid, takenAt: c.claim.takenAt ?? null, stopped: false };
    if (!dry) row.stopped = stopGoneOwner(c);
    else if (!json) say(`  slot ${c.slot}: owner ${c.claim.repo} is gone; would stop its stack`);
    out.push(row);
  }
  if (json) process.stdout.write(`${JSON.stringify(out)}\n`);
  else if (!out.length) say('  reap: every stack on this Mac has its owner');
}

function runOnSlot(slot, state) {
  say(`  slot ${slot}: taken for this checkout (ports +${slot * 1000}, state ${state})`);
  const r = spawnSync(process.execPath, [SCRIPT, ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: { ...process.env, LOCAL_STACK_SLOT: String(slot) },
  });
  process.exit(r.status ?? 1);
}

export function ownerGone(
  claim,
  { alive = (pid) => Boolean(readProcessIdentity(pid)), identity = readProcessIdentity, cwds = processCwds, parents = processParents } = {},
) {
  if (!claim?.repo || alive(claim.pid)) return false;
  if (claim.owner?.pid) {
    const id = identity(claim.owner.pid);
    if (id && (!claim.owner.startedAt || Math.abs(id.startedAt - claim.owner.startedAt) < 2000)) return false;
  }
  if (!fs.existsSync(claim.repo)) return true;
  const inCheckout = cwds();
  const ppid = parents();
  if (!inCheckout || !ppid) return false;
  const stack = new Set(stackPids(claim.state ?? ''));
  const ofStack = (pid) => {
    for (let p = pid, n = 0; p > 1 && n < 64; p = ppid.get(p), n++) if (stack.has(p)) return true;
    return false;
  };
  const root = path.resolve(claim.repo);
  return ![...inCheckout].some(([pid, cwd]) => (cwd === root || cwd.startsWith(`${root}/`)) && !ofStack(pid));
}
const LAUNCHERS = new Set([
  'node',
  'pnpm',
  'npm',
  'npx',
  'corepack',
  'zsh',
  'bash',
  'sh',
  'dash',
  'fish',
  'env',
  'nohup',
  'timeout',
  'gtimeout',
  'caffeinate',
  'xargs',
  'make',
  'tee',
  'script',
  'time',
]);
function agentOwner(parents = processParents, names = processNames, identity = readProcessIdentity) {
  const ppid = parents();
  const comm = names();
  if (!ppid || !comm) return null;
  for (let p = ppid.get(process.pid), n = 0; p > 1 && n < 64; p = ppid.get(p), n++)
    if (!LAUNCHERS.has(path.basename(comm.get(p) ?? '').replace(/^-/, ''))) {
      const id = identity(p);
      return id ? { pid: p, startedAt: id.startedAt } : null;
    }
  return null;
}
function processNames() {
  if (readProcessParent(process.pid)) return { get: (pid) => readProcessParent(pid)?.name };
  const r = spawnSync('ps', ['-axo', 'pid=,comm='], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  const out = new Map();
  for (const line of r.stdout.trim().split('\n')) {
    const m = line.trim().match(/^(\d+)\s+(.*)$/);
    if (m) out.set(Number(m[1]), m[2]);
  }
  return out;
}
function processCwds() {
  const r = spawnSync('lsof', ['-n', '-d', 'cwd', '-Fpn'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.error || !r.stdout) return null;
  const out = new Map();
  let pid = 0;
  for (const line of r.stdout.split('\n'))
    if (line[0] === 'p') pid = Number(line.slice(1));
    else if (line[0] === 'n' && pid) out.set(pid, line.slice(1));
  return out;
}
function processParents() {
  if (readProcessParent(process.pid)) return { get: (pid) => readProcessParent(pid)?.parent };
  const r = spawnSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  const out = new Map();
  for (const line of r.stdout.trim().split('\n')) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (pid) out.set(pid, ppid);
  }
  return out;
}

async function takeSlot() {
  const holder = ({ slot, claim, live }) =>
    `${slot}: ${claim && live ? `${claim.repo} (pid ${claim.pid})` : 'a process with no claim on its ports'}`;
  const claims = slotClaims();
  const holds = claims.some((c) => c.claim?.repo === REPO && c.live);
  const asked = agentStart(process.env) && !holds && !cloudSession(process.env, process.platform);
  const change = asked ? { files: changedFiles(), ...branchAndWalks() } : { files: [] };
  const why = startGate({ env: process.env, platform: process.platform, holdsClaim: holds, ...change });
  if (why) fail(why, 3);
  if (asked && process.env.CI !== 'true') say(`  You may not need this stack. ${onGithub(change)}`);
  if (process.env.LOCAL_STACK_SLOT !== undefined || claims.some((c) => c.claim?.repo === REPO)) {
    if (claimSlot(SLOT, { state: STATE, owner: agentOwner() })) return;
    fail(`refusing: slot ${holder(claims[SLOT])} holds it; leave LOCAL_STACK_SLOT unset and the start takes a free slot`);
  }
  const ticket = { pid: process.pid, at: Date.now() };
  const ticketFile = path.join(os.homedir(), '.intafaced', 'slots', 'queue', `${ticket.at}-${ticket.pid}.json`);
  const leave = () => fs.rmSync(ticketFile, { force: true });
  process.once('exit', leave);
  const deadline = ticket.at + QUEUE_MINUTES * 60_000;
  let said = false;
  try {
    for (;;) {
      fs.mkdirSync(path.dirname(ticketFile), { recursive: true, mode: 0o700 });
      if (!fs.existsSync(ticketFile)) fs.writeFileSync(ticketFile, JSON.stringify({ ...ticket, repo: REPO }), { mode: 0o600 });
      const { ahead, dead } = queueTurn(queueTickets(path.dirname(ticketFile)), ticket, pidAlive);
      for (const t of dead) fs.rmSync(t.file, { force: true });
      const shared = process.platform === 'linux' && process.env.CI !== 'true';
      const short = ahead === 0 && shared ? memoryShort(readText('/proc/meminfo') ?? '') : null;
      if (ahead === 0 && !short && (await claimShared(leave))) return;
      const held = slotClaims()
        .filter((c) => SHARED_SLOTS.includes(c.slot))
        .map(holder)
        .join('; ');
      if (Date.now() >= deadline)
        fail(
          `refusing: ${short ? `the machine's memory is short (${short})` : `every slot is held (${held})`} after ${QUEUE_MINUTES} min in the queue. ${onGithub({ files: changedFiles(), ...branchAndWalks() })}`,
        );
      if (!said || (short && said !== 'memory'))
        say(
          `  queued for a shared slot: ${short ? `next, waiting for memory: ${short}` : `${ahead} ahead; held: ${held}`}; it waits up to ${QUEUE_MINUTES} min`,
        );
      said = short ? 'memory' : true;
      await sleep(5000);
    }
  } finally {
    leave();
  }
}

function queueTickets(dir) {
  return fs
    .readdirSync(dir)
    .map((f) => ({ f, m: f.match(/^(\d+)-(\d+)\.json$/) }))
    .filter(({ m }) => m)
    .map(({ f, m }) => ({ at: Number(m[1]), pid: Number(m[2]), file: path.join(dir, f) }));
}
const pidAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
};

function changedFiles() {
  const git = (...args) => spawnSync('git', args, { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const base = git('merge-base', 'origin/main', 'HEAD');
  if (base.status !== 0) return null;
  const diff = git('diff', '--name-only', base.stdout.trim());
  const untracked = git('ls-files', '--others', '--exclude-standard');
  if (diff.status !== 0 || untracked.status !== 0) return null;
  return `${diff.stdout}\n${untracked.stdout}`.split('\n').filter(Boolean);
}

function branchAndWalks() {
  const head = spawnSync('git', ['symbolic-ref', '--short', '-q', 'HEAD'], { cwd: REPO, encoding: 'utf8' });
  const walks = fs.readdirSync(path.join(REPO, 'apps/customer/tests/real-app')).filter((f) => f.endsWith('.pw.mjs'));
  return { branch: head.stdout?.trim() || null, walks };
}

async function claimShared(leave) {
  const take = (c, state) => {
    leave();
    if (c.slot === SLOT) return true;
    runOnSlot(c.slot, state);
  };
  for (const c of slotClaims().filter((x) => SHARED_SLOTS.includes(x.slot))) {
    if (c.claim && c.live) continue;
    const state = localStackState(os.homedir(), { ...process.env, LOCAL_STACK_SLOT: String(c.slot) });
    const marker = path.join(state, 'LOCAL-TEST-STACK.json');
    const oursRunning = fs.existsSync(marker) && readJson(marker).repo === REPO && stackPids(state).some((pid) => readProcessIdentity(pid));
    const { postgres, nats, edge, customer } = slotPorts(c.slot).stack;
    if (!oursRunning && (await Promise.all([postgres, nats, edge, customer].map(portOpen))).some(Boolean)) continue;
    if (!claimSlot(c.slot, { state, owner: agentOwner() })) continue;
    return take(c, state);
  }
  for (const c of slotClaims().filter((x) => SHARED_SLOTS.includes(x.slot))) {
    if (!c.claim || !c.live || c.claim.repo === REPO || !ownerGone(c.claim)) continue;
    stopGoneOwner(c);
    const state = localStackState(os.homedir(), { ...process.env, LOCAL_STACK_SLOT: String(c.slot) });
    if (slotClaims()[c.slot].live || !claimSlot(c.slot, { state, owner: agentOwner() })) continue;
    return take(c, state);
  }
  return false;
}

function refuseFullDisk() {
  const free = freeGb();
  if (free < MIN_FREE_GB) fail(`only ${free.toFixed(1)} GB free on / (need >= ${MIN_FREE_GB} GB so free space stays above 12 GB)`);
}

async function cmdStart(flags) {
  await takeSlot();
  await refuseOtherStack();
  const s2sMode = checkedS2sMode();
  say('INTAFACED local test stack');
  say(`  repo ${REPO}`);
  say(`  state ${STATE}`);
  refuseFullDisk();
  for (const b of [`${PG_BIN}/pg_ctl`, `${PG_BIN}/initdb`, `${PG_BIN}/psql`, `${PG_BIN}/pg_controldata`])
    if (!fs.existsSync(b)) fail(`missing ${b} (install PostgreSQL 16 via Homebrew)`);
  const only = onlyFlag(flags);
  const on = (name) => !profileOff(name);
  const core = DEFAULT_SERVICES.filter(on);
  const missingCore = core.filter((n) => only && !only.includes(n));
  if (missingCore.length && !core.some((n) => ownedAlive(readProcs()[n])))
    fail(`refusing: the journeys need ${core.join(',')} running; add ${missingCore.join(',')} to --only`, 2);
  const profile = stackProfile();
  if (profile) say(`  profile ${profile.name}: ${[...profile.on].join(', ')}; every other service is off`);
  const secrets = loadOrCreateSecrets();
  fs.rmSync(P.cspViolations, { force: true });
  writePrivate(
    P.marker,
    JSON.stringify(
      {
        kind: 'intafaced-local-test-stack',
        warning: 'LOCAL TEST STACK — balances are test funds, not real money',
        repo: REPO,
        ports: PORTS,
        database: { host: HOST, port: PORTS.postgres, name: DB_NAME },
        updatedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
  if (!fs.existsSync(path.join(P.data, 'edge-kill-state.json'))) {
    writePrivate(
      path.join(P.data, 'edge-kill-state.json'),
      `${JSON.stringify({ killed: [], updatedAt: new Date().toISOString() }, null, 2)}\n`,
    );
  }
  adoptEnvCustomerDist();
  const natsBinary = ensureNatsBinary();
  natsBinary.catch(() => {});
  try {
    ensureFounderVaultDraft({ stateDir: STATE, marker: readJson(P.marker), edgeUrl: urlOf('edge'), log: say });
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
  const admin = adminWantedBy(flags, only, readText(P.adminWanted)) && on('admin');
  writePrivate(P.adminWanted, `${admin ? 'on' : 'off'}\n`);
  const buildState = await ensureBuilt(flags.includes('--rebuild'), {
    admin,
    parallelInvitation: on('invitation') && (!only || only.includes('invitation')),
  });
  makeOneFilesReady();
  const again = await settleHost(secrets);
  const wanted = serviceDefs(secrets).filter((d) => (!only || only.includes(d.name)) && on(d.name));
  const staleWanted = wanted.filter((d) => ownedAlive(readProcs()[d.name]) && !onCurrentBuild(readProcs()[d.name], markOf(d)));
  if (staleWanted.length) {
    const procsBefore = readProcs();
    await Promise.all(staleWanted.map((d) => stopForNewBuild(d.name, procsBefore[d.name], markOf(d), PORTS[d.name])));
  }
  const has = (name) => !only || only.includes(name) || again.includes(name);
  if (activeCustomerDist().error || !fs.existsSync(path.join(activeCustomerDist().dir, 'index.html')))
    fail('customer build missing; run with --rebuild');

  if (has('bank') || has(ISSUER) || has(TRANSFERS) || ownedAlive(readProcs().bank)) {
    const bank = serviceDefs(secrets)
      .find((d) => d.name === 'bank')
      ?.env();
    await syncIssuer(bank);
    await syncTransfers(bank);
  }

  const printFooter = () => {
    say('');
    if (!screeningSet()) {
      say('  Edge will refuse money reads: edge.screening_unset, until the owner sets a list');
      say('  (INTAFACED_SANCTIONS_REGIONS / INTAFACED_SANCTIONS_LIST_SOURCE are not set; this script will not invent them.)');
    } else {
      say(
        `  Screening passed through to Edge from ${process.env.INTAFACED_SANCTIONS_REGIONS ? 'your shell' : SCREENING_FILE} (not set by this script).`,
      );
    }
    say('');
    say(`  ${describeCustomerDist()}`);
    const pinned = identityFounderEnv();
    say(
      pinned.IDENTITY_FOUNDER_NITRO_USER_ID && pinned.IDENTITY_FOUNDER_PHANTOM_USER_ID
        ? '  Founders: local_test_founder_a and local_test_founder_b are the identity pair on this stack'
        : '  Founders: pair not pinned (identity and edge must both be up)',
    );
    say(`  Open: ${CUSTOMER_ORIGIN}   (register and sign in)`);
    say(`  Invitation site: ${INVITATION_ORIGIN}   (the public join and partner enquiry forms)`);
    say(`  Founder console: ${ADMIN_ORIGIN}   (local_test_founder_a / _b; credentials in ${FOUNDER_VAULT_NAME})`);
    const consoleRec = readProcs().admin;
    const treasuryUntil = ownedAlive(consoleRec) ? treasuryHeldUntil(consoleRec) : null;
    say(
      treasuryUntil !== null
        ? `  Console treasury doors: LOCAL TEST token on local_test_founder_a's session until ${new Date(treasuryUntil).toISOString()}`
        : '  Console treasury doors: parked (the console holds no LOCAL TEST treasury token)',
    );
    say(`  Stop: pnpm local:stack:stop`);
  };

  // Fast path: when only the Customer frontend rebuilt (or nothing changed) and the whole stack is already
  // alive on current build & settings, verify live health in parallel instead of re-checking every part serially.
  if (buildState.backendFresh && !flags.includes('--rebuild') && !only && !admin && again.length === 0 && staleWanted.length === 0) {
    const procs = readProcs();
    const chain = testChain();
    const vaultPath = path.join(STATE, FOUNDER_VAULT_NAME);
    let vault = null;
    try {
      if (fs.existsSync(vaultPath)) vault = readJson(vaultPath);
    } catch {}
    const foundersReady = Boolean(
      vault &&
      foundersEnrolled(vault) &&
      (vault.founders ?? []).every((f) => f.emailConfirmed === true) &&
      !planFounderIdentityRestart({ enrolled: true, stamp: readFounderPinStamp(STATE), vault }).restartToPin,
    );
    const opsPinned =
      !on('ops') || !opsOutreachEnv().OPS_OUTREACH_CONFIG || procs.ops?.outreachConfig === opsOutreachEnv().OPS_OUTREACH_CONFIG;
    const venuesWanted = userVenueOn() ? userVenueCount(process.env.LOCAL_STACK_USER_VENUE) : 0;
    const retrustPending =
      retrustDecision({
        publicOrigin: publicOrigin(),
        durable: process.env.LOCAL_STACK_PG_DURABLE === '1',
        done: fs.existsSync(path.join(STATE, RETRUST_DONE_FILE)),
      }) === 'run';
    const venuePart = venuesWanted >= 1 ? testVenuePart('test-venue') : null;
    const venueHealth = venuePart && ownedAlive(procs['test-venue']) ? await httpGet(`${urlOf('test-venue')}/health`, 2000) : null;
    const liveParts =
      pgRunning() &&
      ownedAlive(procs.nats) &&
      (!on('protocol') || !anvilBin(process.env) || ownedAlive(procs.chain)) &&
      (!on('customer') || (ownedAlive(procs.customer) && onCurrentBuild(procs.customer, customerPart().extra.build))) &&
      (!on('invitation') || (ownedAlive(procs.invitation) && onCurrentBuild(procs.invitation, invitationPart().extra.build))) &&
      (!on('apex') || (ownedAlive(procs.apex) && onCurrentBuild(procs.apex, scriptMark()))) &&
      (!on('rail-statements') ||
        (ownedAlive(procs['rail-statements']) && onCurrentBuild(procs['rail-statements'], railStatementsPart().extra.build))) &&
      (venuesWanted < 1 ||
        (ownedAlive(procs['test-venue']) &&
          onCurrentBuild(procs['test-venue'], venuePart.extra.build) &&
          venueHealth?.status === 200 &&
          venuePart.answers(venueHealth))) &&
      (venuesWanted < 2 ||
        (ownedAlive(procs['test-venue-b']) && onCurrentBuild(procs['test-venue-b'], testVenuePart('test-venue-b').extra.build))) &&
      (!on('test-wallet-provider') ||
        (ownedAlive(procs['test-wallet-provider']) && onCurrentBuild(procs['test-wallet-provider'], walletProviderPart().extra.build))) &&
      wanted
        .filter((d) => !absentWhy(d.name, chain))
        .every(
          (d) =>
            ownedAlive(procs[d.name]) &&
            onCurrentBuild(procs[d.name], markOf(d)) &&
            ((!restartsOnSettings() && d.name !== 'bank') || onCurrentSettings(procs[d.name], settingsMark(d.env()))),
        );
    if (
      liveParts &&
      foundersReady &&
      opsPinned &&
      !retrustPending &&
      fs.existsSync(P.hostReceipt) &&
      Object.keys(localTestHosts()).length > 0
    ) {
      await natsBinary;
      writePrivate(P.s2sMode, `${s2sMode}\n`);
      say('');
      const [allOk] = await Promise.all([
        healthTable(),
        on('protocol') && ownedAlive(procs.chain) ? catchUpChainClock() : Promise.resolve(),
      ]);
      if (allOk) {
        printFooter();
        return;
      }
      say('  start: fast health check found an unhealthy part; running full start');
    }
  }

  const railStatementsPromise =
    on('rail-statements') && (has('rail-statements') || has('ledger')) ? startRailStatements() : Promise.resolve();
  railStatementsPromise.catch(() => {});
  const earlySitesPromise = Promise.all([
    on('customer') && has('customer') ? startCustomer() : Promise.resolve(false),
    on('invitation') && has('invitation') ? startInvitation() : Promise.resolve(false),
    on('apex') && has('apex') ? startApex() : Promise.resolve(false),
    railStatementsPromise,
  ]);
  earlySitesPromise.catch(() => {});
  let resolvePgReady;
  const pgReady = new Promise((r) => {
    resolvePgReady = r;
  });
  const pgMigratePromise = (async () => {
    await ensurePostgres(secrets);
    resolvePgReady();
    const started = await stopThenMigrate({ wanted, procs: readProcs(), secrets });
    return { toStart: started };
  })();
  const natsPromise = (async () => {
    await natsBinary;
    await startNats();
    await ensureStreams();
  })();
  const chainUp = (async () =>
    on('protocol') && (!only || only.includes('protocol')) ? await startTestChain(secrets, { afterPostgres: pgReady }) : [])();
  const venuesUp = chainUp.then(() => {
    if (!userVenueOn() || !(has('trade') || has('test-venue'))) return;
    const two = userVenueCount(process.env.LOCAL_STACK_USER_VENUE) === 2;
    return Promise.all([startTestVenue(), ...(two ? [startTestVenue('test-venue-b')] : [])]);
  });
  const walletProviderUp = chainUp.then(() =>
    on('test-wallet-provider') && (has('test-wallet-provider') || has('protocol')) ? startTestWalletProvider() : undefined,
  );
  for (const up of [chainUp, venuesUp, walletProviderUp]) up.catch(() => {});

  // Services that never depend on the TEST chain or TEST venue can start the moment Postgres + NATS are ready,
  // overlapping completely with Anvil seeding/loading and venue adapter boot.
  const NON_CHAIN_SERVICES = new Set(['ledger', 'identity', 'notify', 'support', 'ops', 'ws']);
  const bootstrapIdentity =
    on('identity') &&
    has('identity') &&
    on('edge') &&
    has('edge') &&
    runsInHost('identity') &&
    !ownedAlive(readProcs().identity) &&
    !identityFounderEnv().IDENTITY_FOUNDER_NITRO_USER_ID;
  const deferOps =
    on('ops') &&
    has('ops') &&
    !ownedAlive(readProcs().ops) &&
    !opsOutreachEnv().OPS_OUTREACH_CONFIG &&
    on('identity') &&
    on('edge') &&
    has('identity') &&
    has('edge');

  const [{ toStart }] = await Promise.all([pgMigratePromise, natsPromise]);
  writePrivate(P.s2sMode, `${s2sMode}\n`);
  const earlyDefs = wanted.filter((d) => NON_CHAIN_SERVICES.has(d.name) && !(deferOps && d.name === 'ops'));
  const earlyNames = new Set(earlyDefs.map((d) => d.name));
  const earlyServicesPromise = Promise.all(
    earlyDefs.map(async (d) => {
      if (d.name === 'ledger') await railStatementsPromise;
      await startNodeService(d, { standalone: bootstrapIdentity && d.name === 'identity' });
    }),
  );
  earlyServicesPromise.catch(() => {});

  const chainRenewed = await chainUp;
  const renewed = [...chainRenewed, ...again.filter((name) => !wanted.some((d) => d.name === name))];
  await migrateRenewed({ renewed, toStart, secrets });

  const allWanted = withRenewed(wanted, serviceDefs(secrets), renewed).filter((d) => on(d.name) && !(deferOps && d.name === 'ops'));
  const lateNonEdge = allWanted.filter((d) => !earlyNames.has(d.name) && d.name !== 'edge');
  const edgeDef = allWanted.find((d) => d.name === 'edge');
  // Each waits for the helper it asks for at its own start, and for no other.
  const helperOf = { trade: venuesUp, bank: venuesUp, protocol: walletProviderUp };
  const start = async (def) => {
    await helperOf[def.name];
    await startNodeService(def);
  };
  await Promise.all([earlySitesPromise, earlyServicesPromise, venuesUp, walletProviderUp, startServices(lateNonEdge, { start })]);
  const [custStarted, invStarted, apexStarted] = await earlySitesPromise;
  if (edgeDef) await startServices([edgeDef]);
  try {
    await ensureLocalTestFounders();
    if (bootstrapIdentity && !isHostedRec(readProcs().identity) && runsInHost('identity')) {
      await restartIdentity();
    }
    if (deferOps) {
      await startNodeService(serviceDefs(secrets).find((d) => d.name === 'ops'));
    } else if (on('ops') && has('ops')) {
      await pinOpsFounders();
    }
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
  if (
    HOST_SITES.some(has) &&
    (custStarted || invStarted || apexStarted || !fs.existsSync(P.hostReceipt) || Object.keys(localTestHosts()).length === 0)
  )
    await checkLocalTestHosts();
  if (admin && (!only || only.includes('admin'))) await startAdmin(secrets);
  if (admin && (!only || only.includes('admin') || only.includes('team-tls'))) await startTeamTls();
  say('');
  const allOk = await healthTable();
  printFooter();
  if (!allOk) process.exit(1);
}

export function stopNames(names) {
  return [
    ...new Set([
      ...names,
      ...(names.includes('admin') ? ['team-tls'] : []),
      ...(names.includes('bank') ? ['bank-2', ISSUER, TRANSFERS] : []),
    ]),
  ];
}

async function cmdStop(names = []) {
  const procs = readProcs();
  const order = [
    'team-tls',
    'admin',
    'apex',
    'invitation',
    'customer',
    ...serviceNames().map((name) => `${name}-2`),
    ...serviceNames().reverse(),
    'chain',
    'rail-statements',
    'test-venue',
    'test-venue-b',
    'test-wallet-provider',
    ISSUER,
    TRANSFERS,
    'nats',
  ];
  const only = names.length ? stopNames(names) : null;
  if (!only || HOST_SITES.some((name) => only.includes(name))) fs.rmSync(P.hostReceipt, { force: true });
  if (!only && Object.values(procs).some(isHostedRec)) {
    if (isHostedRec(procs.chain)) await keepChainNow(procs.chain);
    const count = await shutdownHost();
    say(`  host (${count} services): stopped`);
  }
  const currentProcs = readProcs();
  let bad = false;
  for (const name of order) {
    if (only && !only.includes(name)) continue;
    const rec = currentProcs[name];
    if (!rec) continue;
    if (rec.pid && psCommand(rec.pid) && !ownedAlive(rec)) {
      say(`  ${name}: pid ${rec.pid} no longer matches the recorded command line or start time, refusing to signal it`);
      bad = true;
      continue;
    }
    if (name === 'chain') await keepChainNow(rec);
    say(`  ${name}: ${await stopProc(name, rec)}`);
  }
  if (only) {
    if (bad) process.exit(1);
    return;
  }
  if (pgRunning()) {
    const r = pgServerTool('pg_ctl', ['-D', P.pgdata, '-m', 'fast', '-w', 'stop'], { encoding: 'utf8', env: baseEnv() });
    say(`  postgres: ${r.status === 0 ? 'stopped' : `stop failed: ${r.stderr.trim()}`}`);
    if (r.status !== 0) bad = true;
    else writePostgresMark(STATE, null);
  } else {
    say('  postgres: not running');
  }
  fs.rmSync(P.adminWanted, { force: true });
  say('  Data is kept in the state directory. Start again with: pnpm local:stack');
  if (bad) process.exit(1);
  releaseSlot();
}

/** How long the ledger gets to finish what it is posting. Whatever it hasn't posted by then Postgres takes back as a whole. */
const LEDGER_ENDS_MS = 1_500;
/**
 * The machine is going down and gives everything of its user a few seconds together: the ledger first, then Postgres with a checkpoint of its
 * own, and nothing else, because only these two hold what has to be there again. The records stay, so the next start finds what has gone.
 */
async function cmdPark() {
  const began = Date.now();
  const procs = readProcs();
  const ledgers = ['ledger', 'ledger-2'].map((name) => procs[name]).filter((rec) => rec && ownedAlive(rec));
  for (const rec of ledgers) process.kill(rec.pid, 'SIGTERM');
  const ended = () => !ledgers.some(stillRuns);
  while (!ended() && Date.now() - began < LEDGER_ENDS_MS) await sleep(25);
  say(`  ledger: ${ledgers.length === 0 ? 'not running' : ended() ? 'stopped' : 'still at work, and Postgres goes without it'}`);
  if (!pgRunning()) return say('  postgres: not running');
  const r = pgServerTool('pg_ctl', ['-D', P.pgdata, '-m', 'fast', '-w', 'stop'], { encoding: 'utf8', env: baseEnv() });
  if (r.status !== 0) fail(`postgres: stop failed: ${r.stderr.trim()}`);
  writePostgresMark(STATE, null);
  say(`  postgres: stopped, ${Date.now() - began} ms after the first word`);
}

function cmdPlan(flags) {
  validS2sMode();
  const defs = serviceDefs(PLAN_SECRETS);
  const procs = fs.existsSync(P.procs) ? readProcs() : {};
  const services = defs.map((d) => ({
    name: d.name,
    port: Number(d.env().HTTP_PORT),
    url: `http://${HOST}:${d.env().HTTP_PORT}`,
    schema: SCHEMAS.find((s) => s === d.name) ?? null,
    rust: Boolean(d.rust),
    running: ownedAlive(procs[d.name]),
    onCurrentBuild: onCurrentBuild(procs[d.name], markOf(d)),
  }));
  const edgeEnv = defs.find((d) => d.name === 'edge').env();
  const edgeUpstreams = Object.fromEntries(Object.entries(EDGE_UPSTREAMS).map(([k, service]) => [k, { url: edgeEnv[k], service }]));
  const act = activeCustomerDist();
  const bp = buildPlan(flags.includes('--rebuild'), act);
  const customer = { source: act.source, dir: act.dir ?? null, error: act.error ?? null, wouldBuild: bp.customer };
  const build = { backend: bp.backend, customer: bp.customer, head: bp.head, edits: bp.edits !== '' };
  if (flags.includes('--json'))
    return say(
      JSON.stringify(
        { host: HOST, stateDir: STATE, services, edgeUpstreams, backendPackages: BACKEND_PKGS, schemas: SCHEMAS, customer, build },
        null,
        2,
      ),
    );
  say('INTAFACED local test stack, plan (nothing is started or changed)');
  for (const sv of services)
    say(
      `  ${sv.name.padEnd(11)}${String(sv.port).padEnd(7)}${(sv.schema ?? 'no database').padEnd(13)}${sv.running ? 'running' : 'not running'}`,
    );
  say(`  ${describeCustomerDist()}`);
  say(`  Customer build on next start: ${bp.customer ? 'yes' : 'no'}`);
  say('  Edge upstreams:');
  for (const [k, v] of Object.entries(edgeUpstreams)) say(`    ${k.padEnd(16)}${v.service}`);
}

function restartNames() {
  return [
    ...serviceNames(),
    'rail-statements',
    'test-wallet-provider',
    ISSUER,
    TRANSFERS,
    'customer',
    'invitation',
    'apex',
    'admin',
    'team-tls',
  ];
}

/**
 * Starts processes again that ended by themselves, each alone and as it was: nothing is built, moved or stopped, so it takes seconds and the
 * others keep answering. One that runs is left alone. What can't be started alone (a hosted unit, NATS, the TEST chain) exits 2: that
 * takes a whole `start`.
 */
export async function cmdRevive(
  names,
  {
    take = takeSlot,
    refuse = refuseOtherStack,
    procs = readProcs,
    alive = ownedAlive,
    defs = () => serviceDefs(readJson(P.secrets)),
    service = startNodeService,
    venue = startTestVenue,
    issuer = syncIssuer,
    transfers = syncTransfers,
    origin = publicOrigin(),
    customer = startCustomer,
    hosted = runsInHost,
    refused = fail,
  } = {},
) {
  if (names.length === 0) return refused('revive needs the names of processes that ended', 2);
  checkedS2sMode();
  await take();
  await refuse();
  const known = defs();
  const requested = names.includes('bank') || names.includes(ISSUER) || names.includes(TRANSFERS);
  const pair = requested && issuerHere(origin);
  if (requested && !pair) {
    if (procs()[ISSUER]) await issuer(undefined);
    if (procs()[TRANSFERS]) await transfers(undefined);
  }
  const bank = pair ? known.find((d) => d.name === 'bank')?.env?.() : undefined;
  const closed = bank?.RAIL_ISSUER_STATUS === 'unavailable';
  const transfersClosed = bank?.RAIL_BANK_STATUS === 'unavailable';
  const restartBank = pair && (Boolean(procs().bank?.cardClosed) !== closed || Boolean(procs().bank?.transfersClosed) !== transfersClosed);
  const start = (name) => {
    const def = known.find((d) => d.name === name);
    if (name === ISSUER && pair) return () => issuer(bank);
    if (name === TRANSFERS && pair) return () => transfers(bank);
    if (name === 'bank' && def && bank) return () => service({ ...def, env: () => bank });
    if (/^test-venue(-b)?$/.test(name)) return () => venue(name);
    if (name === 'customer') return () => customer();
    return def && (def.rust || !hosted(name)) ? () => service(def) : null;
  };
  // Start both adapters and the bank with the same snapshot. A change
  // on either side must also update a bank that is still running.
  const first = [ISSUER];
  if (bank?.RAIL_BANK || transfersClosed) first.push(TRANSFERS);
  const ordered = pair ? [...new Set([...first, ...(restartBank ? ['bank'] : []), ...names])] : names;
  const ended = ordered.filter(
    (name) =>
      !alive(procs()[name]) || (closed && name === ISSUER) || (transfersClosed && name === TRANSFERS) || (restartBank && name === 'bank'),
  );
  const whole = ended.filter((name) => !start(name));
  if (whole.length) return refused(`${whole.join(', ')}: can't be started alone; run a whole start`, 2);
  for (const name of ended) {
    const started = await start(name)();
    say(`  ${name}: ${started === false ? 'closed' : 'started again'}`);
  }
}

async function cmdRestart(
  names,
  { take = takeSlot, refuse = refuseOtherStack, stop = cmdStop, start = cmdStart, adminWanted = () => readText(P.adminWanted) } = {},
) {
  const known = restartNames();
  const bad = names.filter((n) => !known.includes(n));
  if (names.length === 0 || bad.length)
    fail(`restart needs service names from: ${known.join(', ')}${bad.length ? ` (unknown: ${bad.join(', ')})` : ''}`, 2);
  checkedS2sMode();
  await take();
  await refuse();
  await stop(names);
  await start(names.includes('admin') || names.includes('team-tls') || adminWanted() !== 'off' ? [] : ['--no-admin']);
}

const customerWsUpstream = () => (process.env.LOCAL_STACK_WS_UPSTREAM === 'off' ? '' : urlOf('ws'));

const HOST_SITES = ['customer', 'invitation', 'apex'];

export function localTestHosts(env = process.env) {
  if (env.LOCAL_STACK_HOSTS === 'off') return {};
  return { INTAFACED_APEX_HOST: APEX_ORIGIN, INTAFACED_APP_HOST: CUSTOMER_ORIGIN, INTAFACED_JOIN_HOST: INVITATION_ORIGIN };
}

async function checkLocalTestHosts() {
  fs.rmSync(P.hostReceipt, { force: true });
  const env = { APP_ENV: 'test', ...localTestHosts() };
  const { ok, hosts, written } = await runHostDispatch({ env, receiptFile: P.hostReceipt, localTest: true });
  for (const host of hosts) {
    say(`  host dispatch (TEST): ${host.role} ${host.host ?? '(not checked)'} ${host.result}${host.detail ? ` (${host.detail})` : ''}`);
  }
  say(`  host dispatch (TEST): ${written ? `receipt ${P.hostReceipt}` : 'no receipt written'}`);
  if (!ok) say('  host dispatch (TEST): exited 1; the Help room shows no host as served');
}

function cmdCspReport(args) {
  if (args.includes('--clear')) {
    fs.rmSync(P.cspViolations, { force: true });
    say('  csp-report: cleared');
    return;
  }
  const rows = fs.existsSync(P.cspViolations)
    ? fs
        .readFileSync(P.cspViolations, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => {
          try {
            return JSON.parse(l);
          } catch {
            return { directive: 'unreadable record line', blocked: l.slice(0, 80), page: '?' };
          }
        })
    : [];
  if (rows.length === 0) {
    say('  csp-report: no Content-Security-Policy violations recorded');
    return;
  }
  const groups = new Map();
  for (const r of rows) {
    const key = `${r.directive} blocked ${r.blocked || '(inline)'}`;
    const g = groups.get(key) ?? { n: 0, pages: new Set(), source: r.source, line: r.line, sample: r.sample };
    g.n++;
    g.pages.add(r.page);
    groups.set(key, g);
  }
  say(`  csp-report: ${rows.length} Content-Security-Policy violation(s), ${groups.size} kind(s)`);
  for (const [key, g] of groups) {
    say(
      `    ${key}  ×${g.n}  on ${[...g.pages].slice(0, 3).join(', ')}${g.source ? `  from ${g.source}:${g.line}` : ''}${g.sample ? `  "${g.sample}"` : ''}`,
    );
    if (process.env.GITHUB_ACTIONS) console.log(`::error title=CSP violation::${key} (×${g.n}) on ${[...g.pages][0]}`);
  }
  if (args.includes('--fail')) process.exit(1);
}

const AMOUNT_RE = /^\d+(\.\d+)?$/;

function localFixtureSecrets() {
  if (!fs.existsSync(P.marker)) fail(`refusing: marker ${P.marker} not found. Start the stack first (pnpm local:stack).`);
  const marker = readJson(P.marker);
  if (marker.kind !== 'intafaced-local-test-stack') fail('refusing: marker file is not a local test stack marker');
  const secrets = readJson(P.secrets);
  if (String(marker.ports?.postgres) !== String(PORTS.postgres)) fail('refusing: database is not on the local test stack port');
  if (!pgRunning()) fail('refusing: the local stack Postgres is not running. Run: pnpm local:stack');
  assertActiveLocalStack({ stateDir: STATE });
  return secrets;
}

function localFixturePerson(who) {
  const secrets = localFixtureSecrets();
  const found = psql(secrets, `SELECT id::text FROM identity.users WHERE email = :'who' OR id::text = :'who'`, {
    db: DB_NAME,
    user: 'svc_identity',
    password: secrets.pgService,
    vars: { who },
    tuples: true,
  })
    .trim()
    .split('\n')
    .filter(Boolean);
  if (found.length !== 1) fail(`no single user "${who}" in the local identity database`);
  return { secrets, userId: found[0] };
}

function cmdExpireEmailConfirmations(args) {
  const [who] = args;
  if (!who) fail('usage: node tooling/scripts/local-test-stack.mjs expire-email-confirmations <email-or-userId>', 2);
  const { secrets, userId } = localFixturePerson(who);
  const moved = psql(
    secrets,
    `UPDATE identity.email_confirmation_proofs
        SET created_at = created_at - (expires_at - now()) - interval '1 minute',
            expires_at = now() - interval '1 minute'
      WHERE user_id = :'uid' AND consumed_at IS NULL AND expires_at > now() RETURNING id`,
    { db: DB_NAME, user: 'svc_identity', password: secrets.pgService, vars: { uid: userId }, tuples: true },
  )
    .trim()
    .split('\n')
    .filter((line) => /^[0-9a-f-]{36}$/.test(line));
  say(`  ${moved.length} open email confirmation link(s) of ${who} now expired (LOCAL TEST fixture)`);
}

async function cmdSeedOwnRecord(rawArgs) {
  const args = [...rawArgs];
  const option = (name) => {
    const at = args.indexOf(name);
    if (at === -1) return undefined;
    const value = args[at + 1];
    args.splice(at, 2);
    return value;
  };
  const flag = (name) => {
    const at = args.indexOf(name);
    if (at !== -1) args.splice(at, 1);
    return at !== -1;
  };
  const ref = option('--ref');
  const ledgerOnly = flag('--ledger-only');
  const [reporter, place, assetRaw, amountStr] = args;
  const usage =
    'usage: node tooling/scripts/local-test-stack.mjs seed-own-record <venue|partner> <place> <ASSET> <amount> --ref <id> [--ledger-only]';
  if (!['venue', 'partner'].includes(reporter) || !place || !assetRaw || !amountStr || !ref) fail(usage, 2);
  if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(place)) fail(`place must be a lower-case id (got "${place}")`, 2);
  if (!/^[A-Za-z0-9-]{4,48}$/.test(ref)) fail('--ref must be 4-48 letters, digits or dashes', 2);
  const asset = assetRaw.toUpperCase();
  if (!/^[A-Z0-9]{2,12}$/.test(asset)) fail(`bad asset id: ${assetRaw}`, 2);
  if (!AMOUNT_RE.test(amountStr)) fail(`amount must be a plain decimal string like 5 or 2.5 (got "${amountStr}")`, 2);
  if (!fs.existsSync(P.marker)) fail(`refusing: marker ${P.marker} not found. Start the stack first (pnpm local:stack).`);
  if (readJson(P.marker).kind !== 'intafaced-local-test-stack') fail('refusing: marker file is not a local test stack marker');
  if (!ownedAlive(readProcs().ledger)) fail('refusing: the local stack ledger is not running. Run: pnpm local:stack');
  assertActiveLocalStack({ stateDir: STATE, services: ['ledger'] });
  const secrets = readJson(P.secrets);
  const load = (pkg) => import(pathToFileURL(path.join(REPO, 'packages', pkg, 'dist', 'index.js')).href);
  let ledgerClient, contracts;
  try {
    [ledgerClient, contracts] = await Promise.all([load('ledger-client'), load('contracts')]);
  } catch (err) {
    fail(`packages are not built (${err.message}). Run: pnpm local:stack --rebuild`);
  }
  const { recipes, parseAmount, formatAmount } = ledgerClient;
  let request;
  try {
    const amount = parseAmount(amountStr);
    request =
      reporter === 'venue'
        ? recipes.builderFeeEarn({
            venueId: place,
            venueAccount: 'local-test',
            fillId: `TEST-${ref}`,
            assetId: asset,
            amount,
            userId: 'local-test',
          })
        : recipes.partnerFeeEarn({
            partnerId: place,
            module: 'merchant',
            paymentId: `TEST-${ref}`,
            assetId: asset,
            grossAmount: amount,
            rate: { bps: 10000 },
          });
  } catch (err) {
    fail(`ledger refused the record: ${err.message}`, 2);
  }
  let reported = null;
  if (!ledgerOnly) {
    try {
      reported = recordOwnReport(STATE, { reporter, place, key: request.idempotencyKey, assetId: asset, amount: `-${amountStr}` });
    } catch (err) {
      fail(`the TEST ${reporter} refused the record: ${err.message}`, 2);
    }
  }
  const wire = {
    idempotencyKey: request.idempotencyKey,
    module: request.module,
    reason: request.reason,
    meta: { ...request.meta, label: 'LOCAL TEST — not real money' },
    entries: request.entries.map((e) => ({ account: e.account, direction: e.direction, amount: formatAmount(e.amount) })),
  };
  const raw = JSON.stringify(wire);
  const res = await fetch(`${urlOf('ledger')}/trpc/post`, {
    redirect: 'error',
    method: 'POST',
    headers: { 'content-type': 'application/json', ...contracts.serviceAuthHeadersForBody('local-test-fund', secrets.internal, raw) },
    body: raw,
  });
  const text = await res.text();
  if (!res.ok) fail(`ledger post refused (${res.status}): ${text.slice(0, 400)}`);
  const posted = JSON.parse(text);
  say(`TEST own record booked through the real ledger (${request.reason}, not real money)`);
  say(`  ${reporter}    ${place}${ledgerOnly ? '   (no line from the reporter: --ledger-only)' : ''}`);
  say(`  owed      ${amountStr} ${asset}`);
  say(`  key       ${request.idempotencyKey}`);
  if (reported) say(`  reported  ${reported.at}   (the TEST ${reporter}'s own line)`);
  say(`  ledger tx ${posted.txId ?? JSON.stringify(posted)}`);
}

export function localTestServiceEnvs(secrets = PLAN_SECRETS, options) {
  return serviceDefs(secrets, options).map((service) => ({ name: service.name, env: service.env() }));
}

function runningAsCli() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return fs.realpathSync(entry) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

function cmdAgeAddresses(args) {
  const [who, hoursRaw] = args;
  if (!who || !/^[1-9]\d{0,3}$/.test(hoursRaw ?? ''))
    fail('usage: node tooling/scripts/local-test-stack.mjs age-addresses <email-or-userId> <whole hours, 1 to 9999>', 2);
  if (!fs.existsSync(P.marker)) fail(`refusing: marker ${P.marker} not found. Start the stack first (pnpm local:stack).`);
  const marker = readJson(P.marker);
  if (marker.kind !== 'intafaced-local-test-stack') fail('refusing: marker file is not a local test stack marker');
  if (!pgRunning()) fail('refusing: the local stack Postgres is not running. Run: pnpm local:stack');
  const secrets = readJson(P.secrets);
  const ids = psql(secrets, `SELECT id::text FROM identity.users WHERE email = :'who' OR id::text = :'who'`, {
    db: DB_NAME,
    user: 'svc_identity',
    password: secrets.pgService,
    vars: { who },
    tuples: true,
  })
    .trim()
    .split('\n')
    .filter(Boolean);
  if (ids.length !== 1) fail(`"${who}" matches ${ids.length} users in the local identity database`);
  const moved = psql(
    secrets,
    `WITH moved AS (UPDATE bank.user_withdraw_destinations
        SET created_at = created_at - make_interval(hours => :'hours'::int), updated_at = updated_at - make_interval(hours => :'hours'::int)
      WHERE user_id = :'user' AND origin = 'customer' RETURNING 1) SELECT count(*) FROM moved`,
    { db: DB_NAME, user: 'svc_bank', password: secrets.pgService, vars: { user: ids[0], hours: hoursRaw }, tuples: true },
  ).trim();
  say(`  LOCAL TEST: ${moved} saved address(es) of ${who} moved back ${hoursRaw} hours`);
}

if (runningAsCli()) await runCli();

async function runCli() {
  const [cmd = 'start', ...rest] = process.argv.slice(2);
  const borrowed = ['start', 'plan', 'reap'].includes(cmd) || cmd.startsWith('__') ? null : anotherCheckoutsStack();
  if (borrowed) fail(borrowed);
  if (cmd === '__serve-customer') serveCustomer(Number(rest[0]) || PORTS.customer);
  else if (cmd === '__serve-invitation') serveCustomer(PORTS.invitation, SITES.invitation);
  else if (cmd === '__serve-apex') serveCustomer(PORTS.apex, SITES.apex);
  else if (cmd === '__serve-admin') await serveAdmin();
  else if (cmd === '__serve-team-tls')
    await serveTeamTls({ host: HOST, port: PORTS['team-tls'], target: ADMIN_ORIGIN, ...ensureTestCert(P.tls) });
  else if (cmd === '__serve-rail-statements') serveRailStatements({ host: HOST, port: PORTS['rail-statements'], stateDir: STATE });
  else if (cmd === '__serve-test-card-issuer' || cmd === '__serve-test-transfer-bank') {
    const card = cmd === '__serve-test-card-issuer';
    const name = card ? ISSUER : TRANSFERS;
    for (let n = 0; n < 100 && readProcs()[name]?.pid !== process.pid; n++) await sleep(25);
    if (readProcs()[name]?.pid !== process.pid) throw new Error('Unregistered TEST adapter.');
    const settings = card ? issuerSettings() : transferSettings();
    if (
      Object.entries(settings).some(([k, v]) => process.env[k] !== v) ||
      (card && process.env.TEST_CARD_BANK_URL !== urlOf('bank')) ||
      (card ? process.env.TEST_ISSUER_FILE : process.env.TEST_BANK_FILE) !== path.join(P.data, name + '.sqlite')
    )
      throw new Error('Use this stack’s TEST adapter.');
    prepareAdapterFiles(STATE, name, false);
    if (card) await import('../../packages/pretend-rails/src/issuer.mjs');
    else await import('../../packages/pretend-rails/src/bank.mjs');
    setInterval(() => {
      try {
        prepareAdapterFiles(STATE, name, false);
      } catch {
        fail('The TEST adapter files have changed. Payments through it are closed.');
      }
    }, 1000).unref();
  } else if (cmd === '__serve-test-wallet-provider')
    await serveTestWalletProvider({
      host: HOST,
      port: PORTS['test-wallet-provider'],
      appEnv: process.env.APP_ENV,
      origins: [CUSTOMER_ORIGIN, CUSTOMER_LOCALHOST_ORIGIN, ...(publicOrigin() ? [publicOrigin()] : [])],
      stateFile: path.join(STATE, 'test-wallet-provider.json'),
      rpcUrl: `http://${HOST}:${CHAIN_PORTS.anvil}`,
      rpcUrls: walletNodeUrls(process.env.TEST_WALLET_PROVIDER_RPC_URLS),
      noPasskey: process.env.TEST_WALLET_PROVIDER_NO_PASSKEY === 'on',
      asks: walletAsks(),
    });
  else if (cmd === '__serve-test-venue') await serveTestVenue(helperArgsFor('test-venue', process.env));
  else if (cmd === '__serve-test-venue-b')
    await serveTestVenue({
      host: HOST,
      port: PORTS['test-venue-b'],
      appEnv: process.env.APP_ENV,
      chainId: testVenueChainId(process.env.TEST_VENUE_CHAIN_ID),
      second: true,
      id: testVenueId(process.env.TEST_VENUE_ID),
    });
  else if (cmd === 'start' && rest[0] === 'customer-dist') cmdCustomerDist(rest.slice(1));
  else if (cmd === 'start' && rest[0] === 'journey') await (await import('./journey-local.mjs')).main(rest.slice(1));
  else if (cmd === 'start' && rest[0] === 'verify') await (await import('./verify-app.mjs')).main(rest.slice(1));
  else if (cmd === 'start') await cmdStart(rest);
  else if (cmd === 'build') await cmdBuild(rest);
  else if (cmd === 'switch') await cmdSwitch(rest);
  else if (cmd === 'stop') await cmdStop(rest);
  else if (cmd === 'park') await cmdPark();
  else if (cmd === 'reap') cmdReap(rest);
  else if (cmd === 'plan') cmdPlan(rest);
  else if (cmd === 'csp-report') cmdCspReport(rest);
  else if (cmd === 'restart') await cmdRestart(rest);
  else if (cmd === 'revive') await cmdRevive(rest);
  else if (cmd === 'second-worker') await cmdSecondWorker(rest);
  else if (cmd === 'seed-own-record') await cmdSeedOwnRecord(rest);
  else if (cmd === 'expire-email-confirmations') cmdExpireEmailConfirmations(rest);
  else if (cmd === 'age-addresses') cmdAgeAddresses(rest);
  else if (cmd === 'chain-missing') {
    const mends = rest[0] === 'put-right';
    if (rest.length > (mends ? 1 : 0)) fail('chain-missing takes nothing, or put-right', 2);
    if ((await sayMissing(readJson(P.secrets), { block: -1, mends }))?.lines.length === 0)
      say('  chain: it holds all that the rooms count as final');
  } else if (cmd === 'customer-dist') cmdCustomerDist(rest);
  else if (cmd === 'overrides') process.stdout.write(`${JSON.stringify(offOverridden())}\n`);
  else if (cmd === 'status') {
    const ok = await healthTable();
    say('');
    say(`  ${describeCustomerDist()}`);
    process.exit(ok ? 0 : 1);
  } else
    fail(
      `unknown command "${cmd}". Use: start | build | switch | stop | status | overrides | chain-missing | age-addresses | expire-email-confirmations | plan | restart | customer-dist`,
      2,
    );
}
