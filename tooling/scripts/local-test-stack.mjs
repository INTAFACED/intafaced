#!/usr/bin/env node
/**
 * LOCAL TEST STACK — one command, no Docker.
 *
 *   pnpm local:stack                      start (idempotent) and print a health table
 *   pnpm local:stack:stop                 stop only the processes this script started
 *   pnpm local:fund <email|userId> <ASSET> <amount>
 *                                         credit labelled TEST funds through the real ledger
 *   node tooling/scripts/local-test-stack.mjs chain-deposit <address> <ASSET> <amount> <confirmations> --tx <label>
 *                                         deliver a signed TEST chain transfer to a deposit address svc-pay issued
 *   node tooling/scripts/local-test-stack.mjs chain-reorg <address> --tx <label>
 *                                         the TEST chain takes that transfer back (a reorg), as the watcher would report it
 *   node tooling/scripts/local-test-stack.mjs bank-transfer <reference> <CCY> <amount> --tx <label> [--payer <name>]
 *                                         the TEST bank reports a pushed transfer quoting a hosted checkout's reference
 *   node tooling/scripts/local-test-stack.mjs status
 *   node tooling/scripts/local-test-stack.mjs age-addresses <email> <hours>
 *                                         move a TEST account's saved addresses back in time (the cooling-off wait)
 *
 * What it starts, all bound to 127.0.0.1, state in ~/.intafaced/local-test-stack/:
 *   Postgres 16 (own data dir) · NATS JetStream · svc-ledger · svc-identity ·
 *   svc-matching · svc-trade · svc-pay · svc-bank · the services behind the Customer's
 *   More door, Notifications and P2P (svc-token, -p2p, -academy, -support, -market,
 *   -notify, -agents, -quant, -tax, -campaigns) · svc-ops (the outreach intake and CRM) ·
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
 *   node tooling/scripts/local-test-stack.mjs age-linked-accounts <email> <hours>   TEST fixture: past a cooling-off
 *   node tooling/scripts/local-test-stack.mjs expire-address-approvals <email>   TEST fixture: open approval links run out
 *   node tooling/scripts/local-test-stack.mjs expire-email-confirmations <email>   TEST fixture: open email confirmation links run out
 *   node tooling/scripts/local-test-stack.mjs end-security-lock-wait <email>   TEST fixture: an asked-for unlock's wait is over
 *   node tooling/scripts/local-test-stack.mjs expire-deposit-addresses <email>   TEST fixture: open extra deposit addresses expire
 *   node tooling/scripts/local-test-stack.mjs expire-staff-holds <email>   TEST fixture: open staff holds with an expiry reach it
 *   node tooling/scripts/local-test-stack.mjs age-task-progress <email> <campaignId> <days>   TEST fixture: a task campaign's counted events happened days earlier
 *   node tooling/scripts/local-test-stack.mjs seed-notice <email> <tradeId> [--count <n>]   TEST fixture: an old-style escrow notice (or n of them)
 *   node tooling/scripts/local-test-stack.mjs seed-withdrawal <email> <ASSET> <amount> --state <s> --ref <label> [--count <n>] [--failure-code <code>]   TEST fixture: a withdrawal in that state, sent and failed included (or n requested ones)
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
import {
  apiSecurityHeaders,
  lookSecurityHeaders,
  securityHeaders,
  signingSecurityHeaders,
} from '../../apps/customer/deployment/render-security-headers.mjs';
import { APEX_DESCRIPTOR_PATH, APEX_PRODUCT } from '../../apps/customer/deployment/host-dispatch.mjs';
import { anvilBin, chainRecordPath, chainStatus, CHAIN_PORTS, GATE_URL, runSeedScript, TEST_CHAIN_ID } from './local-test-chain.mjs';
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
  MAKER_RECORD,
  STACK_START_SETTINGS,
  stackPids,
  stackRecords,
  stackRecordsFile,
  writeStackRecords,
  LOCAL_TEST_DEVICE_KEY,
} from './local-test-facts.mjs';
import { agentStart, memoryShort, QUEUE_MINUTES, queueTurn, SHARED_SLOTS, startGate } from './stack-rule.mjs';
import { buildCommand } from './build-scope.mjs';
import { buildMarks, schemasBehind, sqlFiles, switchParts } from './stack-switch.mjs';
import { marketStatus } from './local-test-market.mjs';
import { serveRailStatements } from './local-test-rail-statements.mjs';
import { recordOwnReport } from './local-test-own-reports.mjs';
import {
  hlSource,
  practiceAccountsFile,
  serveTestVenue,
  testVenueChainId,
  testVenueId,
  testVenueKind,
  userVenueCount,
  userVenueKind,
  liveTestNetworkRefusal,
  LIVE_TEST_NETWORK_SWITCH,
  userVenueSwitchOn,
  venueSimStrictOn,
  walletProviderNodes,
} from './local-test-venue.mjs';
import { serveTestWalletProvider, TEST_WALLET_PROVIDER_CLIENT_PATH, walletNodeUrls } from './local-test-wallet-provider.mjs';
import { ensureTestCert, httpsGetTrusting, serveTeamTls } from './local-test-team-tls.mjs';
import { serveVideoStore } from './local-video-store.mjs';
import { apiEncoding, encodedFiles, sendEncoded } from './static-encoding.mjs';
import academy from './local-stack-services/academy.mjs';
import agents, { AGENTS_EMPTY_CATALOGUE_DB, agentsCatalogueOff, onEmptyAgentsDb } from './local-stack-services/agents.mjs';
import bank from './local-stack-services/bank.mjs';
import edge from './local-stack-services/edge.mjs';
import identity, { confirmLocalFounderEmails } from './local-stack-services/identity.mjs';
import { RETRUST_DONE_FILE, retrustDecision, retrustOldTestAccountsSql } from './local-test-retrust.mjs';
import indexer from './local-stack-services/indexer.mjs';
import ledger from './local-stack-services/ledger.mjs';
import matching from './local-stack-services/matching.mjs';
import miningPool from './local-stack-services/mining-pool.mjs';
import notify, { NOTIFY_EMPTY_NOTICES_DB, notifyNoticesOff, onEmptyNoticesDb } from './local-stack-services/notify.mjs';
import ops from './local-stack-services/ops.mjs';
import p2p from './local-stack-services/p2p.mjs';
import pay from './local-stack-services/pay.mjs';
import protocol from './local-stack-services/protocol.mjs';
import quant from './local-stack-services/quant.mjs';
import support, { SUPPORT_EMPTY_CATALOGUE_DB, onEmptyCatalogueDb, supportCatalogueOff } from './local-stack-services/support.mjs';
import tax from './local-stack-services/tax.mjs';
import campaigns from './local-stack-services/campaigns.mjs';
import dex from './local-stack-services/dex.mjs';
import ws from './local-stack-services/ws.mjs';
import token from './local-stack-services/token.mjs';
import trade from './local-stack-services/trade.mjs';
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
import { RailRecordError, readRail, recordRailMovement } from './local-test-rail-records.mjs';
import { profileEnvFor } from './owner-settings.mjs';
import {
  localStackState,
  localPgBin,
  assertActiveLocalStack,
  processRecordMatches,
  readKernelStart,
  readProcessIdentity,
  postgresProcessMatches,
  postgresMarkFor,
  readPostgresMark,
  writePostgresMark,
  localPgOsUser,
  stackCustodyLayer,
  stackCustodyOff,
  startCustodyLayer,
  custodyOffRefusal,
  DEFAULT_SERVICES,
} from './local-test-state.mjs';
import { lostAccountFiles, pgDurable, pgServerFlags, retireAccountFiles } from './local-test-db-state.mjs';
import { BANNER_HTML, withTestBanner } from '../../apps/customer/deployment/test-banner.mjs';
import { profileOff, stackProfile } from './local-stack-profile.mjs';

const SCRIPT = fileURLToPath(import.meta.url);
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
};

const PORTS = STACK_PORTS;
const HOST = '127.0.0.1';
const CUSTOMER_ORIGIN = `http://${HOST}:${PORTS.customer}`;
const CUSTOMER_LOCALHOST_ORIGIN = `http://localhost:${PORTS.customer}`;
export function publicOrigin(env = process.env) {
  const raw = env.LOCAL_STACK_PUBLIC_ORIGIN?.trim();
  if (!raw) return null;
  let url = null;
  try {
    url = new URL(raw);
  } catch {}
  if (!url || url.protocol !== 'https:' || url.origin !== raw)
    throw new Error(`LOCAL_STACK_PUBLIC_ORIGIN must be one https origin like https://beta.example.com, not "${raw}"`);
  return url.origin;
}
const ADMIN_ORIGIN = `http://${HOST}:${PORTS.admin}`;
const TEAM_TLS_ORIGIN = `https://${HOST}:${PORTS['team-tls']}`;
const INVITATION_ORIGIN = `http://${HOST}:${PORTS.invitation}`;
const APEX_ORIGIN = `http://${HOST}:${PORTS.apex}`;
const DB_NAME = 'intafaced_local_test';
const DB_ADMIN = 'local_test_admin';
const SCHEMAS = [
  'identity',
  'ledger',
  'trade',
  'pay',
  'bank',
  'token',
  'agents',
  'p2p',
  'notify',
  'academy',
  'support',
  'quant',
  'tax',
  'mining_pool',
  'ops',
  'protocol',
  'indexer',
  'campaigns',
];
const SCHEMA_SERVICE = { mining_pool: 'mining-pool' };
const serviceOfSchema = (s) => SCHEMA_SERVICE[s] ?? s;
const STREAM_PREFIX = 'LOCAL_TEST';
const FUND_RAIL = 'local-test';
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
function writePrivate(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, text, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}
const sha256File = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function baseEnv() {
  return {
    PATH: PNPM_PATH,
    HOME: os.homedir(),
    LANG: 'en_US.UTF-8',
    TMPDIR: path.join(STATE, 'tmp'),
    LOCAL_STACK_STATE: STATE,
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
  'payCryptoWebhook',
  'payCardWebhook',
  'payBankTransferWebhook',
  'identityTotp',
  'identityFlowSubject',
  'identitySigninChallenge',
  'notifyStatusLink',
  'notifyVerifyCode',
  'notifySupportService',
  'notifyTelegramWebhook',
  'supportGuestAddress',
  'academyVideoStore',
  'payKybDocKey',
  'payTravelRuleKey',
  'payWebhookSecretKey',
  'identityApiKeySigning',
  'identityKycDoc',
  'identityPayQr',
  'tradeVipProofKey',
  'tradeAgentKeySeed',
];

export const LOCAL_TEST_SECRET_SLOTS = [...SECRET_NAMES, 'adminSession', 'edgePrincipalPrivateKey'];

function edgePrincipalPublicKeyFromPrivate(privateKey) {
  const priv = crypto.createPrivateKey({ key: Buffer.from(privateKey, 'base64url'), format: 'der', type: 'pkcs8' });
  if (priv.asymmetricKeyType !== 'ed25519') throw new Error('EDGE_PRINCIPAL_PRIVATE_KEY must be an Ed25519 key');
  return crypto.createPublicKey(priv).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');
}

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
  'svc-academy',
  'svc-agents',
  'svc-bank',
  'svc-campaigns',
  'svc-edge',
  'svc-identity',
  'svc-ledger',
  'svc-matching',
  'svc-mining-pool',
  'svc-notify',
  'svc-ops',
  'svc-p2p',
  'svc-pay',
  'svc-protocol',
  'svc-quant',
  'svc-support',
  'svc-tax',
  'svc-token',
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
  if (mode !== 'dual') throw new Error(`LOCAL_STACK_S2S must be off or dual (keypair would refuse the local fund and seed scripts)`);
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
/** LOCAL TEST maintenance ladder for the TEST perpetual (TRADE_FUTURES_LADDER_POLICY). Same numbers as
 * services/svc-trade/src/futures/ladder-policy.test-harness.ts: coarse on purpose, never an owner D3 table. */
export const TEST_FUTURES_LADDER_POLICY = Object.freeze({
  tiers: [
    { uptoDepthBps: 500, maintenanceBps: 50 },
    { uptoDepthBps: 2_000, maintenanceBps: 100 },
    { uptoDepthBps: 5_000, maintenanceBps: 250 },
    { uptoDepthBps: Number.MAX_SAFE_INTEGER, maintenanceBps: 500 },
  ],
  marginCallBps: 12_000,
  targetBps: 15_000,
  maxTrancheBps: 2_500,
});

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

function spawnProc(name, argv, env, cwd, extra = {}) {
  if (name === MAKER_RECORD) throw new Error(`refusing: ${name} names the TEST market maker's record, not a service`);
  const logPath = path.join(P.logs, `${name}.log`);
  const fd = fs.openSync(logPath, 'a', 0o600);
  const child = spawn(argv[0], argv.slice(1), { cwd, env, detached: true, stdio: ['ignore', fd, fd] });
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
    ...(env?.LEDGER_CUSTODY_LAYER ? { custodyLayer: env.LEDGER_CUSTODY_LAYER } : {}),
    ...extra,
  };
}

const keepProc = (name, rec) => writeProcs({ ...readProcs(), [name]: rec });

export function startProc(name, argv, env, cwd, extra = {}) {
  const rec = spawnProc(name, argv, env, cwd, extra);
  keepProc(name, rec);
  return rec.pid;
}

async function stopProc(name, rec) {
  if (!ownedAlive(rec)) return 'not running';
  process.kill(rec.pid, 'SIGTERM');
  for (const until = Date.now() + 10_000; Date.now() < until; await sleep(50)) if (!stillRuns(rec)) return 'stopped';
  if (ownedAlive(rec)) process.kill(rec.pid, 'SIGKILL');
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

function ensurePostgres(secrets) {
  if (!pgDurable() && fs.existsSync(path.join(P.pgdata, 'PG_VERSION')) && !pgRunning() && !pgCleanlyStopped()) {
    say('  postgres: the data directory was not stopped cleanly; without crash durability it is made again');
    fs.rmSync(P.pgdata, { recursive: true, force: true });
  }
  if (!fs.existsSync(path.join(P.pgdata, 'PG_VERSION'))) {
    say('  postgres: first run, initialising a dedicated data directory');
    const pwfile = path.join(STATE, 'tmp', 'pg-admin.pw');
    writePrivate(pwfile, `${secrets.pgAdmin}\n`);
    if (PG_OS_USER) fs.chmodSync(path.join(STATE, 'tmp'), 0o711);
    preparePgPaths([pwfile]);
    const r = pgServerTool(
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
      ],
      { encoding: 'utf8', env: baseEnv() },
    );
    fs.rmSync(pwfile, { force: true });
    if (r.status !== 0) fail(`initdb failed: ${(r.stderr || r.stdout).slice(0, 500)}`);
  }
  if (!pgRunning()) {
    preparePgPaths();
    const r = pgServerTool(
      'pg_ctl',
      [
        '-D',
        P.pgdata,
        '-l',
        path.join(P.logs, 'postgres.log'),
        '-o',
        `-p ${PORTS.postgres} -h ${HOST} -k ${P.run} ${pgServerFlags()}`.trim(),
        '-w',
        'start',
      ],
      { encoding: 'utf8', env: baseEnv() },
    );
    if (r.status !== 0) fail(`pg_ctl start failed (port ${PORTS.postgres} busy?): ${(r.stderr || r.stdout).slice(0, 500)}`);
  }
  markPostgres();
  const exists = psql(secrets, `SELECT 1 FROM pg_database WHERE datname = '${DB_NAME}'`, { tuples: true }).trim();
  if (!exists) psql(secrets, `CREATE DATABASE ${DB_NAME}`);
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
  psql(secrets, `CREATE EXTENSION IF NOT EXISTS citext; CREATE EXTENSION IF NOT EXISTS pgcrypto;\n${roleSql}`, { db: DB_NAME });
}

function ensureNatsBinary() {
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
    if (sha256File(P.nats) !== rec.binarySHA256) fail(`NATS binary changed since it was verified: ${P.nats}`);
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
  'svc-pay',
  'svc-token',
  'svc-p2p',
  'svc-notify',
  'svc-support',
  'svc-quant',
  'svc-mining-pool',
  'svc-ops',
  'svc-protocol',
  'svc-indexer',
  'svc-campaigns',
  'svc-ws',
];

function gitHead() {
  const r = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: REPO, encoding: 'utf8' });
  return r.stdout.trim();
}

function pnpmRun(spawner, args, label, extraEnv, cmd = 'pnpm') {
  const logPath = path.join(P.logs, `${label}.log`);
  const fd = fs.openSync(logPath, 'w', 0o600);
  const result = spawner(cmd, args, { cwd: REPO, env: { ...baseEnv(), ...extraEnv }, stdio: ['ignore', fd, fd] });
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

function runPnpmAsync(args, label, extraEnv = {}, cmd = 'pnpm') {
  const { fd, result: child, failed } = pnpmRun(spawn, args, label, extraEnv, cmd);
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

async function inPool(items, limit, task) {
  const queue = [...items];
  const lane = async () => {
    while (queue.length) await task(queue.shift());
  };
  await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, lane));
}

const SOURCE_PATHS = ['services', 'packages', 'apps/customer', 'pnpm-lock.yaml'];

function sourceUnchangedSince(oldHead, head, paths = SOURCE_PATHS, repo = REPO) {
  if (!oldHead) return false;
  if (oldHead === head) return true;
  const r = spawnSync('git', ['diff', '--quiet', oldHead, head, '--', ...paths], { cwd: repo });
  return r.status === 0;
}

const RUNTIME_STATE = ['services/*/.data/**', 'packages/venue-hyperliquid/recordings/**'];

