#!/usr/bin/env node
/**
 * LOCAL TEST GATES — option B (Nitro, 2026-10-13). Local test stack only.
 *
 *   node tooling/scripts/local-test-gates.mjs apply      do everything below, in order (idempotent)
 *   node tooling/scripts/local-test-gates.mjs operators  create / sign in the two labelled test operators
 *   node tooling/scripts/local-test-gates.mjs lifecycle  publish the market lifecycle (the "owner" stand-in)
 *   node tooling/scripts/local-test-gates.mjs open       open the books in matching (two-person approval)
 *   node tooling/scripts/local-test-gates.mjs verify     test accounts submit, test operators approve "full"
 *   node tooling/scripts/local-test-gates.mjs kyc-reject <handle> <reasonCode>   test operators reject a journey account's request
 *   node tooling/scripts/local-test-gates.mjs kyc-capability-off <handle> <capability> <reasonCode>   test operators switch one off
 *   node tooling/scripts/local-test-gates.mjs terms      publish TEST personal transfer limits (two-person approval)
 *   node tooling/scripts/local-test-gates.mjs assets     publish TEST supported assets and networks (two-person approval)
 *   node tooling/scripts/local-test-gates.mjs deposit-terms   publish TEST crypto deposit networks and terms in svc-pay (two-person approval)
 *   node tooling/scripts/local-test-gates.mjs withdraw-limit <tier> <asset> unset|test  clear one TEST withdrawal limit, or put it back
 *   node tooling/scripts/local-test-gates.mjs withdraw-fee <network> unset|test  clear one TEST network's withdrawal fee, or put it back
 *   node tooling/scripts/local-test-gates.mjs withdraw-terms  publish TEST withdrawal limits, the fee quote policy, the network rules and the custody policy in svc-pay, and list the TEST fraud address in svc-bank
 *   node tooling/scripts/local-test-gates.mjs options    list the TEST paper options again, publish their lifecycles
 *   node tooling/scripts/local-test-gates.mjs futures    list the TEST perpetual, publish TEST derivatives terms and quiz
 *   node tooling/scripts/local-test-gates.mjs halt <SYMBOL>    halt one book in matching (two-person approval)
 *   node tooling/scripts/local-test-gates.mjs engine-drop <SYMBOL> <orderId>   LOCAL TEST fault: one resting order leaves the book and its cancel is lost (restarts trade; trade keeps its hold)
 *   node tooling/scripts/local-test-gates.mjs trade-audit --kind <k> --account <userId>   svc-trade operator audit rows, as one JSON line
 *   node tooling/scripts/local-test-gates.mjs adapter-status   read-only: svc-fix's and svc-ws's own status, read from each adapter, as one JSON line
 *   node tooling/scripts/local-test-gates.mjs resume <SYMBOL>  resume a halted book (two-person approval)
 *   node tooling/scripts/local-test-gates.mjs posting-freeze on|off   the platform posting freeze in svc-ledger (two founders)
 *   node tooling/scripts/local-test-gates.mjs posting-freeze lift-leaked   lift a LOCAL TEST freeze a journey left on
 *   node tooling/scripts/local-test-gates.mjs limits     publish the TEST price band and open-order cap (two-person approval)
 *   node tooling/scripts/local-test-gates.mjs charts     publish the TEST charts owner values (counts; data class two-person approval)
 *   node tooling/scripts/local-test-gates.mjs chart-class <SYMBOL> <dataClass>   one market's data class (two-person approval)
 *   node tooling/scripts/local-test-gates.mjs chart-count <key> <whole number>   one TEST charts count (`charts` puts the TEST map back)
 *   node tooling/scripts/local-test-gates.mjs risk <SYMBOL> collar=0.1|unset throttle=20|unset   change one market's limits
 *   node tooling/scripts/local-test-gates.mjs p2p        register the TEST P2P payment method (two-person approval)
 *   node tooling/scripts/local-test-gates.mjs kyb        publish the TEST business verification requirements and upload rules
 *   node tooling/scripts/local-test-gates.mjs age <handle> <seconds>   move one TEST account's sign-up time back
 *   node tooling/scripts/local-test-gates.mjs sandbox-funds set|unset   the TEST developer sandbox fund amount and resets per day in svc-pay (restarts pay)
 *   node tooling/scripts/local-test-gates.mjs status     read-only: what is open, who is verified
 *   node tooling/scripts/local-test-gates.mjs scoped-session --without <scope>   a founder console cookie whose scopes leave one out (JSON)
 *
 * What this stands in for, and nothing else:
 *   1. the owner who publishes a market lifecycle (opens markets),
 *   2. the compliance officer who accepts the local test sanctions list (the stack env, not this file),
 *   3. the operator who verifies test accounts,
 *   4. the two people who publish personal transfer limits (Pay sends refuse while none are published).
 *   5. the two founders who publish which assets and networks are supported (the address book refuses while none are),
 *   6. the operator who halts and resumes one market (a journey step: new orders refused, cancels still work).
 *   6b. the two founders who turn the platform posting freeze on and off (a journey step: a money call refused
 *      `posting_frozen` while a read still works). Founders only, never the test operators; neither `on` nor `off`
 *      adopts or lifts a freeze this tool did not set.
 *   7. the owner who lists the TEST perpetual and publishes the derivatives risk agreement, margin terms and quiz
 *      (every futures order refuses while none are published).
 *   8. the two operators who register what a P2P payment method needs in a market (svc-p2p ships its method registry
 *      empty and refuses every payment method, and so every P2P ad, while it is). It runs after 3, because svc-p2p
 *      refuses an operator who has no verified tier.
 *   9. time passing for one TEST journey account (`age`): its sign-up time, referral relationship, latest fee event and
 *      ended relationships move back, so a journey can show a window measured from sign-up closed (J-campaigns-05 #5, the referral attach
 *      window) or a relationship past the inactivity period (#7) without waiting for it.
 *  10. the owner who publishes what each type of business sends to verify and the upload rules for its documents
 *      (svc-pay ships both tables empty, so no business application can start while they are). There is no door for
 *      this owner data, so the repo's own seed tool writes the rows (`seed-pay-kyb-test-requirements.mjs`).
 * Every record it writes is labelled "LOCAL TEST — not a real approval" and carries one of the markers
 * below, so a production check can recognise and refuse them (see MARKERS).
 *
 * No service code is bypassed. Each step uses the door the real operator would use:
 *   - lifecycle: svc-trade's signed internal route /internal/market-lifecycle
 *     (services/svc-trade/src/market-lifecycle-routes.ts), HMAC with the stack's INTERNAL_SERVICE_SECRET.
 *   - open: svc-matching POST /markets/:id/open consumes an identity action approval proposed by
 *     operator A and approved by a different signed-in operator B who passed a TOTP second factor
 *     (services/svc-identity/src/action-approval-router.ts). Only svc-trade may call that route, so the
 *     stack signs as svc-trade with its own internal secret (crates/svc-matching/src/door/mod.rs, TRADE_ONLY).
 *   - verify: identity kyc.submit by the account itself, then kyc.approve by operator A, which needs
 *     scope admin:compliance, a TOTP session and a consumed approval from operator B
 *     (services/svc-identity/src/router.ts, kyc.approve). User sessions never carry admin:compliance, so the
 *     operator token is minted the way the repo documents for operator principals (.env.example,
 *     ADMIN_OPERATOR_TOKEN: issueAccessToken with the signing secret, for a real signed-in session).
 *     Nothing writes a table directly.
 *
 * Containment (failure it prevents: a stand-in approval reaching a real environment): every command
 * refuses unless ~/.intafaced/local-test-stack/LOCAL-TEST-STACK.json exists and every target is
 * http://127.0.0.1:<a port that marker lists>. No target is configurable to anything else.
 *
 * Docs: docs/LOCAL-TEST-STACK.md
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { COMPOSE_RUNTIME, localStackState, assertActiveLocalStack, composeSqlRead, localPgBin } from './local-test-state.mjs';
import { profileOff } from './local-stack-profile.mjs';
import { GuardError, assertLocalTarget as assertMarketTarget } from './local-test-market.mjs';
import { FOUNDER_STEPS_NAME, FOUNDER_VAULT_NAME, enrolledFounderPair } from './local-test-founders.mjs';
import { TEST_AGREEMENTS, TEST_ELIGIBILITY_RULES } from './local-test-futures-terms.mjs';
import { LOCAL_TEST_DEVICE_KEY } from './local-test-device.mjs';
import { leakedFreezePlan } from './journey-freeze-guard.mjs';
import { STACK_PORTS } from './local-test-facts.mjs';

const SCRIPT = fileURLToPath(import.meta.url);
/** Written by `sandbox-funds set`, read by local-stack-services/pay.mjs. */
const SANDBOX_FUNDS_FILE = 'sandbox-funds.json';
const REPO = path.resolve(path.dirname(SCRIPT), '..', '..');
const HOST = '127.0.0.1';
const PSQL = path.join(localPgBin(), 'psql');
const DB_NAME = 'intafaced_local_test';

export { GuardError };

/** Every marker the stand-ins carry. A production-side check can refuse anything that matches one of these. */
export const MARKERS = Object.freeze({
  idPrefix: 'local-test:',
  label: 'LOCAL TEST — not a real approval',
  lifecycleLabel: 'LOCAL TEST — not an owner or legal approval',
  policyVersion: 'local-test:v1',
  operatorHandlePrefix: 'local_test_operator_',
  operatorEmailDomain: '@local-test.invalid',
  kycJurisdiction: 'ZZ', // names no real country; same convention as the stack's sanctions fixture
  screeningEnv: 'INTAFACED_SCREENING_FAIL_CLOSED=off',
  approvalTtlEnv: 'IDENTITY_ACTION_APPROVAL_TTL_SECONDS',
});
const P = MARKERS.idPrefix;

/** Lifecycle publications last this long on the local stack; `lifecycle` renews them when under a week is left. */
const LIFECYCLE_DAYS = 30;
const RENEW_BELOW_DAYS = 7;
/** Only the 24/7 crypto spot books: the other schedules are market-hours books that are closed at times. */
export const OPENABLE_SCHEDULE = 'crypto-24x7';
/**
 * The TEST session schedule (open one minute a week): only a TEST listing keeps it, and it is opened like a 24/7 book so
 * its published lifecycle says the session is shut (`trade.market_closed`) rather than that nothing was published
 * (J-cex-spot-14 #6).
 */
export const TEST_SESSION_SCHEDULE = 'test-sunday-minute';

// ── Containment guard (exported for tests) ──────────────────────────────────

const PORT_NAMES = ['edge', 'ledger', 'identity', 'trade', 'matching'];

/** Throws GuardError unless the local test stack marker exists and every URL is its own 127.0.0.1 port. */
export function assertLocalTarget({ home = os.homedir(), urls } = {}) {
  const probe = assertMarketTarget({ home, urls: [] });
  const ports = probe.marker.ports ?? {};
  const missing = PORT_NAMES.filter((n) => !ports[n]);
  if (missing.length) throw new GuardError(`refusing: the marker does not list ports for ${missing.join(', ')}`);
  const own = urls ?? PORT_NAMES.map((n) => `http://${HOST}:${ports[n]}`);
  return assertMarketTarget({ home, urls: own });
}

export function gatePaths(home = os.homedir()) {
  const stateDir = localStackState(home);
  return {
    stateDir,
    marker: path.join(stateDir, 'LOCAL-TEST-STACK.json'),
    secrets: path.join(stateDir, 'secrets.json'),
    operators: path.join(stateDir, 'operators.json'),
    marketAccounts: path.join(stateDir, 'market-accounts.json'),
    worldAccounts: path.join(stateDir, 'world-accounts.json'),
  };
}

// ── Pure builders (exported for tests) ──────────────────────────────────────

const FAMILIES = [
  'legalEntityAndJurisdiction',
  'counterpartyRole',
  'deterministicSettlement',
  'custodyAndTransferSupport',
  'oracleIndexAndDisruption',
  'liquidityAndMarketQuality',
  'surveillanceAndRetention',
  'riskAndLimits',
  'operationsAndIncidentOwner',
  'windDownAndResiduals',
];

/** The signed body svc-trade's /internal/market-lifecycle accepts. Every id starts with `local-test:`. */
export function buildLifecyclePublication({ marketId, now = new Date(), causalPredecessorId = null, days = LIFECYCLE_DAYS }) {
  if (typeof marketId !== 'string' || !marketId.trim()) throw new Error('marketId required');
  const at = now.toISOString();
  const expires = new Date(now.getTime() + days * 86_400_000).toISOString();
  const stand = `${P}owner-stand-in`;
  const dossier = {
    dossierId: `${P}dossier:${marketId}`,
    marketId,
    ruleVersion: `${P}rules`,
    instrumentVersion: `${P}instrument:${marketId}`,
    ...Object.fromEntries(FAMILIES.map((f) => [f, { status: 'READY', evidenceRefs: [`${P}${f}: ${MARKERS.lifecycleLabel}`] }])),
    approvedAt: at,
    approvalRefs: [`${P}approval: ${MARKERS.lifecycleLabel}`],
  };
  return {
    marketId,
    idempotencyKey: `${P}publish:${at}`,
    causalPredecessorId,
    authoritySubject: stand,
    authorityScope: `market:${marketId}:${P}publish-lifecycle`,
    ruleVersion: dossier.ruleVersion,
    instrumentVersion: dossier.instrumentVersion,
    observedAt: at,
    effectiveAt: at,
    expiresAt: expires,
    authority: {
      decision: 'AUTHORIZED',
      reasonCode: null,
      legalOwnerId: stand,
      accountId: `${P}account`,
      subAccountId: `${P}sub-account`,
      actorId: stand,
      origin: 'OPERATOR',
      sessionId: `${P}session`,
      credentialId: null,
      grantId: `${P}grant:${marketId}`,
      grantVersion: `${P}1`,
      mandateId: null,
      decidedAt: at,
      freshnessAt: at,
    },
    dossier,
  };
}

/** True when a stored publication is ours and still has at least `renewBelowDays` left. */
export function lifecycleIsFresh(publication, now = new Date(), renewBelowDays = RENEW_BELOW_DAYS) {
  if (!publication || publication.authoritySubject !== `${P}owner-stand-in`) return false;
  if (publication.authority?.decision !== 'AUTHORIZED') return false;
  return Date.parse(publication.expiresAt) - now.getTime() > renewBelowDays * 86_400_000;
}

/** Same hash crates/svc-matching/src/approval.rs computes for a matching action. */
export function matchingPayloadHash(actionType, fields) {
  return `sha256:${crypto
    .createHash('sha256')
    .update(JSON.stringify({ actionType, ...fields }))
    .digest('hex')}`;
}
/** Same hash services/svc-identity/src/auth/privileged-dual-control.ts computes. */
export function identityPayloadHash(targetId, fields = {}) {
  return `sha256:${crypto
    .createHash('sha256')
    .update(JSON.stringify({ targetId, ...fields }))
    .digest('hex')}`;
}

/** A four-eyes proposal for one book in matching: `open`, `halt` or `resume` (crates/svc-matching/src/door/venue.rs). */
export function bookProposal(action, marketId) {
  if (!['open', 'halt', 'resume'].includes(action)) throw new Error(`no book action ${action}`);
  return {
    actionType: `matching.${action}`,
    targetService: 'svc-matching',
    targetId: `${action}:${marketId}`,
    expectedVersion: '1',
    payloadHash: matchingPayloadHash(`matching.${action}`, { marketId }),
    policyVersion: MARKERS.policyVersion,
  };
}

export const openProposal = (marketId) => bookProposal('open', marketId);

/** The four-eyes proposal for one vendor decision, hashed as services/svc-market/src/action-approval-consume.ts does. */
export function vendorVetProposal(vendorId, decision, reason) {
  return {
    actionType: 'market.vendor.vet',
    targetService: 'svc-market',
    targetId: 'market.vendor.vet',
    expectedVersion: '1',
    payloadHash: matchingPayloadHash('market.vendor.vet', { vendorId, decision, reason }),
    policyVersion: MARKERS.policyVersion,
  };
}

/**
 * The stack's two TEST operators decide one vendor application through svc-market's own door: founder a proposes, founder
 * b approves in identity, then founder a records the decision with `market:ops`. Returns svc-market's answer.
 */
export async function vetVendor(ctx, vendorId, decision, reason) {
  const pair = await approverSessions(ctx);
  const ids = await twoPerson(ctx, pair, vendorVetProposal(vendorId, decision, reason));
  const res = await ctx.edge.mutate('market', 'vet', { vendorId, decision, reason, ...ids }, await pair.a.marketOpsToken());
  const row = data(res);
  if (!row?.vendor) throw new Error(`market vet refused (${res.status}): ${refusalText(res)}`);
  return row;
}

export function kycApproveProposal(recordId) {
  return {
    actionType: 'kyc.approve',
    targetService: 'svc-identity',
    targetId: 'kyc.approve',
    expectedVersion: '1',
    payloadHash: identityPayloadHash('kyc.approve', { recordId }),
    policyVersion: MARKERS.policyVersion,
  };
}

/**
 * The four-eyes proposal for one KYC reject. The approval binds the record and what the customer reads (the reason,
 * the note and whether it shows), as `kyc.reject` checks it; this tool sends no note.
 */
export function kycRejectProposal(recordId, reasonCode) {
  return {
    actionType: 'kyc.reject',
    targetService: 'svc-identity',
    targetId: 'kyc.reject',
    expectedVersion: '1',
    payloadHash: identityPayloadHash('kyc.reject', { recordId, reasonCode, customerNote: '', noteVisible: 'false' }),
    policyVersion: MARKERS.policyVersion,
  };
}

/**
 * The four-eyes proposal for switching one KYC capability off. The approval binds the person, the capability, the state
 * and the code, in the order `kyc.capabilities.set` hashes them (I-kyc-compliance-07).
 */
export function kycCapabilityOffProposal(userId, capability, reasonCode) {
  return {
    actionType: 'kyc.capabilities.set',
    targetService: 'svc-identity',
    targetId: 'kyc.capabilities.set',
    expectedVersion: '1',
    payloadHash: identityPayloadHash('kyc.capabilities.set', { userId, capability, state: 'inactive', reasonCode }),
    policyVersion: MARKERS.policyVersion,
  };
}

/** Operator identities: labelled, local, never real. */
export function operatorIdentity(letter) {
  const l = String(letter).toLowerCase();
  if (!/^[ab]$/.test(l)) throw new Error('operators are a and b');
  return { handle: `${MARKERS.operatorHandlePrefix}${l}`, email: `local-test-operator-${l}${MARKERS.operatorEmailDomain}` };
}

/** Which markets get a stand-in publication: orderable, active spot books on the 24/7 crypto schedule, and the
 * labelled TEST perpetual (`test: true`, listed only by `local-test-gates.mjs futures`) for the derivatives journeys. */
export function openableMarkets(markets) {
  return markets.filter(
    (m) =>
      m.active &&
      m.orderable &&
      (m.spot || (m.swap && m.test === true)) &&
      !m.paper &&
      (m.schedule === OPENABLE_SCHEDULE || (m.test === true && m.schedule === TEST_SESSION_SCHEDULE)),
  );
}

/** Markets that get a TEST lifecycle publication: every openable book, and the paper options, which have no book. */
export function lifecycleMarkets(markets) {
  const open = new Set(openableMarkets(markets));
  return markets.filter((m) => open.has(m) || (m.option === true && m.paper === true && m.active));
}

/** Accounts that still need a `full` record: `have` maps userId -> Set of approved tiers. */
export function needsFullTier(users, approved) {
  return users.filter((u) => !(approved.get(u.id) ?? new Set()).has('full') && !(approved.get(u.id) ?? new Set()).has('institutional'));
}