function worktreeEdits(paths, exclude = [], repo = REPO) {
  const spec = [...paths, ...[...exclude, ...RUNTIME_STATE].map((p) => `:(exclude,glob)${p}`)];
  const status = spawnSync('git', ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', ...spec], { cwd: repo });
  if (status.status !== 0 || status.error) return `unreadable:${Date.now()}`;
  if (status.stdout.length === 0) return '';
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
  return hash.digest('hex');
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
const scriptMark = () => (marks ??= buildMarks(REPO)).script();

async function stopForNewBuild(name, rec, build, port, settings) {
  if (!ownedAlive(rec)) return;
  const why = restartReason(rec, build, settings);
  if (!why) return;
  say(`  ${name}: restarting onto ${why}`);
  await stopProc(name, rec);
  for (let i = 0; i < 50 && (await portOpen(port)); i++) await sleep(200);
}

const distOf = (pkg) => path.join(REPO, 'services', pkg, 'dist', 'index.js');

const CUSTOMER_DIST_ENV = 'LOCAL_STACK_CUSTOMER_DIST';

const insideDir = (dir, file) => file === dir || file.startsWith(dir + path.sep);

function checkCustomerDist(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return { error: 'no folder given' };
  if (!path.isAbsolute(raw)) return { error: `the folder must be an absolute path starting with "/" (got "${raw}")` };
  const dir = path.resolve(raw);
  let real;
  try {
    real = fs.realpathSync(dir);
    if (!fs.statSync(real).isDirectory()) return { error: `${dir} is not a folder` };
  } catch {
    return { error: `${dir} does not exist` };
  }
  let home = os.homedir();
  try {
    home = fs.realpathSync(home);
  } catch {}
  if (!real.startsWith(home + path.sep))
    return { error: `${dir} is not inside your home folder (${home}); only folders under it are allowed` };
  const hidden = path
    .relative(home, real)
    .split(path.sep)
    .find((seg) => seg.startsWith('.'));
  if (hidden) return { error: `${dir} is inside a hidden folder (${hidden}); those are never served` };
  try {
    if (!fs.statSync(path.join(real, 'index.html')).isFile()) throw new Error('not a file');
    if (!insideDir(real, fs.realpathSync(path.join(real, 'index.html')))) throw new Error('index.html points outside');
  } catch {
    return { error: `${dir} has no index.html, so it is not a built Customer app` };
  }
  if (fs.existsSync(path.join(real, 'package.json')))
    return { error: `${dir} contains package.json, so it looks like a source folder, not a build output` };
  return { dir: real };
}

function customerDistChoice() {
  const env = process.env[CUSTOMER_DIST_ENV];
  if (env !== undefined && env !== '') return { source: 'env', raw: env };
  try {
    return { source: 'saved', raw: readJson(P.customerDistFile).path };
  } catch (e) {
    if (e?.code === 'ENOENT') return { source: 'own' };
    return { source: 'saved', raw: undefined };
  }
}

function activeCustomerDist() {
  const c = customerDistChoice();
  if (c.source === 'own') return { source: 'own', dir: P.customerDist };
  const v = checkCustomerDist(c.raw);
  return v.error ? { source: c.source, error: v.error } : { source: c.source, dir: v.dir };
}

function describeCustomerDist() {
  const a = activeCustomerDist();
  if (a.source === 'own') return `customer app: this checkout's own build (${P.customerDist})`;
  const from = a.source === 'env' ? `${CUSTOMER_DIST_ENV} in your shell` : 'saved by "customer-dist"';
  if (a.error) return `customer app: OVERRIDE UNUSABLE (${from}): ${a.error}. Fix it or run: pnpm local:stack customer-dist --clear`;
  return `customer app: ${a.dir}  (override, ${from}; never rebuilt or overwritten)`;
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

const betaVoltBuild = () => process.env.INTAFACED_BETA_VOLT_ONLY === '1';

function ownCustomerDistOk(stamp, { indexExists, teamUrl = TEAM_TLS_ORIGIN, betaVolt = betaVoltBuild() }) {
  return (
    indexExists && stamp.customerBuilt !== false && stamp.customerTeamUrl === teamUrl && (stamp.customerBetaVolt === true) === betaVolt
  );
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

const OPEN_TAB_MS = 24 * 3600_000;

/** A page opened on the build before this one still loads its rooms by their old names, so those files stay for a day. */
function keepOpenTabsFiles(dist, next) {
  const from = path.join(dist, 'assets');
  if (!fs.existsSync(from)) return;
  const to = path.join(next, 'assets');
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(from)) {
    const file = path.join(from, name);
    const stat = fs.statSync(file);
    if (!stat.isFile() || fs.existsSync(path.join(to, name)) || Date.now() - stat.mtimeMs > OPEN_TAB_MS) continue;
    fs.linkSync(file, path.join(to, name));
  }
}

function swapBuild(next, dist) {
  if (!fs.existsSync(path.join(next, 'index.html'))) throw new Error(`no finished build in ${next}; ${dist} is unchanged`);
  const old = `${dist}-old`;
  fs.rmSync(old, { recursive: true, force: true });
  keepOpenTabsFiles(dist, next);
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

function buildBeside(app, dist, env = {}) {
  const next = `${dist}-next`;
  const tested = testedFront(app);
  if (tested) {
    say(`  build: ${app}: the files GitHub built for this version`);
    fs.rmSync(next, { recursive: true, force: true });
    fs.cpSync(tested, next, { recursive: true });
    return swapBuild(next, dist);
  }
  if (process.env.LOCAL_STACK_BACKEND_PREBUILT !== '1')
    runPnpm(['--filter', `@intafaced/${app}^...`, 'build'], `build-${app}-packages`, env);
  runPnpm(['--filter', `@intafaced/${app}`, 'run', 'build', `--outDir=${next}`, '--emptyOutDir'], `build-${app}`, env);
  swapBuild(next, dist);
}

const INVITATION_SOURCE_PATHS = ['apps/invitation', 'packages', 'pnpm-lock.yaml'];

function ensureInvitationBuilt(rebuild) {
  const head = gitHead();
  const stamp = fs.existsSync(P.buildStamp) ? readJson(P.buildStamp) : {};
  const built = fs.existsSync(path.join(P.invitationDist, 'index.html'));
  const edits = worktreeEdits(INVITATION_SOURCE_PATHS);
  const unchanged = (a, b) => sourceUnchangedSince(a, b, INVITATION_SOURCE_PATHS);
  const stamped = { stampRepo: stamp.invitationRepo, stampHead: stamp.invitationHead, stampEdits: stamp.invitationEdits };
  if (!rebuild && built && buildStillFresh(stamped, { repo: REPO, head, edits }, unchanged)) return;
  say('  build: invitation site (apps/invitation)…');
  forgetBuild();
  buildBeside('invitation', P.invitationDist);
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
  const stale = rustServices()
    .filter((name) => !profileOff(name))
    .map((name) => ({ name, want: rustBinInputs(name) }))
    .filter(({ name, want }) => {
      const file = rustBinInputsFile(name);
      const have = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '';
      return rebuild || !fs.existsSync(rustBin(name)) || have !== want;
    });
  if (stale.length === 0) return;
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
}

function ensureBuilt(rebuild, { admin = true } = {}) {
  const act = activeCustomerDist();
  if (act.error) fail(`customer folder override is unusable: ${act.error}\n  Fix it, or run: pnpm local:stack customer-dist --clear`);
  ensureRustBinaries(rebuild);
  const { head, edits, stamp, override, missing, backend } = buildPlan(rebuild, act);
  if (override) say(`  build: customer app is ${act.dir} (override); not building it`);
  if (backend === 'none') {
    say('  build: up to date (use --rebuild to force)');
    if (stamp.head !== head) writePrivate(P.buildStamp, JSON.stringify({ ...stamp, head }, null, 2));
    if (admin) ensureAdminBuilt(rebuild);
    return;
  }
  forgetBuild('head');
  if (backend === 'missing') {
    say(`  build: ${missing.length} service(s) not built yet (${missing.map((m) => m.replace('svc-', '')).join(', ')})…`);
    runPnpm([...missing.flatMap((s) => ['--filter', `@intafaced/${s}...`]), 'build'], 'build-backend-missing');
    writePrivate(
      P.buildStamp,
      JSON.stringify({ ...stamp, head, repo: REPO, edits, builtAt: stamp.builtAt ?? new Date().toISOString() }, null, 2),
    );
    if (admin) ensureAdminBuilt(rebuild);
    return;
  }
  const backendPkgs = activeBackendPkgs();
  if (process.env.LOCAL_STACK_BACKEND_PREBUILT === '1' && missing.length === 0) {
    say(`  build: ${backendPkgs.length} backend service(s) already prebuilt`);
  } else if (backendPkgs.length) {
    say(`  build: ${backendPkgs.length} backend service(s) and packages…`);
    runPnpm([...backendPkgs.flatMap((s) => ['--filter', `@intafaced/${s}...`]), 'build'], 'build-backend');
  }
  if (!override) {
    say('  build: customer app…');
    buildBeside('customer', P.customerDist, {
      VITE_TEAM_URL: TEAM_TLS_ORIGIN,
      ...(betaVoltBuild() ? { INTAFACED_BETA_VOLT_ONLY: '1' } : {}),
    });
  }
  writePrivate(
    P.buildStamp,
    JSON.stringify(
      {
        ...stamp,
        head,
        repo: REPO,
        edits,
        builtAt: new Date().toISOString(),
        customerBuilt: !override,
        customerTeamUrl: override ? stamp.customerTeamUrl : TEAM_TLS_ORIGIN,
        customerBetaVolt: override ? stamp.customerBetaVolt : betaVoltBuild(),
      },
      null,
      2,
    ),
  );
  if (admin) ensureAdminBuilt(rebuild);
}

async function migrate(secrets, schemas = SCHEMAS) {
  await inPool(schemas, os.availableParallelism(), (s) =>
    rustServices().includes(serviceOfSchema(s))
      ? runPnpmAsync(['migrate'], `migrate-${s}`, { DATABASE_URL: dbUrl(`svc_${s}`, secrets) }, rustBin(serviceOfSchema(s)))
      : runPnpmAsync(['--filter', `@intafaced/svc-${serviceOfSchema(s)}`, 'db:migrate'], `migrate-${s}`, {
          DATABASE_URL: dbUrl(`svc_${s}`, secrets),
        }),
  );
  say(`  migrations: ${schemas.length ? schemas.join(', ') : 'none needed'} applied (idempotent)`);
}

async function resetSupportEmptyCatalogue(secrets) {
  psql(secrets, `DROP DATABASE IF EXISTS ${SUPPORT_EMPTY_CATALOGUE_DB} WITH (FORCE)`);
  psql(secrets, `CREATE DATABASE ${SUPPORT_EMPTY_CATALOGUE_DB}`);
  psql(
    secrets,
    `CREATE EXTENSION IF NOT EXISTS citext; CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA IF NOT EXISTS support AUTHORIZATION svc_support;
GRANT USAGE ON SCHEMA public TO svc_support;`,
    { db: SUPPORT_EMPTY_CATALOGUE_DB },
  );
  await runPnpmAsync(['--filter', '@intafaced/svc-support', 'db:migrate'], 'migrate-support-empty-catalogue', {
    DATABASE_URL: onEmptyCatalogueDb(dbUrl('svc_support', secrets)),
  });
  psql(secrets, 'UPDATE support.kb_articles SET published = false WHERE published', { db: SUPPORT_EMPTY_CATALOGUE_DB });
  say(`  support: empty-catalogue profile on ${SUPPORT_EMPTY_CATALOGUE_DB} (LOCAL_STACK_SUPPORT_CATALOGUE=off), made new`);
}

const supportCatalogueFile = () => path.join(STATE, 'support-catalogue');
const supportCatalogueWas = () => (fs.existsSync(supportCatalogueFile()) ? fs.readFileSync(supportCatalogueFile(), 'utf8').trim() : 'on');
const supportCatalogueWanted = () => (supportCatalogueOff() ? 'off' : 'on');
const keepSupportEmptyCatalogue = () => process.env.LOCAL_STACK_SUPPORT_CATALOGUE_KEEP === 'on' && supportCatalogueWas() === 'off';

async function resetAgentsEmptyCatalogue(secrets) {
  psql(secrets, `DROP DATABASE IF EXISTS ${AGENTS_EMPTY_CATALOGUE_DB} WITH (FORCE)`);
  psql(secrets, `CREATE DATABASE ${AGENTS_EMPTY_CATALOGUE_DB}`);
  psql(
    secrets,
    `CREATE EXTENSION IF NOT EXISTS citext; CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA IF NOT EXISTS agents AUTHORIZATION svc_agents;
GRANT USAGE ON SCHEMA public TO svc_agents;`,
    { db: AGENTS_EMPTY_CATALOGUE_DB },
  );
  await runPnpmAsync(
    ['migrate'],
    'migrate-agents-empty-catalogue',
    { DATABASE_URL: onEmptyAgentsDb(dbUrl('svc_agents', secrets)) },
    rustBin('agents'),
  );
}

function emptyAgentsCatalogue(secrets) {
  psql(secrets, 'DELETE FROM agents.agent_definitions', { db: AGENTS_EMPTY_CATALOGUE_DB });
  say(`  agents: empty-catalogue profile on ${AGENTS_EMPTY_CATALOGUE_DB} (LOCAL_STACK_AGENTS_CATALOGUE=off), made new`);
}

const agentsCatalogueFile = () => path.join(STATE, 'agents-catalogue');
const agentsCatalogueWas = () => (fs.existsSync(agentsCatalogueFile()) ? fs.readFileSync(agentsCatalogueFile(), 'utf8').trim() : 'on');
const agentsCatalogueWanted = () => (agentsCatalogueOff() ? 'off' : 'on');

async function resetNotifyEmptyNotices(secrets) {
  psql(secrets, `DROP DATABASE IF EXISTS ${NOTIFY_EMPTY_NOTICES_DB} WITH (FORCE)`);
  psql(secrets, `CREATE DATABASE ${NOTIFY_EMPTY_NOTICES_DB}`);
  psql(
    secrets,
    `CREATE EXTENSION IF NOT EXISTS citext; CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA IF NOT EXISTS notify AUTHORIZATION svc_notify;
GRANT USAGE ON SCHEMA public TO svc_notify;`,
    { db: NOTIFY_EMPTY_NOTICES_DB },
  );
  await runPnpmAsync(['--filter', '@intafaced/svc-notify', 'db:migrate'], 'migrate-notify-empty-notices', {
    DATABASE_URL: onEmptyNoticesDb(dbUrl('svc_notify', secrets)),
  });
  say(`  notify: empty notice board on ${NOTIFY_EMPTY_NOTICES_DB} (LOCAL_STACK_NOTIFY_NOTICES=off), made new`);
}

const notifyNoticesFile = () => path.join(STATE, 'notify-notices');
const notifyNoticesWas = () => (fs.existsSync(notifyNoticesFile()) ? fs.readFileSync(notifyNoticesFile(), 'utf8').trim() : 'on');
const notifyNoticesWanted = () => (notifyNoticesOff() ? 'off' : 'on');

export const PLAN_SECRETS = {
  ...Object.fromEntries(SECRET_NAMES.map((n) => [n, 'x'.repeat(64)])),
  edgePrincipalPrivateKey: mintLocalTestSecret('edgePrincipalPrivateKey'),
  s2sKeys: Object.fromEntries(S2S_SERVICES.map((svc) => [svc, { kid: `${svc}.local`, x: 'x'.repeat(43), key: 'x' }])),
};

function validS2sMode() {
  const raw = process.env.LOCAL_STACK_S2S;
  const mode = raw === undefined || raw === '' ? 'off' : raw;
  if (mode !== 'off' && mode !== 'dual')
    fail(`LOCAL_STACK_S2S must be off or dual, not "${raw}" (keypair would refuse the local fund and seed scripts)`, 2);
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
    DATABASE_POOL_MAX: '4',
    NATS_URL: `nats://${HOST}:${PORTS.nats}`,
    NATS_STREAM_PREFIX: STREAM_PREFIX,
    EDGE_PRINCIPAL_PUBLIC_KEY: edgePrincipalPublicKeyFromPrivate(secrets.edgePrincipalPrivateKey),
    EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: '30',
    EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS: '5',
    INTERNAL_SERVICE_SECRET: secrets.internal,
    ...s2sEnv(secrets, name),
    INTERNAL_SERVICE_BODY_BIND: 'accept-both',
    JWT_ACCESS_SECRET: secrets.jwt,
    ...screeningEnv(),
    // LOCAL TEST ONLY, option B approved by Nitro on 2026-10-13: the stack may stand in for the compliance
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
  PAY_URL: 'pay',
  LEDGER_URL: 'ledger',
  MATCHING_URL: 'matching',
  TOKEN_URL: 'token',
  AGENTS_URL: 'agents',
  P2P_URL: 'p2p',
  NOTIFY_URL: 'notify',
  ACADEMY_URL: 'academy',
  SUPPORT_URL: 'support',
  QUANT_URL: 'quant',
  TAX_URL: 'tax',
  MINING_POOL_URL: 'mining-pool',
  OPS_URL: 'ops',
  PROTOCOL_URL: 'protocol',
  INDEXER_URL: 'indexer',
  DEX_URL: 'dex',
  CAMPAIGNS_URL: 'campaigns',
};

const SERVICES = [
  ledger,
  identity,
  matching,
  trade,
  pay,
  bank,
  token,
  p2p,
  academy,
  support,
  ops,
  notify,
  agents,
  quant,
  tax,
  miningPool,
  protocol,
  indexer,
  dex,
  campaigns,
  ws,
  edge,
];

function startDependencies(defs, def, envOf = (d) => d.env()) {
  const port = (d) => String(envOf(d).HTTP_PORT);
  const values = Object.values(envOf(def)).map(String);
  const before = defs.slice(0, defs.indexOf(def));
  return before.filter((d) => {
    const named = new RegExp(`:${port(d)}(?![0-9])`);
    return values.some((v) => named.test(v));
  });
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

function serviceDefs(secrets) {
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
    TEST_FUTURES_LADDER_POLICY,
    EDGE_UPSTREAMS,
    testChain,
  };
  return SERVICES.map((service) => service(ctx));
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

async function waitHealthy(name, url, pid, timeoutMs = 90_000, everyMs = 500) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (!readKernelStart(pid) && !psCommand(pid))
      fail(`${name} exited during start. Log ${path.join(P.logs, `${name}.log`)}:\n${logTail(name)}`);
    const r = await httpGet(url, 2000);
    if (r.status === 200) return r;
    await sleep(everyMs);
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
  const pid = startProc('nats', [P.nats, '-c', P.natsConf], baseEnv(), STATE);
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
    p2pEscrow: record.p2pEscrow ?? null,
    p2pEscrowJudge: record.p2pEscrowJudge ?? null,
    pqFactory: record.pqFactory ?? null,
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
  for (const { service, schema } of CHAIN_DERIVED) {
    if (alive(procs[service])) {
      say(`  ${service}: ${await stop(service, procs[service])} (a new TEST chain)`);
      stopped.push(service);
    }
    run(secrets, emptySchemaSql(schema), { db: DB_NAME });
    say(`  ${service}: rows from the earlier TEST chain emptied (schema ${schema}); it reads the new chain from block 0`);
  }
  return stopped;
}

async function startTestChain(secrets) {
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
  renewed = await startNewAnvil(procs, bin);
  await waitForChain();
  const seeded = runSeedScript(['seed', chainRecordPath(STATE)]);
  say(`  chain: ${seeded.output.split('\n').pop()}`);
  return afterSeed({ seeded, renewed, forget: () => forgetOldChain(secrets) });
}

export async function startNewAnvil(
  procs,
  bin,
  {
    alive = ownedAlive,
    open = portOpen,
    taken = portTaken,
    dropRecord = () => fs.rmSync(chainRecordPath(STATE), { force: true }),
    start = () =>
      startProc(
        'chain',
        [process.execPath, path.join(path.dirname(SCRIPT), 'local-test-chain.mjs'), 'serve'],
        {
          ...baseEnv(),
          LOCAL_STACK_ANVIL_BIN: bin,
          ...(process.env.LOCAL_STACK_CHAIN_HISTORY ? { LOCAL_STACK_CHAIN_HISTORY: process.env.LOCAL_STACK_CHAIN_HISTORY } : {}),
        },
        REPO,
      ),
  } = {},
) {
  if (alive(procs.chain)) return false;
  for (const port of Object.values(CHAIN_PORTS)) if (await open(port)) taken(port, 'TEST chain');
  dropRecord();
  start();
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
    await pause(500);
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

function ensureStreams() {
  const r = spawnSync(process.execPath, [path.join(REPO, 'tooling', 'infra', 'ensure-streams.mjs')], {
    cwd: REPO,
    env: { ...baseEnv(), NATS_URL: `nats://${HOST}:${PORTS.nats}`, NATS_STREAM_PREFIX: STREAM_PREFIX },
    encoding: 'utf8',
  });
  if (r.status !== 0) fail(`creating NATS streams failed: ${(r.stderr || r.stdout).slice(-500)}`);
  say(`  nats streams: ${r.stdout.trim()}`);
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

async function startNodeService(def, { stop = stopForNewBuild } = {}) {
  const env = def.env();
  const port = Number(env.HTTP_PORT);
  const procs = readProcs();
  const url = `http://${HOST}:${port}/health`;
  const build = markOf(def);
  const settings = settingsMark(env);
  await stop(def.name, procs[def.name], build, port, restartsOnSettings() ? settings : undefined);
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
  fs.mkdirSync(path.join(P.data, 'matching'), { recursive: true, mode: 0o700 });
  if (def.name === 'identity') writeFounderPinStamp(STATE, env);
  const { argv, cwd, extra } = servicePart(def, env);
  const pid = startProc(def.name, argv, env, cwd, extra);
  await waitHealthy(def.name, url, pid);
}

/** How a service of ours runs: the same for a start and for a switch. */
function servicePart(def, env = def.env()) {
  const own = path.join(REPO, 'services', `svc-${def.name}`);
  return {
    name: def.name,
    rust: Boolean(def.rust),
    argv: def.rust ? [rustBin(def.name)] : [process.execPath, path.join(own, 'dist', def.entry ?? 'index.js')],
    env,
    cwd: def.rust ? rustCrate(def.name) : own,
    url: `http://${HOST}:${env.HTTP_PORT}/health`,
    extra: {
      build: markOf(def),
      settings: settingsMark(env),
      ...(def.name === 'ops' ? { outreachConfig: env.OPS_OUTREACH_CONFIG ?? null } : {}),
    },
  };
}

/** What brings one schema's tables to this version: the service's own `db:migrate`, without pnpm and tsx around it. */
function migrationStep(schema, secrets) {
  const name = serviceOfSchema(schema);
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

/** One of the stack's own servers, which this script runs itself. */
const scriptPart = (name, env, url) => ({
  name,
  argv: [process.execPath, SCRIPT, `__serve-${name}`],
  env,
  cwd: REPO,
  url,
  extra: { build: scriptMark() },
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
  await stopProc('identity', readProcs().identity);
  const def = serviceDefs(readJson(P.secrets)).find((d) => d.name === 'identity');
  await startNodeService(def);
}

function retireLostAccountFiles() {
  const rows = psql(readJson(P.secrets), 'SELECT id FROM identity.users', { db: DB_NAME, tuples: true });
  const present = new Set(
    rows
      .split('\n')
      .map((l) => l.trim().toLowerCase())
      .filter(Boolean),
  );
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
  retireLostAccountFiles();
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
  return {
    ...baseEnv(),
    CUSTOMER_WS_URL: customerWsUpstream(),
    ...(origin ? { LOCAL_STACK_PUBLIC_ORIGIN: origin } : {}),
    ...(env.LOCAL_STACK_USER_VENUE ? { LOCAL_STACK_USER_VENUE: env.LOCAL_STACK_USER_VENUE } : {}),
  };
}

// These two read the built app on every request, so a new build of it needs no restart.
const customerPart = () => scriptPart('customer', customerSiteEnv(), `${CUSTOMER_ORIGIN}/`);
const invitationPart = () => scriptPart('invitation', baseEnv(), `${INVITATION_ORIGIN}/`);
const railStatementsPart = () => scriptPart('rail-statements', baseEnv(), `${urlOf('rail-statements')}/health`);
const walletProviderPart = () => scriptPart('test-wallet-provider', testWalletProviderEnv(), `${urlOf('test-wallet-provider')}/health`);

async function startCustomer({ stop = stopForNewBuild, ready = bannerSiteReady } = {}) {
  const { argv, env, cwd, url, extra } = customerPart();
  await stop('customer', readProcs().customer, extra.build, PORTS.customer);
  const procs = readProcs();
  if (await ready('customer', procs.customer, url, PORTS.customer)) return;
  if (await portOpen(PORTS.customer)) portTaken(PORTS.customer, 'customer');
  const pid = startProc('customer', argv, env, cwd, extra);
  await waitHealthy('customer', url, pid, 20_000);
}

async function startVideoStore(secrets, { stop = stopForNewBuild } = {}) {
  const build = scriptMark();
  await stop('video-store', readProcs()['video-store'], build, PORTS['video-store']);
  const procs = readProcs();
  const url = `${urlOf('video-store')}/health`;
  if (await ownAnswer('video-store', procs['video-store'], url)) return;
  if (await portOpen(PORTS['video-store'])) portTaken(PORTS['video-store'], 'video-store');
  const env = { ...baseEnv(), LOCAL_VIDEO_STORE_SECRET: secrets.academyVideoStore };
  const pid = startProc('video-store', [process.execPath, SCRIPT, '__serve-video-store'], env, REPO, { build });
  await waitHealthy('video-store', url, pid, 20_000);
}

async function startRailStatements({ stop = stopForNewBuild } = {}) {
  const { argv, env, cwd, url, extra } = railStatementsPart();
  await stop('rail-statements', readProcs()['rail-statements'], extra.build, PORTS['rail-statements']);
  const procs = readProcs();
  if (await ownAnswer('rail-statements', procs['rail-statements'], url)) return;
  if (await portOpen(PORTS['rail-statements'])) portTaken(PORTS['rail-statements'], 'rail-statements');
  const pid = startProc('rail-statements', argv, env, cwd, extra);
  await waitHealthy('rail-statements', url, pid, 20_000);
}

function testWalletProviderEnv(env = process.env) {
  const origin = publicOrigin(env);
  return {
    ...baseEnv(),
    APP_ENV: 'dev',
    ...(origin ? { LOCAL_STACK_PUBLIC_ORIGIN: origin } : {}),
    TEST_WALLET_PROVIDER_RPC_URLS: walletProviderNodes(userVenueKind(env.LOCAL_STACK_USER_VENUE) ?? '', env),
  };
}

async function startTestWalletProvider({ stop = stopForNewBuild } = {}) {
  const { argv, env, cwd, url, extra } = walletProviderPart();
  await stop('test-wallet-provider', readProcs()['test-wallet-provider'], extra.build, PORTS['test-wallet-provider']);
  const procs = readProcs();
  if (await ownAnswer('test-wallet-provider', procs['test-wallet-provider'], url)) return;
  if (await portOpen(PORTS['test-wallet-provider'])) portTaken(PORTS['test-wallet-provider'], 'test-wallet-provider');
  const pid = startProc('test-wallet-provider', argv, env, cwd, extra);
  await waitHealthy('test-wallet-provider', url, pid, 20_000);
}

function userVenueOn(env = process.env) {
  try {
    return userVenueSwitchOn(env.LOCAL_STACK_USER_VENUE);
  } catch (err) {
    fail(err.message, 2);
  }
}

export function testVenueEnv({ kind, hl, venueId, chain, strict, env = process.env }) {
  const strictOn =
    typeof strict === 'boolean' ? strict : venueSimStrictOn(env.LOCAL_STACK_VENUE_SIM_STRICT, startCustodyLayer(env) === 'off');
  return {
    ...baseEnv(),
    APP_ENV: 'dev',
    TEST_VENUE_ID: venueId,
    TEST_VENUE_CHAIN_ID: String(testVenueChainId(env.TEST_VENUE_CHAIN_ID)),
    TEST_VENUE_RPC_URL: chain?.usdToken ? `http://${HOST}:${CHAIN_PORTS.anvil}` : '',
    TEST_VENUE_DEPOSIT_TOKEN: chain?.usdToken ?? '',
    TEST_VENUE_KIND: kind,
    TEST_VENUE_STRICT: strictOn ? 'on' : 'off',
    LOCAL_STACK_HL_RECORDING: hl.recording ?? '',
    LOCAL_STACK_HL_TRADER: hl.trader ?? '',
    [LIVE_TEST_NETWORK_SWITCH]: env[LIVE_TEST_NETWORK_SWITCH] ?? '',
  };
}

function testVenuePart(name = 'test-venue') {
  const kind = userVenueKind(process.env.LOCAL_STACK_USER_VENUE) ?? '';
  let strict = false;
  try {
    const defaultStrict =
      (process.env.LOCAL_STACK_CUSTODY_LAYER ?? '').trim() !== '' ? startCustodyLayer(process.env) === 'off' : stackCustodyOff(STATE);
    strict = name === 'test-venue' && venueSimStrictOn(process.env.LOCAL_STACK_VENUE_SIM_STRICT, defaultStrict);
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
  const part = scriptPart(name, testVenueEnv({ kind, hl, venueId, chain, strict }), `${urlOf(name)}/health`);
  return { ...part, answers: (health) => name !== 'test-venue' || venueAnswersFor(health.text, kind, hl, strict) };
}

export async function startTestVenue(name = 'test-venue', { stop = stopForNewBuild } = {}) {
  const { argv, env, cwd, url, extra, answers } = testVenuePart(name);
  await stop(name, readProcs()[name], extra.build, PORTS[name]);
  const procs = readProcs();
  const health = await ownAnswer(name, procs[name], url);
  if (health) {
    if (answers(health)) return;
    await stopProc(name, procs[name]);
    for (let i = 0; i < 50 && (await portOpen(PORTS[name])); i++) await sleep(200);
  }
  if (await portOpen(PORTS[name])) portTaken(PORTS[name], name);
  const pid = startProc(name, argv, env, cwd, extra);
  await waitHealthy(name, url, pid, 20_000);
}

function venueAnswersFor(healthText, kind, hl, strict = false) {
  let parsed = null;
  try {
    parsed = JSON.parse(healthText);
  } catch {
    parsed = null;
  }
  const source = parsed?.source ?? null;
  if (kind === 'practice') return source?.kind === 'practice';
  if (kind !== 'hl-recorded' && kind !== 'hl-testnet') return source === null && (parsed?.strict === true) === strict;
  return source !== null && source.kind === kind && source.recording === hl.recording && source.trader === hl.trader;
}

async function startInvitation({ stop = stopForNewBuild, ready = bannerSiteReady } = {}) {
  const { argv, env, cwd, url, extra } = invitationPart();
  await stop('invitation', readProcs().invitation, extra.build, PORTS.invitation);
  const procs = readProcs();
  if (await ready('invitation', procs.invitation, url, PORTS.invitation)) return;
  if (!fs.existsSync(path.join(P.invitationDist, 'index.html'))) fail('invitation build missing; run with --rebuild');
  if (await portOpen(PORTS.invitation)) portTaken(PORTS.invitation, 'invitation');
  const pid = startProc('invitation', argv, env, cwd, extra);
  await waitHealthy('invitation', url, pid, 20_000);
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
  if (serving) return;
  if (await portOpen(PORTS.apex)) portTaken(PORTS.apex, 'apex');
  const pid = startProc('apex', [process.execPath, SCRIPT, '__serve-apex'], baseEnv(), REPO, { build });
  await waitHealthy('apex', url, pid, 20_000);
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

async function settledHealth(read, { alive, windowMs = 20_000, pauseMs = 500, now = Date.now, pause = sleep }) {
  const t0 = now();
  let r = await read();
  while (r.status === 0 && alive() && now() - t0 < windowMs) {
    await pause(pauseMs);
    r = await read();
  }
  return r;
}

async function healthTable({ gateMarket = false } = {}) {
  const procs = readProcs();
  const rows = [];
  rows.push([
    'postgres',
    PORTS.postgres,
    pgRunning() ? 'owned' : '-',
    pgRunning() &&
    (() => {
      try {
        psql(readJson(P.secrets), 'SELECT 1', { db: DB_NAME, tuples: true });
        return true;
      } catch {
        return false;
      }
    })()
      ? 'ok'
      : 'DOWN',
  ]);
  rows.push(await natsHealthRow({ procs }));
  const chain = testChain();
  for (const n of serviceNames()) rows.push(await serviceHealthRow(n, { procs, chain }));
  if (procs.chain) {
    const status = await chainStatus();
    const answer = await rpcChainId();
    rows.push([
      'chain (TEST)',
      `${CHAIN_PORTS.gate}`,
      procs.chain.pid ?? '-',
      answer === `0x${TEST_CHAIN_ID.toString(16)}`
        ? `ok (anvil ${TEST_CHAIN_ID}, gate open)`
        : status.gate === 'closed'
          ? 'ok (gate closed by a journey)'
          : 'DOWN',
    ]);
  }
  const store = await httpGet(`${urlOf('video-store')}/health`, 2500);
  rows.push(
    siteRow('video-store', PORTS['video-store'], procs['video-store']?.pid, store.status === 200 ? 'ok (TEST)' : `DOWN (${store.status})`),
  );
  const statements = await httpGet(`${urlOf('rail-statements')}/health`, 2500);
  rows.push(
    siteRow(
      'rail-statements',
      PORTS['rail-statements'],
      procs['rail-statements']?.pid,
      statements.status === 200 ? 'ok (TEST)' : `DOWN (${statements.status})`,
    ),
  );
  const wanted = adaptersWanted();
  for (const name of ['test-venue', 'test-venue-b', 'test-wallet-provider']) rows.push(await adapterHealthRow(name, { procs, wanted }));
  const cust = await httpGet(`${CUSTOMER_ORIGIN}/`, 2500);
  rows.push(
    siteRow(
      'customer',
      PORTS.customer,
      procs.customer?.pid,
      cust.status === 200 && cust.text.includes(BANNER_HTML) ? 'ok (banner on)' : `DOWN (${cust.status})`,
    ),
  );
  const invitation = await httpGet(`${INVITATION_ORIGIN}/`, 2500);
  rows.push(
    siteRow(
      'invitation',
      PORTS.invitation,
      procs.invitation?.pid,
      invitation.status === 200 && invitation.text.includes(BANNER_HTML) ? 'ok (banner on)' : `DOWN (${invitation.status})`,
    ),
  );
  const apex = await httpGet(`${APEX_ORIGIN}/`, 2500);
  rows.push(
    siteRow(
      'apex',
      PORTS.apex,
      procs.apex?.pid,
      apex.status === 200 && apex.text.includes(BANNER_HTML) ? 'ok (TEST)' : `DOWN (${apex.status})`,
    ),
  );
  const admin = await httpGet(`${ADMIN_ORIGIN}/login`, 4000);
  const teamCert = path.join(P.tls, 'team-tls.crt');
  const teamTlsOk = fs.existsSync(teamCert) && (await teamTlsAnswers(teamCert, 4000));
  rows.push(
    ...consoleRows({
      adminWanted: readText(P.adminWanted) !== 'off',
      admin: { port: PORTS.admin, pid: procs.admin?.pid, status: admin.status },
      teamTls: { port: PORTS['team-tls'], pid: procs['team-tls']?.pid, ok: teamTlsOk },
    }),
  );
  const mk = marketStatus();
  rows.push(['market-maker', '-', mk.pid ?? '-', mk.text]);
  const w = [Math.max(17, ...rows.map((r) => String(r[0]).length + 1)), 12, 8];
  say(`  ${'SERVICE'.padEnd(w[0])}${'PORT'.padEnd(w[1])}${'PID'.padEnd(w[2])}HEALTH`);
  for (const r of rows) say(`  ${String(r[0]).padEnd(w[0])}${String(r[1]).padEnd(w[1])}${String(r[2]).padEnd(w[2])}${r[3]}`);
  const marketBad = mk.state === 'down' || mk.state === 'stale';
  return healthAllOk(rows, { gateMarket, marketBad });
}

async function natsHealthRow({
  procs,
  read = () => settledHealth(() => httpGet(`http://${HOST}:${PORTS.natsMonitor}/healthz`, 2000), { alive: () => ownedAlive(procs.nats) }),
}) {
  const r = await read();
  return ['nats', `${PORTS.nats}/${PORTS.natsMonitor}`, procs.nats?.pid ?? '-', r.status === 200 ? 'ok' : 'DOWN'];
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
  return { 'test-venue': venues >= 1, 'test-venue-b': venues === 2, 'test-wallet-provider': !profileOff('test-wallet-provider', env) };
}

const PROFILE_OFF = 'off (not in this profile)';

const siteRow = (name, port, pid, state) => [name, port, pid ?? '-', profileOff(name.split(' ')[0]) ? PROFILE_OFF : state];

async function adapterHealthRow(name, { procs, wanted, alive = ownedAlive, get = httpGet }) {
  if (!procs[name] || (!wanted[name] && !alive(procs[name]))) return [`${name} (TEST)`, PORTS[name], '-', 'off (not started)'];
  const adapter = await get(`${urlOf(name)}/health`, 2500);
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

export function healthAllOk(rows, { gateMarket = false, marketBad = false } = {}) {
  return rows.slice(0, -1).every((r) => /^(ok|absent|off)\b/.test(String(r[3]))) && !(gateMarket && marketBad);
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
    SCHEMAS.filter((s) => toStart.some((d) => d.name === serviceOfSchema(s))),
  );
  return toStart;
}

async function migrateRenewed({ renewed, toStart, secrets, migrateSchemas = migrate }) {
  const extra = renewed.filter((name) => !toStart.some((d) => d.name === name));
  if (extra.length)
    await migrateSchemas(
      secrets,
      SCHEMAS.filter((s) => extra.includes(serviceOfSchema(s))),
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
    'video-store',
    'rail-statements',
    'test-wallet-provider',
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
  if (!profileOff('invitation')) ensureInvitationBuilt(rebuild);
  // The Customer app goes last: beside a running stack, its pages find their files until just before the restart.
  ensureBuilt(rebuild, { admin: false });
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
  if (agentsCatalogueOff() || supportCatalogueOff() || notifyNoticesOff()) fail('an emptied catalogue needs a whole start', 3);
  const secrets = readJson(P.secrets);
  const procs = readProcs();
  const on = (name) => !profileOff(name);
  const chain = testChain();
  const defs = serviceDefs(secrets).filter((d) => on(d.name) && !absentWhy(d.name, chain));
  const services = defs.map((d) => ({ ...servicePart(d), after: startDependencies(defs, d).map((b) => b.name) }));
  const sides = [
    ...(on('rail-statements') ? [railStatementsPart()] : []),
    ...(userVenueOn() ? [testVenuePart()] : []),
    ...(on('test-wallet-provider') ? [walletProviderPart()] : []),
  ];
  const sites = [...(on('customer') ? [customerPart()] : []), ...(on('invitation') ? [invitationPart()] : [])];
  const all = [...sides, ...services.map((p) => ({ ...p, after: [...p.after, ...sides.map((s) => s.name)] })), ...sites];
  // The stack's tools know a service by its exact command, so one that runs under another is as good as down.
  const runsAs = (rec, part) => ownedAlive(rec) && rec.argv.join(' ') === part.argv.join(' ');
  const moved = all.filter((p) => !runsAs(procs[p.name], p) || restartReason(procs[p.name], p.extra.build, p.extra.settings));
  // A service this version no longer has may not go on writing beside it.
  const gone = Object.entries(procs)
    .filter(
      ([name, rec]) => !all.some((p) => p.name === name) && ownedAlive(rec) && rec.argv.some((a) => /\/(services|crates)\/svc-/.test(a)),
    )
    .map(([name]) => ({ name }));
  if (!moved.length && !gone.length) return say('  switch: nothing that runs has changed, so nothing restarts');
  // Edge always goes too, and first: it stops only once everything it passed on is answered.
  const parts = all.filter((p) => moved.includes(p) || p.name === 'edge');
  say(`  switch: ${parts.map((p) => p.name).join(', ')}${gone.length ? `; ends: ${gone.map((p) => p.name).join(', ')}` : ''}`);
  ensurePostgres(secrets);
  ensureStreams();
  const schemas = SCHEMAS.filter((s) => parts.some((p) => p.name === serviceOfSchema(s)));
  const schemasLeft = (among) =>
    schemasBehind(among, {
      filesOf: (s) =>
        sqlFiles(path.join(migrationStep(s, secrets).cwd, rustServices().includes(serviceOfSchema(s)) ? 'migrations' : 'drizzle')),
      recorded: (s) => {
        const table = s === 'ops' ? 'ops.crm_migrations' : `${s}.__migrations`;
        const there = psql(secrets, `SELECT to_regclass('${table}') IS NOT NULL`, { db: DB_NAME, tuples: true }).trim() === 't';
        return there ? psql(secrets, `SELECT name FROM ${table}`, { db: DB_NAME, tuples: true }).trim().split('\n') : [];
      },
    });
  const behind = schemasLeft(schemas);
  const identityPart = parts.find((p) => p.name === 'identity');
  try {
    const ms = await switchParts(parts, {
      dir: path.join(P.run, 'warm'),
      drain: 'edge',
      spawn: (part, argv, env) => spawnProc(part.name, argv, env, part.cwd, part.extra),
      alive: stillRuns,
      stop: (part) => stopProc(part.name, procs[part.name]),
      keep: (part, rec) => keepProc(part.name, rec),
      pause: async () => {
        writePrivate(pauseFile, `${new Date().toISOString()}\n`);
        await sleep(300);
      },
      gone,
      steps: behind.map((s) => migrationStep(s, secrets)),
      migrated: async () => {
        const left = schemasLeft(behind);
        if (left.length) throw new Error(`new tables missing: ${left.join(', ')} (${P.logs}/migrate-<name>.log)`);
        if (identityPart) writeFounderPinStamp(STATE, identityPart.env);
      },
      healthy: (part, rec) => waitHealthy(part.name, part.url, rec.pid, 45_000, 100),
    });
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
  const why = startGate({
    env: process.env,
    platform: process.platform,
    files: agentStart(process.env) && !holds ? changedFiles() : [],
    holdsClaim: holds,
  });
  if (why) fail(why, 3);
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
          `refusing: ${short ? `the machine's memory is short (${short})` : `every slot is held (${held})`} after ${QUEUE_MINUTES} min in the queue; prove it on CI (Real-app journeys)`,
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
  ensureNatsBinary();
  const admin = adminWantedBy(flags, only, readText(P.adminWanted)) && on('admin');
  writePrivate(P.adminWanted, `${admin ? 'on' : 'off'}\n`);
  ensureBuilt(flags.includes('--rebuild'), { admin });
  if (on('invitation') && (!only || only.includes('invitation'))) ensureInvitationBuilt(flags.includes('--rebuild'));
  ensurePostgres(secrets);
  const wanted = serviceDefs(secrets).filter((d) => (!only || only.includes(d.name)) && on(d.name));
  if (wanted.some((d) => d.name === 'support') && ownedAlive(readProcs().support) && supportCatalogueWas() !== supportCatalogueWanted())
    await cmdStop(['support']);
  if (wanted.some((d) => d.name === 'notify') && ownedAlive(readProcs().notify) && notifyNoticesWas() !== notifyNoticesWanted())
    await cmdStop(['notify']);
  if (wanted.some((d) => d.name === 'agents') && ownedAlive(readProcs().agents) && agentsCatalogueWas() !== agentsCatalogueWanted())
    await cmdStop(['agents']);
  const toStart = await stopThenMigrate({ wanted, procs: readProcs(), secrets });
  if (supportCatalogueOff() && !keepSupportEmptyCatalogue() && toStart.some((d) => d.name === 'support'))
    await resetSupportEmptyCatalogue(secrets);
  if (toStart.some((d) => d.name === 'support')) writePrivate(supportCatalogueFile(), `${supportCatalogueWanted()}\n`);
  if (notifyNoticesOff() && toStart.some((d) => d.name === 'notify')) await resetNotifyEmptyNotices(secrets);
  if (toStart.some((d) => d.name === 'notify')) writePrivate(notifyNoticesFile(), `${notifyNoticesWanted()}\n`);
  const agentsEmpty = agentsCatalogueOff() && toStart.some((d) => d.name === 'agents');
  if (agentsEmpty) await resetAgentsEmptyCatalogue(secrets);
  if (toStart.some((d) => d.name === 'agents')) writePrivate(agentsCatalogueFile(), `${agentsCatalogueWanted()}\n`);
  await startNats();
  ensureStreams();
  const renewed = on('protocol') && (!only || only.includes('protocol')) ? await startTestChain(secrets) : [];
  const extra = await migrateRenewed({ renewed, toStart, secrets });
  if (extra.includes('support')) {
    if (supportCatalogueOff() && !keepSupportEmptyCatalogue()) await resetSupportEmptyCatalogue(secrets);
    writePrivate(supportCatalogueFile(), `${supportCatalogueWanted()}\n`);
  }
  if (extra.includes('notify')) {
    if (notifyNoticesOff()) await resetNotifyEmptyNotices(secrets);
    writePrivate(notifyNoticesFile(), `${notifyNoticesWanted()}\n`);
  }
  const agentsEmptyExtra = extra.includes('agents') && agentsCatalogueOff();
  if (agentsEmptyExtra) await resetAgentsEmptyCatalogue(secrets);
  if (extra.includes('agents')) writePrivate(agentsCatalogueFile(), `${agentsCatalogueWanted()}\n`);
  try {
    ensureFounderVaultDraft({ stateDir: STATE, marker: readJson(P.marker), edgeUrl: urlOf('edge'), log: say });
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
  if (on('video-store') && (!only || only.includes('video-store') || only.includes('academy'))) await startVideoStore(secrets);
  if (on('rail-statements') && (!only || only.includes('rail-statements') || only.includes('ledger'))) await startRailStatements();
  if (userVenueOn() && (!only || only.includes('trade'))) {
    await startTestVenue();
    if (userVenueCount(process.env.LOCAL_STACK_USER_VENUE) === 2) await startTestVenue('test-venue-b');
  }
  if (on('test-wallet-provider') && (!only || only.includes('test-wallet-provider') || only.includes('protocol')))
    await startTestWalletProvider();
  writePrivate(P.s2sMode, `${s2sMode}\n`);
  await startServices(withRenewed(wanted, serviceDefs(secrets), renewed).filter((d) => on(d.name)));
  if (agentsEmpty || agentsEmptyExtra) emptyAgentsCatalogue(secrets);
  try {
    await ensureLocalTestFounders();
    if (on('ops') && (!only || only.includes('ops'))) await pinOpsFounders();
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
  if (activeCustomerDist().error || !fs.existsSync(path.join(activeCustomerDist().dir, 'index.html')))
    fail('customer build missing; run with --rebuild');
  if (on('customer') && (!only || only.includes('customer'))) await startCustomer();
  if (on('invitation') && (!only || only.includes('invitation'))) await startInvitation();
  if (on('apex') && (!only || only.includes('apex'))) await startApex();
  if (!only || HOST_SITES.some((name) => only.includes(name))) await checkLocalTestHosts();
  if (admin && (!only || only.includes('admin'))) await startAdmin(secrets);
  if (admin && (!only || only.includes('admin') || only.includes('team-tls'))) await startTeamTls();
  ensureMarket();
  say('');
  const allOk = await healthTable();
  say('');
  if (!screeningSet()) {
    say('  Edge will refuse money reads: edge.screening_unset — decision pending with Nitro');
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
  say(`  Open: ${CUSTOMER_ORIGIN}   (register, sign in, then: pnpm local:fund <email> USDT 1000)`);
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
  if (!allOk) process.exit(1);
}

function ensureMarket() {
  const r = marketTool('ensure');
  say(`  market maker: ${r.text}`);
}

function marketTool(cmd) {
  const r = spawnSync(process.execPath, [path.join(path.dirname(SCRIPT), 'local-test-market.mjs'), cmd], {
    env: { PATH: process.env.PATH, HOME: os.homedir(), LOCAL_STACK_STATE: STATE, ...slotEnv() },
    encoding: 'utf8',
  });
  const text = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim().split('\n').filter(Boolean).join(' | ');
  return { status: r.status, text: text || `${cmd} exited ${r.status}` };
}

async function cmdStop(names = []) {
  const procs = readProcs();
  const order = [
    MAKER_RECORD,
    'team-tls',
    'admin',
    'apex',
    'invitation',
    'customer',
    ...serviceNames().map((name) => `${name}-2`),
    ...serviceNames().reverse(),
    'chain',
    'video-store',
    'rail-statements',
    'test-venue',
    'test-venue-b',
    'test-wallet-provider',
    'nats',
  ];
  const only = names.length ? (names.includes('admin') ? [...new Set([...names, 'team-tls'])] : names) : null;
  if (!only || HOST_SITES.some((name) => only.includes(name))) fs.rmSync(P.hostReceipt, { force: true });
  let bad = false;
  for (const name of order) {
    if (only && !only.includes(name)) continue;
    const rec = procs[name];
    if (!rec) continue;
    if (name === MAKER_RECORD) {
      const r = marketTool('stop');
      say(`  market maker: ${r.text}`);
      if (r.status !== 0) bad = true;
      continue;
    }
    if (rec.pid && psCommand(rec.pid) && !ownedAlive(rec)) {
      say(`  ${name}: pid ${rec.pid} no longer matches the recorded command line or start time, refusing to signal it`);
      bad = true;
      continue;
    }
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

function cmdPlan(flags) {
  validS2sMode();
  const defs = serviceDefs(PLAN_SECRETS);
  const procs = fs.existsSync(P.procs) ? readProcs() : {};
  const services = defs.map((d) => ({
    name: d.name,
    port: Number(d.env().HTTP_PORT),
    url: `http://${HOST}:${d.env().HTTP_PORT}`,
    schema: SCHEMAS.find((s) => serviceOfSchema(s) === d.name) ?? null,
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
    'video-store',
    'rail-statements',
    'test-wallet-provider',
    'customer',
    'invitation',
    'apex',
    'admin',
    'team-tls',
  ];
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

const WS_UPSTREAM_REFUSAL = {
  code: 'ws.upstream_unset',
  key: 'CUSTOMER_WS_URL',
  message: 'CUSTOMER_WS_URL is not wired. The Customer server has no WebSocket upstream.',
};
const customerWsUpstream = () => (process.env.LOCAL_STACK_WS_UPSTREAM === 'off' ? '' : urlOf('ws'));

const HOST_SITES = ['customer', 'invitation', 'apex'];

const HOST_RECEIPT_PATH = '/host-dispatch.json';

export function localTestHosts(env = process.env) {
  if (env.LOCAL_STACK_HOSTS === 'off') return {};
  return { INTAFACED_APEX_HOST: APEX_ORIGIN, INTAFACED_APP_HOST: CUSTOMER_ORIGIN, INTAFACED_JOIN_HOST: INVITATION_ORIGIN };
}

async function checkLocalTestHosts() {
  fs.rmSync(P.hostReceipt, { force: true });
  const check = path.join(REPO, 'apps', 'customer', 'deployment', 'host-dispatch.mjs');
  const env = { PATH: PNPM_PATH, HOME: os.homedir(), APP_ENV: 'test', ...localTestHosts() };
  const result = await new Promise((done) => {
    const child = spawn(process.execPath, [check, '--local-test', '--out', P.hostReceipt], { env, cwd: REPO });
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.stderr.on('data', (chunk) => (out += chunk));
    child.on('close', (status) => done({ status, out }));
  });
  for (const line of result.out.trim().split('\n').filter(Boolean)) say(`  ${line}`);
  if (result.status !== 0) say(`  host dispatch (TEST): exited ${result.status}; the Help room shows no host as served`);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
};

function indexWithBanner(dist, site) {
  const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  return site === SITES.customer ? html : withTestBanner(html, {});
}

function serveSigningPage(site, req, res) {
  const { pathname } = new URL(req.url, 'http://sign.localhost');
  const name = pathname === '/' ? 'sign.html' : /^\/assets\/[\w.-]+$/.test(pathname) ? pathname.slice(1) : null;
  const { dir, error } = site.dist();
  const file = name && !error ? path.join(dir, name) : null;
  if (!['GET', 'HEAD'].includes(req.method) || !file || !fs.existsSync(file)) {
    res.writeHead(404, signingSecurityHeaders());
    return void res.end();
  }
  res.writeHead(200, { ...signingSecurityHeaders(), 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
  res.end(req.method === 'HEAD' ? undefined : fs.readFileSync(file));
}

/** /walk-away as nginx.conf serves it: the page by its one name, a 404 for any other, and never the app. */
function serveWalkAwayPage(dist, rel, req, res) {
  const file = path.join(dist, 'walk-away.html');
  if (rel !== 'walk-away' || !fs.existsSync(file)) {
    res.writeHead(404, lookSecurityHeaders());
    return void res.end();
  }
  const html = fs.readFileSync(file);
  res.writeHead(200, { ...lookSecurityHeaders(), 'content-type': MIME['.html'], 'content-length': html.length });
  res.end(req.method === 'HEAD' ? undefined : html);
}

const API_SECURITY = apiSecurityHeaders();
const HL_TESTNET_READ_ORIGIN = 'https://api.hyperliquid-testnet.xyz';
const CSP_REPORT_PATH = '/__csp-report';

export function customerSecurityHeaders(env = process.env) {
  const readOrigins = [HL_TESTNET_READ_ORIGIN, HL_TESTNET_READ_ORIGIN.replace('https:', 'wss:')];
  const walletReads = userVenueKind(env.LOCAL_STACK_USER_VENUE) === 'hl-testnet' ? ` ${readOrigins.join(' ')}` : '';
  return securityHeaders({
    mediaSrc: `'self' blob: ${urlOf('video-store')}`,
    connectSrc: `'self' http://localhost:${PORTS.edge}${walletReads}`,
    reportUri: CSP_REPORT_PATH,
  });
}

const SITES = {
  customer: { label: 'Customer', origin: CUSTOMER_ORIGIN, dist: () => activeCustomerDist(), headers: () => customerSecurityHeaders() },
  invitation: { label: 'invitation', origin: INVITATION_ORIGIN, dist: () => ({ dir: P.invitationDist, error: null }), headers: () => ({}) },
  apex: { label: 'apex', origin: APEX_ORIGIN, dist: () => ({ dir: P.apexDist, error: null }), headers: () => ({}), noApi: true },
};

export function cspReportRows(body, at = new Date().toISOString()) {
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    return [];
  }
  const list = Array.isArray(parsed) ? parsed.map((r) => r?.body ?? r) : [parsed?.['csp-report'] ?? parsed];
  return list
    .filter((r) => r && typeof r === 'object')
    .map((r) => ({
      at,
      directive: String(r['effective-directive'] ?? r.effectiveDirective ?? r['violated-directive'] ?? '').slice(0, 80),
      blocked: String(r['blocked-uri'] ?? r.blockedURL ?? '').slice(0, 300),
      page: String(r['document-uri'] ?? r.documentURL ?? '')
        .replace(/[?#].*$/, '')
        .slice(0, 300),
      source: String(r['source-file'] ?? r.sourceFile ?? '')
        .replace(/[?#].*$/, '')
        .slice(0, 300),
      line: Number(r['line-number'] ?? r.lineNumber ?? 0) || 0,
      sample: String(r['script-sample'] ?? r.sample ?? '').slice(0, 80),
    }));
}

const STATUS_BADGE_PATH = '/api/notify/status/badge.svg';
export function apiCacheControl(pathname, upstream) {
  return pathname === STATUS_BADGE_PATH && typeof upstream === 'string' && upstream.length > 0 ? upstream : 'no-store';
}

const CLIENT_SIGNING_HEADERS = new Set(['x-intafaced-request-timestamp', 'x-intafaced-request-nonce', 'x-intafaced-request-signature']);

export function proxyHeaders(req, { upgrade = false } = {}) {
  const headers = {};
  for (const [k, v] of Object.entries(req.headers)) {
    const lk = k.toLowerCase();
    if (['connection', 'keep-alive', 'transfer-encoding', 'upgrade'].includes(lk) && !upgrade) continue;
    if ((lk.startsWith('x-intafaced-') && !CLIENT_SIGNING_HEADERS.has(lk)) || lk.startsWith('x-service-')) continue;
    headers[k] = v;
  }
  headers['x-forwarded-for'] = forwardedFor(req.headers['x-forwarded-for'], req.socket.remoteAddress ?? HOST, publicOrigin() !== null);
  headers['x-forwarded-proto'] = 'http';
  return headers;
}

export function forwardedFor(incoming, peer, behindFront) {
  const prior = (Array.isArray(incoming) ? incoming.join(', ') : String(incoming ?? '')).trim();
  return behindFront && prior ? `${prior}, ${peer}` : peer;
}

function serveCustomer(port = PORTS.customer, site = SITES.customer) {
  const edge = { host: HOST, port: PORTS.edge };
  const wsRaw = site === SITES.customer ? (process.env.CUSTOMER_WS_URL ?? '').trim() : '';
  const wsUrl = wsRaw ? new URL(wsRaw) : null;
  const wsUpstream = wsUrl ? { host: wsUrl.hostname, port: Number(wsUrl.port) || 80 } : null;
  const security = site.headers();
  const encoded = encodedFiles();
  const send = (res, status, type, body, extra = {}) => {
    res.writeHead(status, {
      ...security,
      'content-type': type,
      'content-length': Buffer.byteLength(body),
      'cache-control': 'no-store',
      ...extra,
    });
    res.end(body);
  };
  const server = http.createServer((req, res) => {
    const host = req.headers.host ?? '';
    if (site === SITES.customer && host === `sign.localhost:${port}`) return serveSigningPage(site, req, res);
    if (host !== `${HOST}:${port}` && host !== `localhost:${port}`) {
      res.writeHead(403);
      return void res.end();
    }
    const url = new URL(req.url, site.origin);
    const p = url.pathname;

    if (p === CSP_REPORT_PATH && site === SITES.customer) {
      if (req.method !== 'POST') return send(res, 405, 'text/plain; charset=utf-8', 'method not allowed');
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (chunk) => {
        body += chunk;
        if (body.length > 64 * 1024) req.destroy();
      });
      req.on('end', () => {
        const rows = cspReportRows(body);
        try {
          if (rows.length) {
            fs.mkdirSync(path.dirname(P.cspViolations), { recursive: true });
            fs.appendFileSync(P.cspViolations, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
          }
        } catch (error) {
          console.error(`CSP report not recorded (${error.message}); csp-report cannot see it`);
        }
        for (const r of rows) console.error(`CSP violation: ${r.directive} blocked ${r.blocked || '(inline)'} on ${r.page}`);
        send(res, 204, 'text/plain; charset=utf-8', '');
      });
      return;
    }
    if (p === '/api' || p === '/ws' || (site.noApi && p.startsWith('/api/')))
      return send(res, 404, 'text/plain; charset=utf-8', 'not found');
    if (p.startsWith('/ws/')) {
      if (!wsUpstream) return send(res, 503, 'application/json', JSON.stringify(WS_UPSTREAM_REFUSAL));
      const up = http.request(
        { ...wsUpstream, method: req.method, path: req.url.slice('/ws'.length), headers: proxyHeaders(req) },
        (ur) => {
          res.writeHead(ur.statusCode ?? 502, { ...ur.headers, ...API_SECURITY, 'cache-control': 'no-store' });
          ur.pipe(res);
        },
      );
      up.on('error', () =>
        res.headersSent ? res.destroy() : send(res, 502, 'application/json', JSON.stringify({ error: 'ws_unreachable' })),
      );
      return void req.pipe(up);
    }
    if (site === SITES.customer && p.startsWith(`${TEST_WALLET_PROVIDER_CLIENT_PATH}/`)) {
      const rest = req.url.slice(TEST_WALLET_PROVIDER_CLIENT_PATH.length);
      if (!/^\/client\/[a-z]+$/.test(rest) || req.method !== 'POST')
        return send(res, 404, 'application/json', JSON.stringify({ error: 'not_found' }));
      const up = http.request(
        { host: HOST, port: PORTS['test-wallet-provider'], method: 'POST', path: rest, headers: { 'content-type': 'application/json' } },
        (ur) => {
          res.writeHead(ur.statusCode ?? 502, { ...API_SECURITY, 'content-type': 'application/json', 'cache-control': 'no-store' });
          ur.pipe(res);
        },
      );
      up.on('error', () =>
        res.headersSent ? res.destroy() : send(res, 502, 'application/json', JSON.stringify({ error: 'provider_unreachable' })),
      );
      return void req.pipe(up);
    }
    if (p.startsWith('/api/')) {
      const up = http.request({ ...edge, method: req.method, path: req.url, headers: proxyHeaders(req) }, (ur) => {
        const status = ur.statusCode ?? 502;
        const { encoding, vary } = apiEncoding(req.method, status, ur.headers, req.headers['accept-encoding']);
        const headers = { ...ur.headers, ...API_SECURITY, 'cache-control': apiCacheControl(p, ur.headers['cache-control']) };
        if (vary) headers.vary = ur.headers.vary ? `${ur.headers.vary}, Accept-Encoding` : 'Accept-Encoding';
        if (encoding) {
          delete headers['content-length'];
          headers['content-encoding'] = encoding;
        }
        res.writeHead(status, headers);
        if (encoding) sendEncoded(ur, encoding, res);
        else ur.pipe(res);
      });
      up.on('error', () =>
        res.headersSent ? res.destroy() : send(res, 502, 'application/json', JSON.stringify({ error: 'edge_unreachable' })),
      );
      return void req.pipe(up);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'text/plain; charset=utf-8', 'method not allowed');

    const active = site.dist();
    if (active.error) {
      return send(
        res,
        503,
        'text/plain; charset=utf-8',
        `The Customer folder override is unusable: ${active.error}\nFix it, or run: pnpm local:stack customer-dist --clear`,
      );
    }
    const dist = active.dir;

    if (site === SITES.customer && p === HOST_RECEIPT_PATH) {
      if (!fs.existsSync(P.hostReceipt)) return send(res, 404, 'text/plain; charset=utf-8', 'no host dispatch receipt');
      return send(res, 200, MIME['.json'], fs.readFileSync(P.hostReceipt, 'utf8'));
    }

    let decoded;
    try {
      decoded = decodeURIComponent(p);
    } catch {
      return send(res, 400, 'text/plain; charset=utf-8', 'bad request');
    }
    const rel = path.normalize(decoded).replace(/^([/\\])+/, '');
    const file = path.join(dist, rel);
    if (rel.split(path.sep).some((seg) => seg.startsWith('.'))) return send(res, 404, 'text/plain; charset=utf-8', 'not found');
    if (site === SITES.customer && /^walk-away(?:\.html)?(?:\/|$)/.test(rel)) return serveWalkAwayPage(dist, rel, req, res);
    let target = null;
    if (insideDir(dist, file) && rel !== '' && rel !== 'index.html' && rel !== 'sign.html') {
      try {
        const real = fs.realpathSync(file);
        if (!insideDir(dist, real)) return send(res, 404, 'text/plain; charset=utf-8', 'not found');
        if (fs.statSync(real).isFile()) target = real;
      } catch {}
    }
    if (target) {
      const immutable = p.startsWith('/assets/');
      return void encoded.read(target, req.headers['accept-encoding']).then(
        ({ body, encoding, vary }) => {
          res.writeHead(200, {
            ...security,
            'content-type': MIME[path.extname(target)] ?? 'application/octet-stream',
            'content-length': body.length,
            'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-store',
            ...(encoding ? { 'content-encoding': encoding } : {}),
            ...(vary ? { vary: 'Accept-Encoding' } : {}),
          });
          res.end(req.method === 'HEAD' ? undefined : body);
        },
        () => send(res, 404, 'text/plain; charset=utf-8', 'not found'),
      );
    }
    if (p.startsWith('/assets/')) return send(res, 404, 'text/plain; charset=utf-8', 'not found');
    let html;
    try {
      html = indexWithBanner(dist, site);
    } catch {
      return send(res, 503, 'text/plain; charset=utf-8', `No ${site.label} build found in ${dist}. Run: pnpm local:stack --rebuild`);
    }
    res.writeHead(200, {
      ...security,
      'content-type': MIME['.html'],
      'content-length': Buffer.byteLength(html),
      'cache-control': 'no-store',
    });
    res.end(req.method === 'HEAD' ? undefined : html);
  });
  server.on('upgrade', (req, socket, head) => {
    const refuse = (status, reason, payload) => {
      const body = JSON.stringify(payload);
      socket.end(
        `HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
      );
    };
    const host = req.headers.host ?? '';
    if (host !== `${HOST}:${port}` && host !== `localhost:${port}`) return refuse(403, 'Forbidden', { error: 'foreign_host' });
    if (!wsUpstream) return refuse(503, 'Service Unavailable', WS_UPSTREAM_REFUSAL);
    if (!req.url.startsWith('/ws/')) return refuse(404, 'Not Found', { error: 'not_found' });
    const up = http.request({
      ...wsUpstream,
      method: req.method,
      path: req.url.slice('/ws'.length),
      headers: proxyHeaders(req, { upgrade: true }),
    });
    up.on('upgrade', (ur, upSocket, upHead) => {
      const lines = [`HTTP/1.1 ${ur.statusCode} ${ur.statusMessage}`];
      for (let i = 0; i < ur.rawHeaders.length; i += 2) lines.push(`${ur.rawHeaders[i]}: ${ur.rawHeaders[i + 1]}`);
      socket.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (upHead.length) socket.write(upHead);
      if (head.length) upSocket.write(head);
      upSocket.pipe(socket).pipe(upSocket);
      upSocket.on('error', () => socket.destroy());
      socket.on('error', () => upSocket.destroy());
    });
    up.on('response', (ur) => {
      const chunks = [];
      ur.on('data', (chunk) => chunks.push(chunk));
      ur.on('end', () => {
        const body = Buffer.concat(chunks);
        const lines = [`HTTP/1.1 ${ur.statusCode} ${ur.statusMessage}`];
        for (let i = 0; i < ur.rawHeaders.length; i += 2) {
          if (/^(transfer-encoding|content-length|connection)$/i.test(ur.rawHeaders[i])) continue;
          lines.push(`${ur.rawHeaders[i]}: ${ur.rawHeaders[i + 1]}`);
        }
        lines.push(`Content-Length: ${body.length}`, 'Connection: close');
        socket.end(Buffer.concat([Buffer.from(`${lines.join('\r\n')}\r\n\r\n`), body]));
      });
    });
    up.on('error', () => refuse(502, 'Bad Gateway', { error: 'ws_unreachable' }));
    up.end();
  });
  server.listen(port, HOST, () => {
    const active = site.dist();
    if (!active.error) void encoded.warm(path.join(active.dir, 'assets'));
  });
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

function cmdAgeLinkedAccounts(args) {
  const [who, hoursRaw] = args;
  if (!who || !hoursRaw) fail('usage: node tooling/scripts/local-test-stack.mjs age-linked-accounts <email-or-userId> <hours>', 2);
  if (!/^[1-9][0-9]{0,3}$/.test(hoursRaw)) fail(`hours must be a whole number from 1 to 9999 (got "${hoursRaw}")`, 2);
  const { secrets, userId } = localFixturePerson(who);
  const moved = psql(
    secrets,
    `UPDATE bank.linked_bank_accounts SET created_at = created_at - make_interval(hours => :'hours'::int)
      WHERE user_id = :'uid' AND removed_at IS NULL RETURNING id`,
    { db: DB_NAME, user: 'svc_bank', password: secrets.pgService, vars: { uid: userId, hours: hoursRaw }, tuples: true },
  )
    .trim()
    .split('\n')
    .filter((line) => /^[0-9a-f-]{36}$/.test(line));
  say(`  ${moved.length} linked account(s) of ${who} now linked ${hoursRaw} hours earlier (LOCAL TEST fixture)`);
}

function cmdExpireDepositAddresses(args) {
  const [who] = args;
  if (!who) fail('usage: node tooling/scripts/local-test-stack.mjs expire-deposit-addresses <email-or-userId>', 2);
  const { secrets, userId } = localFixturePerson(who);
  const expire = (schema, role) =>
    psql(
      secrets,
      `UPDATE ${schema}.${schema === 'pay' ? 'custody_deposit_addresses' : 'deposit_addresses'}
          SET expires_at = now() - interval '1 minute'
        WHERE user_id = :'uid' AND address_index > 0 AND expires_at > now() RETURNING address`,
      { db: DB_NAME, user: role, password: secrets.pgService, vars: { uid: userId }, tuples: true },
    )
      .trim()
      .split('\n')
      .filter((line) => line && !/^UPDATE \d+$/.test(line));
  const custody = expire('pay', 'svc_pay');
  const listed = expire('bank', 'svc_bank');
  say(
    `  ${custody.length} extra deposit address(es) of ${who} now expired in custody, ${listed.length} in the bank list (LOCAL TEST fixture)`,
  );
}

function cmdExpireStaffHolds(args) {
  const [who] = args;
  if (!who) fail('usage: node tooling/scripts/local-test-stack.mjs expire-staff-holds <email-or-userId>', 2);
  const { secrets, userId } = localFixturePerson(who);
  const moved = psql(
    secrets,
    `UPDATE ops.staff_holds SET expires_at = now() - interval '1 minute'
      WHERE user_id = :'uid' AND expires_at > now() AND state IN ('active', 'partially_released') RETURNING hold_no`,
    { db: DB_NAME, user: 'svc_ops', password: secrets.pgService, vars: { uid: userId }, tuples: true },
  )
    .trim()
    .split('\n')
    .filter((line) => /^[0-9]+$/.test(line));
  say(`  ${moved.length} staff hold(s) of ${who} now past their expiry; svc-ops releases them on its next tick (LOCAL TEST fixture)`);
}

function cmdSeedNotice(args) {
  const [who, tradeId] = args;
  if (!who || !tradeId) fail('usage: node tooling/scripts/local-test-stack.mjs seed-notice <email-or-userId> <tradeId> [--count <n>]', 2);
  if (!/^[A-Za-z0-9-]{4,64}$/.test(tradeId)) fail('tradeId must be 4-64 letters, digits or dashes', 2);
  const { secrets, userId } = localFixturePerson(who);
  const at = args.indexOf('--count');
  if (at !== -1) {
    const count = Number(args[at + 1]);
    if (!Number.isInteger(count) || count < 1 || count > 300) fail('--count must be a whole number from 1 to 300', 2);
    const stored = psql(
      secrets,
      `INSERT INTO notify.notifications (user_id, kind, title_key, body_key, params, href, severity, source_subject, source_idempotency_key)
       SELECT :'uid', 'p2p.escrow.locked', 'notify.p2p.escrow.locked.title', 'notify.p2p.escrow.locked.body',
              jsonb_build_object('tradeId', :'tid' || '-' || n), '/p2p/trades/' || :'tid' || '-' || n, 'action',
              'intafaced.p2p.escrow.locked', 'local-test-old-link:' || :'tid' || '-' || n
         FROM generate_series(1, :'n'::int) AS n
       ON CONFLICT (user_id, source_subject, source_idempotency_key)
         DO UPDATE SET href = EXCLUDED.href, read_at = NULL, created_at = now()
       RETURNING 1`,
      { db: DB_NAME, user: 'svc_notify', password: secrets.pgService, vars: { uid: userId, tid: tradeId, n: String(count) }, tuples: true },
    )
      .trim()
      .split('\n')
      .filter((line) => line.trim() === '1').length;
    if (stored !== count) fail(`${stored} of ${count} notices were stored for ${who}`);
    say(`  ${count} notices for ${who} link /p2p/trades/${tradeId}-1 to -${count}, as stored before PR 5435 (LOCAL TEST fixture)`);
    return;
  }
  const id = psql(
    secrets,
    `INSERT INTO notify.notifications (user_id, kind, title_key, body_key, params, href, severity, source_subject, source_idempotency_key)
     VALUES (:'uid', 'p2p.escrow.locked', 'notify.p2p.escrow.locked.title', 'notify.p2p.escrow.locked.body',
             coalesce((SELECT params FROM notify.notifications
                        WHERE user_id = :'uid' AND kind = 'p2p.escrow.locked' AND params->>'tradeId' = :'tid'
                          AND source_idempotency_key NOT LIKE 'local-test-old-link:%'
                        ORDER BY created_at LIMIT 1),
                       jsonb_build_object('tradeId', :'tid'::text)),
             '/p2p/trades/' || :'tid', 'action',
             'intafaced.p2p.escrow.locked', 'local-test-old-link:' || :'tid')
     ON CONFLICT (user_id, source_subject, source_idempotency_key)
       DO UPDATE SET href = EXCLUDED.href, read_at = NULL, created_at = now()
     RETURNING id::text`,
    { db: DB_NAME, user: 'svc_notify', password: secrets.pgService, vars: { uid: userId, tid: tradeId }, tuples: true },
  )
    .trim()
    .split('\n')
    .find((line) => /^[0-9a-f-]{36}$/.test(line.trim()));
  if (!id) fail(`no notice was stored for ${who}`);
  say(`  notice ${id.trim()} for ${who} links /p2p/trades/${tradeId}, as stored before PR 5435 (LOCAL TEST fixture)`);
}

function cmdAgeTaskProgress(args) {
  const [who, campaignId, daysRaw] = args;
  if (!who || !campaignId || !daysRaw) {
    fail('usage: node tooling/scripts/local-test-stack.mjs age-task-progress <email-or-userId> <campaignId> <days>', 2);
  }
  const days = Number(daysRaw);
  if (!Number.isInteger(days) || days < 1 || days > 30) fail('days must be a whole number from 1 to 30', 2);
  if (!/^cmp_[0-9a-f-]{36}$/.test(campaignId)) fail('campaignId must be a cmp_<uuid> id', 2);
  const { secrets, userId } = localFixturePerson(who);
  const out = psql(
    secrets,
    `WITH joined AS (
       UPDATE campaigns.participations SET created_at = created_at - make_interval(days => :'days'::int)
        WHERE campaign_id = :'cid' AND lower(account_id) = lower(:'uid') RETURNING 1
     ), moved AS (
       UPDATE campaigns.task_progress SET occurred_at = occurred_at - make_interval(days => :'days'::int)
        WHERE campaign_id = :'cid' AND lower(account_id) = lower(:'uid') RETURNING 1
     )
     SELECT (SELECT count(*) FROM joined) || ' ' || (SELECT count(*) FROM moved)`,
    {
      db: DB_NAME,
      user: 'svc_campaigns',
      password: secrets.pgService,
      vars: { uid: userId, cid: campaignId, days: String(days) },
      tuples: true,
    },
  )
    .trim()
    .split('\n')
    .find((line) => /^[0-9]+ [0-9]+$/.test(line.trim()));
  const [joined, moved] = (out ?? '0 0').trim().split(' ');
  say(`  ${joined} join(s) and ${moved} counted event(s) of ${who} on ${campaignId} moved ${days} day(s) back (LOCAL TEST fixture)`);
}

function cmdExpireAddressApprovals(args) {
  const [who] = args;
  if (!who) fail('usage: node tooling/scripts/local-test-stack.mjs expire-address-approvals <email-or-userId>', 2);
  const { secrets, userId } = localFixturePerson(who);
  const moved = psql(
    secrets,
    `UPDATE bank.destination_approval_links
        SET created_at = created_at - (expires_at - now()) - interval '1 minute',
            mailed_at = mailed_at - (expires_at - now()) - interval '1 minute',
            expires_at = now() - interval '1 minute'
      WHERE user_id = :'uid' AND used_at IS NULL AND expires_at > now() RETURNING id`,
    { db: DB_NAME, user: 'svc_bank', password: secrets.pgService, vars: { uid: userId }, tuples: true },
  )
    .trim()
    .split('\n')
    .filter((line) => /^[0-9a-f-]{36}$/.test(line));
  say(`  ${moved.length} open address approval link(s) of ${who} now expired (LOCAL TEST fixture)`);
}

function cmdEndSecurityLockWait(args) {
  const [who] = args;
  if (!who) fail('usage: node tooling/scripts/local-test-stack.mjs end-security-lock-wait <email-or-userId>', 2);
  const { secrets, userId } = localFixturePerson(who);
  const moved = psql(
    secrets,
    `UPDATE identity.account_security_locks
        SET locked_at = locked_at - (unlocks_at - now()) - interval '1 second',
            unlock_requested_at = unlock_requested_at - (unlocks_at - now()) - interval '1 second',
            unlocks_at = now() - interval '1 second'
      WHERE user_id = :'uid' AND state = 'locked' AND unlocks_at IS NOT NULL AND unlocks_at > now() RETURNING id`,
    { db: DB_NAME, user: 'svc_identity', password: secrets.pgService, vars: { uid: userId }, tuples: true },
  )
    .trim()
    .split('\n')
    .filter((line) => /^[0-9a-f-]{36}$/.test(line));
  say(`  ${moved.length} security lock(s) of ${who} reached their unlock time (LOCAL TEST fixture)`);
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

async function miningPow() {
  try {
    return await import(pathToFileURL(path.join(REPO, 'services', 'svc-mining-pool', 'dist', 'pow.js')).href);
  } catch (err) {
    fail(`svc-mining-pool is not built (${err.message}). Run: pnpm local:stack --rebuild`);
  }
}

async function cmdMiningShare(rawArgs) {
  const args = [...rawArgs];
  const take = (flag) => {
    const at = args.indexOf(flag);
    if (at === -1) return undefined;
    const value = args[at + 1];
    args.splice(at, 2);
    if (value === undefined) fail(`${flag} needs a value`, 2);
    return value;
  };
  const worker = take('--worker');
  const label = take('--share');
  const pool = take('--pool');
  const login = take('--login');
  const secret = take('--secret');
  const invalidAt = args.indexOf('--invalid-pow');
  const invalidPow = invalidAt !== -1;
  if (invalidPow) args.splice(invalidAt, 1);
  const [who] = args;
  if (!who || !label)
    fail(
      'usage: node tooling/scripts/local-test-stack.mjs mining-share <email-or-userId> --share <label> [--worker <rig name>] [--pool <host:port>] [--login <account id>.<worker name>] [--secret <miner secret>] [--invalid-pow]',
      2,
    );
  if (!/^[A-Za-z0-9-]{4,64}$/.test(label)) fail('--share must be 4-64 letters, digits or dashes', 2);
  if (worker !== undefined && !/^[A-Za-z0-9_-]{1,64}$/.test(worker)) fail('--worker must be 1-64 letters, digits, dash or underscore', 2);
  if (pool !== undefined && !/^127\.0\.0\.1:\d{1,5}$/.test(pool)) fail('--pool must be 127.0.0.1:<port> (the local stack only)', 2);
  if (login !== undefined && !/^[0-9a-f-]{36}(\.[A-Za-z0-9_.{}-]{1,80})?$/.test(login))
    fail('--login must be <account id>[.<worker name>]', 2);
  if (login !== undefined && worker !== undefined) fail('--login already names the worker; drop --worker', 2);
  if (secret !== undefined && !/^[A-Za-z0-9_-]{1,100}$/.test(secret)) fail('--secret must be the miner secret the room shows', 2);

  if (!fs.existsSync(P.marker)) fail(`refusing: marker ${P.marker} not found. Start the stack first (pnpm local:stack).`);
  const marker = readJson(P.marker);
  if (marker.kind !== 'intafaced-local-test-stack') fail('refusing: marker file is not a local test stack marker');
  const secrets = readJson(P.secrets);
  if (!pgRunning()) fail('refusing: the local stack Postgres is not running. Run: pnpm local:stack');
  if (!ownedAlive(readProcs()['mining-pool'])) fail('refusing: the local stack mining pool is not running. Run: pnpm local:stack');
  assertActiveLocalStack({ stateDir: STATE });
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
  if (found.length === 0) fail(`no user "${who}" in the local identity database. Register at ${CUSTOMER_ORIGIN} first.`);
  if (found.length > 1) fail(`"${who}" matches more than one user`);
  const [userId] = found;

  const shareId = `LOCAL-TEST-${label}`;
  const pow = await miningPow();
  const published = profileEnvFor('mining-pool', 'dev');
  const [host, port] = (pool ?? `${published.MINING_POOL_HOST}:${published.MINING_POOL_PORT}`).split(':');
  const workerName = worker === undefined ? null : published.MINING_WORKER_NAME_PATTERN.replace('{worker}', worker);
  const start = Number.parseInt(crypto.createHash('sha256').update(shareId).digest('hex').slice(0, 12), 16);
  const { rigShare } = await import('./local-test-mining-rig.mjs');
  let result;
  try {
    result = await rigShare({
      host,
      port: Number(port),
      login: login ?? (workerName ? `${userId}.${workerName}` : userId),
      pow,
      start,
      invalid: invalidPow,
      secret,
    });
  } catch (err) {
    fail(`the TEST rig could not reach the pool's miner door at ${host}:${port}: ${err.message}`);
  }
  const powNote = `TEST testnet proof of work, ${invalidPow ? 'invalid' : 'valid'} nonce ${result.nonce}`;
  if (result.code === 'mining.share_duplicate') {
    console.log(`refused mining.share_duplicate: TEST share ${shareId}, or its work, is already stored; nothing new was kept`);
    return;
  }
  if (invalidPow && result.code === 'mining.pow_invalid') {
    console.log(`refused mining.pow_invalid: TEST share ${shareId} (${powNote}); nothing was kept`);
    return;
  }
  if (result.code === 'mining.stratum_secret_invalid') {
    console.log(`refused mining.stratum_secret_invalid: the miner secret is missing or wrong, so TEST share ${shareId} was not sent`);
    return;
  }
  if (result.code === 'mining.pow_spec_unset') {
    console.log(`refused mining.pow_spec_unset: the pool has no proof-of-work parameters, so TEST share ${shareId} was not kept`);
    return;
  }
  if (!result.ok) fail(`the pool refused the TEST share: ${result.code}`);
  console.log(
    `accepted TEST share ${shareId} for miner ${userId}, ${login === undefined ? `worker ${worker ?? 'default'}` : `login ${login}`}, ${powNote} through the miner door at ${host}:${port} (unpaid window, nothing credited)`,
  );
}

const LOST_REPLY_PAUSE_MS = 1_000;

export async function replayLostReply(send, { pauseMs = LOST_REPLY_PAUSE_MS, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  try {
    const first = await send();
    if (first.res.status < 500) return first;
  } catch {}
  await wait(pauseMs);
  return send();
}

async function cmdFund(rawArgs) {
  const args = [...rawArgs];
  let ref;
  const refAt = args.indexOf('--ref');
  if (refAt !== -1) {
    ref = args[refAt + 1];
    args.splice(refAt, 2);
    if (!ref || !/^[A-Za-z0-9-]{4,64}$/.test(ref)) fail('--ref must be 4-64 letters, digits or dashes', 2);
  }
  const [who, assetRaw, amountStr] = args;
  if (!who || !assetRaw || !amountStr)
    fail(
      'usage: pnpm local:fund <email-or-userId|house> <ASSET> <decimal-amount> [--ref <id>]   e.g. pnpm local:fund me@example.com USDT 1000  (house = Convert counterparty inventory)',
      2,
    );
  const asset = assetRaw.toUpperCase();
  if (!/^[A-Z0-9]{2,12}$/.test(asset)) fail(`bad asset id: ${assetRaw}`, 2);
  if (!AMOUNT_RE.test(amountStr)) fail(`amount must be a plain decimal string like 1000 or 12.5 (got "${amountStr}")`, 2);

  if (!fs.existsSync(P.marker)) fail(`refusing: marker ${P.marker} not found. Start the stack first (pnpm local:stack).`);
  const marker = readJson(P.marker);
  if (marker.kind !== 'intafaced-local-test-stack') fail('refusing: marker file is not a local test stack marker');
  if (who !== 'house' && stackCustodyOff(STATE)) fail(custodyOffRefusal(`local:fund ${asset} to ${who}`), 3);
  const secrets = readJson(P.secrets);
  const dbUrlParsed = new URL(dbUrl('svc_identity', secrets));
  if (
    dbUrlParsed.hostname !== '127.0.0.1' ||
    dbUrlParsed.port !== String(marker.ports?.postgres) ||
    String(marker.ports?.postgres) !== String(PORTS.postgres)
  ) {
    fail('refusing: database is not 127.0.0.1 on the local test stack port');
  }
  if (!pgRunning()) fail('refusing: the local stack Postgres is not running. Run: pnpm local:stack');
  if (!ownedAlive(readProcs().ledger)) fail('refusing: the local stack ledger is not running. Run: pnpm local:stack');
  assertActiveLocalStack({ stateDir: STATE, services: ['ledger'] });

  const toHouse = who === 'house';
  let userId = null;
  let email = null;
  if (!toHouse) {
    const found = psql(secrets, `SELECT id::text || E'\\t' || email::text FROM identity.users WHERE email = :'who' OR id::text = :'who'`, {
      db: DB_NAME,
      user: 'svc_identity',
      password: secrets.pgService,
      vars: { who },
      tuples: true,
    })
      .trim()
      .split('\n')
      .filter(Boolean);
    if (found.length === 0) fail(`no user "${who}" in the local identity database. Register at ${CUSTOMER_ORIGIN} first.`);
    if (found.length > 1) fail(`"${who}" matches more than one user`);
    [userId, email] = found[0].split('\t');
  }

  const load = (pkg) => import(pathToFileURL(path.join(REPO, 'packages', pkg, 'dist', 'index.js')).href);
  let ledgerClient, contracts;
  try {
    [ledgerClient, contracts] = await Promise.all([load('ledger-client'), load('contracts')]);
  } catch (err) {
    fail(`packages are not built (${err.message}). Run: pnpm local:stack --rebuild`);
  }
  const { recipes, parseAmount, formatAmount } = ledgerClient;
  const railRef = ref
    ? `LOCAL-TEST-${ref}`
    : `LOCAL-TEST-${new Date().toISOString().replace(/[-:.]/g, '').replace('T', '-').slice(0, 19)}-${crypto.randomBytes(3).toString('hex')}`;
  let amount;
  try {
    amount = parseAmount(amountStr);
  } catch (err) {
    fail(`ledger refused the amount "${amountStr}": ${err.message}`, 2);
  }
  let request;
  try {
    request = toHouse
      ? recipes.marketMakerSeedFund({ assetId: asset, amount, seedId: railRef, rail: FUND_RAIL })
      : recipes.deposit({ userId, assetId: asset, amount, rail: FUND_RAIL, railRef });
  } catch (err) {
    fail(`ledger refused the deposit: ${err.message}`, 2);
  }
  const wire = {
    idempotencyKey: request.idempotencyKey,
    module: request.module,
    reason: request.reason,
    meta: { ...request.meta, label: 'LOCAL TEST FUNDS — not real money' },
    entries: request.entries.map((e) => ({ account: e.account, direction: e.direction, amount: formatAmount(e.amount) })),
  };
  const ledgerUrl = urlOf('ledger');
  const call = async (route, body) => {
    const raw = JSON.stringify(body);
    const headers = {
      'content-type': 'application/json',
      ...contracts.serviceAuthHeadersForBody('local-test-fund', secrets.internal, raw),
    };
    const send = async () => {
      const res = await fetch(`${ledgerUrl}/trpc/${route}`, { redirect: 'error', method: 'POST', headers, body: raw });
      return { res, text: await res.text() };
    };
    const { res, text } = await replayLostReply(send);
    if (!res.ok && text.includes('ledger.custody_layer_off')) fail(custodyOffRefusal(`local:fund ${asset} to ${who}`), 3);
    if (!res.ok) fail(`ledger ${route} refused (${res.status}): ${text.slice(0, 400)}`);
    return JSON.parse(text);
  };
  const posted = await call('post', wire);
  const bal = await call(
    'balance',
    toHouse
      ? { ownerType: 'house', ownerId: 'market-maker', assetId: asset, kind: 'available' }
      : { ownerType: 'user', ownerId: userId, assetId: asset, kind: 'available' },
  );
  say(`TEST FUNDS credited through the real ledger (rail "${FUND_RAIL}", not real money)`);
  say(toHouse ? `  account   house market-maker inventory (Convert counterparty)` : `  user      ${email}  (${userId})`);
  say(`  credited  ${formatAmount(amount)} ${asset}`);
  say(`  railRef   ${railRef}   (to retry safely: --ref ${railRef.replace(/^LOCAL-TEST-/, '')})`);
  say(`  ledger tx ${posted.txId ?? JSON.stringify(posted)}`);
  say(`  available ${bal.amount} ${asset}   (read back from svc-ledger)`);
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

async function cmdSeedWithdrawal(rawArgs) {
  const args = [...rawArgs];
  const option = (name) => {
    const at = args.indexOf(name);
    if (at === -1) return undefined;
    const value = args[at + 1];
    args.splice(at, 2);
    return value;
  };
  const state = option('--state');
  const ref = option('--ref');
  const countRaw = option('--count');
  const failureCode = option('--failure-code');
  const [who, assetRaw, amountStr] = args;
  const usage =
    'usage: node tooling/scripts/local-test-stack.mjs seed-withdrawal <email-or-userId> <ASSET> <amount> --state requested|held|dispatching|broadcast|sent|failed --ref <label> [--count <n>, requested only] [--failure-code <code>, failed only]';
  if (!who || !assetRaw || !amountStr || !state || !ref) fail(usage, 2);
  if (!['requested', 'held', 'dispatching', 'broadcast', 'sent', 'failed'].includes(state))
    fail(`--state must be requested, held, dispatching, broadcast, sent or failed (got "${state}")`, 2);
  if ((state === 'failed') !== (failureCode !== undefined)) fail('--failure-code goes with --state failed, and only with it', 2);
  if (failureCode !== undefined && !/^[a-z][a-z_]*(\.[a-z_]+)+$/.test(failureCode))
    fail(`--failure-code must be a dotted code like rail.refused (got "${failureCode}")`, 2);
  if (!/^[A-Za-z0-9-]{4,48}$/.test(ref)) fail('--ref must be 4-48 letters, digits or dashes', 2);
  const asset = assetRaw.toUpperCase();
  if (!/^[A-Z0-9]{2,12}$/.test(asset)) fail(`bad asset id: ${assetRaw}`, 2);
  if (!AMOUNT_RE.test(amountStr)) fail(`amount must be a plain decimal string like 40 or 12.5 (got "${amountStr}")`, 2);
  if (countRaw !== undefined && (!/^\d{1,3}$/.test(countRaw) || Number(countRaw) < 1 || Number(countRaw) > 500))
    fail(`--count must be a whole number from 1 to 500 (got "${countRaw}")`, 2);
  if (countRaw !== undefined && state !== 'requested') fail('--count writes requested withdrawals only (nothing is held for them)', 2);
  const { secrets, userId } = localFixturePerson(who);
  if (!ownedAlive(readProcs().ledger)) fail('refusing: the local stack ledger is not running. Run: pnpm local:stack');
  const asPay = (sql, vars) =>
    psql(secrets, sql, { db: DB_NAME, user: 'svc_pay', password: secrets.pgService, vars, tuples: true })
      .trim()
      .split('\n')
      .filter((line) => line && !/^(INSERT|UPDATE) \d+( \d+)?$/.test(line));

  if (countRaw !== undefined) {
    const count = Number(countRaw);
    asPay(
      `INSERT INTO pay.withdrawals (user_id, asset_id, amount, rail, destination, client_ref, status, attempts, created_at, updated_at)
       SELECT :'uid', :'asset', :'amount'::numeric, 'crypto-native',
              jsonb_build_object('kind', 'crypto', 'ref', '0x' || substr(md5(:'ref' || '-to-' || n), 1, 40)),
              :'ref' || '-' || n, 'pending', 0, now() - (n || ' seconds')::interval, now()
         FROM generate_series(1, :'count'::int) AS n
       ON CONFLICT (user_id, client_ref) DO NOTHING`,
      { uid: userId, asset, amount: amountStr, ref: `local-test-${ref}`, count: String(count) },
    );
    const [found] = asPay(
      `SELECT count(*)::text FROM pay.withdrawals
        WHERE user_id = :'uid' AND status = 'pending' AND asset_id = :'asset' AND amount = :'amount'::numeric
          AND client_ref IN (SELECT :'ref' || '-' || n FROM generate_series(1, :'count'::int) AS n)`,
      { uid: userId, ref: `local-test-${ref}`, asset, amount: amountStr, count: String(count) },
    );
    if (Number(found) !== count) fail(`--ref ${ref} already names other withdrawals (${found} of ${count} match); use a new --ref`, 2);
    say(`TEST withdrawals (LOCAL TEST, not real money)`);
    say(`  withdrawals ${count}`);
    say(`  state       requested   ${asset} ${amountStr} each   references local-test-${ref}-1..${count}`);
    return;
  }

  const clientRef = `local-test-${ref}`;
  const txRef = `0x${crypto.createHash('sha256').update(`seed-withdrawal:${ref}`).digest('hex')}`;
  const destination = JSON.stringify({
    kind: 'crypto',
    ref: `0x${crypto.createHash('sha256').update(`seed-withdrawal-to:${ref}`).digest('hex').slice(0, 40)}`,
  });
  asPay(
    `INSERT INTO pay.withdrawals (user_id, asset_id, amount, rail, destination, client_ref, status, attempts)
     VALUES (:'uid', :'asset', :'amount'::numeric, 'crypto-native', :'dest'::jsonb, :'ref', 'pending', 0)
     ON CONFLICT (user_id, client_ref) DO NOTHING`,
    { uid: userId, asset, amount: amountStr, dest: destination, ref: clientRef },
  );
  const [found] = asPay(
    `SELECT id::text || E'\\t' || status::text || E'\\t' || amount::text || E'\\t' || asset_id FROM pay.withdrawals
      WHERE user_id = :'uid' AND client_ref = :'ref'`,
    { uid: userId, ref: clientRef },
  );
  if (!found) fail('svc-pay has no row for that reference after the insert');
  const [id, stored, storedAmount, storedAsset] = found.split('\t');
  const load = (pkg) => import(pathToFileURL(path.join(REPO, 'packages', pkg, 'dist', 'index.js')).href);
  let ledgerClient, contracts;
  try {
    [ledgerClient, contracts] = await Promise.all([load('ledger-client'), load('contracts')]);
  } catch (err) {
    fail(`packages are not built (${err.message}). Run: pnpm local:stack --rebuild`);
  }
  if (ledgerClient.parseAmount(storedAmount) !== ledgerClient.parseAmount(amountStr) || storedAsset !== asset)
    fail(`--ref ${ref} already names a withdrawal of ${storedAmount} ${storedAsset}`, 2);

  const post = async (recipe, label) => {
    const request = ledgerClient.recipes[recipe]({
      userId,
      assetId: asset,
      amount: ledgerClient.parseAmount(amountStr),
      rail: 'crypto-native',
      withdrawalId: `${id}:0`,
    });
    const raw = JSON.stringify({
      idempotencyKey: request.idempotencyKey,
      module: request.module,
      reason: request.reason,
      meta: { ...request.meta, label },
      entries: request.entries.map((e) => ({ account: e.account, direction: e.direction, amount: ledgerClient.formatAmount(e.amount) })),
    });
    const res = await fetch(`${urlOf('ledger')}/trpc/post`, {
      redirect: 'error',
      method: 'POST',
      headers: { 'content-type': 'application/json', ...contracts.serviceAuthHeadersForBody('local-test-fund', secrets.internal, raw) },
      body: raw,
    });
    if (!res.ok) fail(`ledger refused the TEST ${recipe} (${res.status}): ${(await res.text()).slice(0, 400)}`);
  };
  if (state === 'failed' && stored !== 'pending' && stored !== 'failed')
    fail(`--ref ${ref} already names a withdrawal that is ${stored}, not failed; use a new --ref`, 2);
  if (state !== 'requested' && stored === 'pending') {
    await post('withdrawHold', 'LOCAL TEST withdrawal hold, not real money');
    asPay(
      `UPDATE pay.withdrawals SET status = 'held', dispatch_journaled = true, updated_at = now() WHERE id = :'id' AND status = 'pending'`,
      {
        id,
      },
    );
  }
  if (state === 'dispatching' || state === 'broadcast' || state === 'sent' || state === 'failed') {
    const outcome = { dispatching: 'requested', failed: 'refused' }[state] ?? 'accepted';
    asPay(
      `INSERT INTO pay.withdrawal_rail_attempts (withdrawal_id, attempt, outcome, rail_ref)
       VALUES (:'id', 0, :'outcome', NULLIF(:'tx', '')) ON CONFLICT DO NOTHING`,
      { id, outcome, tx: outcome === 'accepted' ? txRef : '' },
    );
  }
  if (state === 'failed' && stored !== 'failed') {
    const [outcome] = asPay(`SELECT outcome FROM pay.withdrawal_rail_attempts WHERE withdrawal_id = :'id' AND attempt = 0`, { id });
    if (outcome !== 'refused')
      fail(`--ref ${ref} already names a withdrawal whose send is ${outcome ?? 'not journalled'}, not refused; use a new --ref`, 2);
    asPay(`UPDATE pay.withdrawals SET failure_code = :'code', updated_at = now() WHERE id = :'id' AND status = 'held'`, {
      id,
      code: failureCode,
    });
    await post('withdrawReverse', 'LOCAL TEST withdrawal reverse, not real money');
    asPay(
      `UPDATE pay.withdrawals SET status = 'failed', attempts = attempts + 1, updated_at = now() WHERE id = :'id' AND status = 'held'`,
      { id },
    );
  }
  if (state === 'sent' && stored !== 'sent') {
    const [outcome] = asPay(`SELECT outcome FROM pay.withdrawal_rail_attempts WHERE withdrawal_id = :'id' AND attempt = 0`, { id });
    if (outcome !== 'accepted')
      fail(`--ref ${ref} already names a withdrawal whose send is ${outcome ?? 'not journalled'}, not sent; use a new --ref`, 2);
    chainRecord({
      key: `withdrawal:${id}:0`,
      direction: 'out',
      assetId: asset,
      amount: ledgerClient.formatAmount(ledgerClient.parseAmount(amountStr)),
    });
    await post('withdrawSettle', 'LOCAL TEST withdrawal settle, not real money');
    asPay(`UPDATE pay.withdrawals SET status = 'sent', rail_ref = :'tx', updated_at = now() WHERE id = :'id' AND status = 'held'`, {
      id,
      tx: txRef,
    });
  }
  const [after] = asPay(
    `SELECT w.status::text || E'\\t' || coalesce(a.outcome, 'none') || E'\\t' || coalesce(w.failure_code, '') FROM pay.withdrawals w
       LEFT JOIN pay.withdrawal_rail_attempts a ON a.withdrawal_id = w.id AND a.attempt = w.attempts
      WHERE w.id = :'id'`,
    { id },
  );
  const [nowStored, journal, storedCode] = (after ?? '').split('\t');
  const reached = {
    pending: 'requested',
    held: { none: 'held', requested: 'dispatching', accepted: 'broadcast' }[journal],
    sent: journal === 'accepted' ? 'sent' : undefined,
    failed: journal === 'none' && storedCode === failureCode ? 'failed' : undefined,
  }[nowStored];
  if (state === 'failed' && nowStored === 'failed' && storedCode !== failureCode)
    fail(`--ref ${ref} already names a withdrawal that failed with ${storedCode || 'no code'}, not ${failureCode}; use a new --ref`, 2);
  if (reached !== state) fail(`--ref ${ref} already names a withdrawal that is ${reached ?? nowStored}, not ${state}; use a new --ref`, 2);
  say(`TEST withdrawal (LOCAL TEST, not real money)`);
  say(`  withdrawal ${id}`);
  say(`  state      ${state}   ${asset} ${amountStr}   reference ${clientRef}`);
}

async function cmdChainDeposit(rawArgs) {
  const { args, label, index } = chainArgs(rawArgs);
  const [address, assetRaw, amountStr, confirmationsStr, ...extra] = args;
  if (!address || !assetRaw || !amountStr || !confirmationsStr || !label || extra.length > 0)
    fail(
      'usage: node tooling/scripts/local-test-stack.mjs chain-deposit <address> <ASSET> <decimal-amount> <confirmations> --tx <label> [--index <n>]',
      2,
    );
  const asset = assetRaw.toUpperCase();
  if (!/^[A-Z0-9]{2,12}$/.test(asset)) fail(`bad asset id: ${assetRaw}`, 2);
  if (!AMOUNT_RE.test(amountStr)) fail(`amount must be a plain decimal string like 100 or 12.5 (got "${amountStr}")`, 2);
  if (!/^\d{1,4}$/.test(confirmationsStr)) fail(`confirmations must be a whole number (got "${confirmationsStr}")`, 2);
  if (address.length > 200 || /\s/.test(address)) fail('bad deposit address', 2);

  const txHash = chainTxHash(address, label);
  const logIndex = Number(index ?? '0');
  assertChainDelivery();
  if (Number(confirmationsStr) >= TEST_CHAIN_FINALITY && custodyAddress(address))
    chainRecord({ key: `${txHash}:${logIndex}`, direction: 'in', assetId: asset, amount: canonicalAmount(amountStr) });
  const text = await deliverChainEvent({
    id: `chain:${txHash}:${address}:${logIndex}`,
    type: 'captured',
    ref: address,
    amount: amountStr,
    assetId: asset,
    occurredAt: new Date().toISOString(),
    txHash,
    logIndex,
    from: '0xTEST-sender',
    confirmations: Number(confirmationsStr),
  });
  say('TEST chain delivery to svc-pay (in-memory TEST chain, not real money)');
  say(`  to        ${address}`);
  say(`  amount    ${amountStr} ${asset}, ${confirmationsStr} confirmations`);
  say(`  tx        ${txHash}:${logIndex}   (label ${label})`);
  say(`  answer    ${text}`);
}

function chainArgs(rawArgs) {
  const args = [...rawArgs];
  const option = (name, re, what) => {
    const at = args.indexOf(name);
    if (at === -1) return undefined;
    const value = args[at + 1];
    args.splice(at, 2);
    if (!value || !re.test(value)) fail(`${name} must be ${what}`, 2);
    return value;
  };
  const label = option('--tx', /^[A-Za-z0-9-]{4,64}$/, '4-64 letters, digits or dashes');
  const index = option('--index', /^\d{1,4}$/, 'a whole number');
  if (args.some((arg) => arg.startsWith('--'))) fail(`unknown option: ${args.find((arg) => arg.startsWith('--'))}`, 2);
  return { args, label, index };
}

function chainTxHash(address, label) {
  return `0x${crypto.createHash('sha256').update(`local-test-chain-deposit:${address}:${label}`).digest('hex')}`;
}

const TEST_CHAIN_FINALITY = 6;

function canonicalAmount(amount) {
  const [whole, frac = ''] = amount.split('.');
  const digits = frac.replace(/0+$/, '');
  return `${BigInt(whole)}${digits ? `.${digits}` : ''}`;
}

function custodyAddress(address) {
  const secrets = readJson(P.secrets);
  const sql = `SELECT 1 FROM pay.custody_deposit_addresses WHERE lower(address) = lower(:'address')
               UNION ALL
               SELECT 1 FROM pay.payments WHERE rail_adapter = 'crypto-native' AND custody = 'platform'
                                            AND lower(rail_ref) = lower(:'address')
               LIMIT 1`;
  const found = psql(secrets, sql, {
    db: DB_NAME,
    user: 'svc_pay',
    password: secrets.pgService,
    vars: { address },
    tuples: true,
  });
  return found.trim() === '1';
}

function chainRecords() {
  try {
    return readRail(STATE, 'crypto-native');
  } catch (err) {
    if (err instanceof RailRecordError) fail(`refusing: the TEST chain record: ${err.message}`, 2);
    throw err;
  }
}

function chainRecord(movement) {
  try {
    recordRailMovement(STATE, { rail: 'crypto-native', ...movement });
  } catch (err) {
    if (err instanceof RailRecordError) fail(`refusing: the TEST chain record: ${err.message}`, 2);
    throw err;
  }
}

function cmdLedgerPosts(rawArgs) {
  const [given, ...extra] = rawArgs;
  if (!given || extra.length > 0 || given.length > 200 || /\s/.test(given))
    fail('usage: node tooling/scripts/local-test-stack.mjs ledger-posts <payment-id | reference>', 2);
  const secrets = localFixtureSecrets();
  const asPay = (sql, vars) => psql(secrets, sql, { db: DB_NAME, user: 'svc_pay', password: secrets.pgService, vars, tuples: true });
  const found = asPay(
    `SELECT id::text || ' ' || custody FROM pay.payments WHERE id::text = :'given' OR lower(rail_ref) = lower(:'given')`,
    { given },
  )
    .trim()
    .split('\n')
    .filter(Boolean);
  if (found.length !== 1) fail(`no single payment "${given}" in the local svc-pay database (found ${found.length})`);
  const [paymentId, custody] = found[0].split(' ');
  const sql = `SELECT COALESCE(json_agg(row_to_json(t) ORDER BY t.seq), '[]'::json)::text FROM (
                 SELECT tx.seq, tx.idempotency_key AS key, tx.module, tx.reason,
                        (SELECT json_agg(json_build_object('ownerType', a.owner_type, 'ownerId', a.owner_id, 'kind', a.kind,
                                                           'assetId', e.asset_id, 'direction', e.direction,
                                                           'amount', trim_scale(e.amount)::text) ORDER BY e.id)
                           FROM ledger.ledger_entries e JOIN ledger.accounts a ON a.id = e.account_id
                          WHERE e.tx_id = tx.id) AS legs
                   FROM ledger.ledger_tx tx
                  WHERE tx.idempotency_key LIKE '%:' || :'paymentId') t`;
  const posts = psql(secrets, sql, {
    db: DB_NAME,
    user: 'svc_ledger',
    password: secrets.pgService,
    vars: { paymentId },
    tuples: true,
  });
  process.stdout.write(
    `${JSON.stringify({ paymentId, custody, posts: JSON.parse(posts.trim()).map(({ seq: _seq, ...post }) => post) })}\n`,
  );
}

function assertChainDelivery() {
  if (!fs.existsSync(P.marker)) fail(`refusing: marker ${P.marker} not found. Start the stack first (pnpm local:stack).`);
  if (readJson(P.marker).kind !== 'intafaced-local-test-stack') fail('refusing: marker file is not a local test stack marker');
  if (!ownedAlive(readProcs().pay)) fail('refusing: the local stack svc-pay is not running. Run: pnpm local:stack');
  assertActiveLocalStack({ stateDir: STATE, services: ['pay'] });
  const secret = readJson(P.secrets).payCryptoWebhook;
  if (!secret) fail('refusing: this stack has no crypto webhook secret. Run: pnpm local:stack --rebuild');
  return secret;
}

async function deliverChainEvent(event) {
  const secret = assertChainDelivery();
  const body = JSON.stringify(event);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  const res = await fetch(`${urlOf('pay')}/webhooks/crypto-native`, {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json', 'x-chain-signature': signature, 'x-chain-timestamp': timestamp },
    body,
  });
  const text = await res.text();
  if (res.status !== 200) fail(`svc-pay refused the TEST chain delivery (${res.status}): ${text.slice(0, 400)}`);
  return text;
}

async function cmdChainReorg(rawArgs) {
  const { args, label, index } = chainArgs(rawArgs);
  const [address, ...extra] = args;
  if (!address || !label || extra.length > 0)
    fail('usage: node tooling/scripts/local-test-stack.mjs chain-reorg <address> --tx <label> [--index <n>]', 2);
  if (address.length > 200 || /\s/.test(address)) fail('bad deposit address', 2);
  const txHash = chainTxHash(address, label);
  const logIndex = Number(index ?? '0');
  assertChainDelivery();
  const final = chainRecords().find((row) => row.key === `${txHash}:${logIndex}`);
  if (final) chainRecord({ key: `reorg:${txHash}:${logIndex}`, direction: 'out', assetId: final.assetId, amount: final.amount });
  const text = await deliverChainEvent({
    id: `reorg:${txHash}:${address}:${logIndex}`,
    type: 'chain.reorged',
    ref: address,
    occurredAt: new Date().toISOString(),
    txHash,
    logIndex,
    confirmations: 0,
  });
  say('TEST chain reorg delivered to svc-pay (in-memory TEST chain, not real money)');
  say(`  at        ${address}`);
  say(`  tx        ${txHash}:${logIndex}   (label ${label})`);
  say(`  answer    ${text}`);
}

async function cmdBankTransfer(rawArgs) {
  const args = [...rawArgs];
  const option = (name) => {
    const at = args.indexOf(name);
    if (at === -1) return undefined;
    const value = args[at + 1];
    args.splice(at, 2);
    if (value === undefined) fail(`${name} needs a value`, 2);
    return value;
  };
  const label = option('--tx');
  const payer = option('--payer');
  const usage =
    'usage: node tooling/scripts/local-test-stack.mjs bank-transfer <reference> <CCY> <decimal-amount> --tx <label> [--payer <name>]';
  if (args.some((arg) => arg.startsWith('--'))) fail(`unknown option: ${args.find((arg) => arg.startsWith('--'))}`, 2);
  const [reference, currencyRaw, amountStr, ...extra] = args;
  if (!reference || !currencyRaw || !amountStr || !label || extra.length > 0) fail(usage, 2);
  if (!/^BT[0-9A-F]{12}$/.test(reference)) fail(`bad reference: ${reference} (the hosted checkout shows one like BT1A2B3C4D5E6F)`, 2);
  const currency = currencyRaw.toUpperCase();
  if (!/^[A-Z0-9]{2,12}$/.test(currency)) fail(`bad currency: ${currencyRaw}`, 2);
  if (!AMOUNT_RE.test(amountStr)) fail(`amount must be a plain decimal string like 100 or 12.5 (got "${amountStr}")`, 2);
  if (!/^[A-Za-z0-9-]{4,64}$/.test(label)) fail('--tx must be 4-64 letters, digits or dashes', 2);
  if (payer !== undefined && (!payer.trim() || payer.length > 140)) fail('--payer must be 1-140 characters', 2);

  if (!fs.existsSync(P.marker)) fail(`refusing: marker ${P.marker} not found. Start the stack first (pnpm local:stack).`);
  if (readJson(P.marker).kind !== 'intafaced-local-test-stack') fail('refusing: marker file is not a local test stack marker');
  if (!ownedAlive(readProcs().pay)) fail('refusing: the local stack svc-pay is not running. Run: pnpm local:stack');
  assertActiveLocalStack({ stateDir: STATE, services: ['pay'] });
  const secret = readJson(P.secrets).payBankTransferWebhook;
  if (!secret) fail('refusing: this stack has no TEST bank webhook secret. Run: pnpm local:stack --rebuild');

  const transferId = `bt:${crypto.createHash('sha256').update(`local-test-bank-transfer:${reference}:${label}`).digest('hex').slice(0, 32)}`;
  const body = JSON.stringify({
    id: transferId,
    type: 'captured',
    ref: reference,
    amount: amountStr,
    assetId: currency,
    occurredAt: new Date().toISOString(),
    ...(payer === undefined ? {} : { payerName: payer }),
  });
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  const res = await fetch(`${urlOf('pay')}/webhooks/bank-transfer-sandbox`, {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json', 'x-bank-signature': signature, 'x-bank-timestamp': timestamp },
    body,
  });
  const text = await res.text();
  if (res.status !== 200) fail(`svc-pay refused the TEST bank delivery (${res.status}): ${text.slice(0, 400)}`);
  say('TEST bank transfer delivered to svc-pay (TEST bank, not real money)');
  say(`  reference ${reference}`);
  say(`  amount    ${amountStr} ${currency}`);
  say(`  from      ${payer ?? '(no name reported)'}`);
  say(`  transfer  ${transferId}   (label ${label})`);
  say(`  answer    ${text}`);
}

async function cmdCardFunds(rawArgs) {
  const args = [...rawArgs];
  const at = args.indexOf('--on');
  const on = at === -1 ? undefined : args[at + 1];
  if (at !== -1) args.splice(at, 2);
  const usage = 'usage: node tooling/scripts/local-test-stack.mjs card-funds <paymentId> available|pending [--on <ISO date>]';
  if (args.some((arg) => arg.startsWith('--'))) fail(`unknown option: ${args.find((arg) => arg.startsWith('--'))}`, 2);
  const [paymentId, state, ...extra] = args;
  if (!paymentId || !state || extra.length > 0) fail(usage, 2);
  if (!/^[0-9a-f-]{36}$/i.test(paymentId)) fail(`bad payment id: ${paymentId}`, 2);
  if (state !== 'available' && state !== 'pending') fail(usage, 2);
  if (on !== undefined && (state !== 'pending' || Number.isNaN(Date.parse(on)))) fail('--on takes an ISO date, with pending only', 2);

  if (!fs.existsSync(P.marker)) fail(`refusing: marker ${P.marker} not found. Start the stack first (pnpm local:stack).`);
  if (readJson(P.marker).kind !== 'intafaced-local-test-stack') fail('refusing: marker file is not a local test stack marker');
  if (!ownedAlive(readProcs().pay)) fail('refusing: the local stack svc-pay is not running. Run: pnpm local:stack');
  assertActiveLocalStack({ stateDir: STATE, services: ['pay'] });
  const secret = readJson(P.secrets).payCardWebhook;
  if (!secret) fail('refusing: this stack has no TEST card webhook secret. Run: pnpm local:stack --rebuild');

  const body = JSON.stringify({
    id: `funds:${paymentId}:${state}${on ? `:${on}` : ''}`,
    type: `funds.${state}`,
    ref: `ch_${paymentId}`,
    occurredAt: new Date().toISOString(),
    ...(on ? { availableOn: new Date(on).toISOString() } : {}),
  });
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  const res = await fetch(`${urlOf('pay')}/webhooks/card-sandbox`, {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json', 'x-sandbox-signature': signature, 'x-sandbox-timestamp': timestamp },
    body,
  });
  const text = await res.text();
  if (res.status !== 200) fail(`svc-pay refused the TEST card delivery (${res.status}): ${text.slice(0, 400)}`);
  say('TEST card funds report delivered to svc-pay (TEST acquirer, not real money)');
  say(`  payment   ${paymentId}`);
  say(`  funds     ${state}${on ? ` until ${on}` : ''}`);
  say(`  answer    ${text}`);
}

async function deliverCardSandbox(payload) {
  if (!fs.existsSync(P.marker)) fail(`refusing: marker ${P.marker} not found. Start the stack first (pnpm local:stack).`);
  if (readJson(P.marker).kind !== 'intafaced-local-test-stack') fail('refusing: marker file is not a local test stack marker');
  if (!ownedAlive(readProcs().pay)) fail('refusing: the local stack svc-pay is not running. Run: pnpm local:stack');
  assertActiveLocalStack({ stateDir: STATE, services: ['pay'] });
  const secret = readJson(P.secrets).payCardWebhook;
  if (!secret) fail('refusing: this stack has no TEST card webhook secret. Run: pnpm local:stack --rebuild');
  const body = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  const res = await fetch(`${urlOf('pay')}/webhooks/card-sandbox`, {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json', 'x-sandbox-signature': signature, 'x-sandbox-timestamp': timestamp },
    body,
  });
  return { status: res.status, text: await res.text() };
}

function cardTermsPayload(merchantId, termsJson, now = new Date()) {
  if (!/^[0-9a-f-]{36}$/i.test(merchantId ?? '')) throw new Error(`bad merchant id: ${merchantId}`);
  let terms;
  try {
    terms = JSON.parse(termsJson ?? '');
  } catch {
    throw new Error('terms must be one JSON object, e.g. {"instantPayout":{"known":true,"offered":false}}');
  }
  if (typeof terms !== 'object' || terms === null || Array.isArray(terms)) throw new Error('terms must be one JSON object');
  const id = crypto
    .createHash('sha256')
    .update(`${merchantId}:${JSON.stringify(terms)}`)
    .digest('hex')
    .slice(0, 24);
  return { id: `terms:${merchantId}:${id}`, type: 'partner.terms', merchantId, terms, occurredAt: now.toISOString() };
}

async function cmdCardTerms(rawArgs) {
  const usage = `usage: node tooling/scripts/local-test-stack.mjs card-terms <merchantId> '<terms JSON>'`;
  if (rawArgs.length !== 2) fail(usage, 2);
  let payload;
  try {
    payload = cardTermsPayload(rawArgs[0], rawArgs[1]);
  } catch (err) {
    fail(`${err.message}\n${usage}`, 2);
  }
  const { status, text } = await deliverCardSandbox(payload);
  if (status !== 200) fail(`svc-pay refused the TEST partner terms (${status}): ${text.slice(0, 400)}`);
  say('TEST partner terms delivered to svc-pay (TEST acquirer, not a real partner)');
  say(`  merchant  ${payload.merchantId}`);
  say(`  terms     ${JSON.stringify(payload.terms)}`);
  say(`  answer    ${text}`);
}

async function cmdCardDispute(rawArgs) {
  const args = [...rawArgs];
  const at = args.indexOf('--amount');
  if (at !== -1 && args[at + 1] === undefined) fail('--amount takes a decimal string', 2);
  const amount = at === -1 ? undefined : args[at + 1];
  if (at !== -1) args.splice(at, 2);
  const re = args.indexOf('--resend');
  if (re !== -1 && args[re + 1] === undefined) fail('--resend takes a delivery number from 1', 2);
  const resend = re === -1 ? undefined : args[re + 1];
  if (re !== -1) args.splice(re, 2);
  const usage =
    'usage: node tooling/scripts/local-test-stack.mjs card-dispute <paymentId> opened|won|lost <disputeId> [--amount <decimal>] [--resend <n>]';
  const [paymentId, outcome, disputeId, ...extra] = args;
  if (!paymentId || !outcome || !disputeId || extra.length > 0) fail(usage, 2);
  if (!/^[0-9a-f-]{36}$/i.test(paymentId)) fail(`bad payment id: ${paymentId}`, 2);
  if (!['opened', 'won', 'lost'].includes(outcome)) fail(usage, 2);
  if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(disputeId)) fail(`bad dispute id: ${disputeId}`, 2);
  if (amount !== undefined && !/^\d+(\.\d+)?$/.test(amount)) fail('--amount takes a decimal string', 2);
  if (resend !== undefined && !/^[1-9]\d{0,3}$/.test(resend)) fail('--resend takes a delivery number from 1', 2);
  const payload = {
    id: `dispute:${disputeId}:${outcome}${resend ? `:resend-${resend}` : ''}`,
    type: `dispute.${outcome}`,
    ref: `ch_${paymentId}`,
    disputeId,
    ...(outcome === 'opened' ? { reasonCode: 'LOCAL-TEST product_not_received' } : {}),
    ...(amount ? { amount } : {}),
    occurredAt: new Date().toISOString(),
  };
  const { status, text } = await deliverCardSandbox(payload);
  if (status !== 200) fail(`svc-pay refused the TEST card dispute (${status}): ${text.slice(0, 400)}`);
  say('TEST card dispute delivered to svc-pay (TEST acquirer, not real money)');
  say(`  payment   ${paymentId}`);
  say(`  dispute   ${disputeId} ${outcome}${amount ? ` ${amount}` : ''}`);
  say(`  answer    ${text}`);
}

export function localTestServiceEnvs(secrets = PLAN_SECRETS) {
  return serviceDefs(secrets).map((service) => ({ name: service.name, env: service.env() }));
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
  else if (cmd === '__serve-video-store')
    serveVideoStore({
      host: HOST,
      port: PORTS['video-store'],
      secretKey: process.env.LOCAL_VIDEO_STORE_SECRET ?? '',
      uploadsDir: path.join(STATE, 'video-store-uploads'),
    });
  else if (cmd === '__serve-rail-statements') serveRailStatements({ host: HOST, port: PORTS['rail-statements'], stateDir: STATE });
  else if (cmd === '__serve-test-wallet-provider')
    await serveTestWalletProvider({
      host: HOST,
      port: PORTS['test-wallet-provider'],
      appEnv: process.env.APP_ENV,
      origins: [CUSTOMER_ORIGIN, CUSTOMER_LOCALHOST_ORIGIN, ...(publicOrigin() ? [publicOrigin()] : [])],
      stateFile: path.join(STATE, 'test-wallet-provider.json'),
      rpcUrl: `http://${HOST}:${CHAIN_PORTS.anvil}`,
      rpcUrls: walletNodeUrls(process.env.TEST_WALLET_PROVIDER_RPC_URLS),
    });
  else if (cmd === '__serve-test-venue')
    await serveTestVenue({
      host: HOST,
      port: PORTS['test-venue'],
      appEnv: process.env.APP_ENV,
      chainId: testVenueChainId(process.env.TEST_VENUE_CHAIN_ID),
      rpcUrl: process.env.TEST_VENUE_RPC_URL,
      depositToken: process.env.TEST_VENUE_DEPOSIT_TOKEN,
      id: testVenueId(process.env.TEST_VENUE_ID),
      kind: testVenueKind(process.env.TEST_VENUE_KIND),
      strict: venueSimStrictOn(process.env.TEST_VENUE_STRICT),
      hl: hlSource(process.env),
      practiceFile: practiceAccountsFile(STATE),
    });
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
  else if (cmd === 'reap') cmdReap(rest);
  else if (cmd === 'plan') cmdPlan(rest);
  else if (cmd === 'csp-report') cmdCspReport(rest);
  else if (cmd === 'restart') await cmdRestart(rest);
  else if (cmd === 'second-worker') await cmdSecondWorker(rest);
  else if (cmd === 'fund') await cmdFund(rest);
  else if (cmd === 'seed-own-record') await cmdSeedOwnRecord(rest);
  else if (cmd === 'custody') process.stdout.write(`${stackCustodyLayer(STATE)}\n`);
  else if (cmd === 'mining-share') await cmdMiningShare(rest);
  else if (cmd === 'seed-withdrawal') await cmdSeedWithdrawal(rest);
  else if (cmd === 'chain-deposit') await cmdChainDeposit(rest);
  else if (cmd === 'chain-reorg') await cmdChainReorg(rest);
  else if (cmd === 'bank-transfer') await cmdBankTransfer(rest);
  else if (cmd === 'ledger-posts') cmdLedgerPosts(rest);
  else if (cmd === 'card-funds') await cmdCardFunds(rest);
  else if (cmd === 'card-terms') await cmdCardTerms(rest);
  else if (cmd === 'card-dispute') await cmdCardDispute(rest);
  else if (cmd === 'age-linked-accounts') cmdAgeLinkedAccounts(rest);
  else if (cmd === 'expire-address-approvals') cmdExpireAddressApprovals(rest);
  else if (cmd === 'expire-email-confirmations') cmdExpireEmailConfirmations(rest);
  else if (cmd === 'end-security-lock-wait') cmdEndSecurityLockWait(rest);
  else if (cmd === 'expire-deposit-addresses') cmdExpireDepositAddresses(rest);
  else if (cmd === 'expire-staff-holds') cmdExpireStaffHolds(rest);
  else if (cmd === 'age-task-progress') cmdAgeTaskProgress(rest);
  else if (cmd === 'seed-notice') cmdSeedNotice(rest);
  else if (cmd === 'age-addresses') cmdAgeAddresses(rest);
  else if (cmd === 'customer-dist') cmdCustomerDist(rest);
  else if (cmd === 'overrides') process.stdout.write(`${JSON.stringify(offOverridden())}\n`);
  else if (cmd === 'status') {
    const ok = await healthTable({ gateMarket: true });
    say('');
    say(`  ${describeCustomerDist()}`);
    process.exit(ok ? 0 : 1);
  } else
    fail(
      `unknown command "${cmd}". Use: start | build | switch | stop | status | overrides | fund | seed-withdrawal | age-addresses | age-linked-accounts | expire-address-approvals | expire-email-confirmations | end-security-lock-wait | expire-deposit-addresses | expire-staff-holds | age-task-progress | seed-notice | plan | restart | customer-dist`,
      2,
    );
}