// ── Plumbing ────────────────────────────────────────────────────────────────

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nowIso = () => new Date().toISOString();
const say = (line = '') => process.stdout.write(`${line}\n`);

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}
function writePrivate(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, `${JSON.stringify(obj, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

const load = (rel) => import(pathToFileURL(path.join(REPO, rel)).href);

async function libs() {
  try {
    const [contracts, tokens, totp] = await Promise.all([
      load('packages/contracts/dist/index.js'),
      load('packages/auth/dist/tokens.js'),
      load('services/svc-identity/dist/auth/totp.js'),
    ]);
    return { contracts, tokens, totp };
  } catch (err) {
    throw new Error(`packages are not built (${err.message}). Run: pnpm local:stack --rebuild`);
  }
}

/**
 * The owner who sets the developer sandbox's TEST fund amount and resets per day (J-developer-02 #5, #8). They are
 * svc-pay settings with no door, so this writes the stack's marker file that `local-stack-services/pay.mjs` reads and
 * restarts pay; `unset` removes it and pay comes back with both blank, refusing Fund and Reset by name. The sandbox
 * store holds TEST figures only and never reaches the ledger.
 */
function sandboxFunds(ctx, on) {
  const file = path.join(ctx.paths.stateDir, SANDBOX_FUNDS_FILE);
  if (on) fs.writeFileSync(file, `${JSON.stringify({ label: MARKERS.label, setAt: new Date().toISOString() })}\n`, { mode: 0o600 });
  else fs.rmSync(file, { force: true });
  const r = spawnSync(process.execPath, [path.join(path.dirname(SCRIPT), 'local-test-stack.mjs'), 'restart', 'pay'], {
    encoding: 'utf8',
    env: process.env,
  });
  if (r.status !== 0) throw new Error(`restarting pay failed: ${(r.stderr || r.stdout).trim().slice(-300)}`);
  return on ? 'TEST fund amount and resets per day set; pay restarted' : 'fund amount and resets per day blank; pay restarted';
}

function psqlRead(secrets, role, sql) {
  // A tester compose stack (its marker in the state folder) has its own Postgres on the marker's port and no psql in its
  // image: the same read goes through composeSqlRead.
  const marker = readJson(gatePaths().marker, null);
  if (marker?.runtime === COMPOSE_RUNTIME) return composeSqlRead(marker, role, sql);
  const r = spawnSync(
    PSQL,
    [
      '-X',
      '-At',
      '-F',
      '\t',
      '-v',
      'ON_ERROR_STOP=1',
      '-h',
      HOST,
      '-p',
      String(STACK_PORTS.postgres),
      '-U',
      role,
      '-d',
      DB_NAME,
      '-c',
      sql,
    ],
    {
      encoding: 'utf8',
      env: { PATH: `${path.dirname(PSQL)}:/usr/bin:/bin`, PGPASSWORD: secrets.pgService },
    },
  );
  if (r.error) throw new Error(`psql could not start (${PSQL}): ${r.error.message}`);
  if (r.status !== 0) throw new Error(`psql failed: ${(r.stderr || r.stdout).trim().slice(0, 300)}`);
  return r.stdout
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split('\t'));
}

/** Read-only: the accounts on this local database and the tiers each already holds. */
export function listAccountsAndTiers(secrets) {
  const users = psqlRead(
    secrets,
    'svc_identity',
    `SELECT id::text, handle::text, email::text, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') FROM identity.users ORDER BY created_at, id`,
  ).map(([id, handle, email, createdAt]) => ({ id, handle, email, createdAt }));
  const approved = new Map();
  for (const [uid, tier] of psqlRead(
    secrets,
    'svc_identity',
    `SELECT user_id::text, tier::text FROM identity.kyc_records WHERE status = 'approved' AND (expires_at IS NULL OR expires_at > now())`,
  )) {
    if (!approved.has(uid)) approved.set(uid, new Set());
    approved.get(uid).add(tier);
  }
  const pending = psqlRead(
    secrets,
    'svc_identity',
    `SELECT id::text, user_id::text, tier::text FROM identity.kyc_records WHERE status = 'pending' ORDER BY created_at`,
  ).map(([id, userId, tier]) => ({ id, userId, tier }));
  return { users, approved, pending };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Read-only: the support requests (svc-support's tickets) the named accounts opened, oldest first, each subject and body
 * on one line (the first 500 characters). The beta's reporter files an issue per request (tooling/beta/beta-reports.mjs).
 */
export function listSupportRequests(secrets, userIds) {
  const ids = userIds.filter((id) => UUID_RE.test(id));
  if (ids.length === 0) return [];
  const oneLine = (col, n) => `regexp_replace(left(${col}, ${n}), '\\s+', ' ', 'g')`;
  return psqlRead(
    secrets,
    'svc_support',
    `SELECT id::text, user_id, category, status, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
            ${oneLine('subject', 200)}, ${oneLine('body', 500)}
       FROM support.tickets WHERE user_id IN (${ids.map((id) => `'${id}'`).join(', ')}) ORDER BY created_at, id`,
  ).map(([id, userId, category, status, at, subject, body]) => ({ id, userId, category, status, at, subject, body }));
}

/** Read-only: each named account's newest live session (not revoked, not expired), as a Map userId -> sessionId. */
export function liveSessions(secrets, userIds) {
  const ids = userIds.filter((id) => UUID_RE.test(id));
  if (ids.length === 0) return new Map();
  const rows = psqlRead(
    secrets,
    'svc_identity',
    `SELECT DISTINCT ON (user_id) user_id::text, id::text FROM identity.sessions
       WHERE user_id IN (${ids.map((id) => `'${id}'`).join(', ')}) AND revoked = false AND expires_at > now()
       ORDER BY user_id, created_at DESC, id`,
  );
  return new Map(rows.map(([userId, sessionId]) => [userId, sessionId]));
}

/**
 * Ends every live session of the named accounts (the beta's `revoke`, #12398), the way svc-identity ends them on a
 * compromise (account/compromise.ts): `revoked = true`, which Edge reads on every call. Only `@local-test.invalid`
 * accounts. Returns how many sessions it ended.
 */
export function endSessions(secrets, userIds) {
  const ids = userIds.filter((id) => UUID_RE.test(id));
  if (ids.length === 0) return 0;
  const rows = psqlRead(
    secrets,
    'svc_identity',
    `UPDATE identity.sessions SET revoked = true
      WHERE revoked = false AND user_id IN (${ids.map((id) => `'${id}'`).join(', ')})
        AND user_id IN (SELECT id FROM identity.users WHERE email LIKE '%@local-test.invalid')
      RETURNING id::text`,
  );
  return rows.filter((row) => row.length === 1 && UUID_RE.test(row[0])).length;
}

/**
 * The scopes of a person's TEST partner token: the bank's own, which svc-bank's `testPartner.*` calls require
 * (`testPartner.set` and `testPartner.fund` refuse a token without `bank:write`, #10632). Nothing else.
 */
export const PERSON_TEST_PARTNER_SCOPES = Object.freeze(['bank:read', 'bank:write']);

/** The scopes of a person's TEST protocol read token: only `protocol:read`, which svc-protocol's person reads need. */
export const PERSON_PROTOCOL_READ_SCOPES = Object.freeze(['protocol:read']);

/**
 * A short-lived TEST access token on a person's own live session (`liveSessions`), with only the bank scopes (or the
 * `scopes` given, such as PERSON_PROTOCOL_READ_SCOPES), so a TEST tool can make a person's own TEST partner call
 * (`testPartner.*`) or read their own record on this stack as that person. Edge still checks the session is live.
 */
export async function personToken(ctx, { userId, sessionId }, ttlSeconds = 120, scopes = PERSON_TEST_PARTNER_SCOPES) {
  if (!UUID_RE.test(userId) || !UUID_RE.test(sessionId)) throw new Error('personToken needs a user id and a live session id');
  return (
    await ctx.tokens.issueAccessToken(
      { userId, sessionId, scopes: [...scopes], tier: 'none', mfa: false },
      { secret: ctx.secrets.jwt, issuer: 'intafaced', audience: 'intafaced.api', accessTtlSeconds: ttlSeconds },
    )
  ).token;
}

/**
 * Moves one journey account's sign-up time, referral relationship, latest fee event and ended relationships `seconds`
 * into the past. Only `@local-test.invalid` accounts.
 */
export function ageAccount(secrets, handle, seconds) {
  if (!/^[a-z0-9_]{3,32}$/i.test(handle ?? '') || !/^[1-9]\d{0,8}$/.test(String(seconds ?? '')))
    throw new Error('usage: local-test-gates.mjs age <handle> <seconds>');
  // One statement, so the account never ends up half-aged: sign-up, referral relationship, latest fee event and any
  // ended relationship all move back together.
  const by = `make_interval(secs => ${Number(seconds)})`;
  const rows = psqlRead(
    secrets,
    'svc_identity',
    `WITH me AS (UPDATE identity.users SET created_at = created_at - ${by}
                 WHERE handle = '${handle}' AND email LIKE '%@local-test.invalid' RETURNING id, created_at),
       edge AS (UPDATE identity.referral_edges SET attributed_at = attributed_at - ${by} WHERE user_id IN (SELECT id FROM me) RETURNING 1),
       fee AS (UPDATE identity.referral_activity SET last_fee_at = last_fee_at - ${by} WHERE user_id IN (SELECT id FROM me) RETURNING 1),
       ended AS (UPDATE identity.referral_lapses SET lapsed_at = lapsed_at - ${by} WHERE user_id IN (SELECT id FROM me) RETURNING 1)
     SELECT created_at::text FROM me`,
  );
  if (rows.length !== 1) throw new Error(`no LOCAL TEST journey account with handle ${handle}`);
  return rows[0][0];
}

const COPY_REWIND_FOLLOW_ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const COPY_REWIND_FILL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const COPY_REWIND_VENUE_FILL_ID = /^venue:0x[0-9a-f]{40}:(\d{1,15}):[A-Za-z0-9_.:-]{1,64}$/;

/**
 * LOCAL TEST: the one statement that moves a follow's copy cursor back to just before a named leader fill, so the copy
 * driver's next sweep tries that fill again (J-copy-bots-otc-03 #5: a skipped fill tried again is logged once). For a
 * book fill (UUID), the cursor becomes the leader's fill ordered just before it, by the driver's own order (fill time
 * at millisecond precision, then id), or that millisecond with no fill when none is; only a follow of that fill's
 * leader moves. For a venue fill (`venue:<owner>:<ms>:<venueFillId>`), the cursor moves to that exact millisecond with
 * no fill id, and only a venue-bound follow (`trade.copy_venue_follows`) moves.
 */
export function copyCursorRewindSql(followId, fillId) {
  if (!COPY_REWIND_FOLLOW_ID.test(followId ?? '')) throw new Error('usage: local-test-gates.mjs copy-rewind <followId> <leaderFillId>');
  const raw = String(fillId ?? '').trim();
  const venue = COPY_REWIND_VENUE_FILL_ID.exec(raw);
  if (venue) {
    const ms = venue[1];
    return `UPDATE trade.copy_follows c
     SET copy_cursor_at = TIMESTAMPTZ 'epoch' + (${ms}::bigint * INTERVAL '1 millisecond'), copy_cursor_fill = NULL
    FROM trade.copy_venue_follows v
   WHERE c.follow_id = '${followId}' AND v.follow_id = c.follow_id
  RETURNING c.follow_id, c.copy_cursor_at::text, coalesce(c.copy_cursor_fill, '')`;
  }
  const fill = raw.toLowerCase();
  if (!COPY_REWIND_FILL_ID.test(fill)) throw new Error('usage: local-test-gates.mjs copy-rewind <followId> <leaderFillId>');
  return `WITH f AS (SELECT id, user_id::text AS leader, date_trunc('milliseconds', created_at) AS at
                FROM trade.fills WHERE id = '${fill}'::uuid),
       prev AS (SELECT max(p.id::text) AS id FROM trade.fills p, f
                 WHERE p.user_id::text = f.leader AND date_trunc('milliseconds', p.created_at) = f.at AND p.id::text < f.id::text)
  UPDATE trade.copy_follows c SET copy_cursor_at = f.at, copy_cursor_fill = prev.id
    FROM f, prev
   WHERE c.follow_id = '${followId}' AND c.leader_id = f.leader
  RETURNING c.follow_id, c.copy_cursor_at::text, coalesce(c.copy_cursor_fill, '')`;
}

/** The rows an `UPDATE ... RETURNING` printed, without psql's `UPDATE <n>` command tag line after them. */
export function copyRewindRows(lines) {
  return lines.filter((row) => row.length === 3);
}

/** Runs copyCursorRewindSql for a follow whose follower is a LOCAL TEST journey account; anything else is refused. */
export function rewindCopyCursor(secrets, followId, fillId) {
  const sql = copyCursorRewindSql(followId, fillId);
  const [follower] = psqlRead(secrets, 'svc_trade', `SELECT follower_id FROM trade.copy_follows WHERE follow_id = '${followId}'`);
  if (!follower) throw new Error(`no copy follow ${followId}`);
  if (!/^[0-9a-f-]{36}$/i.test(follower[0])) throw new Error(`copy follow ${followId} has no account id`);
  const [account] = psqlRead(
    secrets,
    'svc_identity',
    `SELECT handle::text FROM identity.users WHERE id = '${follower[0]}'::uuid AND email LIKE '%@local-test.invalid'`,
  );
  if (!account) throw new Error(`copy-rewind refuses ${followId}: its follower is not a LOCAL TEST journey account`);
  const rows = copyRewindRows(psqlRead(secrets, 'svc_trade', sql));
  if (rows.length !== 1) throw new Error(`copy-rewind: fill ${fillId} is not a fill of follow ${followId}'s leader`);
  const [, at, fill] = rows[0];
  return { followId, handle: account[0], cursorAt: at, cursorFill: fill || null };
}

export function pendingKycCount(secrets) {
  return Number(psqlRead(secrets, 'svc_identity', `SELECT count(*) FROM identity.kyc_records WHERE status = 'pending'`)[0][0]);
}

// ── Edge client (operators and accounts go through the customer front door) ──

class Edge {
  constructor(base, origin) {
    this.base = base;
    this.origin = origin;
  }
  async call(method, route, body, token) {
    if (method !== 'GET') assertActiveLocalStack();
    const headers = { origin: this.origin, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) };
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(`${this.base}${route}`, {
      redirect: 'error',
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* non-JSON refusal */
    }
    return { status: res.status, json, text };
  }
  mutate(mod, proc, input, token) {
    return this.call('POST', `/api/${mod}/trpc/${proc}`, input ?? {}, token);
  }
  query(mod, proc, input, token) {
    return this.call(
      'GET',
      `/api/${mod}/trpc/${proc}${input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`}`,
      undefined,
      token,
    );
  } /**
   * One tRPC call by its written record (`packages/contracts`, shape rule 1), as the app's `api.call` makes it: the path
   * and kind come from the record, and `data` is the reply only when the record's output schema parses it (else null).
   */
  async record(record, input, token) {
    if (record?.transport !== 'trpc') throw new Error(`Edge.record takes a tRPC record (got ${record?.name ?? 'none'})`);
    const res =
      record.kind === 'query'
        ? await this.query(encodeURIComponent(record.module), encodeURIComponent(record.path), input, token)
        : await this.mutate(encodeURIComponent(record.module), encodeURIComponent(record.path), input, token);
    const parsed = record.output.safeParse(res.json?.result?.data);
    return { ...res, data: parsed.success ? parsed.data : null };
  }
}

/** The exact refusal a service gave, as received. */
export function refusalText(res) {
  const e = res.json?.error;
  if (e) return `${e.message ?? e.json?.message ?? ''} [${e.data?.code ?? e.json?.data?.code ?? res.status}]`.trim();
  return String(res.text ?? '').slice(0, 300);
}
const data = (res) => res.json?.result?.data;

function decodeJwtPayload(token) {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
}

// ── Context ─────────────────────────────────────────────────────────────────

export async function makeContext({ home = os.homedir(), log = say, shareSessions = false } = {}) {
  const { paths, marker } = assertLocalTarget({ home });
  assertActiveLocalStack({ stateDir: paths.stateDir });
  const p = gatePaths(home);
  const secrets = readJson(p.secrets, null);
  if (!secrets?.internal || !secrets?.jwt) throw new Error('secrets.json is missing the internal or jwt secret');
  const { contracts, tokens, totp } = await libs();
  const url = (name) => `http://${HOST}:${marker.ports[name]}`;
  return {
    log,
    paths: p,
    secrets,
    marker,
    contracts,
    tokens,
    totp,
    url,
    edge: new Edge(url('edge'), `http://${HOST}:${marker.ports.customer ?? STACK_PORTS.customer}`),
    guard: paths,
    /** Set: approverSessions and operatorSessions sign each pair in once for this context (see `shared`). */
    sessionCache: shareSessions ? {} : null,
  };
}

// ── Operators ───────────────────────────────────────────────────────────────

function loadOperators(ctx) {
  const file = readJson(ctx.paths.operators, {});
  const out = {};
  for (const l of ['a', 'b']) {
    const id = operatorIdentity(l);
    const have = file.operators?.[l];
    out[l] = have?.password
      ? have
      : { ...id, password: crypto.randomBytes(18).toString('base64url'), userId: null, totpSecret: null, lastStep: 0 };
  }
  return out;
}
function saveOperators(ctx, ops) {
  writePrivate(ctx.paths.operators, {
    kind: 'intafaced-local-test-operators',
    label: MARKERS.label,
    note: 'Two labelled LOCAL TEST operator accounts. Not people. Never valid anywhere but this stack.',
    operators: ops,
  });
}

const STEP_MS = 30_000;
/** The longest Edge keeps a session's authority, tier included (services/svc-edge/src/live-authority.ts, AUTHORITY_POSITIVE_CACHE_MAX_MS). */
export const EDGE_AUTHORITY_CACHE_MAX_MS = 1000;
const stepNow = () => Math.floor(Date.now() / STEP_MS);
/** Identity accepts a code one step either side of its own clock (services/svc-identity/src/auth/totp.ts, matchTotpStep). */
export const TOTP_SKEW_STEPS = 1;

/**
 * Which TOTP step to sign in with next: the first one after the last this operator used (identity refuses a step at or
 * before the last one it consumed), and never one before the current step. The step after the current one is inside
 * the skew window identity accepts, so a second sign-in in the same 30 seconds takes that one instead of waiting
 * (failure it prevents: every sign-in after the first waited for the clock, about 30 s each, 5.5 of the 12 minutes the
 * journeys run spent opening the TEST markets in run 541). Null while both are spent: the caller waits for the clock.
 */
export function nextTotpStep(lastStep, current) {
  const last = Number(lastStep ?? 0);
  // An unreadable last step (a hand-edited file) counts as none, as before: the current step, never an endless wait.
  const step = Number.isFinite(last) ? Math.max(last + 1, current) : current;
  return step <= current + TOTP_SKEW_STEPS ? step : null;
}

/**
 * The step to count as spent after identity refused a code as `auth.mfa_invalid`: the step sent, or the latest step
 * identity can have consumed by now (it accepts at most one step past its own clock), whichever is later. A sign-in from
 * there waits for the next window and cannot replay a step identity holds, whoever spent it (failure it prevents: main
 * run 833, shard 9, stopped in setup on founder a's refused code and 93 journeys never ran).
 */
export function stepAfterRefusal(sentStep, current) {
  const sent = Number(sentStep ?? 0);
  return Math.max(Number.isFinite(sent) ? sent : 0, current + TOTP_SKEW_STEPS);
}

/** The step on this context's clock (`ctx.clock`, for tests) or the wall clock. */
const stepOf = (ctx) => (ctx.clock ? Math.floor(ctx.clock() / STEP_MS) : stepNow());

/** A TOTP code for a step strictly after the last one this operator used (identity refuses replays). */
async function freshCode(ctx, op) {
  let step;
  while ((step = nextTotpStep(op.lastStep, stepOf(ctx))) === null) await (ctx.sleep ?? sleep)(1000);
  op.lastStep = step;
  return ctx.totp.totp(op.totpSecret, { at: new Date(step * STEP_MS) });
}

const mfaRefused = (res) => res.status === 401 && JSON.stringify(res.json?.error ?? null).includes('auth.mfa_invalid');

/**
 * Sign an operator or founder in, with a fresh TOTP step when they have a second factor. A code identity refuses as
 * `auth.mfa_invalid` is tried once more, at a step after any identity can hold (`stepAfterRefusal`), and both steps are
 * logged; a second refusal stops the run. MFA is not loosened: every code sent is a real, unused step.
 */
export async function operatorLogin(ctx, op) {
  const input = { identifier: op.email ?? op.handle, password: op.password, deviceKey: LOCAL_TEST_DEVICE_KEY };
  if (op.totpSecret) input.totpCode = await freshCode(ctx, op);
  let res = await ctx.edge.mutate('identity', 'auth.login', input);
  let retried = '';
  if (op.totpSecret && !data(res)?.accessToken && mfaRefused(res)) {
    const refused = op.lastStep;
    const current = stepOf(ctx);
    ctx.log(
      `operator ${op.handle}: identity refused TOTP step ${refused} at step ${current} (auth.mfa_invalid); signing in once more at the next window`,
    );
    op.lastStep = stepAfterRefusal(refused, current);
    input.totpCode = await freshCode(ctx, op);
    res = await ctx.edge.mutate('identity', 'auth.login', input);
    retried = ` (retried at TOTP step ${op.lastStep} after step ${refused} was refused)`;
    if (data(res)?.accessToken) ctx.log(`operator ${op.handle}: signed in at TOTP step ${op.lastStep} on the retry`);
  }
  const d = data(res);
  if (!d?.accessToken) throw new Error(`operator ${op.handle} login refused (${res.status}): ${refusalText(res)}${retried}`);
  op.userId = d.userId;
  op.sessionId = decodeJwtPayload(d.accessToken).sid;
  return d.accessToken;
}

/** Register (once) and enrol a second factor for both operators. Returns the operators with live sessions. */
export async function ensureOperators(ctx) {
  const ops = loadOperators(ctx);
  saveOperators(ctx, ops); // credentials on disk before the first register, so a crash cannot lose them
  for (const l of ['a', 'b']) {
    const op = ops[l];
    let token = null;
    if (!op.totpSecret) {
      const reg = await ctx.edge.mutate('identity', 'auth.register', {
        handle: op.handle,
        email: op.email,
        password: op.password,
        deviceKey: LOCAL_TEST_DEVICE_KEY,
      });
      if (data(reg)?.accessToken) {
        token = data(reg).accessToken;
        ctx.log(`operator ${op.handle} registered (${MARKERS.label})`);
      } else {
        const login = await ctx.edge.mutate('identity', 'auth.login', {
          identifier: op.email,
          password: op.password,
          deviceKey: LOCAL_TEST_DEVICE_KEY,
        });
        token = data(login)?.accessToken ?? null;
        if (!token)
          throw new Error(`operator ${op.handle}: register refused (${refusalText(reg)}) and login refused (${refusalText(login)})`);
      }
      op.userId = decodeJwtPayload(token).sub;
      const enrol = await ctx.edge.mutate('identity', 'totp.enrol', {}, token);
      if (!data(enrol)?.secret) throw new Error(`operator ${op.handle}: totp.enrol refused (${enrol.status}): ${refusalText(enrol)}`);
      op.pendingTotpSecret = data(enrol).secret;
      saveOperators(ctx, ops);
      const code = ctx.totp.totp(op.pendingTotpSecret);
      const confirm = await ctx.edge.mutate('identity', 'totp.confirm', { secret: op.pendingTotpSecret, code }, token);
      if (!data(confirm)?.ok) throw new Error(`operator ${op.handle}: totp.confirm refused (${confirm.status}): ${refusalText(confirm)}`);
      op.totpSecret = op.pendingTotpSecret;
      delete op.pendingTotpSecret;
      op.lastStep = stepNow();
      saveOperators(ctx, ops);
      ctx.log(`operator ${op.handle} enrolled a second factor (TOTP, sealed by identity)`);
    }
  }
  return ops;
}

/** Short-lived access token for this operator's live session, carrying an `admin:compliance` operator scope. */
async function mintOperatorToken(ctx, op, scopes = ['admin:compliance']) {
  return (await mintSessionToken(ctx, op, scopes, 300)).token;
}

async function mintSessionToken(ctx, op, scopes, ttlSeconds) {
  return ctx.tokens.issueAccessToken(
    { userId: op.userId, sessionId: op.sessionId, scopes, tier: 'none', mfa: true },
    { secret: ctx.secrets.jwt, issuer: 'intafaced', audience: 'intafaced.api', accessTtlSeconds: ttlSeconds },
  );
}

/**
 * With `shareSessions` (the CLI's commands), one sign-in per pair serves every step of the command: `apply` signed the
 * founders in once per step, about a dozen times, and each sign-in needs its own TOTP step. Without it (journey files
 * hold their own pair), every call signs in afresh, as before. A sign-in that fails is not kept, so the next call tries
 * again.
 */
function shared(ctx, key, signIn) {
  if (!ctx.sessionCache) return signIn();
  if (!ctx.sessionCache[key]) {
    ctx.sessionCache[key] = signIn().catch((err) => {
      delete ctx.sessionCache[key];
      throw err;
    });
  }
  return ctx.sessionCache[key];
}

/** Sign both operators in with their second factor. Returns { a, b } sessions with minted tokens. */
export async function operatorSessions(ctx) {
  return shared(ctx, 'operators', async () => {
    const ops = await ensureOperators(ctx);
    return signInPair(ctx, ops, () => saveOperators(ctx, ops));
  });
}

/** The vault's two enrolled LOCAL TEST founders as sign-ins keyed `a`/`b` (the keys their TOTP steps use), or none. */
export function founderSignIns(vault) {
  const pair = enrolledFounderPair(vault);
  return pair
    ? pair.map((f, i) => ({ key: ['a', 'b'][i], handle: f.handle, email: f.email, password: f.password, totpSecret: f.totpSecret }))
    : [];
}

/**
 * The pair that approves founder-only actions (opening a book, approving a verification). Once the stack's founders
 * are enrolled, identity refuses those from anyone else (action_approval.founder_only), so the founders sign in; on a
 * stack without them the test operators do. Founder credentials are read from the vault and never copied; only each
 * founder's last TOTP step is kept, in its own file, so a code is never replayed.
 */
export async function approverSessions(ctx) {
  const pair = founderSignIns(readJson(path.join(ctx.paths.stateDir, FOUNDER_VAULT_NAME), null));
  if (pair.length === 0) return operatorSessions(ctx);
  return shared(ctx, 'founders', () => {
    const { ops, saveSteps } = founderOps(ctx, pair);
    return signInPair(ctx, ops, saveSteps);
  });
}

/**
 * One founder's session (`a` or `b`), for a read that needs only that founder: one TOTP step, never the pair's two. On a
 * stack without enrolled founders, that key of the test operators' pair. A founder has at most two TOTP steps per 30 s
 * window, so a read that signs in a founder it does not use makes the next sign-in of that founder wait on the clock.
 */
export async function founderSession(ctx, key) {
  const pair = founderSignIns(readJson(path.join(ctx.paths.stateDir, FOUNDER_VAULT_NAME), null));
  if (pair.length === 0) return (await operatorSessions(ctx))[key];
  return shared(ctx, `founder:${key}`, () => {
    const { ops, saveSteps } = founderOps(ctx, pair);
    return signInOne(ctx, ops[key], saveSteps);
  });
}

/** The founder pair as operators, each at the last TOTP step any local tool used, and the writer that records them. */
function founderOps(ctx, pair) {
  const stepsFile = path.join(ctx.paths.stateDir, FOUNDER_STEPS_NAME);
  const steps = readJson(stepsFile, {});
  const ops = {};
  for (const { key, ...f } of pair) ops[key] = { ...f, lastStep: Number(steps[key] ?? 0) };
  const saveSteps = () => writePrivate(stepsFile, { ...readJson(stepsFile, {}), a: ops.a.lastStep, b: ops.b.lastStep });
  return { ops, saveSteps };
}

/**
 * The founder console's LOCAL TEST treasury credential (ADMIN_TREASURY_TOKEN): founder a signs in with their second
 * factor, and that fresh session gets `admin:treasury`, which svc-edge's treasury doors check together with the second
 * factor and a live session. Founder sessions never carry that scope, so without this the stack's console shows the
 * treasury doors parked. The stack's own JWT secret signs it, so it is valid nowhere else. Null until the founder pair
 * is enrolled.
 */
export async function consoleTreasuryToken(ctx, { ttlSeconds }) {
  const a = founderSignIns(readJson(path.join(ctx.paths.stateDir, FOUNDER_VAULT_NAME), null)).find((f) => f.key === 'a');
  if (!a) return null;
  const stepsFile = path.join(ctx.paths.stateDir, FOUNDER_STEPS_NAME);
  const op = { ...a, lastStep: Number(readJson(stepsFile, {}).a ?? 0) };
  try {
    await operatorLogin(ctx, op);
  } finally {
    // Identity may have spent the step even when the login then failed: never hand it to the next tool.
    writePrivate(stepsFile, { ...readJson(stepsFile, {}), a: op.lastStep });
  }
  return mintSessionToken(ctx, op, ['admin:treasury'], ttlSeconds);
}

/**
 * A TOTP code for founder `key` at a step after the last one any local tool used for that founder, recorded in
 * founder-totp-steps.json. Identity refuses a replayed step, and the world signs the founders in again right after the
 * gates do.
 */
export async function founderTotp(ctx, key, secret) {
  const stepsFile = path.join(ctx.paths.stateDir, FOUNDER_STEPS_NAME);
  const op = { totpSecret: secret, lastStep: Number(readJson(stepsFile, {})[key] ?? 0) };
  const code = await freshCode(ctx, op);
  writePrivate(stepsFile, { ...readJson(stepsFile, {}), [key]: op.lastStep });
  return code;
}

/**
 * After the founder console refused founder `key`'s sign-in (which then fails its test): counts as spent the step that sign-in sent (the last one
 * recorded in founder-totp-steps.json) or the latest step identity can hold by now, whichever is later
 * (`stepAfterRefusal`), and records it, so the next code is a step after any identity holds. Returns the steps, to log.
 */
export function founderStepRefused(ctx, key) {
  const stepsFile = path.join(ctx.paths.stateDir, FOUNDER_STEPS_NAME);
  const all = readJson(stepsFile, {});
  const refused = Number(all[key] ?? 0);
  const current = stepOf(ctx);
  const next = stepAfterRefusal(refused, current);
  writePrivate(stepsFile, { ...all, [key]: next });
  return { refused, current, next };
}

async function signInPair(ctx, ops, saveSteps) {
  const sessions = {};
  for (const l of ['a', 'b']) sessions[l] = await signInOne(ctx, ops[l], saveSteps);
  return sessions;
}

/** Sign one operator (or founder) in with their second factor; returns the session with its minted tokens. */
async function signInOne(ctx, op, saveSteps) {
  let loginToken;
  try {
    loginToken = await operatorLogin(ctx, op);
  } finally {
    // Identity may have spent the step even when the login then failed: never hand it to the next tool.
    saveSteps();
  }
  return {
    op,
    /** Second-factor session token (what a signed-in operator holds). */
    token: loginToken,
    /**
     * Same session with the compliance scopes, `admin:compliance` plus `admin:read` and `admin:write`: KYC binding,
     * transfer terms, fraud listings, P2P methods, account appeals and the trade desk's VIP application review. Short-lived.
     */
    async complianceToken() {
      return mintOperatorToken(ctx, op, ['admin:read', 'admin:write', 'admin:compliance']);
    },
    /**
     * Same session with an `admin:*` scope: what identity needs to see an OPERATOR principal. Four-eyes over
     * operator action types (matching.open, kyc.approve, ...) refuses a plain session token (an ordinary user,
     * #4724), so propose, approve and reject use this. Identity still checks the proposer and the approver are
     * two distinct users, so the two operators keep two distinct tokens. Accepted before and after that rule.
     */
    async approvalToken() {
      return mintOperatorToken(ctx, op);
    },
    /** Same session with `admin:treasury`, the scope svc-bank's four-eyes treasury doors check (ops.adjustLoanInterest). */
    async treasuryToken() {
      return mintOperatorToken(ctx, op, ['admin:treasury']);
    },
    /** Same session with the trade operator write scope svc-trade's admin doors check (admin.risk.set). */
    async tradeOpsToken() {
      return mintOperatorToken(ctx, op, ['admin:read', 'admin:write']);
    },
    /** Same session with the CRM scopes svc-ops checks before it asks identity whether the caller is a founder. */
    async crmToken() {
      return mintOperatorToken(ctx, op, ['ops:read', 'ops:write']);
    },
    /** Same session with the campaign operator scope svc-campaigns checks (seasons and drops: one creates, the other publishes). */
    async campaignsOpsToken() {
      return mintOperatorToken(ctx, op, ['campaigns:ops']);
    },
    /** Same session with the support desk staff scope svc-support checks (help-centre settings, article publishing). */
    async supportOpsToken() {
      return mintOperatorToken(ctx, op, ['support:read', 'support:write', 'support:ops']);
    },
    /** Same session with the marketplace operator scope svc-market's vendor vetting checks (vet). */
    async marketOpsToken() {
      return mintOperatorToken(ctx, op, ['market:ops']);
    },
  };
}

/** Operator A proposes, operator B approves, with two different signed-in sessions. Returns { approvalId, operationId }. */
export async function twoPerson(ctx, sessions, proposal) {
  // Two different people, or the approval proves nothing: refuse when the proposer and approver are the same operator
  // or cannot be told apart.
  const who = (s) => s.op?.handle ?? s.op?.email ?? null;
  if (who(sessions.a) === null || who(sessions.b) === null || who(sessions.a) === who(sessions.b))
    throw new Error('two-person approval needs two different operators: the proposer and the approver must differ');
  const proposed = await ctx.edge.mutate('identity', 'actionApproval.propose', proposal, await sessions.a.approvalToken());
  const row = data(proposed);
  if (!row?.approvalId) throw new Error(`actionApproval.propose refused (${proposed.status}): ${refusalText(proposed)}`);
  const approved = await ctx.edge.mutate(
    'identity',
    'actionApproval.approve',
    { approvalId: row.approvalId, expectedPayloadHash: proposal.payloadHash },
    await sessions.b.approvalToken(),
  );
  if (data(approved)?.status !== 'APPROVED')
    throw new Error(`actionApproval.approve refused (${approved.status}): ${refusalText(approved)}`);
  return { approvalId: row.approvalId, operationId: row.operationId };
}

// ── KYC documents (journeys) ────────────────────────────────────────────────

/** A four-eyes proposal for one of identity's KYC document doors (`kyc.doc.store`, `kyc.doc.bind`): the verb is the target. */
function kycDocProposal(verb, fields) {
  return {
    actionType: verb,
    targetService: 'svc-identity',
    targetId: verb,
    expectedVersion: '1',
    payloadHash: identityPayloadHash(verb, fields),
    policyVersion: MARKERS.policyVersion,
  };
}

/**
 * Store one LABELLED TEST document in identity's KYC vault for `userId`, the way an operator does (`kyc.storeDocument`): the
 * two TEST operators approve it at identity. Needs the stack's vault key (IDENTITY_KYC_DOC_KEY). Returns identity's meta.
 */
export async function storeTestKycDocument(ctx, { userId, contentType, bytes }) {
  const pair = await operatorSessions(ctx);
  const ids = await twoPerson(ctx, pair, kycDocProposal('kyc.doc.store', { userId }));
  const res = await ctx.edge.mutate(
    'identity',
    'kyc.storeDocument',
    { userId, contentType, bytesBase64: Buffer.from(bytes).toString('base64'), ...ids },
    await pair.a.complianceToken(),
  );
  const meta = data(res);
  if (!meta?.id) throw new Error(`kyc.storeDocument refused (${res.status}): ${refusalText(res)}`);
  return meta;
}

/** Attach a stored document to its subject's pending KYC record (`kyc.bindDocument`), approved by the two TEST operators. */
export async function bindTestKycDocument(ctx, { recordId, documentId }) {
  const pair = await operatorSessions(ctx);
  const ids = await twoPerson(ctx, pair, kycDocProposal('kyc.doc.bind', { recordId, documentId }));
  const res = await ctx.edge.mutate('identity', 'kyc.bindDocument', { recordId, documentId, ...ids }, await pair.a.complianceToken());
  if (data(res)?.providerRef !== documentId) throw new Error(`kyc.bindDocument refused (${res.status}): ${refusalText(res)}`);
  return data(res);
}

// ── 1. Lifecycle (the owner stand-in) ───────────────────────────────────────

async function signedTrade(ctx, method, route, bodyObj) {
  if (method !== 'GET') assertActiveLocalStack({ stateDir: ctx.paths.stateDir });
  const raw = bodyObj === undefined ? '' : JSON.stringify(bodyObj);
  const headers = { ...ctx.contracts.serviceAuthHeadersForBody('local-test-stack', ctx.secrets.internal, raw) };
  if (raw) headers['content-type'] = 'application/json';
  const res = await fetch(`${ctx.url('trade')}${route}`, {
    redirect: 'error',
    method,
    headers,
    body: raw || undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json, text };
}

export async function listMarkets(ctx) {
  const res = await ctx.edge.call('GET', '/api/v1/markets?limit=500');
  if (!Array.isArray(res.json)) throw new Error(`could not list markets (${res.status})`);
  return res.json;
}

export async function publishLifecycles(ctx) {
  const markets = lifecycleMarkets(await listMarkets(ctx));
  const out = [];
  for (const m of markets) {
    const latest = await signedTrade(ctx, 'GET', `/internal/market-lifecycle/${encodeURIComponent(m.id)}`);
    const head = latest.status === 200 ? latest.json : null;
    if (head && lifecycleIsFresh(head.publication)) {
      out.push({ symbol: m.symbol, marketId: m.id, status: 'already published', evidenceId: head.evidenceId });
      continue;
    }
    const body = buildLifecyclePublication({ marketId: m.id, causalPredecessorId: head?.evidenceId ?? null });
    const res = await signedTrade(ctx, 'POST', '/internal/market-lifecycle', body);
    if (res.status !== 200) throw new Error(`lifecycle publish for ${m.symbol} refused (${res.status}): ${res.text.slice(0, 300)}`);
    out.push({ symbol: m.symbol, marketId: m.id, status: 'published', evidenceId: res.json.evidenceId });
    ctx.log(`lifecycle ${m.symbol}: published as ${P}owner-stand-in (${MARKERS.lifecycleLabel}); evidence ${res.json.evidenceId}`);
  }
  return out;
}

/** Same hash services/svc-bank/src/action-approval-consume.ts computes for a bank ops action (fields sorted by key). */
export function bankPayloadHash(actionType, fields) {
  const sorted = Object.fromEntries(
    Object.keys(fields)
      .sort()
      .map((k) => [k, fields[k]]),
  );
  return `sha256:${crypto
    .createHash('sha256')
    .update(JSON.stringify({ actionType, fields: sorted }))
    .digest('hex')}`;
}

/**
 * LOCAL TEST personal transfer limits, per asset: not owner values. Without a published row svc-bank refuses every
 * personal send with bank.personal_transfer_terms_unset, so the stack publishes these through compliance's own door.
 */
export const TEST_TRANSFER_TERMS = [
  { assetId: 'USDT', perTransferLimit: '1000', dailyLimit: '5000', fee: '0' },
  { assetId: 'USDC', perTransferLimit: '1000', dailyLimit: '5000', fee: '0' },
];
export const PUBLISH_TERMS_ACTION = 'bank.ops.publishTransferTerms';

export function termsProposal(terms) {
  return {
    actionType: PUBLISH_TERMS_ACTION,
    targetService: 'svc-bank',
    targetId: PUBLISH_TERMS_ACTION,
    expectedVersion: '1',
    payloadHash: bankPayloadHash(PUBLISH_TERMS_ACTION, terms),
    policyVersion: MARKERS.policyVersion,
  };
}

// ── 2. Open the books in matching (two-person approval) ─────────────────────

export async function openBooks(ctx) {
  const matchingBase = ctx.url('matching');
  const listed = await fetch(`${matchingBase}/markets`, { redirect: 'error', signal: AbortSignal.timeout(15_000) }).then((r) => r.json());
  const have = new Set((listed.markets ?? []).map((m) => (typeof m === 'string' ? m : (m.marketId ?? m.id))));
  const markets = openableMarkets(await listMarkets(ctx)).filter((m) => !have.has(m.id));
  const out = [];
  if (markets.length === 0) return out;
  const sessions = await approverSessions(ctx);
  for (const m of markets) {
    const ids = await twoPerson(ctx, sessions, openProposal(m.id));
    const raw = JSON.stringify({ operatorId: sessions.a.op.userId, approvalId: ids.approvalId, operationId: ids.operationId });
    assertActiveLocalStack({ stateDir: ctx.paths.stateDir });
    const res = await fetch(`${matchingBase}/markets/${encodeURIComponent(m.id)}/open`, {
      redirect: 'error',
      method: 'POST',
      headers: { 'content-type': 'application/json', ...ctx.contracts.serviceAuthHeadersForBody('svc-trade', ctx.secrets.internal, raw) },
      body: raw,
      signal: AbortSignal.timeout(30_000),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status !== 200 || body.accepted !== true)
      throw new Error(
        `matching open for ${m.symbol} refused (${res.status}): ${JSON.stringify(body).slice(0, 300)}` +
          (body.code === 'action_approval.not_operator'
            ? '\n  matching reads its operator seats when it starts; after the founders enrol, run: pnpm local:stack restart matching'
            : ''),
      );
    out.push({
      symbol: m.symbol,
      marketId: m.id,
      approvalId: ids.approvalId,
      operatorId: body.operatorId,
      confirmOperatorId: body.confirmOperatorId,
    });
    ctx.log(
      `matching open ${m.symbol}: accepted (operator ${body.operatorId}, confirmed by ${body.confirmOperatorId}; ${MARKERS.label}); approval ${ids.approvalId}`,
    );
  }
  return out;
}

// ── 2b. Personal transfer limits (two-person approval) ──────────────────────

/** One founder proposes, the other approves (identity keeps bank ops founder-only), the first publishes through svc-bank ops.publishTransferTerms. */
export async function publishTransferTerms(ctx) {
  const sessions = await approverSessions(ctx);
  const out = [];
  for (const terms of TEST_TRANSFER_TERMS) {
    const ids = await twoPerson(ctx, sessions, termsProposal(terms));
    assertActiveLocalStack({ stateDir: ctx.paths.stateDir });
    const res = await ctx.edge.mutate('bank', 'ops.publishTransferTerms', { ...terms, ...ids }, await sessions.a.complianceToken());
    const row = data(res);
    if (!row?.publishedAt)
      throw new Error(`bank ops.publishTransferTerms for ${terms.assetId} refused (${res.status}): ${refusalText(res)}`);
    out.push({ ...terms, approvedBy: row.approvedBy, approvalId: ids.approvalId });
    ctx.log(
      `terms ${terms.assetId}: ${terms.perTransferLimit} per payment, ${terms.dailyLimit} a day, fee ${terms.fee} (${MARKERS.label}); approval ${ids.approvalId}`,
    );
  }
  return out;
}

/**
 * Halt (or resume) one book, through the door an operator uses: operator A proposes, operator B approves, and the
 * call is signed as svc-trade (the only caller matching accepts on this route). Resting orders stay; matching refuses
 * new submits on a halted book with `market_halted`, and cancels still work.
 */
export async function setBookHalt(ctx, symbol, halted) {
  const market = (await listMarkets(ctx)).find((m) => m.symbol === symbol);
  if (!market) throw new Error(`no market ${symbol}`);
  const action = halted ? 'halt' : 'resume';
  const sessions = await approverSessions(ctx);
  const ids = await twoPerson(ctx, sessions, bookProposal(action, market.id));
  const raw = JSON.stringify({ operatorId: sessions.a.op.userId, approvalId: ids.approvalId, operationId: ids.operationId });
  assertActiveLocalStack({ stateDir: ctx.paths.stateDir });
  const res = await fetch(`${ctx.url('matching')}/markets/${encodeURIComponent(market.id)}/${action}`, {
    redirect: 'error',
    method: 'POST',
    headers: { 'content-type': 'application/json', ...ctx.contracts.serviceAuthHeadersForBody('svc-trade', ctx.secrets.internal, raw) },
    body: raw,
    signal: AbortSignal.timeout(30_000),
  });
  const body = await res.json().catch(() => ({}));
  if (res.status !== 200 || body.accepted !== true || body.halted !== halted)
    throw new Error(`matching ${action} for ${symbol} refused (${res.status}): ${JSON.stringify(body).slice(0, 300)}`);
  ctx.log(`matching ${action} ${symbol}: accepted (operator ${body.operatorId}, confirmed by ${body.confirmOperatorId}; ${MARKERS.label})`);
  return { symbol, marketId: market.id, halted: body.halted, approvalId: ids.approvalId };
}

/** svc-trade's durable consumer of matching's cancels (services/svc-trade/src/events.ts) and the stack's stream for them. */
export const TRADE_CANCELS = Object.freeze({ stream: 'LOCAL_TEST_MATCHING', durable: 'trade-cancels' });

/** True when these bus bytes are matching's `orderCancelled` envelope for `orderId`; anything unreadable is not. */
export function isCancelOf(bytes, orderId) {
  try {
    const env = JSON.parse(new TextDecoder().decode(bytes));
    return env?.subject === 'intafaced.matching.order.cancelled' && env?.payload?.orderId === orderId;
  } catch {
    return false;
  }
}

function stackTool(...args) {
  const r = spawnSync(process.execPath, [path.join(path.dirname(SCRIPT), 'local-test-stack.mjs'), ...args], {
    encoding: 'utf8',
    env: process.env,
  });
  if (r.status !== 0) throw new Error(`local-test-stack ${args.join(' ')} failed: ${(r.stderr || r.stdout).trim().slice(-300)}`);
}

/** Waits until no pull from a stopped trade is still open on its cancel consumer, so the next cancel waits for us. */
export async function quietCancels(nc) {
  const jsm = await nc.jetstreamManager();
  // A pull trade left open as it stopped could still take the cancel; wait for the server to drop it (a message it
  // did take comes back after ack_wait, which the read below outlasts).
  for (let i = 0; i < 50 && (await jsm.consumers.info(TRADE_CANCELS.stream, TRADE_CANCELS.durable)).num_waiting > 0; i++)
    await new Promise((r) => setTimeout(r, 200));
}

/**
 * Takes `orderId`'s cancel off svc-trade's durable cancel consumer and terminates it, so it is never delivered; every
 * other message read on the way is handed back (nak) once, for trade to receive as usual. Throws when that cancel never
 * arrives within `waitMs`, for then nothing was made an orphan.
 */
export async function loseCancel(nc, orderId, { waitMs = 45_000 } = {}) {
  const consumer = await nc.jetstream().consumers.get(TRADE_CANCELS.stream, TRADE_CANCELS.durable);
  const others = new Map();
  let lost = null;
  const until = Date.now() + waitMs;
  while (!lost && Date.now() < until) {
    for await (const msg of await consumer.fetch({ max_messages: 100, expires: 2_000 })) {
      if (!lost && isCancelOf(msg.data, orderId)) lost = msg;
      else others.set(msg.seq, msg);
    }
  }
  // Every other message goes back to trade once, untouched; only the orphan's cancel is lost.
  for (const msg of others.values()) msg.nak();
  if (!lost)
    throw new Error(`the cancel of ${orderId} never reached trade's consumer ${TRADE_CANCELS.durable}; nothing was made an orphan`);
  lost.term();
}

/**
 * LOCAL TEST fault for J-cex-spot-18 #3: one resting order leaves the book and svc-trade never hears of it, so its row
 * stays open with its hold, the orphan an operator reconcile sweep exists to find. That is how a real orphan happens:
 * the cancel event is lost. Delivery to svc-trade is at-least-once (a durable JetStream consumer, explicit ack,
 * deliver-all; packages/events/src/jetstream-bus.ts), so stopping trade alone loses nothing: it would hear the cancel on
 * its next start. Only a message the consumer gives up on is lost (max_deliver spent, or terminated). So, with trade
 * stopped, this cancels the order in matching (its own door, signed as svc-trade, the only caller it accepts), takes
 * that one cancel off trade's durable consumer and terminates it, hands every other message it saw back for
 * redelivery, and starts trade again. No service code changes. Refuses on any stack that is not the active local one.
 */
export async function dropEngineOrder(ctx, symbol, orderId) {
  const market = (await listMarkets(ctx)).find((m) => m.symbol === symbol);
  if (!market) throw new Error(`no market ${symbol}`);
  const { createRequire } = await import('node:module');
  const { connect } = createRequire(path.join(REPO, 'packages', 'events', 'package.json'))('nats');
  const nc = await connect({ servers: `nats://${HOST}:${ctx.marker.ports.nats}`, name: 'local-test-gates engine-drop' });
  try {
    stackTool('stop', 'trade');
    // Trade is down; everything else must still be this stack's own.
    assertActiveLocalStack({ stateDir: ctx.paths.stateDir, services: ['edge', 'identity', 'matching', 'ledger', 'customer'] });
    await quietCancels(nc);
    const route = `/markets/${encodeURIComponent(market.id)}/orders/${encodeURIComponent(orderId)}`;
    const res = await fetch(`${ctx.url('matching')}${route}`, {
      redirect: 'error',
      method: 'DELETE',
      headers: ctx.contracts.serviceAuthHeadersForBody('svc-trade', ctx.secrets.internal, ''),
      signal: AbortSignal.timeout(30_000),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status !== 200 || body.cancelled !== true)
      throw new Error(`matching dropped no order ${orderId} on ${symbol} (${res.status}): ${JSON.stringify(body).slice(0, 300)}`);
    await loseCancel(nc, orderId);
  } finally {
    await nc.flush().catch(() => undefined);
    await nc.close().catch(() => undefined);
    stackTool('restart', 'trade');
  }
  ctx.log(
    `matching ${symbol}: order ${orderId} dropped from the book and its cancel lost (${MARKERS.label} fault; trade still holds its funds)`,
  );
  return { symbol, marketId: market.id, orderId };
}

/** svc-trade's operator audit rows (admin.audit.feed) of one kind on one account, oldest first, every page, as founder A alone. */
export async function tradeAudit(ctx, { kind, account }) {
  const a = await founderSession(ctx, 'a');
  const rows = [];
  let cursor = null;
  for (let page = 0; page < 50; page++) {
    const got = data(
      await ctx.edge.query('trade', 'admin.audit.feed', { kind, accountId: account, cursor, limit: 200 }, await a.tradeOpsToken()),
    );
    if (!Array.isArray(got?.rows)) throw new Error(`trade admin.audit.feed gave no rows: ${JSON.stringify(got).slice(0, 300)}`);
    rows.push(...got.rows);
    if (!got.nextCursor) return rows;
    cursor = got.nextCursor;
  }
  throw new Error('trade admin.audit.feed: more than 50 pages; narrow the kind or the account');
}

/** The one line `trade-audit` prints its rows on; every other line it prints is the stack's own log. */
export const TRADE_AUDIT_LINE = 'TRADE_AUDIT_JSON ';

/**
 * The protocol adapters' own status, read straight from each adapter (not through the edge or the console), signed as
 * svc-edge with this stack's read keys: svc-fix's FIX sessions and CompID map, and svc-ws's SBE consumers
 * (J-cex-spot-20 #3). A read only.
 */
export async function adapterStatus(ctx) {
  const read = async (service, url, secret) => {
    const res = await fetch(url, {
      redirect: 'error',
      headers: ctx.contracts.serviceAuthHeadersForBody('svc-edge', secret, ''),
      signal: AbortSignal.timeout(15_000),
    });
    const body = await res.json().catch(() => null);
    if (res.status !== 200 || !body) throw new Error(`${service} status answered ${res.status}: ${JSON.stringify(body).slice(0, 300)}`);
    return body;
  };
  const [fix, sbe] = await Promise.all([
    read('svc-fix', `${ctx.url('fix')}/internal/status`, ctx.secrets.fixStatusRead),
    read('svc-ws', `${ctx.url('ws')}/internal/sbe/consumers`, ctx.secrets.wsStatusRead),
  ]);
  return { fix, sbe };
}

/** The one line `adapter-status` prints the adapters' status on. */
export const ADAPTER_STATUS_LINE = 'ADAPTER_STATUS_JSON ';

// ── The platform posting freeze (svc-ledger, two founders) ─────────────────

/** The reason a LOCAL TEST freeze carries (svc-ledger wants 12 to 500 characters, trimmed). Also how `off` knows it is ours. */
export const POSTING_FREEZE_REASON = `${MARKERS.label}: platform posting freeze for a journey step`;

/**
 * The four-eyes proposal for the platform posting freeze or its thaw, as the founders' freeze desk proposes it
 * (apps/admin/src/lib/desk/approval-hash.ts): bound to the ledger's own version of the freeze row, so a freeze that
 * moved since the proposal refuses at consume instead of acting on stale intent. svc-ledger hashes
 * `{ actionType, ...fields }` exactly as matching does (`ledgerActionPayloadHash`), so the matching helper is reused.
 */
export function postingFreezeProposal(frozen, version) {
  if (typeof version !== 'string' || version.length === 0) throw new Error('the ledger did not report the freeze version');
  const actionType = frozen ? 'ledger.freeze' : 'ledger.unfreeze';
  return {
    actionType,
    targetService: 'svc-ledger',
    targetId: frozen ? 'posting_freeze' : 'posting_unfreeze',
    expectedVersion: version,
    payloadHash: matchingPayloadHash(actionType, frozen ? { reason: POSTING_FREEZE_REASON.trim() } : {}),
    policyVersion: MARKERS.policyVersion,
  };
}

/**
 * What `posting-freeze on|off` does with the freeze record it read, before anyone else signs in:
 *   - `skip` when the ledger is already where it was asked to be, by this tool;
 *   - `refuse` for a freeze this tool did not set, either way: `off` must not lift it and `on` must not report it as
 *     its own (a reconciliation self-freeze on the stack is a finding), and for a record with no state or no version;
 *   - otherwise `run`.
 */
export function postingFreezePlan(state, frozen) {
  if (!state || typeof state.frozen !== 'boolean') return { action: 'refuse', why: 'the ledger did not report its freeze state' };
  if (state.frozen && state.reason !== POSTING_FREEZE_REASON)
    return {
      action: 'refuse',
      why: `the ledger is frozen for another reason (${JSON.stringify(state.reason)}, by ${state.actor ?? 'unknown'}); use the freeze desk`,
    };
  if (state.frozen === frozen) return { action: 'skip' };
  if (typeof state.version !== 'string' || state.version.length === 0)
    return { action: 'refuse', why: 'the ledger did not report the freeze version an approval is bound to' };
  return { action: 'run' };
}

/**
 * Turn the platform posting freeze on or off on the local stack, through the door the founders use: Edge's
 * `/admin/ledger/freeze` and `/admin/ledger/unfreeze` (admin:treasury, second factor, live session), with an identity
 * approval founder A proposes and founder B approves. Both verbs are founder-level in svc-identity
 * (`FOUNDER_LEVEL_ACTION_TYPES`) and svc-ledger refuses a consume without the founder attestation, so the test
 * operators cannot stand in: with no enrolled founder pair this refuses before any call (`pnpm local:stack` enrols
 * it). Founder A reads the record first; founder B signs in only when there is something to approve. svc-ledger
 * consumes the approval once and writes who moved the switch. Reads keep answering.
 */
export async function setPostingFreeze(ctx, frozen, plan = (state) => postingFreezePlan(state, frozen), verb = frozen ? 'on' : 'off') {
  const pair = founderSignIns(readJson(path.join(ctx.paths.stateDir, FOUNDER_VAULT_NAME), null));
  if (pair.length === 0)
    throw new Error('posting-freeze needs the LOCAL TEST founder pair: enrol the founder pair first (pnpm local:stack enrols it)');
  const { ops, saveSteps } = founderOps(ctx, pair);

  const a = await signInOne(ctx, ops.a, saveSteps);
  const read = async () => {
    const res = await ctx.edge.call('GET', '/admin/ledger/freeze', undefined, await a.treasuryToken());
    if (res.status !== 200 || typeof res.json?.frozen !== 'boolean')
      throw new Error(`ledger freeze read refused (${res.status}): ${String(res.text ?? '').slice(0, 300)}`);
    return res.json;
  };
  const before = await read();
  const step = plan(before);
  if (step.action === 'refuse') throw new Error(`posting-freeze ${verb} refused: ${step.why}`);
  if (step.action === 'skip') return { frozen, changed: false, actor: before.actor };

  const b = await signInOne(ctx, ops.b, saveSteps);
  const ids = await twoPerson(ctx, { a, b }, postingFreezeProposal(frozen, before.version));
  const body = frozen
    ? { reason: POSTING_FREEZE_REASON, approvalId: ids.approvalId, operationId: ids.operationId }
    : { approvalId: ids.approvalId, operationId: ids.operationId };
  const res = await ctx.edge.call('POST', `/admin/ledger/${frozen ? 'freeze' : 'unfreeze'}`, body, await a.treasuryToken());
  if (res.status !== 200 || res.json?.frozen !== frozen)
    throw new Error(`ledger ${frozen ? 'freeze' : 'unfreeze'} refused (${res.status}): ${String(res.text ?? '').slice(0, 300)}`);
  // Read back: only the ledger's own record says the switch moved.
  const after = await read();
  if (after.frozen !== frozen)
    throw new Error(`the ledger still reports frozen=${after.frozen} after the ${frozen ? 'freeze' : 'unfreeze'}`);
  ctx.log(
    `ledger posting ${frozen ? 'FROZEN' : 'unfrozen'} (founder ${res.json.actor ?? a.op.userId}, confirmed by ${res.json.confirmOperatorId}; ${MARKERS.label})`,
  );
  return { frozen, changed: true, actor: after.actor, approvalId: ids.approvalId };
}

// ── 2c. Supported assets and networks (two-person approval) ─────────────────

/**
 * Decimal places the local stack publishes for one asset. Read from the labelled TEST profile.
 * Blank is not a place count: publishing refuses rather than inventing one.
 */
function labelledTestPrecision(assetId) {
  const dir = path.join(REPO, 'tooling', 'profiles', 'test-owner-values');
  const key = `LEDGER_ASSET_PRECISION_${assetId}`;
  let text = '';
  if (fs.existsSync(dir)) {
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.json')) continue;
      const profile = readJson(path.join(dir, name), null);
      const raw = profile?.values?.[key]?.value;
      if (typeof raw === 'string' && raw.trim() !== '') {
        text = raw.trim();
        break;
      }
    }
  }
  if (text === '') {
    throw new Error(`TEST precision for ${assetId} is blank in tooling/profiles/test-owner-values/`);
  }
  if (!/^(0|[1-9]\d*)$/.test(text)) {
    throw new Error(`TEST precision for ${assetId} is not an integer in tooling/profiles/test-owner-values/`);
  }
  const places = Number(text);
  if (places > 18) throw new Error(`TEST precision for ${assetId} is above 18`);
  return places;
}

/**
 * LOCAL TEST registry rows: not owner values. The ledger's asset registry starts blank (W-balances-05), and with no
 * published row the address book offers no asset and refuses every save. Both networks are EVM chains, the only
 * address form the address book checks today. USDT's places are the labelled TEST value, not a count chosen here.
 */
/** A TEST contract address and link for USDC on TEST Ethereum: no real contract, and a reserved example domain. */
export const TEST_USDC_CONTRACT = '0x7e57000000000000000000000000000000000001';
export const TEST_USDC_LINK = Object.freeze({ label: 'TEST explorer', url: 'https://example.com/test-explorer/usdc' });
export const TEST_ASSET_ROWS = ['USDT', 'USDC'].map((id) => ({
  id,
  kind: 'crypto',
  // USDT places are the labelled TEST value. USDC keeps the row this file already published.
  precision: id === 'USDT' ? labelledTestPrecision('USDT') : 6,
  networks: [
    // USDC on TEST Ethereum carries a TEST contract and a TEST link (J-portfolio-10 #3: "contract and links where known");
    // every other network knows neither, so the coin page shows none for it.
    id === 'USDC'
      ? { networkId: 'ethereum', label: 'TEST Ethereum', contract: TEST_USDC_CONTRACT, links: [TEST_USDC_LINK] }
      : { networkId: 'ethereum', label: 'TEST Ethereum' },
    { networkId: 'base', label: 'TEST Base' },
  ],
  defaultNetworkId: 'ethereum',
  allowedActions: ['deposit', 'withdraw', 'trade', 'transfer'],
  state: 'active',
}));
/**
 * A LOCAL TEST asset published retired (J-wallet-01 #5): a retired asset stays in the customer's supported-asset list with
 * its history, and nothing new is allowed on it. Its id names it TEST; it is no real coin, so its places are part of this
 * TEST row, not an owner value. Journeys credit it TEST funds so the history has a line.
 */
export const TEST_RETIRED_ASSET_ROW = {
  id: 'TESTRETIRED',
  kind: 'crypto',
  precision: 6,
  networks: [{ networkId: 'ethereum', label: 'TEST Ethereum' }],
  defaultNetworkId: 'ethereum',
  allowedActions: [],
  state: 'retired',
};
const PUBLISHED_TEST_ASSET_ROWS = [...TEST_ASSET_ROWS, TEST_RETIRED_ASSET_ROW];
export const ASSET_EDIT_ACTION = 'ledger.asset_edit';

/** True when the published row already says what the TEST row says (revision and clock aside). */
export function assetRowMatches(row, want) {
  if (!row) return false;
  const pick = (r) =>
    JSON.stringify([
      r.kind,
      r.precision,
      Array.isArray(r.networks)
        ? r.networks.map((n) => [n.networkId, n.label, n.contract ?? null, (n.links ?? []).map((l) => [l.label, l.url])])
        : null,
      r.defaultNetworkId,
      [...(r.allowedActions ?? [])].sort(),
      r.state,
    ]);
  return pick(row) === pick(want);
}

export function assetEditProposal(edit, revision, payloadHash) {
  return {
    actionType: ASSET_EDIT_ACTION,
    targetService: 'svc-ledger',
    targetId: edit.id,
    expectedVersion: String(revision),
    payloadHash,
    policyVersion: MARKERS.policyVersion,
  };
}

async function treasuryCall(ctx, op, method, route, body) {
  if (method !== 'GET') assertActiveLocalStack({ stateDir: ctx.paths.stateDir });
  const token = await mintOperatorToken(ctx, op, ['admin:treasury']);
  const res = await fetch(`${ctx.url('ledger')}${route}`, {
    redirect: 'error',
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json, text };
}

/**
 * The ledger's own record of one business key, read by TEST founder a through svc-ledger's lookup door
 * (GET /operator/trace). A read: nothing posts. `{ found: false }` when the key booked nothing.
 */
export async function ledgerTrace(ctx, businessKey) {
  const sessions = await approverSessions(ctx);
  const res = await treasuryCall(ctx, sessions.a.op, 'GET', `/operator/trace?businessKey=${encodeURIComponent(businessKey)}`);
  if (res.status !== 200) throw new Error(`ledger GET /operator/trace refused (${res.status}): ${res.text.slice(0, 300)}`);
  return res.json;
}

/**
 * Publish each TEST row through the founders' door: one founder proposes `ledger.asset_edit` for the row's current
 * revision, the other approves, and the first applies it at svc-ledger POST /operator/assets/apply-edit
 * (admin:treasury, second factor). A row that already says the same is left alone.
 */
export async function publishAssetRegistry(ctx) {
  const sessions = await approverSessions(ctx);
  const listed = await treasuryCall(ctx, sessions.a.op, 'GET', '/operator/assets');
  if (listed.status !== 200 || !Array.isArray(listed.json?.assets))
    throw new Error(`ledger GET /operator/assets refused (${listed.status}): ${listed.text.slice(0, 300)}`);
  const out = [];
  for (const want of PUBLISHED_TEST_ASSET_ROWS) {
    const row = listed.json.assets.find((a) => a.id === want.id) ?? null;
    if (assetRowMatches(row, want)) {
      out.push({ assetId: want.id, status: 'already published', revision: row.revision });
      continue;
    }
    const edit = { ...want, reason: `${MARKERS.label}: TEST asset and networks` };
    const revision = row?.revision ?? 0;
    const ids = await twoPerson(ctx, sessions, assetEditProposal(edit, revision, ctx.contracts.assetEditPayloadHash(edit)));
    const res = await treasuryCall(ctx, sessions.a.op, 'POST', '/operator/assets/apply-edit', { ...ids, edit });
    if (res.status !== 200) throw new Error(`ledger apply-edit for ${want.id} refused (${res.status}): ${res.text.slice(0, 300)}`);
    out.push({ assetId: want.id, status: 'published', revision: res.json?.revision ?? revision + 1, approvalId: ids.approvalId });
    ctx.log(
      `asset ${want.id}: ${want.networks.map((n) => n.networkId).join(', ')} published (${MARKERS.label}); approval ${ids.approvalId}`,
    );
  }
  return out;
}

// ── 2c+. Crypto deposits: TEST networks and deposit terms (two-person approval) ──

/**
 * LOCAL TEST deposit terms, not owner values. svc-pay publishes a deposit pair only when its network is in the payment
 * network registry (switched on, a confirmation count and a fee source set, the asset listed) AND the pair has an owner
 * setting switched on (`pay.custody_deposit_settings`). Both start empty, so the Deposit room offers nothing and every
 * address request refuses. The networks are the two TEST EVM chains the address book already offers.
 */
export const TEST_DEPOSIT_NETWORKS = [
  { networkId: 'ethereum', displayName: 'TEST Ethereum' },
  { networkId: 'base', displayName: 'TEST Base' },
].map((n) => ({
  ...n,
  assetCodes: ['USDC', 'USDT'],
  // TEST counts: as many confirmations as svc-pay's PAY_MIN_CONFIRMATIONS on the stack, and a TEST network fee estimate.
  confirmationsRequired: 6,
  enabled: true,
  feeEstimateSource: 'fixed',
  feeEstimateAmount: '1.5',
}));
/** The one TEST pair kept switched off, so the Deposit room's switched-off notice can be seen; every other pair is on. */
export const TEST_HALTED_DEPOSIT = { assetId: 'USDC', networkId: 'base' };
/**
 * The one TEST pair with an unsupported-case list (W-deposit-03), so J-wallet-02 #2 can see the list and its checkbox before
 * any address; every other pair publishes none and shows only the standard wrong-network line. Not owner values.
 */
export const TEST_UNSUPPORTED_DEPOSIT = Object.freeze({
  assetId: 'USDC',
  networkId: 'ethereum',
  cases: Object.freeze([
    'TEST: a send made by a smart contract is not credited automatically.',
    'TEST: USDC bridged from another network is not credited.',
  ]),
});
export const TEST_DEPOSIT_TERMS = TEST_DEPOSIT_NETWORKS.flatMap((n) =>
  n.assetCodes.map((assetId) => {
    const off = assetId === TEST_HALTED_DEPOSIT.assetId && n.networkId === TEST_HALTED_DEPOSIT.networkId;
    return {
      assetId,
      networkId: n.networkId,
      label: n.displayName,
      minimumDeposit: '10',
      estimatedArrivalMinutes: 15,
      unsupportedCases:
        assetId === TEST_UNSUPPORTED_DEPOSIT.assetId && n.networkId === TEST_UNSUPPORTED_DEPOSIT.networkId
          ? [...TEST_UNSUPPORTED_DEPOSIT.cases]
          : [],
      enabled: !off,
      haltNote: off ? 'TEST: switched off on this test stack so the notice can be seen.' : null,
    };
  }),
);

/**
 * LOCAL TEST inbound travel rule for every TEST deposit coin (W-deposit-07), not an owner value: a deposit of 1000 or more is
 * held for the depositor's declaration of the sender's name and address. Every other journey deposits far less, so it credits
 * as before. svc-pay credits nothing for a coin with no rule, so the stack must publish one.
 */
export const TEST_DEPOSIT_TRAVEL_RULE = Object.freeze({ threshold: '1000', fields: ['originator_name', 'originator_address'] });
/**
 * LOCAL TEST travel-rule wait limits (svc-pay `founderAdmin.travelRule.waitLimits`), not owner values: a wait on the sending
 * platform runs out after 60 seconds, so J-wallet-03 #3 can see it run out and the deposit stay held.
 */
export const TEST_TRAVEL_RULE_WAITS = Object.freeze({ pendingSeconds: 60, repairSeconds: 600 });

/** The svc-pay approval a founder change needs: the target is the action type itself, at version 1 (consumePayApproval). */
export function payProposal(actionType, payloadHash) {
  return {
    actionType,
    targetService: 'svc-pay',
    targetId: actionType,
    expectedVersion: '1',
    payloadHash,
    policyVersion: MARKERS.policyVersion,
  };
}

/**
 * One svc-pay founder change: preview it, and when the preview says a second founder must approve, founder A proposes the
 * exact payload hash the preview names and founder B approves it; then founder A saves. Returns the saved row.
 */
async function payFounderSave(ctx, sessions, { preview, previewInput, save, input, what }) {
  const token = sessions.a.token;
  const looked = await ctx.edge.query('pay', preview, previewInput, token);
  const plan = data(looked);
  if (!plan?.payloadHash) throw new Error(`pay ${preview} for ${what} refused (${looked.status}): ${refusalText(looked)}`);
  const ids = plan.needsDualControl ? await twoPerson(ctx, sessions, payProposal(plan.actionType, plan.payloadHash)) : {};
  assertActiveLocalStack({ stateDir: ctx.paths.stateDir });
  const saved = await ctx.edge.mutate('pay', save, { ...input, ...ids }, token);
  const row = data(saved);
  if (!row) throw new Error(`pay ${save} for ${what} refused (${saved.status}): ${refusalText(saved)}`);
  return { row, approvalId: ids.approvalId ?? null };
}

/**
 * True when the registry row already carries the TEST network (version and clock aside). Assets listed beyond the TEST ones are
 * someone else's and do not count as a difference.
 */
export function networkRowMatches(row, want) {
  if (!row) return false;
  const pick = (r) => JSON.stringify([r.displayName, r.confirmationsRequired, r.enabled, r.feeEstimateSource, r.feeEstimateAmount]);
  return pick(row) === pick(want) && want.assetCodes.every((code) => row.assetCodes.includes(code));
}

/**
 * Publish the TEST deposit networks and deposit terms through the founders' doors in svc-pay
 * (`founderAdmin.registries.networks.save`, `founderAdmin.depositSettings.save`). A deposit pair is created switched off and
 * switched on as its own dual-controlled change, as the service requires. A row that already says the same is left alone.
 */
export async function publishDepositTerms(ctx) {
  const sessions = await approverSessions(ctx);
  const token = sessions.a.token;
  const out = [];
  const networks = await ctx.edge.query('pay', 'founderAdmin.registries.networks.list', {}, token);
  if (!Array.isArray(data(networks))) throw new Error(`pay networks.list refused (${networks.status}): ${refusalText(networks)}`);
  for (const want of TEST_DEPOSIT_NETWORKS) {
    const what = `network ${want.networkId}`;
    let row = data(networks).find((n) => n.networkId === want.networkId) ?? null;
    if (networkRowMatches(row, want)) {
      out.push({ what, status: 'already published' });
      continue;
    }
    const reason = `${MARKERS.label}: TEST deposit network`;
    const save = (change) =>
      payFounderSave(ctx, sessions, {
        preview: 'founderAdmin.registries.preview',
        previewInput: { registry: 'network', change },
        save: 'founderAdmin.registries.networks.save',
        input: change,
        what,
      });
    // A new entry must be created switched off; switching it on is its own dual-controlled edit.
    if (!row) row = (await save({ ...want, enabled: false, expectedVersion: null, reason })).row;
    // Keep any asset already listed on the network beside the TEST ones.
    const assetCodes = [...new Set([...row.assetCodes, ...want.assetCodes])].sort();
    const r = await save({ ...want, assetCodes, expectedVersion: row.version, reason });
    out.push({ what, status: 'published', approvalId: r.approvalId });
    ctx.log(`deposit network ${want.networkId}: ${want.assetCodes.join(', ')} published (${MARKERS.label})`);
  }
  const listed = await ctx.edge.query('pay', 'founderAdmin.depositSettings.list', {}, token);
  if (!Array.isArray(data(listed))) throw new Error(`pay depositSettings.list refused (${listed.status}): ${refusalText(listed)}`);
  for (const want of TEST_DEPOSIT_TERMS) {
    const what = `deposit ${want.assetId} on ${want.networkId}`;
    let row = data(listed).find((r) => r.assetId === want.assetId && r.networkId === want.networkId) ?? null;
    const same = (r) =>
      r &&
      r.label === want.label &&
      r.minimumDeposit === want.minimumDeposit &&
      r.estimatedArrivalMinutes === want.estimatedArrivalMinutes &&
      r.enabled === want.enabled &&
      r.haltNote === want.haltNote &&
      JSON.stringify(r.unsupportedCases ?? []) === JSON.stringify(want.unsupportedCases);
    if (same(row)) {
      out.push({ what, status: 'already published' });
      continue;
    }
    const reason = `${MARKERS.label}: TEST deposit terms`;
    const save = (change) =>
      payFounderSave(ctx, sessions, {
        preview: 'founderAdmin.depositSettings.preview',
        previewInput: change,
        save: 'founderAdmin.depositSettings.save',
        input: change,
        what,
      });
    // A new pair must be created switched off; switching it on (with the TEST terms) is its own dual-controlled change.
    if (!row) row = (await save({ ...want, enabled: false, haltNote: null, expectedVersion: null, reason })).row;
    const r = same(row) ? { approvalId: null } : await save({ ...want, expectedVersion: row.version, reason });
    out.push({ what, status: 'published', approvalId: r.approvalId });
    ctx.log(
      `${what}: minimum ${want.minimumDeposit}, about ${want.estimatedArrivalMinutes} min, ${want.enabled ? 'switched on' : 'kept switched off'} (${MARKERS.label})`,
    );
  }
  // The inbound travel rule per coin and the travel-rule wait limits: one founder each, kept on svc-pay's history.
  const rules = await ctx.edge.query('pay', 'founderAdmin.depositTravelRule.rules.list', {}, token);
  if (!Array.isArray(data(rules))) throw new Error(`pay depositTravelRule.rules.list refused (${rules.status}): ${refusalText(rules)}`);
  for (const assetId of [...new Set(TEST_DEPOSIT_TERMS.map((t) => t.assetId))].sort()) {
    const what = `deposit travel rule ${assetId}`;
    const row = data(rules).find((r) => r.assetId === assetId);
    const want = TEST_DEPOSIT_TRAVEL_RULE;
    if (row && row.applies && row.threshold === want.threshold && JSON.stringify(row.fields) === JSON.stringify(want.fields)) {
      out.push({ what, status: 'already published' });
      continue;
    }
    const set = await ctx.edge.mutate(
      'pay',
      'founderAdmin.depositTravelRule.rules.set',
      { assetId, applies: true, threshold: want.threshold, fields: [...want.fields], reason: `${MARKERS.label}: TEST inbound travel rule` },
      token,
    );
    if (!data(set)) throw new Error(`pay depositTravelRule.rules.set ${assetId} refused (${set.status}): ${refusalText(set)}`);
    out.push({ what, status: 'published' });
    ctx.log(`${what}: held at ${want.threshold} or more for ${want.fields.join(', ')} (${MARKERS.label})`);
  }
  const waits = await ctx.edge.query('pay', 'founderAdmin.travelRule.waitLimits.get', {}, token);
  const w = data(waits);
  if (!w) throw new Error(`pay travelRule.waitLimits.get refused (${waits.status}): ${refusalText(waits)}`);
  if (w.pendingSeconds === TEST_TRAVEL_RULE_WAITS.pendingSeconds && w.repairSeconds === TEST_TRAVEL_RULE_WAITS.repairSeconds) {
    out.push({ what: 'travel-rule wait limits', status: 'already published' });
  } else {
    const set = await ctx.edge.mutate('pay', 'founderAdmin.travelRule.waitLimits.set', { ...TEST_TRAVEL_RULE_WAITS }, token);
    if (!data(set)) throw new Error(`pay travelRule.waitLimits.set refused (${set.status}): ${refusalText(set)}`);
    out.push({ what: 'travel-rule wait limits', status: 'published' });
  }
  return out;
}

/**
 * LOCAL TEST withdrawal limits (svc-pay `founderAdmin.limits`, W-withdraw-05), not owner values: TEST 1000 a withdrawal and
 * TEST 5000 a rolling day, for every verified tier and every TEST deposit coin. svc-pay refuses every withdrawal for a tier
 * and coin with no limit (`pay.guard_withdrawal_limit_unset`), so J-wallet-07 #3-#5 (a send to another account's platform
 * address, W-withdraw-14) needs them. The `none` tier stays unset: an unverified account withdraws nothing.
 */
export const TEST_WITHDRAWAL_LIMITS = Object.freeze({ tiers: ['basic', 'full', 'institutional'], perTx: '1000', rolling24h: '5000' });

/**
 * LOCAL TEST withdrawal fee quote policy (svc-pay `founderAdmin.withdrawalQuotes`, W-withdraw-04), not an owner value: the
 * fee on top of the amount and a 90-second quote, short so J-wallet-05 #3 can watch one expire. The fee itself is the TEST
 * network fee the deposit networks carry (1.5, `TEST_DEPOSIT_NETWORKS`). With no policy every quote refuses
 * `withdrawal_quote.policy_unset`.
 */
export const TEST_WITHDRAW_QUOTE_POLICY = Object.freeze({ feeMode: 'on_top', ttlSeconds: 90 });

/** Publish the TEST quote policy. A policy that already says the same is left alone. */
export async function publishWithdrawQuotePolicy(ctx) {
  const sessions = await approverSessions(ctx);
  const token = sessions.a.token;
  const what = 'withdrawal quote policy';
  const read = await ctx.edge.query('pay', 'founderAdmin.withdrawalQuotes.policy', {}, token);
  const have = data(read);
  if (!have) throw new Error(`pay withdrawalQuotes.policy refused (${read.status}): ${refusalText(read)}`);
  const want = TEST_WITHDRAW_QUOTE_POLICY;
  if (have.feeMode === want.feeMode && have.ttlSeconds === want.ttlSeconds) return [{ what, status: 'already published' }];
  assertActiveLocalStack({ stateDir: ctx.paths.stateDir });
  const set = await ctx.edge.mutate('pay', 'founderAdmin.withdrawalQuotes.setPolicy', { ...want }, token);
  if (!data(set)) throw new Error(`pay withdrawalQuotes.setPolicy refused (${set.status}): ${refusalText(set)}`);
  ctx.log(`${what}: fee ${want.feeMode}, quotes live ${want.ttlSeconds} s (${MARKERS.label})`);
  return [{ what, status: 'published' }];
}

/**
 * LOCAL TEST custody transaction policy (svc-pay `founderAdmin.custody.policy`, W-custody-ops-07), not an owner value: allow a
 * TEST send out to a wallet on the TEST withdrawal networks (`TEST_DEPOSIT_NETWORKS`; on this stack the crypto-native rail's
 * in-memory MemoryChain). A rule's `networks` names the withdrawal's chain network, never the rail id (#10148). svc-pay refuses every
 * send out of the platform while no policy is published (`pay.guard_custody_policy_unset`; PAY_CUSTODY_POLICY defaults to
 * required), so J-wallet-05 #6 and #4 need one. A send inside the platform (J-wallet-07) is not a custody transaction and never
 * reads it. Published the way the service requires: a draft, then a `policy` config task that founder a proposes and founder b,
 * registered as a TEST custody approver, approves. A TEST quorum of one approval for config tasks is set only when none is.
 */
export const TEST_CUSTODY_POLICY_RULES = Object.freeze([
  Object.freeze({
    id: 'TEST-allow-wallet-sends',
    action: 'allow',
    match: Object.freeze({ networks: TEST_DEPOSIT_NETWORKS.map((n) => n.networkId), destinationKinds: ['crypto'], txTypes: ['transfer'] }),
  }),
]);
export const TEST_CUSTODY_CONFIG_QUORUM = Object.freeze({ kind: 'config', requiredApprovals: 1, expirySeconds: 3600 });

const sameRules = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Publish the TEST custody policy. A published policy that already says the same is left alone. */
export async function publishWithdrawCustodyPolicy(ctx) {
  const sessions = await approverSessions(ctx);
  const a = sessions.a.token;
  const b = sessions.b.token;
  const what = 'custody transaction policy';
  const want = TEST_CUSTODY_POLICY_RULES.map((rule) => JSON.parse(JSON.stringify(rule)));
  const current = await ctx.edge.query('pay', 'founderAdmin.custody.policy.current', {}, a);
  if (data(current) && sameRules(data(current).rules, want)) return [{ what, status: 'already published' }];
  assertActiveLocalStack({ stateDir: ctx.paths.stateDir });

  const quorum = await ctx.edge.query('pay', 'founderAdmin.custody.approvalSettings.quorum', { kind: 'config' }, a);
  if (quorum.status !== 200) throw new Error(`pay custody quorum refused (${quorum.status}): ${refusalText(quorum)}`);
  if (!data(quorum)) {
    const set = await ctx.edge.mutate('pay', 'founderAdmin.custody.approvalSettings.setQuorum', { ...TEST_CUSTODY_CONFIG_QUORUM }, a);
    if (!data(set)) throw new Error(`pay custody setQuorum refused (${set.status}): ${refusalText(set)}`);
  } else if (data(quorum).requiredApprovals > 1) {
    throw new Error(`the custody config quorum asks ${data(quorum).requiredApprovals} approvals; this stack has one second founder`);
  }
  const approver = sessions.b.op.userId;
  const listed = await ctx.edge.query('pay', 'founderAdmin.custody.approvers.list', {}, a);
  if (!Array.isArray(data(listed))) throw new Error(`pay custody approvers.list refused (${listed.status}): ${refusalText(listed)}`);
  if (!data(listed).some((row) => row.userId === approver && row.active)) {
    const registered = await ctx.edge.mutate(
      'pay',
      'founderAdmin.custody.approvers.register',
      { userId: approver, label: 'TEST founder b', role: 'founder' },
      a,
    );
    if (!data(registered)) throw new Error(`pay custody approvers.register refused (${registered.status}): ${refusalText(registered)}`);
  }

  const versions = await ctx.edge.query('pay', 'founderAdmin.custody.policy.list', { limit: 50 }, a);
  if (!Array.isArray(data(versions))) throw new Error(`pay custody policy.list refused (${versions.status}): ${refusalText(versions)}`);
  const open = data(versions).find((row) => row.status === 'draft') ?? null;
  let draft = open && sameRules(open.rules, want) ? open : null;
  if (!draft) {
    const saved = await ctx.edge.mutate(
      'pay',
      'founderAdmin.custody.policy.draft',
      { rules: want, note: `${MARKERS.label}: TEST custody policy`, expectedDraftVersion: open ? open.version : null },
      a,
    );
    draft = data(saved);
    if (!draft) throw new Error(`pay custody policy.draft refused (${saved.status}): ${refusalText(saved)}`);
  }
  const proposed = await ctx.edge.mutate(
    'pay',
    'founderAdmin.custody.config.propose',
    {
      scope: 'policy',
      title: `${MARKERS.label}: publish TEST custody policy v${draft.version}`,
      payload: { version: draft.version, rulesHash: draft.rulesHash },
      clientRef: `local-test:custody-policy:v${draft.version}`,
    },
    a,
  );
  const task = data(proposed);
  if (!task) throw new Error(`pay custody config.propose refused (${proposed.status}): ${refusalText(proposed)}`);
  if (task.status !== 'executed') {
    const approved = await ctx.edge.mutate(
      'pay',
      'founderAdmin.custody.config.approve',
      { taskId: task.id, payloadHash: task.payloadHash },
      b,
    );
    const done = data(approved);
    if (!done || done.status !== 'executed') {
      throw new Error(`pay custody config.approve did not publish (${approved.status}): ${done ? done.status : refusalText(approved)}`);
    }
  }
  ctx.log(`${what}: TEST sends out on crypto-native allowed, version ${draft.version} (${MARKERS.label})`);
  return [{ what, status: 'published' }];
}

/**
 * LOCAL TEST destination fraud list (svc-bank `ops.setDestinationFraudListing`, W-withdraw-03), not an owner list: one TEST
 * address on every network, so J-wallet-05 #2 can watch the address book refuse it. The address is a made-up pattern
 * (`0x7e57…fa1d`), not anyone's wallet. Nothing else is listed on the stack.
 */
export const TEST_FRAUD_LIST = Object.freeze([
  Object.freeze({
    network: '*',
    address: '0x7e5700000000000000000000000000000000fa1d',
    reason: 'LOCAL TEST: J-wallet-05 #2 fraud-listed address',
  }),
]);
export const SET_FRAUD_LISTING_ACTION = 'bank.ops.setDestinationFraudListing';

/** The fields svc-bank binds a fraud listing's approval to (`fraudListingFields` in services/svc-bank/src/ramps/fraud-list.ts). */
export function fraudListingFields({ network, address, listed, expectedRevision, reason }) {
  const key = /^0x[0-9a-fA-F]{40}$/.test(address) ? address.toLowerCase() : address;
  return {
    network: network === '*' ? '*' : network.toLowerCase(),
    address: key,
    listed: String(listed),
    revision: String(expectedRevision + 1),
    reason: reason.trim(),
  };
}

/** List the TEST fraud address through compliance's door, with the second founder's approval. A listed address is left alone. */
export async function publishTestFraudList(ctx) {
  const sessions = await approverSessions(ctx);
  const out = [];
  for (const want of TEST_FRAUD_LIST) {
    const what = `fraud list ${want.address} on ${want.network}`;
    const read = await ctx.edge.query(
      'bank',
      'ops.destinationFraudList',
      { limit: 50, address: want.address },
      await sessions.a.complianceToken(),
    );
    const entries = data(read)?.entries;
    if (!Array.isArray(entries)) throw new Error(`bank ops.destinationFraudList refused (${read.status}): ${refusalText(read)}`);
    const key = fraudListingFields({ ...want, listed: true, expectedRevision: 0 });
    const row = entries.find((e) => e.network === key.network && e.address === key.address) ?? null;
    if (row?.listed) {
      out.push({ what, status: 'already listed' });
      continue;
    }
    const change = {
      network: want.network,
      address: want.address,
      listed: true,
      expectedRevision: row ? row.revision : 0,
      reason: want.reason,
    };
    const ids = await twoPerson(ctx, sessions, {
      actionType: SET_FRAUD_LISTING_ACTION,
      targetService: 'svc-bank',
      targetId: SET_FRAUD_LISTING_ACTION,
      expectedVersion: '1',
      payloadHash: bankPayloadHash(SET_FRAUD_LISTING_ACTION, fraudListingFields(change)),
      policyVersion: MARKERS.policyVersion,
    });
    assertActiveLocalStack({ stateDir: ctx.paths.stateDir });
    const res = await ctx.edge.mutate('bank', 'ops.setDestinationFraudListing', { ...change, ...ids }, await sessions.a.complianceToken());
    if (data(res)?.listed !== true) throw new Error(`bank ops.setDestinationFraudListing refused (${res.status}): ${refusalText(res)}`);
    out.push({ what, status: 'listed', approvalId: ids.approvalId });
    ctx.log(`${what}: listed as fraud (${MARKERS.label}); approval ${ids.approvalId}`);
  }
  return out;
}

/**
 * LOCAL TEST withdrawal rules per asset and network (svc-pay `founderAdmin.withdrawalNetworkRules`, W-withdraw-02), not owner
 * values: for every TEST deposit pair, a minimum of 1, a maximum of 1000 (the TEST per-withdrawal limit) and a step of 0.01, and
 * no tag (the TEST networks are EVM chains, which take none). With no rules a pair's quotes refuse `withdrawal_network_rules.unset`,
 * and J-wallet-05 #1 reads them on Withdraw.
 */
export const TEST_WITHDRAW_NETWORK_RULES = Object.freeze({ minimum: '1', maximum: '1000', step: '0.01', tag: 'none' });

/** Publish the TEST withdrawal rules (publishing a pair takes a second founder). Rules that already say the same are left alone. */
export async function publishWithdrawNetworkRules(ctx) {
  const sessions = await approverSessions(ctx);
  const token = sessions.a.token;
  const listed = await ctx.edge.query('pay', 'founderAdmin.withdrawalNetworkRules.list', {}, token);
  if (!Array.isArray(data(listed))) throw new Error(`pay withdrawalNetworkRules.list refused (${listed.status}): ${refusalText(listed)}`);
  const want = TEST_WITHDRAW_NETWORK_RULES;
  const out = [];
  for (const { assetId, networkId } of TEST_DEPOSIT_TERMS) {
    const what = `withdrawal rules ${assetId} on ${networkId}`;
    const row = data(listed).find((r) => r.assetId === assetId && r.networkId === networkId) ?? null;
    if (row && row.minimum === want.minimum && row.maximum === want.maximum && row.step === want.step && row.tag === want.tag) {
      out.push({ what, status: 'already published' });
      continue;
    }
    const change = {
      assetId,
      networkId,
      ...want,
      expectedVersion: row ? row.version : null,
      reason: `${MARKERS.label}: TEST withdrawal rules`,
    };
    const r = await payFounderSave(ctx, sessions, {
      preview: 'founderAdmin.withdrawalNetworkRules.preview',
      previewInput: change,
      save: 'founderAdmin.withdrawalNetworkRules.save',
      input: change,
      what,
    });
    out.push({ what, status: 'published', approvalId: r.approvalId });
    ctx.log(`${what}: minimum ${want.minimum}, maximum ${want.maximum}, step ${want.step}, no tag (${MARKERS.label})`);
  }
  return out;
}

/** Publish the TEST withdrawal limits through the founders' door (a second founder approves when svc-pay asks). */
export async function publishWithdrawalLimits(ctx) {
  const sessions = await approverSessions(ctx);
  const token = sessions.a.token;
  const listed = await ctx.edge.query('pay', 'founderAdmin.limits.list', {}, token);
  if (!Array.isArray(data(listed))) throw new Error(`pay limits.list refused (${listed.status}): ${refusalText(listed)}`);
  const want = { perTx: TEST_WITHDRAWAL_LIMITS.perTx, rolling24h: TEST_WITHDRAWAL_LIMITS.rolling24h };
  const out = [];
  for (const assetId of [...new Set(TEST_DEPOSIT_TERMS.map((t) => t.assetId))].sort()) {
    for (const tier of TEST_WITHDRAWAL_LIMITS.tiers) {
      const what = `withdrawal limit ${tier} ${assetId}`;
      const row = data(listed).find((r) => r.tier === tier && r.assetId === assetId) ?? null;
      if (row?.limit && row.limit.perTx === want.perTx && row.limit.rolling24h === want.rolling24h) {
        out.push({ what, status: 'already published' });
        continue;
      }
      const change = {
        tier,
        assetId,
        limit: want,
        expectedVersion: row ? row.version : null,
        reason: `${MARKERS.label}: TEST withdrawal limit`,
      };
      const r = await payFounderSave(ctx, sessions, {
        preview: 'founderAdmin.limits.preview',
        previewInput: change,
        save: 'founderAdmin.limits.change',
        input: change,
        what,
      });
      out.push({ what, status: 'published', approvalId: r.approvalId });
      ctx.log(`${what}: ${want.perTx} a withdrawal, ${want.rolling24h} a day (${MARKERS.label})`);
    }
  }
  return out;
}

/**
 * One TEST withdrawal limit cleared to unset, or put back to the TEST figures, through the same founders' door: a journey step's
 * own change (J-wallet-05 #4, a blank limit refuses). Only the TEST tiers and coins; the published TEST figures are untouched.
 */
export async function setWithdrawalLimit(ctx, tier, assetId, value) {
  const assets = new Set(TEST_DEPOSIT_TERMS.map((t) => t.assetId));
  if (!TEST_WITHDRAWAL_LIMITS.tiers.includes(tier) || !assets.has(assetId))
    throw new Error(`withdraw-limit refuses ${tier} ${assetId}: only the TEST tiers and coins can be changed`);
  if (value !== 'unset' && value !== 'test') throw new Error(`withdraw-limit takes unset or test, not ${value}`);
  const limit = value === 'unset' ? null : { perTx: TEST_WITHDRAWAL_LIMITS.perTx, rolling24h: TEST_WITHDRAWAL_LIMITS.rolling24h };
  const sessions = await approverSessions(ctx);
  const listed = await ctx.edge.query('pay', 'founderAdmin.limits.list', {}, sessions.a.token);
  if (!Array.isArray(data(listed))) throw new Error(`pay limits.list refused (${listed.status}): ${refusalText(listed)}`);
  const row = data(listed).find((r) => r.tier === tier && r.assetId === assetId) ?? null;
  const what = `withdrawal limit ${tier} ${assetId}`;
  if (JSON.stringify(row?.limit ?? null) === JSON.stringify(limit)) return { what, status: `already ${value}` };
  const change = {
    tier,
    assetId,
    limit,
    expectedVersion: row ? row.version : null,
    reason: `${MARKERS.label}: TEST withdrawal limit ${value}`,
  };
  const r = await payFounderSave(ctx, sessions, {
    preview: 'founderAdmin.limits.preview',
    previewInput: change,
    save: 'founderAdmin.limits.change',
    input: change,
    what,
  });
  return { what, status: value === 'unset' ? 'cleared to unset' : 'back to the TEST figures', approvalId: r.approvalId };
}

/**
 * Blank one TEST network's withdrawal fee in svc-pay's network registry, or put the TEST fixed fee back, through the
 * founders' own door (`founderAdmin.registries.networks.save`, dual-controlled). J-wallet-05 #3 uses it inside a
 * try/finally to prove that a blank fee refuses `pay.fee_unset`; nothing else on the row changes. Only the TEST networks.
 */
export async function setWithdrawFee(ctx, networkId, value) {
  const want = TEST_DEPOSIT_NETWORKS.find((n) => n.networkId === networkId);
  if (!want) throw new Error(`withdraw-fee refuses ${networkId}: only the TEST networks can be changed`);
  if (value !== 'unset' && value !== 'test') throw new Error(`withdraw-fee takes unset or test, not ${value}`);
  const fee =
    value === 'unset'
      ? { feeEstimateSource: null, feeEstimateAmount: null }
      : { feeEstimateSource: want.feeEstimateSource, feeEstimateAmount: want.feeEstimateAmount };
  const sessions = await approverSessions(ctx);
  const listed = await ctx.edge.query('pay', 'founderAdmin.registries.networks.list', {}, sessions.a.token);
  if (!Array.isArray(data(listed))) throw new Error(`pay networks.list refused (${listed.status}): ${refusalText(listed)}`);
  const row = data(listed).find((n) => n.networkId === networkId) ?? null;
  if (!row) throw new Error(`withdraw-fee: network ${networkId} is not published; run withdraw-terms first`);
  const what = `withdrawal fee on ${networkId}`;
  if (row.feeEstimateSource === fee.feeEstimateSource && row.feeEstimateAmount === fee.feeEstimateAmount) {
    return { what, status: `already ${value}` };
  }
  const change = {
    networkId,
    displayName: row.displayName,
    assetCodes: row.assetCodes,
    confirmationsRequired: row.confirmationsRequired,
    enabled: row.enabled,
    ...fee,
    expectedVersion: row.version,
    reason: `${MARKERS.label}: TEST withdrawal fee ${value}`,
  };
  const r = await payFounderSave(ctx, sessions, {
    preview: 'founderAdmin.registries.preview',
    previewInput: { registry: 'network', change },
    save: 'founderAdmin.registries.networks.save',
    input: change,
    what,
  });
  return { what, status: value === 'unset' ? 'cleared to unset' : 'back to the TEST fee', approvalId: r.approvalId };
}

// ── 2d. Pair price band and open-order cap (two-person approval) ────────────

/**
 * LOCAL TEST operator limits for every openable market: not owner values. A price band of 10% around the middle of
 * the book, and 20 open orders per account per market (the TEST market maker's ladder re-places at most 12). Written
 * through svc-trade's own door (admin.risk.set) with a second operator's approval, as a new version on top of what is
 * there; the other limits on the row are kept as they are.
 */
export const TEST_RISK_LIMITS = { collar: '0.1', throttle: '20', minNotional: '1' };
/**
 * LOCAL TEST open-interest limits on the TEST perpetual (D-margin-05), not owner values: 1000 BTC of open interest and
 * half of it per account, far above what the journeys and the TEST market maker hold, so only a journey step that
 * lowers them meets them. Spot markets carry the fields and never read them.
 */
export const TEST_FUTURES_OI_LIMITS = { oiLimit: '1000', oiShareBps: '5000' };
/** Every field of a market's operator limits row, in the order `admin.risk.get` answers them. */
export const RISK_LIMIT_FIELDS = [
  'collar',
  'fatFinger',
  'slippageCap',
  'throttle',
  'circuitBreaker',
  'minNotional',
  'oiLimit',
  'oiShareBps',
  'priceRangeMax',
  'priceRangeTrigger',
  'priceRangeCadenceSeconds',
];
export const RISK_SET_ACTION = 'trade.risk_set';

/** Keys sorted, no spaces, null for an unset value: the form svc-trade hashes (services/svc-trade/src/admin/common.ts). */
function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value)
    .filter((k) => value[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

/** The hash svc-trade recomputes when it consumes a trade.risk_set approval. */
export function riskSetPayloadHash({ market, limits, expectedVersion, reason }) {
  const body = { actionType: RISK_SET_ACTION, market, limits, expectedVersion, reason };
  return `sha256:${crypto.createHash('sha256').update(canonicalJson(body)).digest('hex')}`;
}

export function riskSetProposal(body) {
  return {
    actionType: RISK_SET_ACTION,
    targetService: 'svc-trade',
    targetId: body.market,
    expectedVersion: body.expectedVersion,
    payloadHash: riskSetPayloadHash(body),
    policyVersion: MARKERS.policyVersion,
  };
}

/**
 * Write one new version of a market's operator limits: `changes` replaces only the fields it names (null clears one).
 * Returns the written row. Nothing is written when the row already says the same.
 */
export async function setPairRisk(ctx, symbol, changes, sessions = null) {
  const market = (await listMarkets(ctx)).find((m) => m.symbol === symbol);
  if (!market) throw new Error(`no market ${symbol}`);
  const pair = sessions ?? (await approverSessions(ctx));
  const current = data(await ctx.edge.query('trade', 'admin.risk.get', { market: market.id }, await pair.a.tradeOpsToken()));
  if (!current?.version) throw new Error(`trade admin.risk.get for ${symbol} gave no version`);
  const fields = RISK_LIMIT_FIELDS;
  const limits = Object.fromEntries(fields.map((f) => [f, f in changes ? changes[f] : (current[f] ?? null)]));
  if (fields.every((f) => limits[f] === (current[f] ?? null)))
    return { symbol, marketId: market.id, version: current.version, changed: false, limits };
  const body = { market: market.id, limits, expectedVersion: current.version, reason: `${MARKERS.label}: TEST pair limits` };
  const write = async () => {
    const ids = await twoPerson(ctx, pair, riskSetProposal(body));
    assertActiveLocalStack({ stateDir: ctx.paths.stateDir });
    const res = await ctx.edge.mutate(
      'trade',
      'admin.risk.set',
      { ...body, approvalId: ids.approvalId, operationId: ids.operationId },
      await pair.a.tradeOpsToken(),
    );
    return { ids, res };
  };
  let { ids, res } = await write();
  // 503: identity did not answer svc-trade's consume in time, and svc-trade wrote nothing (#8686). One more try with a
  // fresh approval; the first one is left unused or spent, never reused.
  if (res.status === 503) {
    ctx.log(`pair limits ${symbol}: identity did not answer the approval consume (${refusalText(res)}); one more try with a new approval`);
    ({ ids, res } = await write());
  }
  const row = data(res);
  if (!row?.version) throw new Error(`trade admin.risk.set for ${symbol} refused (${res.status}): ${refusalText(res)}`);
  ctx.log(
    `pair limits ${symbol}: version ${row.version}, band ${row.collar ?? 'not set'}, cap ${row.throttle ?? 'not set'}${row.oiLimit != null || row.oiShareBps != null ? `, open interest ${row.oiLimit ?? 'not set'} at ${row.oiShareBps ?? 'not set'} bps per account` : ''}${row.priceRangeMax != null ? `, price range up to ${row.priceRangeMax} past ${row.priceRangeTrigger ?? 'not set'} every ${row.priceRangeCadenceSeconds ?? 'not set'}s` : ''} (${MARKERS.label}); approval ${ids.approvalId}`,
  );
  return { symbol, marketId: market.id, version: row.version, changed: true, limits };
}

/** Publish the TEST band, cap and minimum on every openable market that does not carry them yet. */
export async function publishPairRisk(ctx) {
  const markets = openableMarkets(await listMarkets(ctx));
  if (markets.length === 0) return [];
  const sessions = await approverSessions(ctx);
  const out = [];
  for (const m of markets) {
    const base = {
      ...TEST_RISK_LIMITS,
      minNotional: m.limits?.cost?.min ?? (m.quote === 'BTC' ? '0.0001' : '5'),
    };
    out.push(await setPairRisk(ctx, m.symbol, m.swap ? { ...base, ...TEST_FUTURES_OI_LIMITS } : base, sessions));
  }
  return out;
}

// ── 2c'. TEST fee schedule versions (two-person approval) ──────────────────

export const FEE_SCHEDULE_SET_ACTION = 'trade.fee_schedule_set';

/** The hash svc-trade recomputes when it consumes a trade.fee_schedule_set approval (services/svc-trade/src/admin/service.ts). */
export function feeScheduleSetPayloadHash({ schedule, effectiveAt, expectedVersion, reason }) {
  const body = { actionType: FEE_SCHEDULE_SET_ACTION, schedule, effectiveAt, expectedVersion, reason };
  return `sha256:${crypto.createHash('sha256').update(canonicalJson(body)).digest('hex')}`;
}

/**
 * Write one new version of the spot fee schedule through svc-trade's two-person door, as two operators would. `schedule`
 * is the rates only (svc-trade sets `version` and `published`); it takes effect at `effectiveAt` (ISO, not in the past;
 * default ten seconds from the write), and an order placed before then keeps the version it was placed under. Versions
 * are append-only and the latest effective one wins for every later order on the stack, futures included, so a
 * schedule written here carries every block the stack's own TRADE_FEE_SCHEDULE has. Returns the written version row.
 */
export async function setFeeSchedule(ctx, schedule, { effectiveAt, reason, sessions = null } = {}) {
  const pair = sessions ?? (await approverSessions(ctx));
  const current = data(await ctx.edge.query('trade', 'admin.fees.get', undefined, await pair.a.tradeOpsToken()));
  if (typeof current?.version !== 'string') throw new Error('trade admin.fees.get gave no version');
  // The time is bound into the approval, and svc-trade refuses one already past when the write lands, so the default
  // leaves room for the propose, approve and write round trips after the sign-ins and the read above.
  const at = new Date(effectiveAt ?? Date.now() + 10_000).toISOString();
  const body = { schedule, effectiveAt: at, expectedVersion: current.version, reason: reason ?? `${MARKERS.label}: TEST fee schedule` };
  const ids = await twoPerson(ctx, pair, {
    actionType: FEE_SCHEDULE_SET_ACTION,
    targetService: 'svc-trade',
    targetId: 'spot-fee-schedule',
    expectedVersion: body.expectedVersion,
    payloadHash: feeScheduleSetPayloadHash(body),
    policyVersion: MARKERS.policyVersion,
  });
  assertActiveLocalStack({ stateDir: ctx.paths.stateDir });
  const res = await ctx.edge.mutate(
    'trade',
    'admin.fees.set',
    { ...body, approvalId: ids.approvalId, operationId: ids.operationId },
    await pair.a.tradeOpsToken(),
  );
  const row = data(res);
  if (!row?.version) throw new Error(`trade admin.fees.set refused (${res.status}): ${refusalText(res)}`);
  ctx.log(`fee schedule: version ${row.version} from ${row.effectiveAt} (${MARKERS.label}); approval ${ids.approvalId}`);
  return row;
}

// ── 2c''. A market's trading mode (two-person approval) ──────────────────

export const MARKET_MODE_SET_ACTION = 'trade.market_mode_set';

/** The hash svc-trade recomputes when it consumes a mode approval (services/svc-trade/src/admin/market-mode.ts). */
export function marketModePayloadHash({ symbol, mode, expectedMode, reason }) {
  const body = { actionType: MARKET_MODE_SET_ACTION, symbol, mode, expectedMode, reason };
  return `sha256:${crypto.createHash('sha256').update(canonicalJson(body)).digest('hex')}`;
}

/**
 * Set one market's trading mode (OPEN, POST_ONLY, LIMIT_ONLY or CANCEL_ONLY) through svc-trade's two-person door, as
 * two operators would: A proposes, B approves, A writes. Answers the mode svc-trade then reports.
 */
export async function setMarketMode(ctx, symbol, mode, { reason, sessions = null } = {}) {
  const pair = sessions ?? (await approverSessions(ctx));
  const current = data(await ctx.edge.query('trade', 'admin.marketMode.get', { symbol }, await pair.a.tradeOpsToken()));
  if (typeof current?.mode !== 'string') throw new Error(`trade admin.marketMode.get gave no mode for ${symbol}`);
  if (current.mode === mode) return current;
  const body = { symbol, mode, expectedMode: current.mode, reason: (reason ?? `${MARKERS.label}: TEST trading mode ${mode}`).trim() };
  const ids = await twoPerson(ctx, pair, {
    actionType: MARKET_MODE_SET_ACTION,
    targetService: 'svc-trade',
    targetId: `market-mode:${symbol}`,
    expectedVersion: current.transitionId ?? 'none',
    payloadHash: marketModePayloadHash(body),
    policyVersion: MARKERS.policyVersion,
  });
  assertActiveLocalStack({ stateDir: ctx.paths.stateDir });
  const res = await ctx.edge.mutate(
    'trade',
    'admin.marketMode.set',
    { ...body, approvalId: ids.approvalId, operationId: ids.operationId },
    await pair.a.tradeOpsToken(),
  );
  const row = data(res);
  if (row?.mode !== mode) throw new Error(`trade admin.marketMode.set refused (${res.status}): ${refusalText(res)}`);
  ctx.log(`market mode ${symbol}: ${current.mode} -> ${mode} (${MARKERS.label}); approval ${ids.approvalId}`);
  return row;
}

// ── 2c'''. VIP application review (two-person approval) ──────────────────

export const VIP_REVIEW_ACTION = 'trade.vip_application_review';
export const VIP_TRIAL_GRANT_ACTION = 'trade.vip_trial_grant';

/** The hash svc-trade recomputes when it consumes a review approval (services/svc-trade/src/admin/vip-review.ts). */
export function vipReviewPayloadHash({ applicationId, decision, reason, trial }) {
  const body = { actionType: VIP_REVIEW_ACTION, applicationId, decision, reason, trial: decision === 'approve' ? (trial ?? null) : null };
  return `sha256:${crypto.createHash('sha256').update(canonicalJson(body)).digest('hex')}`;
}

/** The hash svc-trade recomputes when it consumes a trial grant approval. */
export function vipTrialGrantPayloadHash({ applicationId, reason, trial }) {
  const body = { actionType: VIP_TRIAL_GRANT_ACTION, applicationId, reason, trial };
  return `sha256:${crypto.createHash('sha256').update(canonicalJson(body)).digest('hex')}`;
}

/**
 * Decide one VIP application as compliance does: one TEST operator proposes, the other approves at identity, the first
 * applies it. The approval binds the trial the owner publishes now (read from the review list), as the door does.
 * Returns svc-trade's answer as it came, refusal included.
 */
export async function reviewVipApplication(ctx, { applicationId, decision, reason, sessions = null }) {
  const pair = sessions ?? (await approverSessions(ctx));
  const list = data(await ctx.edge.query('trade', 'admin.vipApplications.list', { status: 'pending' }, await pair.a.complianceToken()));
  if (!list) throw new Error('trade admin.vipApplications.list gave no answer');
  const body = { applicationId, decision, reason: reason ?? `${MARKERS.label}: TEST VIP review` };
  const ids = await twoPerson(ctx, pair, {
    actionType: VIP_REVIEW_ACTION,
    targetService: 'svc-trade',
    targetId: applicationId,
    expectedVersion: 'pending',
    payloadHash: vipReviewPayloadHash({ ...body, trial: list.trialRules }),
    policyVersion: MARKERS.policyVersion,
  });
  assertActiveLocalStack({ stateDir: ctx.paths.stateDir });
  return ctx.edge.mutate(
    'trade',
    'admin.vipApplications.review',
    { ...body, approvalId: ids.approvalId, operationId: ids.operationId },
    await pair.a.complianceToken(),
  );
}

/**
 * Ask svc-trade to grant the trial the owner publishes to an application approved without one. With none published it
 * refuses `vip.trial_unset` before any approval is asked for, so no approval is spent: this reads the refusal first,
 * and only with a trial published runs the two-person approval. Returns svc-trade's answer as it came.
 */
export async function grantVipTrial(ctx, { applicationId, reason, sessions = null }) {
  const pair = sessions ?? (await approverSessions(ctx));
  const body = { applicationId, reason: reason ?? `${MARKERS.label}: TEST VIP trial` };
  const list = data(
    await ctx.edge.query('trade', 'admin.vipApplications.list', { status: 'approved_no_trial' }, await pair.a.complianceToken()),
  );
  if (!list) throw new Error('trade admin.vipApplications.list gave no answer');
  if (!list.trialRules) {
    // No trial published: the door refuses before it consumes anything, so an approval nobody can use is not proposed.
    return ctx.edge.mutate(
      'trade',
      'admin.vipApplications.grantTrial',
      { ...body, approvalId: 'none-proposed', operationId: 'none-proposed' },
      await pair.a.complianceToken(),
    );
  }
  const ids = await twoPerson(ctx, pair, {
    actionType: VIP_TRIAL_GRANT_ACTION,
    targetService: 'svc-trade',
    targetId: applicationId,
    expectedVersion: 'approved_no_trial',
    payloadHash: vipTrialGrantPayloadHash({ ...body, trial: list.trialRules }),
    policyVersion: MARKERS.policyVersion,
  });
  assertActiveLocalStack({ stateDir: ctx.paths.stateDir });
  return ctx.edge.mutate(
    'trade',
    'admin.vipApplications.grantTrial',
    { ...body, approvalId: ids.approvalId, operationId: ids.operationId },
    await pair.a.complianceToken(),
  );
}

// ── 2c''. TEST fee-decay schedule for IFC holders (two-person approval) ───

export const FEE_DISCOUNT_PUBLISH_ACTION = 'token.fee_discount.publish';

/** The hash svc-token recomputes when it consumes a token.fee_discount.publish approval (services/svc-token/src/router.ts). */
export function feeDiscountPublishPayloadHash({ schedule, expectedVersion }) {
  const body = JSON.stringify({ actionType: FEE_DISCOUNT_PUBLISH_ACTION, schedule: canonicalJson(schedule), expectedVersion });
  return `sha256:${crypto.createHash('sha256').update(body).digest('hex')}`;
}

/**
 * Publish svc-token's fee-decay schedule (stake thresholds to fee discount bps) through its two-person founder door, as
 * two founders would: read the stored version, approve exactly this ladder over it, write. Every value is the caller's
 * TEST ladder; the stack ships the column blank. Returns `{ schedule, version, previousVersion }`.
 */
export async function setFeeDiscountSchedule(ctx, schedule, { sessions = null } = {}) {
  const pair = sessions ?? (await approverSessions(ctx));
  const current = data(await ctx.edge.query('token', 'feeDiscount.get', undefined, await pair.a.tradeOpsToken()));
  if (typeof current?.version !== 'string') throw new Error('token feeDiscount.get gave no version');
  const body = { schedule, expectedVersion: current.version };
  const ids = await twoPerson(ctx, pair, {
    actionType: FEE_DISCOUNT_PUBLISH_ACTION,
    targetService: 'svc-token',
    targetId: FEE_DISCOUNT_PUBLISH_ACTION,
    expectedVersion: current.version,
    payloadHash: feeDiscountPublishPayloadHash(body),
    policyVersion: MARKERS.policyVersion,
  });
  assertActiveLocalStack({ stateDir: ctx.paths.stateDir });
  const res = await ctx.edge.mutate(
    'token',
    'feeDiscount.publish',
    { ...body, approvalId: ids.approvalId, operationId: ids.operationId },
    await pair.a.tradeOpsToken(),
  );
  const row = data(res);
  if (!row?.version) throw new Error(`token feeDiscount.publish refused (${res.status}): ${refusalText(res)}`);
  ctx.log(`fee discount schedule: version ${row.version} (${MARKERS.label}); approval ${ids.approvalId}`);
  return row;
}

// ── 2d'. TEST P2P payment method (two-person approval) ─────────────────────

/**
 * LOCAL TEST payment method for P2P: what a payer needs to send a TEST bank transfer in Germany. Not researched rail
 * requirements: svc-p2p ships its method registry empty, and an operator registers what a market really needs.
 */
export const TEST_P2P_METHODS = [
  {
    methodId: 'test-bank-transfer',
    country: 'DE',
    label: 'TEST bank transfer',
    fields: [
      // In the order svc-p2p normalises a field to (key, label, required, pattern, minLength, maxLength, sensitive, help,
      // holderName):
      // the approval hash covers the normalised fields, so any other order is a different action.
      // The holder is the person's own verified legal name (P-ads-merchant-18); the IBAN's hint shows on a format refusal.
      { key: 'account_holder', label: 'Account holder', required: true, minLength: 2, maxLength: 120, holderName: true },
      {
        key: 'iban',
        label: 'IBAN',
        required: true,
        pattern: '^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$',
        sensitive: true,
        help: 'Two capital letters, two digits, then 11 to 30 capital letters or digits, with no spaces',
      },
    ],
    // P-ads-merchant-19: the payment-note rules the row carries (keys in svc-p2p's order: the approval hash covers them).
    noteRules: { guidance: 'TEST: write only the order number in the payment note.', forbidden: ['USDT', 'crypto', 'P2P'] },
  },
  {
    // P-ads-merchant-19: a TEST cash-in-person method. Its rules make it cash: a locked price and its own release window.
    methodId: 'test-cash-in-person',
    country: 'DE',
    label: 'TEST cash in person',
    fields: [{ key: 'meeting_area', label: 'Meeting area', required: true, minLength: 2, maxLength: 120 }],
    cashRules: {
      meetingGuidance: 'TEST: meet in a busy public place in daylight.',
      proof: 'TEST: count the notes together before the seller releases.',
      releaseWindowSeconds: 600,
    },
  },
];

/**
 * The rules a register sends beyond the fields: the TEST method's own, or null to clear rules the stored row still has
 * (an omitted rule keeps the row's). The approval covers exactly what is sent.
 */
const methodRules = (method, stored) => ({
  ...(method.noteRules || stored?.noteRules ? { noteRules: method.noteRules ?? null } : {}),
  ...(method.cashRules || stored?.cashRules ? { cashRules: method.cashRules ?? null } : {}),
});
export const P2P_METHOD_REGISTER_ACTION = 'p2p.method_register';

/** The hash svc-p2p recomputes when it consumes a p2p.method_register approval (p2pActionPayloadHash, fixed key order). */
export function p2pMethodRegisterHash(method, rules = {}) {
  const payload = JSON.stringify({
    actionType: P2P_METHOD_REGISTER_ACTION,
    methodId: method.methodId,
    country: method.country,
    label: method.label,
    fields: JSON.stringify(method.fields),
    enabled: 'preserve-or-default',
    ...Object.fromEntries(Object.entries(rules).map(([key, value]) => [key, JSON.stringify(value)])),
  });
  return `sha256:${crypto.createHash('sha256').update(payload).digest('hex')}`;
}

/** Register each TEST method once, through svc-p2p's own operator door with a second founder's approval. */
export async function publishP2pMethods(ctx) {
  const pair = await approverSessions(ctx);
  const out = [];
  for (const method of TEST_P2P_METHODS) {
    // A market with no registered method refuses the read (p2p.instrument_method_unknown) rather than answer empty.
    const read = await ctx.edge.query(
      'p2p',
      'instruments.methods.list',
      { country: method.country, methodId: method.methodId, limit: 1 },
      pair.a.token,
    );
    const listed = data(read);
    if (!Array.isArray(listed) && !read.text.includes('p2p.instrument_method_unknown'))
      throw new Error(`p2p instruments.methods.list for ${method.methodId} refused (${read.status}): ${refusalText(read)}`);
    // Registered with these very fields and rules: nothing to do. Registered with older ones (a stack from before the TEST
    // method gained its holder-name field, format hint or rules): register again, which replaces them and keeps the rest.
    const same = (row) =>
      JSON.stringify(row.fields) === JSON.stringify(method.fields) &&
      JSON.stringify(row.noteRules ?? null) === JSON.stringify(method.noteRules ?? null) &&
      JSON.stringify(row.cashRules ?? null) === JSON.stringify(method.cashRules ?? null);
    if (listed?.length > 0 && same(listed[0])) {
      out.push({ methodId: method.methodId, country: method.country, changed: false });
      continue;
    }
    const rules = methodRules(method, listed?.[0]);
    const ids = await twoPerson(ctx, pair, {
      actionType: P2P_METHOD_REGISTER_ACTION,
      targetService: 'svc-p2p',
      targetId: P2P_METHOD_REGISTER_ACTION,
      expectedVersion: '1',
      payloadHash: p2pMethodRegisterHash(method, rules),
      policyVersion: MARKERS.policyVersion,
    });
    assertActiveLocalStack({ stateDir: ctx.paths.stateDir });
    const body = { methodId: method.methodId, country: method.country, label: method.label, fields: method.fields, ...rules };
    const res = await ctx.edge.mutate('p2p', 'instruments.methods.register', { ...body, ...ids }, await pair.a.complianceToken());
    const row = data(res);
    if (!row?.methodId) throw new Error(`p2p instruments.methods.register ${method.methodId} refused (${res.status}): ${refusalText(res)}`);
    out.push({ methodId: method.methodId, country: method.country, changed: true, approvalId: ids.approvalId });
    ctx.log(`p2p method ${method.methodId} ${method.country} registered (${MARKERS.label}); approval ${ids.approvalId}`);
  }
  return out;
}

// ── 2e. TEST perpetual and derivatives terms (two-person approval) ──────────

/** The labelled TEST perpetual's fixture (seed-futures-test-listing.mjs reads and checks it). */
export const TEST_FUTURES_FIXTURE = 'services/svc-trade/fixtures/btc-usdt-swap.TEST.json';
/** Region the stack's Edge stamps on every request (svc-edge DEFAULT_REGION, unset on this stack). */
export const TEST_AGREEMENT_REGION = 'XX';
export const AGREEMENT_PUBLISH_ACTION = 'trade.agreement_publish';
export const ELIGIBILITY_RULES_ACTION = 'trade.derivatives_eligibility_rules_set';

export function agreementPublishHash({ kind, expectedVersion, texts, reason }) {
  const sha = (body) => `sha256:${crypto.createHash('sha256').update(body, 'utf8').digest('hex')}`;
  const rows = texts
    .map((t) => ({ region: t.region.trim().toUpperCase(), title: t.title.trim(), bodySha256: sha(t.body.trim()) }))
    .sort((a, b) => (a.region < b.region ? -1 : a.region > b.region ? 1 : 0));
  const body = { actionType: AGREEMENT_PUBLISH_ACTION, kind, expectedVersion, texts: rows, reason };
  return `sha256:${crypto.createHash('sha256').update(canonicalJson(body)).digest('hex')}`;
}

export function eligibilityRulesHash({ questions, passMark, minKycTier, expectedVersion, reason }) {
  const body = { actionType: ELIGIBILITY_RULES_ACTION, expectedVersion, questions, passMark, minKycTier, reason };
  return `sha256:${crypto.createHash('sha256').update(canonicalJson(body)).digest('hex')}`;
}

/** svc-trade's own role on the stack's database: loopback, the marker's postgres port, the stack's secret. */
function localDbUrl(ctx) {
  return `postgres://svc_trade:${encodeURIComponent(ctx.secrets.pgService)}@${HOST}:${ctx.marker.ports.postgres ?? STACK_PORTS.postgres}/${DB_NAME}`;
}

/** Insert the TEST perpetual once, through the repo's own seed tool (it refuses any database that is not local). */
export async function seedFuturesListing(ctx) {
  const { createRequire } = await import('node:module');
  const postgres = createRequire(path.join(REPO, 'services', 'svc-trade', 'package.json'))('postgres');
  const { evaluateSeedRequest, insertFuturesTestListing } = await import('./seed-futures-test-listing.mjs');
  const fixturePath = path.join(REPO, TEST_FUTURES_FIXTURE);
  const env = { TRADE_DATABASE_URL: localDbUrl(ctx) };
  const decision = evaluateSeedRequest({ env, fixturePath, fixtureText: fs.readFileSync(fixturePath, 'utf8') });
  assertActiveLocalStack({ stateDir: ctx.paths.stateDir });
  const sql = postgres(decision.databaseUrl, { max: 1, onnotice: () => {} });
  try {
    // Upserts only a row that is itself a TEST listing; a real listing of the same symbol is refused, never overwritten.
    const row = await insertFuturesTestListing(sql, decision.listing);
    ctx.log(`TEST perpetual ${row.symbol} listed as ${row.id} (${MARKERS.label})`);
    return { symbol: row.symbol, marketId: row.id };
  } finally {
    await sql.end();
  }
}

/** List the TEST spot markets (`TEST_SPOT_LISTINGS`) once each, through the repo's own seed tool. */
export async function seedSpotTestListings(ctx) {
  const { createRequire } = await import('node:module');
  const postgres = createRequire(path.join(REPO, 'services', 'svc-trade', 'package.json'))('postgres');
  const { TEST_SPOT_LISTINGS, localTestDatabaseUrl, insertSpotTestListing } = await import('./seed-spot-test-listing.mjs');
  const databaseUrl = localTestDatabaseUrl(localDbUrl(ctx));
  assertActiveLocalStack({ stateDir: ctx.paths.stateDir });
  const sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  const out = [];
  try {
    for (const listing of TEST_SPOT_LISTINGS) {
      // Upserts only a row that is itself a TEST listing; a real listing of the same symbol is refused, never overwritten.
      const row = await insertSpotTestListing(sql, listing);
      ctx.log(`TEST spot ${row.symbol} listed as ${row.id} (${MARKERS.label})`);
      out.push({ symbol: row.symbol, marketId: row.id });
    }
    return out;
  } finally {
    await sql.end();
  }
}

/** List the TEST paper option contracts (`TEST_OPTION_LISTINGS`) and the one TEST live contract once each, through the repo's own seed tool. */
export async function seedOptionTestListings(ctx) {
  const { createRequire } = await import('node:module');
  const postgres = createRequire(path.join(REPO, 'services', 'svc-trade', 'package.json'))('postgres');
  const { TEST_OPTION_LISTINGS, localTestDatabaseUrl, insertOptionTestListing, insertLiveOptionTestListing } =
    await import('./seed-options-test-listing.mjs');
  const databaseUrl = localTestDatabaseUrl(localDbUrl(ctx));
  assertActiveLocalStack({ stateDir: ctx.paths.stateDir });
  const sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  try {
    for (const listing of TEST_OPTION_LISTINGS) {
      const row = await insertOptionTestListing(sql, listing);
      ctx.log(`TEST paper option ${row.symbol} listed as ${row.id} (${MARKERS.label})`);
    }
    const live = await insertLiveOptionTestListing(sql);
    ctx.log(`TEST live option ${live.symbol} listed as ${live.id}, its orders refused (${MARKERS.label})`);
  } finally {
    await sql.end();
  }
}

/** Publish the TEST business verification requirements (`TEST_KYB_ENTITY_TYPES`) and upload rules once, as svc-pay's own role. */
export async function seedPayKybRequirements(ctx) {
  const { createRequire } = await import('node:module');
  const postgres = createRequire(path.join(REPO, 'services', 'svc-pay', 'package.json'))('postgres');
  const { insertKybTestRequirements, localTestDatabaseUrl } = await import('./seed-pay-kyb-test-requirements.mjs');
  const url = `postgres://svc_pay:${encodeURIComponent(ctx.secrets.pgService)}@${HOST}:${ctx.marker.ports.postgres ?? STACK_PORTS.postgres}/${DB_NAME}`;
  const databaseUrl = localTestDatabaseUrl(url);
  assertActiveLocalStack({ stateDir: ctx.paths.stateDir });
  const sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  try {
    // A row already there (an earlier run, or anything else) is kept, never overwritten.
    const out = await insertKybTestRequirements(sql);
    for (const t of out.types)
      ctx.log(`TEST business type ${t.entityType} ${t.changed ? 'published' : 'already published'} (${MARKERS.label})`);
    ctx.log(`TEST document upload rules ${out.uploadRules.changed ? 'published' : 'already published'} (${MARKERS.label})`);
    return out;
  } finally {
    await sql.end();
  }
}

/** Publish the TEST agreements and quiz once each, through svc-trade's own doors with a second operator's approval. */
export async function publishFuturesTerms(ctx) {
  const pair = await approverSessions(ctx);
  const out = [];
  for (const [kind, text] of Object.entries(TEST_AGREEMENTS)) {
    const current = data(await ctx.edge.query('trade', 'admin.agreements.get', { kind }, await pair.a.tradeOpsToken()));
    if (!current) throw new Error(`trade admin.agreements.get ${kind} gave no answer`);
    if (current.current) {
      out.push({ what: kind, version: current.current.version, changed: false });
      continue;
    }
    const expectedVersion = String(current.history?.[0]?.version ?? 0);
    const texts = [{ region: TEST_AGREEMENT_REGION, ...text }];
    const reason = `${MARKERS.label}: TEST ${kind} text`;
    const ids = await twoPerson(ctx, pair, {
      actionType: AGREEMENT_PUBLISH_ACTION,
      targetService: 'svc-trade',
      targetId: `agreement:${kind}`,
      expectedVersion,
      payloadHash: agreementPublishHash({ kind, expectedVersion, texts, reason }),
      policyVersion: MARKERS.policyVersion,
    });
    assertActiveLocalStack({ stateDir: ctx.paths.stateDir });
    const res = await ctx.edge.mutate(
      'trade',
      'admin.agreements.publish',
      { kind, texts, expectedVersion, reason, approvalId: ids.approvalId, clientRequestId: ids.operationId },
      await pair.a.tradeOpsToken(),
    );
    const row = data(res);
    if (!row?.version) throw new Error(`trade admin.agreements.publish ${kind} refused (${res.status}): ${refusalText(res)}`);
    out.push({ what: kind, version: row.version, changed: true });
  }
  const rules = data(await ctx.edge.query('trade', 'admin.eligibilityRules.get', undefined, await pair.a.tradeOpsToken()));
  if (!rules) throw new Error('trade admin.eligibilityRules.get gave no answer');
  if (rules.version != null) {
    out.push({ what: 'eligibility', version: rules.version, changed: false });
  } else {
    const expectedVersion = '0';
    const reason = `${MARKERS.label}: TEST derivatives quiz`;
    const content = TEST_ELIGIBILITY_RULES;
    const ids = await twoPerson(ctx, pair, {
      actionType: ELIGIBILITY_RULES_ACTION,
      targetService: 'svc-trade',
      targetId: 'derivatives_eligibility_rules',
      expectedVersion,
      payloadHash: eligibilityRulesHash({ ...content, expectedVersion, reason }),
      policyVersion: MARKERS.policyVersion,
    });
    assertActiveLocalStack({ stateDir: ctx.paths.stateDir });
    const res = await ctx.edge.mutate(
      'trade',
      'admin.eligibilityRules.set',
      { ...content, expectedVersion, reason, approvalId: ids.approvalId, clientRequestId: ids.operationId },
      await pair.a.tradeOpsToken(),
    );
    const row = data(res);
    if (!row?.version) throw new Error(`trade admin.eligibilityRules.set refused (${res.status}): ${refusalText(res)}`);
    out.push({ what: 'eligibility', version: row.version, changed: true });
  }
  for (const r of out)
    ctx.log(`derivatives terms ${r.what}: version ${r.version}${r.changed ? '' : ' (already published)'} (${MARKERS.label})`);
  return out;
}

// ── 2f. Charts owner values (C-ops-04): LOCAL TEST values through svc-trade's own door ──

/**
 * LOCAL TEST charts owner values. Not owner values, and not product defaults: they let the charts journeys run on the
 * local test stack. Counts go through `admin.chartOwnerValues.set` with the stack's operator A (admin:write, a reason, a
 * business key); a count needs no second operator. The data class goes through the same door with a second operator's
 * approval, as the owner's flow does. IFC/USDT is left unset on purpose, so a journey can see the blank refusal.
 */
export const TEST_CHART_COUNTS = Object.freeze({
  compareCap: 3,
  chartCountLimit: 4,
  drawingCap: 50,
  brushPointCap: 2000,
  delayedBoundarySeconds: 30,
  // The owner's stale age (row d115): a stream older than this reads stale on the feed desk (J-charts-desk-18 #1). TEST.
  staleAgeSeconds: 35,
  renderBudgetMs: 500,
  // 5% of the last price: a chart order dragged further than that asks first (J-charts-desk-15 #5). TEST stand-in.
  orderProtectionBps: 500,
  // Five minutes of traded volume behind a resting order's fill estimate (J-charts-desk-14 #8). TEST stand-in.
  queueFillWindowSeconds: 300,
});
export const CHART_DATA_CLASSES_ALLOWED = Object.freeze(['real_time', 'delayed', 'end_of_day']);
export const TEST_CHART_DATA_CLASSES = Object.freeze({ 'BTC/USDT': 'real_time', 'ETH/USDT': 'real_time' });
export const CHART_DATA_CLASS_ACTION = 'trade.chart_data_class_set';

/** The hash svc-trade recomputes for a data class approval (services/svc-trade/src/admin/chart-owner-values.ts). */
export function chartDataClassPayloadHash({ symbol, dataClass, expectedVersion, reason }) {
  const body = { actionType: CHART_DATA_CLASS_ACTION, symbol, dataClass, expectedVersion, reason };
  return `sha256:${crypto.createHash('sha256').update(canonicalJson(body)).digest('hex')}`;
}

/**
 * The policy version the founder page's proposal carries (apps/admin/src/lib/trade-ops/charts-owner-values-model.ts,
 * CHART_DATA_CLASS_POLICY_VERSION). Identity stores policy_version and does not check it, and svc-trade's
 * consumeApproval does not check it either, so the stand-in uses the same value as the real flow.
 */
export const CHART_DATA_CLASS_POLICY_VERSION = 'trade-chart-data-class-v1';

export function chartDataClassProposal(body) {
  return {
    actionType: CHART_DATA_CLASS_ACTION,
    targetService: 'svc-trade',
    targetId: body.symbol,
    expectedVersion: body.expectedVersion,
    payloadHash: chartDataClassPayloadHash(body),
    policyVersion: CHART_DATA_CLASS_POLICY_VERSION,
  };
}

async function readChartValues(ctx, token) {
  const res = await ctx.edge.query('trade', 'admin.chartOwnerValues.get', {}, token);
  const view = data(res);
  if (!view?.scalars) throw new Error(`trade admin.chartOwnerValues.get refused (${res.status}): ${refusalText(res)}`);
  return view;
}

/**
 * Set each TEST count that differs from `counts` (the TEST map by default). One write per count, each under a business key,
 * each with a reason. A journey step that needs another count (J-charts-desk-02 #2 widens the stale age so a real-time
 * market can be read between the two ages) calls this through `chart-count`, and puts the TEST map back with `charts`.
 */
export async function publishChartCounts(ctx, sessions = null, counts = TEST_CHART_COUNTS) {
  const pair = sessions ?? (await approverSessions(ctx));
  let view = await readChartValues(ctx, await pair.a.tradeOpsToken());
  const out = [];
  for (const [key, value] of Object.entries(counts)) {
    if (view.scalars.values[key] === value) {
      out.push({ key, value, changed: false, version: view.scalars.version });
      continue;
    }
    const expectedVersion = view.scalars.version ?? '0';
    const res = await ctx.edge.mutate(
      'trade',
      'admin.chartOwnerValues.set',
      {
        key,
        value,
        expectedVersion,
        reason: `${MARKERS.label}: TEST charts ${key}`,
        clientRequestId: `${MARKERS.idPrefix}charts:${key}:v${expectedVersion}:${value}`,
      },
      await pair.a.tradeOpsToken(),
    );
    view = data(res);
    if (!view?.scalars) throw new Error(`trade admin.chartOwnerValues.set ${key} refused (${res.status}): ${refusalText(res)}`);
    out.push({ key, value, changed: true, version: view.scalars.version });
  }
  return out;
}

/**
 * Set each data class that differs from `classes` (the TEST map by default). Two operators: A proposes the exact change,
 * B approves it, A writes it. A journey step that needs a class other than the default (J-charts-desk-02 #2 sets a
 * market to delayed) calls this through `chart-class`, and sets it back afterwards the same way.
 */
export async function publishChartDataClasses(ctx, sessions = null, classes = TEST_CHART_DATA_CLASSES) {
  const pair = sessions ?? (await approverSessions(ctx));
  let view = await readChartValues(ctx, await pair.a.tradeOpsToken());
  const out = [];
  for (const [symbol, dataClass] of Object.entries(classes)) {
    const row = view.dataClasses.find((r) => r.symbol === symbol);
    if (!row) throw new Error(`no market ${symbol} is listed on this stack, so it has no data class to set`);
    if (row.dataClass === dataClass) {
      out.push({ symbol, dataClass, changed: false });
      continue;
    }
    const body = { symbol, dataClass, expectedVersion: row.version ?? '0', reason: `${MARKERS.label}: TEST data class` };
    const ids = await twoPerson(ctx, pair, chartDataClassProposal(body));
    assertActiveLocalStack({ stateDir: ctx.paths.stateDir });
    const res = await ctx.edge.mutate(
      'trade',
      'admin.chartOwnerValues.set',
      {
        key: 'dataClass',
        symbol,
        value: dataClass,
        expectedVersion: body.expectedVersion,
        reason: body.reason,
        approvalId: ids.approvalId,
        clientRequestId: ids.operationId,
      },
      await pair.a.tradeOpsToken(),
    );
    view = data(res);
    if (!view?.scalars)
      throw new Error(`trade admin.chartOwnerValues.set dataClass ${symbol} refused (${res.status}): ${refusalText(res)}`);
    out.push({ symbol, dataClass, changed: true, approvalId: ids.approvalId });
  }
  return out;
}

export async function publishCharts(ctx) {
  const pair = await approverSessions(ctx);
  return { counts: await publishChartCounts(ctx, pair), dataClasses: await publishChartDataClasses(ctx, pair) };
}

/** One line per value. Every line says TEST, and the blank market is named, so nobody reads a TEST value as a real one. */
function sayCharts(report) {
  for (const c of report.counts)
    say(`  charts    ${c.key.padEnd(24)} ${c.changed ? `set to ${c.value} (TEST), version ${c.version}` : `already ${c.value} (TEST)`}`);
  for (const d of report.dataClasses)
    say(
      `  charts    ${d.symbol.padEnd(24)} ${d.changed ? `data class ${d.dataClass} (TEST), approval ${d.approvalId}` : `already ${d.dataClass} (TEST)`}`,
    );
  say('  charts    IFC/USDT stays not set on purpose (no TEST value): a journey sees the blank refusal');
}

// ── 3. Verification tier ────────────────────────────────────────────────────

/** Accounts whose credentials this stack holds (it created them), keyed by handle. */
export function ownedAccounts(ctx) {
  const p = ctx.paths;
  const m = readJson(p.marketAccounts, {});
  const w = readJson(p.worldAccounts, {});
  return [m.maker, m.taker, w.friend].filter((a) => a?.email && a?.password);
}

/**
 * Owned accounts submit their own `full` request through identity (nobody else can submit for them). With `founders`,
 * the two enrolled LOCAL TEST founders do too: the founder console reads bank and P2P desks whose access gate checks
 * the caller's own verification tier. A founder signs in with its second factor, at a step `founderTotp` never replays.
 */
export async function submitOwnedAccounts(ctx, { users, approved, pending }, { founders = false } = {}) {
  const out = [];
  const pendingUsers = new Set(pending.filter((r) => r.tier === 'full').map((r) => r.userId));
  const founderAccounts = founders ? founderSignIns(readJson(path.join(ctx.paths.stateDir, FOUNDER_VAULT_NAME), null)) : [];
  for (const acct of [...ownedAccounts(ctx), ...founderAccounts]) {
    const u = users.find((x) => x.email.toLowerCase() === String(acct.email).toLowerCase());
    if (!u) continue;
    const has = approved.get(u.id) ?? new Set();
    if (has.has('full') || has.has('institutional') || pendingUsers.has(u.id)) continue;
    // A founder already signed in for this command submits from that session (its own), so it spends no new step.
    const own =
      acct.key && ctx.sessionCache
        ? await approverSessions(ctx).then(
            (pair) => pair[acct.key],
            () => null,
          )
        : null;
    let token = own?.op.userId === u.id ? own.token : null;
    if (!token) {
      const totpCode = acct.key ? await founderTotp(ctx, acct.key, acct.totpSecret) : undefined;
      const login = await ctx.edge.mutate('identity', 'auth.login', {
        identifier: acct.email,
        password: acct.password,
        deviceKey: LOCAL_TEST_DEVICE_KEY,
        ...(totpCode ? { totpCode } : {}),
      });
      token = data(login)?.accessToken;
      if (!token) {
        out.push({ handle: u.handle, ok: false, why: `login refused: ${refusalText(login)}` });
        continue;
      }
    }
    const sub = await ctx.edge.mutate('identity', 'kyc.submit', { tier: 'full', jurisdiction: MARKERS.kycJurisdiction }, token);
    out.push({ handle: u.handle, ok: Boolean(data(sub)?.id), why: data(sub)?.id ? 'submitted' : refusalText(sub) });
  }
  return out;
}

/** Pending `full`/`basic` records to approve; with `userIds`, only those users' records. */
export function selectPendingForApproval(pending, userIds = null) {
  return pending.filter((r) => (r.tier === 'full' || r.tier === 'basic') && (!userIds || userIds.includes(r.userId)));
}

/**
 * Approve pending `full`/`basic` records through the two-person path. Returns one row per record.
 * `userIds` limits it to those users, so a request that arrives while this runs is never approved by accident.
 */
export async function approvePending(ctx, sessions = null, { userIds = null } = {}) {
  const secrets = ctx.secrets;
  const { users, pending } = listAccountsAndTiers(secrets);
  const todo = selectPendingForApproval(pending, userIds);
  const out = [];
  if (todo.length === 0) return out;
  const s = sessions ?? (await approverSessions(ctx));
  let operators = null;
  for (const r of todo) {
    const who = users.find((u) => u.id === r.userId)?.handle ?? r.userId;
    try {
      // Identity refuses a KYC decision by its own subject (auth.kyc_self_review), so a founder's own request is
      // decided by the two TEST operators (kyc.* is an operator action), never by the founder pair it belongs to.
      const own = r.userId === s.a.op.userId || r.userId === s.b.op.userId;
      const pair = own ? (operators ??= await operatorSessions(ctx)) : s;
      const ids = await twoPerson(ctx, pair, kycApproveProposal(r.id));
      const token = await pair.a.complianceToken();
      const res = await ctx.edge.mutate(
        'identity',
        'kyc.approve',
        { recordId: r.id, approvalId: ids.approvalId, operationId: ids.operationId },
        token,
      );
      const ok = data(res)?.status === 'approved';
      out.push({ handle: who, userId: r.userId, recordId: r.id, tier: r.tier, ok, why: ok ? 'approved' : refusalText(res) });
      ctx.log(
        ok
          ? `verify ${who}: ${r.tier} approved by ${pair.a.op.handle}, confirmed by ${pair.b.op.handle} (${MARKERS.label}); record ${r.id}`
          : `verify ${who}: REFUSED ${refusalText(res)}`,
      );
    } catch (err) {
      out.push({ handle: who, userId: r.userId, recordId: r.id, tier: r.tier, ok: false, why: String(err.message ?? err) });
      ctx.log(`verify ${who}: FAILED ${String(err.message ?? err).slice(0, 300)}`);
    }
  }
  return out;
}

/**
 * Reject one journey account's pending requests through the two-person path, with a code from the stack's TEST reject
 * reasons (J-identity-08 #6). Only `@local-test.invalid` accounts.
 */
export async function rejectPending(ctx, handle, reasonCode) {
  if (!/^[a-z0-9_]{3,32}$/i.test(handle ?? '') || !/^[a-z][a-z0-9_]{1,63}$/.test(reasonCode ?? ''))
    throw new Error('usage: local-test-gates.mjs kyc-reject <handle> <reasonCode>');
  const { users, pending } = listAccountsAndTiers(ctx.secrets);
  const user = users.find((u) => u.handle === handle);
  if (!user || !user.email.endsWith('@local-test.invalid')) throw new Error(`kyc-reject: ${handle} is not a journey account`);
  const todo = pending.filter((r) => r.userId === user.id);
  const out = [];
  if (todo.length === 0) return out;
  const pair = await approverSessions(ctx);
  for (const r of todo) {
    const ids = await twoPerson(ctx, pair, kycRejectProposal(r.id, reasonCode));
    const token = await pair.a.complianceToken();
    const res = await ctx.edge.mutate(
      'identity',
      'kyc.reject',
      { recordId: r.id, reasonCode, approvalId: ids.approvalId, operationId: ids.operationId },
      token,
    );
    const ok = data(res)?.status === 'rejected';
    out.push({ handle, recordId: r.id, tier: r.tier, ok, why: ok ? `rejected (${reasonCode})` : refusalText(res) });
  }
  return out;
}

/**
 * Switch one KYC capability off for a journey account through the two-person path, with a code from the stack's TEST
 * capability reasons (J-identity-08 #7). Only `@local-test.invalid` accounts.
 */
export async function capabilityOff(ctx, handle, capability, reasonCode) {
  if (
    !/^[a-z0-9_]{3,32}$/i.test(handle ?? '') ||
    !/^[a-z_]{3,32}$/.test(capability ?? '') ||
    !/^[a-z][a-z0-9_]{1,63}$/.test(reasonCode ?? '')
  )
    throw new Error('usage: local-test-gates.mjs kyc-capability-off <handle> <capability> <reasonCode>');
  const { users } = listAccountsAndTiers(ctx.secrets);
  const user = users.find((u) => u.handle === handle);
  if (!user || !user.email.endsWith('@local-test.invalid')) throw new Error(`kyc-capability-off: ${handle} is not a journey account`);
  const pair = await approverSessions(ctx);
  const ids = await twoPerson(ctx, pair, kycCapabilityOffProposal(user.id, capability, reasonCode));
  const token = await pair.a.complianceToken();
  const res = await ctx.edge.mutate(
    'identity',
    'kyc.capabilities.set',
    { userId: user.id, capability, state: 'inactive', reasonCode, approvalId: ids.approvalId, operationId: ids.operationId },
    token,
  );
  const row = data(res)?.capabilities?.find?.((c) => c.capability === capability);
  const ok = row?.state === 'inactive';
  return { handle, capability, ok, why: ok ? `switched off (${reasonCode})` : refusalText(res) };
}

/**
 * Restrict or restore trading for a journey account at identity, through the two-person path a trade-ops operator uses
 * (`trading.restrict` four-eyes, then `accountControls.change`). Needs the stack's TEST flag
 * IDENTITY_TRADING_RESTRICT_REQUIRES_APPROVAL. Only `@local-test.invalid` accounts. `reasonCode` (restrict only) is a code
 * from the stack's TEST trading restriction reason list; identity stores it and the approval binds it.
 */
export async function tradingRestrict(ctx, handle, action, reasonCode) {
  if (
    !/^[a-z0-9_]{3,32}$/i.test(handle ?? '') ||
    !['restrict', 'restore'].includes(action) ||
    (reasonCode !== undefined && (action !== 'restrict' || !/^[a-z][a-z0-9_]{1,63}$/.test(reasonCode)))
  )
    throw new Error('usage: local-test-gates.mjs trading-restrict <handle> restrict [<reasonCode>] | restore');
  const { users } = listAccountsAndTiers(ctx.secrets);
  const user = users.find((u) => u.handle === handle);
  if (!user || !user.email.endsWith('@local-test.invalid')) throw new Error(`trading-restrict: ${handle} is not a journey account`);
  const { founderChangeHash } = await load('packages/contracts/dist/founder-change-hash.js');
  const pair = await approverSessions(ctx);
  // Two different people, or the approval proves nothing (as `twoPerson`, which uses the approval role's tokens).
  const who = (s) => s.op?.handle ?? s.op?.email ?? null;
  if (who(pair.a) === null || who(pair.a) === who(pair.b))
    throw new Error('trading-restrict needs two different operators: the proposer and the approver must differ');
  const token = await pair.a.tradeOpsToken();
  const reason = `LOCAL TEST journey trading ${action}`;
  const change = (expectedVersion, approvalId) =>
    ctx.edge.mutate(
      'identity',
      'accountControls.change',
      {
        requestId: crypto.randomUUID(),
        target: { area: 'trading', userId: user.id },
        action,
        reason,
        expectedVersion,
        ...(approvalId ? { approvalId } : {}),
        ...(reasonCode ? { reasonCode } : {}),
      },
      token,
    );
  // Without an approval identity answers with the current state (no four eyes, or a version conflict): its version.
  const probe = data(await change('0'));
  const expectedVersion = probe?.current?.version;
  if (expectedVersion === undefined) throw new Error(`trading-restrict: no current state (${JSON.stringify(probe)})`);
  // A code identity will not take refuses before any approval: stop here rather than approve a pair it cannot use.
  if (probe.code === 'restriction.reason_unlisted' || probe.code === 'restriction.reason_in_force')
    throw new Error(`trading-restrict: identity refused the reason code ${reasonCode} (${probe.code})`);
  const payloadHash = founderChangeHash(
    { area: 'trading', userId: user.id.toLowerCase(), action, reason, ...(reasonCode ? { reasonCode } : {}) },
    expectedVersion,
  );
  const proposed = await ctx.edge.mutate(
    'identity',
    'actionApproval.propose',
    {
      actionType: 'trading.restrict',
      targetService: 'svc-identity',
      targetId: user.id,
      expectedVersion,
      payloadHash,
      policyVersion: MARKERS.policyVersion,
    },
    token,
  );
  const approvalId = data(proposed)?.approvalId;
  if (!approvalId) throw new Error(`actionApproval.propose refused (${proposed.status}): ${refusalText(proposed)}`);
  const approved = await ctx.edge.mutate(
    'identity',
    'actionApproval.approve',
    { approvalId, expectedPayloadHash: payloadHash },
    await pair.b.tradeOpsToken(),
  );
  if (data(approved)?.status !== 'APPROVED')
    throw new Error(`actionApproval.approve refused (${approved.status}): ${refusalText(approved)}`);
  const res = data(await change(expectedVersion, approvalId));
  const ok = (res?.outcome === 'changed' || res?.outcome === 'noop') && res.after?.restricted === (action === 'restrict');
  return { handle, action, ok, why: ok ? `${res.outcome}, version ${res.after.version}` : JSON.stringify(res) };
}

/**
 * LOCAL TEST: a staff close of one journey account (J-identity-14 #3), through identity's own four-eyes closure control
 * as the founder console runs it (J-ops-console-04 #7): founder a reads the closure version, proposes the close over that
 * version, reason code and reason, founder b approves, and founder a runs it once. `final` is the close staff make today:
 * the account stays closed, and sign-in names it. `grace <days>` is a staff close with a grace date (J-identity-14 #1):
 * the approval also binds the days, and until the date the account may sign in and withdraw but not trade.
 * Only `@local-test.invalid` accounts.
 */
export async function accountClose(ctx, handle, kind, reasonCode, daysArg) {
  const graceDays = kind === 'grace' ? Number(daysArg) : undefined;
  if (
    !/^[a-z0-9_]{3,32}$/i.test(handle ?? '') ||
    !['final', 'grace'].includes(kind) ||
    !/^[a-z][a-z0-9_]{1,63}$/.test(reasonCode ?? '') ||
    (kind === 'grace' ? !/^[1-9][0-9]?$/.test(daysArg ?? '') : daysArg !== undefined)
  )
    throw new Error('usage: local-test-gates.mjs account-close <handle> final <reasonCode> | grace <reasonCode> <days>');
  const { users } = listAccountsAndTiers(ctx.secrets);
  const user = users.find((u) => u.handle === handle);
  if (!user || !user.email.endsWith('@local-test.invalid')) throw new Error(`account-close: ${handle} is not a journey account`);
  const founders = await approverSessions(ctx);
  const state = await ctx.edge.query('identity', 'accountControls.closureState', { userId: user.id }, founders.a.token);
  const expectedVersion = data(state)?.version;
  if (!expectedVersion) throw new Error(`account-close: closure state refused (${state.status}): ${refusalText(state)}`);
  const reason = 'LOCAL TEST journey staff close';
  const { approvalId } = await twoPerson(ctx, founders, {
    actionType: 'identity.account_close',
    targetService: 'svc-identity',
    targetId: user.id,
    expectedVersion,
    payloadHash: identityPayloadHash(user.id, {
      action: 'close',
      reasonCode,
      ...(graceDays !== undefined ? { graceDays: String(graceDays) } : {}),
      reason,
    }),
    policyVersion: 'v1',
  });
  const res = await ctx.edge.mutate(
    'identity',
    'accountControls.closure',
    {
      requestId: crypto.randomUUID(),
      userId: user.id,
      action: 'close',
      reasonCode,
      reason,
      ...(graceDays !== undefined ? { graceDays } : {}),
      expectedVersion,
      approvalId,
    },
    founders.a.token,
  );
  const after = data(res)?.after;
  // A grace close leaves the account open until the date, with the date on file; a final close closes it now.
  const ok =
    res.status === 200 && (graceDays !== undefined ? after?.status !== 'closed' && !!after?.graceUntil : after?.status === 'closed');
  return { handle, ok, why: ok ? 'closed' : `${res.status} ${refusalText(res)}` };
}

/**
 * LOCAL TEST: decide one journey account's open appeal (I-account-lifecycle-12, J-identity-14 #4). Identity refuses the
 * restriction's actor and its approver (`trading-restrict` runs as founder a with founder b's approval), so the stack's
 * test operator a decides, with a code from the TEST decision reason list. A lift also takes the trading restore's
 * four-eyes approval over the reason `appeal:<id>`: operator a proposes it, operator b approves it, and identity spends
 * it in the decision. A staff freeze's appeal (J-identity-11 #5; `freezeIdentity` runs as founder a) is decided by founder
 * b, and its lift spends an `identity.account_unfreeze` approval over the same reason that founder b proposes and operator
 * a approves. `--as-restrictor` asks as founder a instead, to show identity refuses that person.
 */
export async function appealDecide(ctx, handle, decision, reasonCode, flag) {
  if (
    !/^[a-z0-9_]{3,32}$/i.test(handle ?? '') ||
    !['lift', 'uphold'].includes(decision) ||
    !/^[a-z][a-z0-9_]{1,63}$/.test(reasonCode ?? '') ||
    ![undefined, '--as-restrictor'].includes(flag)
  )
    throw new Error('usage: local-test-gates.mjs appeal-decide <handle> lift|uphold <reasonCode> [--as-restrictor]');
  const { users } = listAccountsAndTiers(ctx.secrets);
  const user = users.find((u) => u.handle === handle);
  if (!user || !user.email.endsWith('@local-test.invalid')) throw new Error(`appeal-decide: ${handle} is not a journey account`);
  const founders = await approverSessions(ctx);
  const ops = await operatorSessions(ctx);
  const who = (s) => s.op?.handle ?? s.op?.email ?? null;
  if ([ops.a, ops.b].some((o) => who(o) === null || who(o) === who(founders.a) || who(o) === who(founders.b)) || who(ops.a) === who(ops.b))
    throw new Error('appeal-decide needs two operators who are neither founder: the restrictors cannot decide');
  const queue = data(await ctx.edge.query('identity', 'accountAppeal.queue', { limit: 100 }, await ops.a.complianceToken()));
  const appeal = queue?.appeals?.find((a) => a.userId.toLowerCase() === user.id.toLowerCase());
  if (!appeal) throw new Error(`appeal-decide: ${handle} has no open appeal (${JSON.stringify(queue)})`);
  // A staff freeze is set by founder a (stack.mjs `staffFreeze`) and only a live founder restores one, so founder b
  // decides it; a trading restriction is set by founder a with founder b's approval, so test operator a decides it.
  // The decider's session carries compliance (the decision) and the operator scope (the restore it runs).
  const staff = appeal.restriction === 'staff_freeze';
  const decider = flag === '--as-restrictor' ? founders.a : staff ? founders.b : ops.a;
  const deciderToken = await decider.complianceToken();
  const ids = { appealId: appeal.id, decision, reasonCode, expectedVersion: appeal.version };
  if (flag === '--as-restrictor') {
    const res = await ctx.edge.mutate('identity', 'accountAppeal.decide', { ...ids, decision: 'uphold' }, deciderToken);
    return { handle, decision, ok: false, why: data(res) ? `decided: ${JSON.stringify(data(res))}` : refusalText(res) };
  }
  if (decision === 'uphold') {
    const res = await ctx.edge.mutate('identity', 'accountAppeal.decide', ids, deciderToken);
    const done = data(res);
    return { handle, decision, ok: done?.status === 'upheld', why: done ? `${done.status}, appeal ${done.id}` : refusalText(res) };
  }
  // A lift spends the restore's four-eyes approval over the reason `appeal:<id>`, at the version the appeal names: the
  // decider proposes it and someone else approves it (identity spends it only when its requester is the decider).
  const restrictionVersion = appeal.restrictionVersion;
  const reason = `appeal:${appeal.id.toLowerCase()}`;
  const { founderChangeHash } = await load('packages/contracts/dist/founder-change-hash.js');
  const proposal = staff
    ? {
        actionType: 'identity.account_unfreeze',
        payloadHash: identityPayloadHash(user.id, { reason }),
        proposer: founders.b.approvalToken(),
        approver: ops.a.approvalToken(),
      }
    : {
        actionType: 'trading.restrict',
        payloadHash: founderChangeHash({ area: 'trading', userId: user.id.toLowerCase(), action: 'restore', reason }, restrictionVersion),
        proposer: ops.a.tradeOpsToken(),
        approver: ops.b.tradeOpsToken(),
      };
  const proposed = await ctx.edge.mutate(
    'identity',
    'actionApproval.propose',
    {
      actionType: proposal.actionType,
      targetService: 'svc-identity',
      targetId: user.id,
      expectedVersion: restrictionVersion,
      payloadHash: proposal.payloadHash,
      policyVersion: MARKERS.policyVersion,
    },
    await proposal.proposer,
  );
  const approvalId = data(proposed)?.approvalId;
  if (!approvalId) throw new Error(`actionApproval.propose refused (${proposed.status}): ${refusalText(proposed)}`);
  const approved = await ctx.edge.mutate(
    'identity',
    'actionApproval.approve',
    { approvalId, expectedPayloadHash: proposal.payloadHash },
    await proposal.approver,
  );
  if (data(approved)?.status !== 'APPROVED')
    throw new Error(`actionApproval.approve refused (${approved.status}): ${refusalText(approved)}`);
  const res = await ctx.edge.mutate('identity', 'accountAppeal.decide', { ...ids, approvalId, restrictionVersion }, deciderToken);
  const done = data(res);
  return { handle, decision, ok: done?.status === 'lifted', why: done ? `${done.status}, appeal ${done.id}` : refusalText(res) };
}

/** Submit what this stack can submit for itself, then approve everything pending. */
export async function verifyAll(ctx) {
  const before = listAccountsAndTiers(ctx.secrets);
  const submitted = await submitOwnedAccounts(ctx, before, { founders: true });
  for (const s of submitted) ctx.log(`verify ${s.handle}: ${s.ok ? 'submitted its own full request' : `could not submit: ${s.why}`}`);
  const approvedRows = await approvePending(ctx);
  const after = listAccountsAndTiers(ctx.secrets);
  const waiting = needsFullTier(
    after.users.filter((u) => !u.handle.startsWith(MARKERS.operatorHandlePrefix)),
    after.approved,
  ).map((u) => u.handle);
  return { submitted, approved: approvedRows, stillWithoutFull: waiting };
}

// ── Status ──────────────────────────────────────────────────────────────────

export async function status(ctx) {
  const markets = openableMarkets(await listMarkets(ctx));
  const matching = await fetch(`${ctx.url('matching')}/markets`, { redirect: 'error' })
    .then((r) => r.json())
    .catch(() => ({ markets: [] }));
  const listed = new Set((matching.markets ?? []).map((m) => (typeof m === 'string' ? m : (m.marketId ?? m.id))));
  const { users, approved, pending } = listAccountsAndTiers(ctx.secrets);
  return {
    label: MARKERS.label,
    markets: markets.map((m) => ({
      symbol: m.symbol,
      lifecycleState: m.lifecycle?.state,
      reason: m.lifecycle?.reasonCode,
      listedInMatching: listed.has(m.id),
    })),
    accounts: users.map((u) => ({
      handle: u.handle,
      tiers: [...(approved.get(u.id) ?? [])],
      pending: pending.filter((r) => r.userId === u.id).length,
    })),
  };
}

// ── CLI ─────────────────────────────────────────────────────────────────────

function die(msg, code = 1) {
  process.stderr.write(`\nlocal-test-gates: ${msg}\n`);
  process.exit(code);
}

// ── Scoped founder session (journeys) ───────────────────────────────────────

/** The founder console's session cookie (apps/admin/src/lib/founder-session.ts, ADMIN_COOKIE). */
export const ADMIN_SESSION_COOKIE = '__Host-intafaced-admin';
const SCOPED_SESSION_TTL_SECONDS = 15 * 60;

/**
 * The scopes identity adds to a founder's signed-in session on this stack, read from the stack's own identity
 * definition (local-stack-services/identity.mjs, IDENTITY_FOUNDER_SESSION_SCOPES), never a copy of it.
 */
export async function stackFounderScopes(stateDir) {
  // Imported when asked: identity.mjs imports this file.
  const { default: identity } = await import('./local-stack-services/identity.mjs');
  const env = identity({
    c: () => ({}),
    secrets: {},
    dbUrl: () => '',
    urlOf: () => '',
    PORTS: {},
    STATE: stateDir,
    CUSTOMER_LOCALHOST_ORIGIN: '',
    identityFounderEnv: () => ({}),
  }).env();
  const scopes = String(env.IDENTITY_FOUNDER_SESSION_SCOPES ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (scopes.length === 0) throw new Error('the stack gives founder sessions no scopes (IDENTITY_FOUNDER_SESSION_SCOPES is blank)');
  return scopes;
}

/** The founder scopes less one. Refuses a scope the list does not hold, so a misspelt name never passes as "left out". */
export function scopesWithout(scopes, without) {
  if (!scopes.includes(without)) throw new Error(`${without} is not a founder session scope on this stack (${scopes.join(', ')})`);
  return scopes.filter((s) => s !== without);
}

/**
 * The console's sealed session cookie value, as apps/admin/src/lib/founder-session.ts seals it: AES-256-GCM under the
 * console's ADMIN_SESSION_SECRET, bound to the cookie name and the console origin.
 */
export function sealConsoleSession(session, { secret, origin }) {
  const key = Buffer.from(secret, 'base64url');
  if (key.length !== 32) throw new Error('the stack has no 32-byte console session secret');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`${ADMIN_SESSION_COOKIE}\n${origin}\nv1`));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(session), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
}

/**
 * LOCAL TEST: founder a signs in with their second factor, and that live session gets the stack's founder scopes less
 * `without`, sealed in the console's session cookie. For a journey that needs a console session lacking one scope (the
 * stack has no staff account without it). Returns Playwright cookies; the TOTP step used is recorded as every founder
 * sign-in records it.
 */
export async function scopedConsoleSession(ctx, without) {
  const a = founderSignIns(readJson(path.join(ctx.paths.stateDir, FOUNDER_VAULT_NAME), null)).find((f) => f.key === 'a');
  if (!a) throw new Error('the founder pair is not enrolled on this stack');
  const scopes = scopesWithout(await stackFounderScopes(ctx.paths.stateDir), without);
  const stepsFile = path.join(ctx.paths.stateDir, FOUNDER_STEPS_NAME);
  const op = { ...a, lastStep: Number(readJson(stepsFile, {}).a ?? 0) };
  let reply;
  try {
    // As the console's server signs in: no Origin, so identity returns the refresh token in the body (a browser
    // sign-in gets it only as a cookie), and the console session needs it.
    assertActiveLocalStack();
    const login = await fetch(`${ctx.url('edge')}/api/identity/trpc/auth.login`, {
      redirect: 'error',
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        identifier: op.email ?? op.handle,
        password: op.password,
        deviceKey: LOCAL_TEST_DEVICE_KEY,
        totpCode: await freshCode(ctx, op),
      }),
      signal: AbortSignal.timeout(30_000),
    });
    const res = { status: login.status, json: await login.json().catch(() => null) };
    reply = data(res);
    // Never print the reply: a half-good one carries a live token.
    if (!reply?.accessToken || !reply?.refreshToken)
      throw new Error(`founder a login refused (${res.status}): ${res.json?.error ? refusalText(res) : 'no session in the reply'}`);
  } finally {
    // Identity may have spent the step even when the login then failed: never hand it to the next tool.
    writePrivate(stepsFile, { ...readJson(stepsFile, {}), a: op.lastStep });
  }
  op.userId = reply.userId;
  op.sessionId = decodeJwtPayload(reply.accessToken).sid;
  const minted = await mintSessionToken(ctx, op, scopes, SCOPED_SESSION_TTL_SECONDS);
  const origin = `http://${HOST}:${ctx.marker.ports.admin}`;
  const session = {
    userId: op.userId,
    accessToken: minted.token,
    refreshToken: reply.refreshToken,
    expiresAt: minted.expiresAt.toISOString(),
    issuedAt: new Date().toISOString(),
    csrf: crypto.randomBytes(32).toString('base64url'),
  };
  const value = sealConsoleSession(session, { secret: ctx.secrets.adminSession, origin });
  return {
    scopes,
    // Host and path, not `url`: Playwright takes Secure from a url's scheme, and Chromium refuses a __Host- cookie
    // without it. Chromium still sends a Secure cookie to the console's http://127.0.0.1 (a trustworthy origin).
    cookies: [{ name: ADMIN_SESSION_COOKIE, value, domain: HOST, path: '/', httpOnly: true, secure: true, sameSite: 'Strict' }],
  };
}

/** The CLI's help: every command and its arguments, printed for one this script does not know. */
export function gatesUsage() {
  return 'usage: local-test-gates.mjs apply | operators | lifecycle | open | terms | assets | deposit-terms | withdrawal-limits | withdraw-terms | withdraw-limit <tier> <assetId> unset|test | withdraw-fee <networkId> unset|test | options | futures | limits | charts | chart-class <SYMBOL> <dataClass> | chart-count <key> <n> | risk <SYMBOL> k=v... | p2p | verify | kyc-reject <handle> <reasonCode> | kyc-capability-off <handle> <capability> <reasonCode> | trading-restrict <handle> restrict [<reasonCode>] | restore | account-close <handle> final <reasonCode> | halt <SYMBOL> | resume <SYMBOL> | posting-freeze on|off | age <handle> <seconds> | scoped-session --without <scope> | status';
}

async function main() {
  const cmd = process.argv[2] ?? 'status';
  // Usage first: a typo never signs anyone in or touches the stack.
  if (cmd === 'posting-freeze' && !['on', 'off', 'lift-leaked'].includes(process.argv[3]))
    die('usage: local-test-gates.mjs posting-freeze on|off|lift-leaked', 2);
  if (cmd === 'sandbox-funds' && process.argv[3] !== 'set' && process.argv[3] !== 'unset')
    die('usage: local-test-gates.mjs sandbox-funds set|unset', 2);
  if (cmd === 'engine-drop' && (!process.argv[3] || !process.argv[4])) die('usage: local-test-gates.mjs engine-drop <SYMBOL> <orderId>', 2);
  if (cmd === 'chart-count') {
    const [key, raw] = process.argv.slice(3);
    if (!Object.hasOwn(TEST_CHART_COUNTS, key ?? '') || !/^[1-9]\d*$/.test(raw ?? ''))
      die(`usage: local-test-gates.mjs chart-count <${Object.keys(TEST_CHART_COUNTS).join('|')}> <whole number>`, 2);
  }
  if (cmd === 'trade-audit') {
    const args = process.argv.slice(3);
    const value = (name) => (args.indexOf(name) >= 0 ? args[args.indexOf(name) + 1] : undefined);
    if (!value('--kind') || !value('--account')) die('usage: local-test-gates.mjs trade-audit --kind <kind> --account <userId>', 2);
  }
  let ctx;
  try {
    ctx = await makeContext({ shareSessions: true });
  } catch (err) {
    die(String(err.message ?? err));
  }
  // scoped-session prints only its JSON, which a journey parses.
  if (cmd !== 'scoped-session' && cmd !== 'trade-audit') say(`LOCAL TEST GATES — ${MARKERS.label}`);
  try {
    if (cmd === 'scoped-session') {
      const flag = process.argv.indexOf('--without');
      const without = flag > 0 ? process.argv[flag + 1] : undefined;
      if (!without) die('usage: local-test-gates.mjs scoped-session --without <scope>', 2);
      const { cookies } = await scopedConsoleSession(ctx, without);
      process.stdout.write(`${JSON.stringify({ cookies })}\n`);
    } else if (cmd === 'sandbox-funds') {
      say(`  sandbox   ${sandboxFunds(ctx, process.argv[3] === 'set')}`);
    } else if (cmd === 'operators') {
      const ops = await ensureOperators(ctx);
      say(`operators ready: ${ops.a.handle}, ${ops.b.handle} (credentials in ${ctx.paths.operators}, mode 600)`);
    } else if (cmd === 'lifecycle') {
      for (const r of await publishLifecycles(ctx)) say(`  ${r.symbol.padEnd(10)} ${r.status}  evidence ${r.evidenceId}`);
    } else if (cmd === 'open') {
      const rows = await openBooks(ctx);
      say(
        rows.length
          ? rows.map((r) => `  ${r.symbol} opened (approval ${r.approvalId})`).join('\n')
          : '  every openable market is already listed in matching',
      );
    } else if (cmd === 'verify') {
      const r = await verifyAll(ctx);
      for (const a of r.approved) say(`  ${a.ok ? 'OK     ' : 'REFUSED'} ${a.handle} ${a.tier}: ${a.why}`);
      if (r.approved.length === 0) say('  no pending verification requests');
      if (r.stillWithoutFull.length)
        say(
          `  still without a verified tier (must submit the request themselves, e.g. tap Verify in the app): ${r.stillWithoutFull.join(', ')}`,
        );
    } else if (cmd === 'kyc-reject') {
      const rows = await rejectPending(ctx, process.argv[3], process.argv[4]);
      for (const r of rows) say(`  ${r.ok ? 'OK     ' : 'REFUSED'} ${r.handle} ${r.tier}: ${r.why}`);
      if (rows.length === 0) say('  no pending verification requests');
    } else if (cmd === 'kyc-capability-off') {
      const r = await capabilityOff(ctx, process.argv[3], process.argv[4], process.argv[5]);
      say(`  ${r.ok ? 'OK     ' : 'REFUSED'} ${r.handle} ${r.capability}: ${r.why}`);
    } else if (cmd === 'appeal-decide') {
      const r = await appealDecide(ctx, process.argv[3], process.argv[4], process.argv[5], process.argv[6]);
      say(`  ${r.ok ? 'OK     ' : 'REFUSED'} ${r.handle} appeal ${r.decision}: ${r.why}`);
    } else if (cmd === 'account-close') {
      const r = await accountClose(ctx, process.argv[3], process.argv[4], process.argv[5], process.argv[6]);
      say(`  ${r.ok ? 'OK     ' : 'REFUSED'} ${r.handle} account close: ${r.why}`);
    } else if (cmd === 'trading-restrict') {
      const r = await tradingRestrict(ctx, process.argv[3], process.argv[4], process.argv[5]);
      say(`  ${r.ok ? 'OK     ' : 'REFUSED'} ${r.handle} trading ${r.action}: ${r.why}`);
    } else if (cmd === 'terms') {
      for (const r of await publishTransferTerms(ctx)) say(`  terms     ${r.assetId.padEnd(10)} published, approved by ${r.approvedBy}`);
    } else if (cmd === 'futures') {
      await seedFuturesListing(ctx);
      await publishFuturesTerms(ctx);
    } else if (cmd === 'options') {
      await seedOptionTestListings(ctx);
      await publishLifecycles(ctx);
    } else if (cmd === 'apply') {
      // The TEST perpetual and TEST spot markets are listed first, so the lifecycle, book and limit steps below include it.
      await seedFuturesListing(ctx);
      await seedSpotTestListings(ctx);
      await seedOptionTestListings(ctx);
      await seedPayKybRequirements(ctx);
      await publishFuturesTerms(ctx);
      for (const r of await publishLifecycles(ctx)) say(`  lifecycle ${r.symbol.padEnd(10)} ${r.status}`);
      // A stack whose profile leaves a service off (LOCAL_STACK_PROFILE, the beta) skips that service's step and says so.
      if (profileOff('matching')) say('  open      skipped: svc-matching is off in this profile');
      else for (const r of await openBooks(ctx)) say(`  open      ${r.symbol.padEnd(10)} accepted`);
      for (const r of await publishTransferTerms(ctx)) say(`  terms     ${r.assetId.padEnd(10)} published`);
      for (const r of await publishAssetRegistry(ctx)) say(`  asset     ${r.assetId.padEnd(10)} ${r.status}`);
      for (const r of await publishPairRisk(ctx))
        say(`  limits    ${r.symbol.padEnd(10)} ${r.changed ? `version ${r.version}` : 'already published'}`);
      sayCharts(await publishCharts(ctx));
      const v = await verifyAll(ctx);
      for (const a of v.approved) say(`  verify    ${a.handle} ${a.tier}: ${a.ok ? 'approved' : a.why}`);
      if (v.stillWithoutFull.length)
        say(`  still without a verified tier (they must submit the request themselves): ${v.stillWithoutFull.join(', ')}`);
      // The founders' sessions are shared from before verify, and Edge may hold a session's tier for up to a second
      // (EDGE_AUTHORITY_POSITIVE_CACHE_MS, at most 1000): let that pass, so svc-p2p reads the tier verify just approved.
      await sleep(EDGE_AUTHORITY_CACHE_MAX_MS + 100);
      // After verify: svc-p2p refuses an operator without a verified tier, and a fresh stack's founders have none
      // before it (every journeys shard stopped here in run 231).
      if (profileOff('p2p')) say('  p2p       skipped: svc-p2p is off in this profile');
      else
        for (const r of await publishP2pMethods(ctx))
          say(`  p2p       ${r.methodId} ${r.country} ${r.changed ? 'registered' : 'already registered'}`);
      // Last: a svc-pay refusal here stops nothing the trading and transfer journeys need.
      for (const r of await publishDepositTerms(ctx)) say(`  deposits  ${r.what}: ${r.status}`);
      for (const r of await publishWithdrawalLimits(ctx)) say(`  withdraw  ${r.what}: ${r.status}`);
      for (const r of await publishWithdrawQuotePolicy(ctx)) say(`  withdraw  ${r.what}: ${r.status}`);
      for (const r of await publishWithdrawNetworkRules(ctx)) say(`  withdraw  ${r.what}: ${r.status}`);
      for (const r of await publishWithdrawCustodyPolicy(ctx)) say(`  withdraw  ${r.what}: ${r.status}`);
    } else if (cmd === 'kyb') {
      const out = await seedPayKybRequirements(ctx);
      for (const t of out.types) say(`  kyb       ${t.entityType} ${t.changed ? 'published' : 'already published'}`);
    } else if (cmd === 'p2p') {
      for (const r of await publishP2pMethods(ctx))
        say(`  p2p       ${r.methodId} ${r.country} ${r.changed ? 'registered' : 'already registered'}`);
    } else if (cmd === 'assets') {
      for (const r of await publishAssetRegistry(ctx)) say(`  asset     ${r.assetId.padEnd(10)} ${r.status} (revision ${r.revision})`);
    } else if (cmd === 'deposit-terms') {
      for (const r of await publishDepositTerms(ctx)) say(`  deposits  ${r.what}: ${r.status}`);
    } else if (cmd === 'withdrawal-limits') {
      for (const r of await publishWithdrawalLimits(ctx)) say(`  withdraw  ${r.what}: ${r.status}`);
    } else if (cmd === 'withdraw-terms') {
      for (const r of await publishWithdrawalLimits(ctx)) say(`  withdraw  ${r.what}: ${r.status}`);
      for (const r of await publishWithdrawQuotePolicy(ctx)) say(`  withdraw  ${r.what}: ${r.status}`);
      for (const r of await publishWithdrawNetworkRules(ctx)) say(`  withdraw  ${r.what}: ${r.status}`);
      for (const r of await publishWithdrawCustodyPolicy(ctx)) say(`  withdraw  ${r.what}: ${r.status}`);
      for (const r of await publishTestFraudList(ctx)) say(`  withdraw  ${r.what}: ${r.status}`);
    } else if (cmd === 'withdraw-limit') {
      const [tier, assetId, value] = process.argv.slice(3);
      if (!tier || !assetId || !value) die('usage: local-test-gates.mjs withdraw-limit <tier> <assetId> unset|test', 2);
      const r = await setWithdrawalLimit(ctx, tier, assetId, value);
      say(`  withdraw  ${r.what}: ${r.status}`);
    } else if (cmd === 'withdraw-fee') {
      const [networkId, value] = process.argv.slice(3);
      if (!networkId || !value) die('usage: local-test-gates.mjs withdraw-fee <networkId> unset|test', 2);
      const r = await setWithdrawFee(ctx, networkId, value);
      say(`  withdraw  ${r.what}: ${r.status}`);
    } else if (cmd === 'halt' || cmd === 'resume') {
      const symbol = process.argv[3];
      if (!symbol) die(`usage: local-test-gates.mjs ${cmd} <SYMBOL>, for example ETH/USDT`, 2);
      const r = await setBookHalt(ctx, symbol, cmd === 'halt');
      say(`  ${r.symbol} ${r.halted ? 'halted' : 'resumed'} (approval ${r.approvalId})`);
    } else if (cmd === 'engine-drop') {
      const [symbol, orderId] = process.argv.slice(3);
      if (!symbol || !orderId) die('usage: local-test-gates.mjs engine-drop <SYMBOL> <orderId>', 2);
      const r = await dropEngineOrder(ctx, symbol, orderId);
      say(`  ${r.symbol} order ${r.orderId} dropped from the book, its cancel lost; trade restarted`);
    } else if (cmd === 'trade-audit') {
      const args = process.argv.slice(3);
      const flag = (name) => {
        const at = args.indexOf(name);
        return at >= 0 ? args[at + 1] : undefined;
      };
      const kind = flag('--kind');
      const account = flag('--account');
      if (!kind || !account) die('usage: local-test-gates.mjs trade-audit --kind <kind> --account <userId>', 2);
      say(`${TRADE_AUDIT_LINE}${JSON.stringify(await tradeAudit(ctx, { kind, account }))}`);
    } else if (cmd === 'adapter-status') {
      say(`${ADAPTER_STATUS_LINE}${JSON.stringify(await adapterStatus(ctx))}`);
    } else if (cmd === 'posting-freeze') {
      // lift-leaked: the journey harness's guard lifts a LOCAL TEST freeze a journey left on (journey-freeze-guard.mjs).
      const r =
        process.argv[3] === 'lift-leaked'
          ? await setPostingFreeze(ctx, false, leakedFreezePlan, 'lift-leaked')
          : await setPostingFreeze(ctx, process.argv[3] === 'on');
      say(`  ledger posting ${r.frozen ? 'frozen' : 'open'}${r.changed ? ` (approval ${r.approvalId})` : ' (already)'}`);
    } else if (cmd === 'limits') {
      for (const r of await publishPairRisk(ctx))
        say(`  limits    ${r.symbol.padEnd(10)} ${r.changed ? `version ${r.version}` : 'already published'}`);
    } else if (cmd === 'charts') {
      sayCharts(await publishCharts(ctx));
    } else if (cmd === 'copy-rewind') {
      const r = rewindCopyCursor(ctx.secrets, process.argv[3], process.argv[4]);
      say(`  copy      ${r.followId} (${r.handle}) cursor now ${r.cursorAt} ${r.cursorFill ?? '(no fill)'} (LOCAL TEST)`);
    } else if (cmd === 'chart-class') {
      // chart-class <SYMBOL> <dataClass>: one market's data class on the local stack, through the same two-person approval.
      const [symbol, dataClass] = process.argv.slice(3);
      if (!symbol || !CHART_DATA_CLASSES_ALLOWED.includes(dataClass))
        die('usage: local-test-gates.mjs chart-class <SYMBOL> real_time|delayed|end_of_day', 2);
      // Only the TEST markets the stack lists for the charts journeys (never IFC/USDT or any real market).
      if (!Object.hasOwn(TEST_CHART_DATA_CLASSES, symbol))
        die(`chart-class refuses ${symbol}: only the TEST markets (${Object.keys(TEST_CHART_DATA_CLASSES).join(', ')}) can be changed`, 2);
      const [d] = await publishChartDataClasses(ctx, null, { [symbol]: dataClass });
      say(
        `  charts    ${d.symbol.padEnd(24)} ${d.changed ? `data class ${d.dataClass} (TEST), approval ${d.approvalId}` : `already ${d.dataClass} (TEST)`}`,
      );
    } else if (cmd === 'chart-count') {
      // chart-count <key> <n>: one TEST charts count on the local stack, through the same door as `charts`.
      const [key, raw] = process.argv.slice(3);
      const value = Number(raw);
      const [r] = await publishChartCounts(ctx, null, { [key]: value });
      say(`  charts    ${key.padEnd(24)} ${r.changed ? `${value} (TEST), version ${r.version}` : `already ${value} (TEST)`}`);
    } else if (cmd === 'risk') {
      // risk <SYMBOL> <field>=<value|unset> ...: a journey step's own change to one market's limits.
      const symbol = process.argv[3];
      const pairs = process.argv.slice(4);
      if (!symbol || pairs.length === 0)
        die(
          'usage: local-test-gates.mjs risk <SYMBOL> collar=0.1|unset throttle=20|unset oiLimit=1000|unset priceRangeMax=0.2|unset ...',
          2,
        );
      const changes = {};
      for (const p of pairs) {
        const [k, v] = p.split('=');
        if (!RISK_LIMIT_FIELDS.includes(k) || v === undefined) die(`not a limit: ${p}`, 2);
        changes[k] = v === 'unset' ? null : v;
      }
      const r = await setPairRisk(ctx, symbol, changes);
      say(`  ${r.symbol} limits ${r.changed ? `now version ${r.version}` : 'unchanged'}: ${JSON.stringify(r.limits)}`);
    } else if (cmd === 'age') {
      const [handle, seconds] = process.argv.slice(3);
      say(`  ${handle} signed up at ${ageAccount(ctx.secrets, handle, seconds)} (LOCAL TEST, moved back ${seconds}s)`);
    } else if (cmd === 'status') {
      say(JSON.stringify(await status(ctx), null, 2));
    } else {
      die(gatesUsage(), 2);
    }
  } catch (err) {
    die(String(err.message ?? err));
  }
}

// Not awaited at the top level: scoped-session imports identity.mjs, which imports this file, and that import would
// wait on this module's evaluation for ever. main() catches its own errors (die).
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main();
