#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertActiveLocalStack, localEmailOutboxPath, localPgBin } from './local-test-state.mjs';
import * as gatesLocal from './local-test-gates.mjs';

import { founderVaultFiles as testStackFounderVaultFiles } from './local-test-founders.mjs';
import { LOCAL_TEST_DEVICE_KEY } from './local-test-device.mjs';
import { STACK_PORTS, stackUrl } from './local-test-facts.mjs';

const SCRIPT = fileURLToPath(import.meta.url);
const STACK_SCRIPT = path.join(path.dirname(SCRIPT), 'local-test-stack.mjs');
const MARKER_KIND = 'intafaced-local-test-stack';
const LOCAL_HOST = '127.0.0.1';
const EDGE = stackUrl('edge', LOCAL_HOST);

const PSQL = path.join(localPgBin(), 'psql');
const DB_NAME = 'intafaced_local_test';

class GuardError extends Error {}

function stackStateDir(home = os.homedir(), env = process.env) {
  if (env.LOCAL_STACK_STATE === undefined) return path.join(home, '.intafaced', 'local-test-stack');
  const state = env.LOCAL_STACK_STATE;
  if (!state.trim() || !path.isAbsolute(state)) throw new GuardError('refusing: LOCAL_STACK_STATE must be an absolute folder path');
  return path.resolve(state);
}

export function stackPaths(home = os.homedir(), env = process.env) {
  const stateDir = stackStateDir(home, env);
  return {
    stateDir,
    marker: path.join(stateDir, 'LOCAL-TEST-STACK.json'),
    secrets: path.join(stateDir, 'secrets.json'),
    accounts: path.join(stateDir, 'world-accounts.json'),
    merchantOwner: path.join(stateDir, 'merchant-owner.json'),
    state: path.join(stateDir, 'run', 'world-state.json'),
    pidFile: path.join(stateDir, 'run', 'world.json'),
    log: path.join(stateDir, 'logs', 'world.log'),
  };
}

function assertLocalTarget({ home = os.homedir(), urls = [EDGE], env = process.env } = {}) {
  const p = stackPaths(home, env);
  if (!fs.existsSync(p.marker)) throw new GuardError(`refusing: marker ${p.marker} not found. Start the stack first (pnpm local:stack).`);
  let marker;
  try {
    marker = JSON.parse(fs.readFileSync(p.marker, 'utf8'));
  } catch {
    throw new GuardError('refusing: marker file is unreadable');
  }
  if (marker?.kind !== MARKER_KIND) throw new GuardError('refusing: marker file is not a local test stack marker');
  const ports = new Set(Object.values(marker.ports ?? {}).map(String));
  if (String(marker.ports?.edge) !== new URL(EDGE).port) {
    throw new GuardError(`refusing: the stack marker's edge port is not ${new URL(EDGE).port}, which is where this script sends its calls`);
  }
  const dbHost = marker.database?.host;
  if (dbHost !== undefined && dbHost !== LOCAL_HOST) throw new GuardError(`refusing: database host ${dbHost} is not ${LOCAL_HOST}`);
  for (const raw of urls) {
    let u;
    try {
      u = new URL(raw);
    } catch {
      throw new GuardError(`refusing: "${raw}" is not a URL`);
    }
    if (u.protocol !== 'http:' || u.hostname !== LOCAL_HOST) throw new GuardError(`refusing: ${raw} is not http://${LOCAL_HOST}`);
    if (!ports.has(u.port)) throw new GuardError(`refusing: port ${u.port || '(default)'} of ${raw} is not a port of the local test stack`);
  }
  return { paths: p, marker };
}

function isOperatorAccount(handle) {
  return /^local_test_operator_[ab]$/i.test(String(handle));
}

function isLocalTestFounderAccount(handle) {
  return /^local_test_founder_[ab]$/i.test(String(handle));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function die(msg, code = 1) {
  process.stderr.write(`\nlocal-test-world: ${msg}\n`);
  process.exit(code);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function psql(secrets, role, sql) {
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
      LOCAL_HOST,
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

function pickStackScript({ marker, env = process.env, fallback = STACK_SCRIPT, exists = fs.existsSync }) {
  if (env.LOCAL_STACK_STATE === undefined) return fallback;
  const repo = marker?.repo;
  if (typeof repo !== 'string' || !path.isAbsolute(repo)) return fallback;
  const candidate = path.join(repo, 'tooling', 'scripts', 'local-test-stack.mjs');
  return exists(candidate) ? candidate : fallback;
}

const RUNTIME = { script: STACK_SCRIPT, env: process.env };

const WORLD_DEPS = Object.freeze({
  fetch: (url, init) => fetch(url, init),
  assertStack: (opts) => assertActiveLocalStack(opts),
  gates: () => gatesApi(),
  psql: (secrets, role, sql) => psql(secrets, role, sql),
  outboxPath: () => localEmailOutboxPath(),
  guard: () => guard(),
  now: () => Date.now(),
  wait: (ms) => sleep(ms),
});

export function refusalText(res) {
  const e = res.json?.error;
  if (e) return `${e.message ?? e.json?.message ?? ''} [${e.data?.code ?? e.json?.data?.code ?? res.status}]`.trim();
  return res.text.slice(0, 300);
}

function guard() {
  try {
    const found = assertLocalTarget({
      urls: [EDGE, ...['ledger', 'identity', 'bank'].map((name) => stackUrl(name, LOCAL_HOST))],
    });
    RUNTIME.script = pickStackScript({ marker: found.marker });
    RUNTIME.env = process.env.LOCAL_STACK_STATE === undefined ? process.env : { ...process.env, LOCAL_STACK_STATE: found.paths.stateDir };
    return found;
  } catch (err) {
    if (err instanceof GuardError) die(err.message);
    throw err;
  }
}

export function populateUuid(name) {
  const h = crypto.createHash('sha256').update(`local-test-populate:${name}`).digest('hex');
  const variant = ((Number.parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function toScaled(str, dp) {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(str));
  if (!m) throw new Error(`not a plain decimal: "${str}"`);
  const frac = (m[3] ?? '').padEnd(dp, '0').slice(0, dp);
  const v = BigInt(m[2]) * 10n ** BigInt(dp) + BigInt(frac || '0');
  return m[1] ? -v : v;
}
function fromScaled(v, dp) {
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const base = 10n ** BigInt(dp);
  const whole = abs / base;
  const frac = dp === 0 ? '' : (abs % base).toString().padStart(dp, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`;
}
function shiftPrice(price, bps, decimals) {
  const dp = Math.max(decimals, 8);
  const scaled = (toScaled(price, dp) * BigInt(10_000 + bps)) / 10_000n;
  const unit = 10n ** BigInt(dp - decimals);
  return fromScaled((scaled / unit) * unit, dp);
}

export function planRestingBuy({ last, bpsBelow, notionalTarget, pricePrecision, amountPrecision, minAmount, minCost }) {
  const pdp = pricePrecision.includes('.') ? pricePrecision.split('.')[1].length : 0;
  const adp = amountPrecision.includes('.') ? amountPrecision.split('.')[1].length : 0;
  const price = shiftPrice(last, -bpsBelow, pdp);
  const dp = 18;
  let amount = (toScaled(notionalTarget, dp) * 10n ** BigInt(dp)) / toScaled(price, dp);
  const lot = 10n ** BigInt(dp - adp);
  amount = (amount / lot) * lot;
  if (amount < toScaled(minAmount, dp)) amount = toScaled(minAmount, dp);
  const cost = (amount * toScaled(price, dp)) / 10n ** BigInt(dp);
  if (cost < toScaled(minCost ?? '0', dp)) throw new Error(`notional ${fromScaled(cost, dp)} is under the market minimum ${minCost}`);
  return { price, amount: fromScaled(amount, dp) };
}

const MERCHANT_SETTLEMENT_ASSET = 'USDT';

const OPEN_DISPUTE_ACTION = 'pay.fraud_open_dispute';

export function describeMoneyRefusal(refusal) {
  const raw = String(refusal ?? '');
  const known = [
    [/No procedure found on path "auth\.stepUpPay"/i, 'auth.stepUpPay is not on the running identity service (it predates #5011)'],
    [/auth\.step_up_expired|timed out\. Confirm again/i, 'auth.step_up_expired: the confirmation timed out'],
    [/auth\.step_up_required|fresh confirmation is required/i, 'auth.step_up_required: a fresh confirmation is needed'],
    [
      /pay\.role_not_allowed|role on this merchant does not allow/i,
      "pay.role_not_allowed: this person's role cannot do that on the merchant",
    ],
    [/pay\.tier_unassigned/i, 'pay.tier_unassigned: no risk tier is assigned to the merchant (founders configure it)'],
    [/pay\.approval_threshold_unconfigured/i, 'pay.approval_threshold_unconfigured: the tier has no approval threshold for this asset'],
    [/pay\.caps_unconfigured/i, 'pay.caps_unconfigured: the tier has no payout caps'],
    [
      /pay\.guard_screening_unavailable/i,
      'pay.guard_screening_unavailable: payout screening has no supplier connected, so every custodial send refuses until one is published',
    ],
    [
      /No charge with reference/i,
      "pay.rail_failed: the card sandbox no longer holds this payment's charge (it keeps charges in memory and svc-pay restarted since)",
    ],
    [/pay\.approval_not_required/i, 'pay.approval_not_required: the amount is under the approval threshold'],
  ];
  for (const [re, line] of known) if (re.test(raw)) return `${line}. Service said: ${oneLine(raw, 200)}`;
  return oneLine(raw, 300);
}

export const MERCHANT_TIER_PRICING_RULE = {
  assetCode: MERCHANT_SETTLEMENT_ASSET,
  bands: [
    { fromAmount: '0', feeBps: 250, flatFee: null },
    { fromAmount: '10000', feeBps: 150, flatFee: '0.3' },
  ],
  spreadBps: null,
  roundingBeneficiary: 'platform',
  minFee: '0.5',
};

const canonicalJson = (value) =>
  JSON.stringify(value, (_k, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b, 'en')))
      : v,
  );
function tierChangeHash(target, expectedVersion) {
  return `sha256:${crypto.createHash('sha256').update(canonicalJson({ target, expectedVersion })).digest('hex')}`;
}

function openDisputeApprovalFields({ disputeId, paymentId, merchantId, amount, assetId, reasonCode, markPaymentDisputed }) {
  return {
    disputeId,
    paymentId,
    merchantId,
    amount,
    assetId,
    reasonCode: typeof reasonCode === 'string' ? reasonCode.trim() : '',
    markPaymentDisputed: markPaymentDisputed === true ? 'true' : 'false',
  };
}

function openDisputeHashedBody(input) {
  return { actionType: OPEN_DISPUTE_ACTION, ...openDisputeApprovalFields(input) };
}

export function openDisputePayloadHash(input) {
  return `sha256:${crypto
    .createHash('sha256')
    .update(JSON.stringify(openDisputeHashedBody(input)))
    .digest('hex')}`;
}

function openDisputeApprovalSql(payloadHash) {
  if (!/^sha256:[0-9a-f]{64}$/.test(payloadHash)) throw new Error('dispute approval lookup refused: payload hash is not sha256');
  return `SELECT approval_id, operation_id, action_type, payload_hash, status, requester_id
            FROM identity.action_approvals
           WHERE action_type = '${OPEN_DISPUTE_ACTION}'
             AND payload_hash = '${payloadHash}'
             AND status IN ('PENDING', 'APPROVED')
             AND expires_at > now()
           ORDER BY created_at`;
}

function planPairApproval({ pair, open, actionType, payloadHash, policyVersion, missing }) {
  const people = (Array.isArray(pair) ? pair : []).filter((f) => f && typeof f.userId === 'string' && f.userId);
  const distinct = new Set(people.map((f) => f.userId));
  if (people.length < 2 || distinct.size < 2) return { propose: false, refusal: missing };
  const proposal = {
    actionType,
    targetService: 'svc-pay',
    targetId: actionType,
    expectedVersion: '1',
    payloadHash,
    policyVersion,
  };
  const live = (open ?? []).filter(
    (r) =>
      r &&
      r.payloadHash === payloadHash &&
      r.actionType === actionType &&
      (r.status === 'PENDING' || r.status === 'APPROVED') &&
      typeof r.approvalId === 'string' &&
      r.approvalId &&
      typeof r.operationId === 'string' &&
      r.operationId &&
      typeof r.requesterId === 'string' &&
      r.requesterId,
  );
  const reuse = live.find((r) => r.status === 'APPROVED') ?? live.find((r) => r.status === 'PENDING') ?? null;
  if (reuse) {
    const approver = people.find((f) => f.userId !== reuse.requesterId);
    if (!distinct.has(reuse.requesterId) || !approver) {
      return { propose: false, refusal: `${actionType}: an approval for this binding is already open for someone else` };
    }
    return { propose: false, reuse, proposal, payloadHash, approverUserId: approver.userId };
  }
  return { propose: true, proposal, payloadHash, proposerUserId: people[0].userId, approverUserId: people[1].userId };
}

const KYB_DECIDE_ACTION = 'pay.merchant_decide_kyb';
const KYB_FOUNDERS_MISSING =
  'KYB pending: local test stack founder pair is not enrolled (pnpm local:stack seeds local_test_founder_a and local_test_founder_b; vault is founders.json in the stack state directory)';
const KYB_HASH_RE = /^sha256:[0-9a-f]{64}$/;
const DISPUTE_APPROVERS_MISSING =
  'dispute not opened: local test stack approver pair is not enrolled (pnpm local:stack seeds local_test_founder_a and local_test_founder_b, or two TEST operators in operators.json)';

function kybDecideApprovalFields({ merchantId, decision, identityHash }) {
  return {
    decision,
    identityHash,
    merchantId,
  };
}

function kybDecideHashedBody(input) {
  return { actionType: KYB_DECIDE_ACTION, ...kybDecideApprovalFields(input) };
}

function kybDecidePayloadHash(input) {
  return `sha256:${crypto
    .createHash('sha256')
    .update(JSON.stringify(kybDecideHashedBody(input)))
    .digest('hex')}`;
}

function enrolledLocalFounders(vault) {
  const rows = Array.isArray(vault?.founders) ? vault.founders : [];
  if (rows.some((f) => f && (isOperatorAccount(f.handle) || f.handle === 'local_nitro' || f.handle === 'local_phantom'))) {
    return null;
  }
  const ready = new Map();
  for (const f of rows) {
    if (!f || typeof f !== 'object') continue;
    if (!isLocalTestFounderAccount(f.handle)) continue;
    if (typeof f.userId !== 'string' || !f.userId) continue;
    if (typeof f.password !== 'string' || !f.password) continue;
    if (typeof f.totpSecret !== 'string' || !f.totpSecret) continue;
    if (f.totpConfirmed === false) continue;
    if (ready.has(f.handle)) continue;
    ready.set(f.handle, {
      key: f.key,
      handle: f.handle,
      userId: f.userId,
      password: f.password,
      totpSecret: f.totpSecret,
    });
  }
  const pair = ['local_test_founder_a', 'local_test_founder_b'].map((handle) => ready.get(handle));
  return pair.every(Boolean) ? pair : null;
}

function founderVaultFiles({ stateDir } = {}) {
  return testStackFounderVaultFiles({ stateDir });
}

function openKybApprovalSql(payloadHash) {
  if (!KYB_HASH_RE.test(payloadHash)) throw new Error('KYB approval lookup refused: payload hash is not sha256');
  return `SELECT approval_id, operation_id, action_type, payload_hash, status, requester_id
            FROM identity.action_approvals
           WHERE action_type = 'pay.merchant_decide_kyb'
             AND payload_hash = '${payloadHash}'
             AND status IN ('PENDING', 'APPROVED')
             AND expires_at > now()
           ORDER BY created_at`;
}

function pickReusableKybApproval(rows, payloadHash) {
  const live = (rows ?? []).filter(
    (r) =>
      r &&
      r.payloadHash === payloadHash &&
      r.actionType === KYB_DECIDE_ACTION &&
      (r.status === 'PENDING' || r.status === 'APPROVED') &&
      typeof r.approvalId === 'string' &&
      r.approvalId.length > 0 &&
      typeof r.operationId === 'string' &&
      r.operationId.length > 0 &&
      typeof r.requesterId === 'string' &&
      r.requesterId.length > 0,
  );
  return live.find((r) => r.status === 'APPROVED') ?? live.find((r) => r.status === 'PENDING') ?? null;
}

function planKybFounderApproval({ founders, pending, merchantId, decision, identityHash, policyVersion }) {
  const pair = (Array.isArray(founders) ? founders : []).filter((f) => f && typeof f.userId === 'string' && f.userId);
  const distinct = new Set(pair.map((f) => f.userId));
  if (pair.length < 2 || distinct.size < 2) return { propose: false, refusal: KYB_FOUNDERS_MISSING };
  if (!KYB_HASH_RE.test(String(identityHash ?? ''))) {
    return { propose: false, refusal: 'KYB pending: decision binding has no identityHash' };
  }
  if (typeof merchantId !== 'string' || merchantId.length === 0) {
    return { propose: false, refusal: 'KYB pending: merchant id is missing' };
  }
  if (decision !== 'approved' && decision !== 'rejected') {
    return { propose: false, refusal: 'KYB pending: decision is not approved or rejected' };
  }
  const hashed = kybDecideHashedBody({ merchantId, decision, identityHash });
  const payloadHash = kybDecidePayloadHash({ merchantId, decision, identityHash });
  const proposal = {
    actionType: hashed.actionType,
    targetService: 'svc-pay',
    targetId: KYB_DECIDE_ACTION,
    expectedVersion: '1',
    payloadHash,
    policyVersion,
  };
  const existing = pickReusableKybApproval(pending, payloadHash);
  if (existing) {
    const requesterIsFounder = distinct.has(existing.requesterId);
    const approver = pair.find((f) => f.userId !== existing.requesterId);
    if (!requesterIsFounder || !approver) {
      return {
        propose: false,
        refusal: 'KYB pending: an approval for this binding is already open for someone else',
      };
    }
    return { propose: false, reuse: existing, proposal, payloadHash, approverUserId: approver.userId };
  }
  return {
    propose: true,
    proposal,
    payloadHash,
    proposerUserId: pair[0].userId,
    approverUserId: pair[1].userId,
  };
}

const oneLine = (x, n = 160) => String(x).replace(/\s+/g, ' ').slice(0, n);

async function gatesApi() {
  if (RUNTIME.script === STACK_SCRIPT) return gatesLocal;
  return import(pathToFileURL(path.join(path.dirname(RUNTIME.script), 'local-test-gates.mjs')).href);
}

async function approverScopedToken(gctx, session, scope) {
  const tier = ['none', 'basic', 'full', 'institutional'].includes(session.tier) ? session.tier : 'none';
  const minted = await gctx.tokens.issueAccessToken(
    { userId: session.userId, sessionId: session.sessionId, scopes: [scope], tier, mfa: true },
    { secret: gctx.secrets.jwt, issuer: 'intafaced', audience: 'intafaced.api', accessTtlSeconds: 300 },
  );
  return minted.token;
}

async function openDisputeByApprovalPair(log, fields, reasonCode, deps = WORLD_DEPS) {
  const gates = await deps.gates();
  const gctx = await gates.makeContext({ log: (m) => log(`merchant dispute: ${m}`) });
  const founders = loadEnrolledFounders(gctx);
  const signedIn = founders ? await signInLocalFounders(gctx, gates, founders) : await signInTestOperatorPair(gctx, gates);
  if (!signedIn) return { ok: false, refusal: DISPUTE_APPROVERS_MISSING };
  if (!signedIn.ok) return signedIn;

  let treasury;
  try {
    treasury = await approverScopedToken(gctx, signedIn.sessions[0], 'admin:treasury');
  } catch (err) {
    return { ok: false, refusal: `dispute not opened: the approver session could not be used (${oneLine(err.message)})` };
  }

  const bound = { ...fields, reasonCode, markPaymentDisputed: true };
  const payloadHash = openDisputePayloadHash(bound);
  let open = [];
  try {
    open = deps
      .psql(gctx.secrets, 'svc_identity', openDisputeApprovalSql(payloadHash))
      .map(([approvalId, operationId, actionType, payloadHashRow, status, requesterId]) => ({
        approvalId,
        operationId,
        actionType,
        payloadHash: payloadHashRow,
        status,
        requesterId,
      }));
  } catch (err) {
    return { ok: false, refusal: `dispute not opened: could not read open approvals (${oneLine(err.message)})` };
  }
  const plan = planPairApproval({
    pair: signedIn.sessions.map((s) => ({ userId: s.userId })),
    open,
    actionType: OPEN_DISPUTE_ACTION,
    payloadHash,
    policyVersion: gates.MARKERS.policyVersion,
    missing: DISPUTE_APPROVERS_MISSING,
  });
  if (!plan.proposal) return { ok: false, refusal: plan.refusal };

  let approval = plan.reuse ?? null;
  if (plan.propose) {
    const proposer = signedIn.sessions.find((s) => s.userId === plan.proposerUserId);
    const proposed = await gctx.edge.mutate('identity', 'actionApproval.propose', plan.proposal, proposer.token);
    const row = trpcData(proposed);
    if (!row?.approvalId || !row?.operationId) return { ok: false, refusal: gates.refusalText(proposed) };
    approval = {
      approvalId: row.approvalId,
      operationId: row.operationId,
      status: row.status ?? 'PENDING',
      requesterId: plan.proposerUserId,
    };
  }
  if (approval.status === 'PENDING') {
    const approver = signedIn.sessions.find((s) => s.userId === plan.approverUserId);
    if (!approver) return { ok: false, refusal: DISPUTE_APPROVERS_MISSING };
    const approved = await gctx.edge.mutate(
      'identity',
      'actionApproval.approve',
      { approvalId: approval.approvalId, expectedPayloadHash: plan.payloadHash },
      approver.token,
    );
    if (trpcData(approved)?.status !== 'APPROVED') return { ok: false, refusal: gates.refusalText(approved) };
  }
  const opened = await gctx.edge.mutate(
    'pay',
    'fraud.openDispute',
    { ...bound, approvalId: approval.approvalId, operationId: approval.operationId },
    treasury,
  );
  const data = trpcData(opened);
  if (!data?.disputeId) return { ok: false, refusal: gates.refusalText(opened) };
  return { ok: true, status: data.status, ledgerWire: data.ledgerWire, approvalId: approval.approvalId };
}

export async function founderChange(pair, { submitProc, confirmProc, input, target, expectedVersion, reason }) {
  const { gctx, gates, a, b } = pair;
  const hash = tierChangeHash(target, expectedVersion);
  const response = await gctx.edge.mutate('pay', submitProc, input, a.loginToken);
  const submitted = trpcData(response);
  let outcome = submitted?.outcome;
  if (!outcome) return { ok: false, refusal: describeMoneyRefusal(gates.refusalText(response)) };
  if (outcome === 'pending_second_approval') {
    const confirmed = await gctx.edge.mutate(
      'pay',
      confirmProc,
      { requestId: input.requestId, decision: 'confirm', reason, expectedChangeHash: hash },
      b.loginToken,
    );
    const done = trpcData(confirmed);
    if (!done?.outcome) return { ok: false, refusal: describeMoneyRefusal(gates.refusalText(confirmed)) };
    outcome = done.outcome;
  }
  return {
    ok: outcome === 'changed' || outcome === 'noop',
    outcome,
    refusal: outcome === 'changed' || outcome === 'noop' ? null : `the change ended ${outcome}`,
  };
}

export function trpcData(res) {
  const data = res?.json?.result?.data;
  if (data && typeof data === 'object' && 'json' in data) return data.json;
  return data;
}

function enrolledTestOperatorPair(file) {
  const ops = file && typeof file === 'object' ? file.operators : null;
  const out = [];
  for (const letter of ['a', 'b']) {
    const o = ops?.[letter];
    if (!o || !isOperatorAccount(o.handle)) return null;
    if (typeof o.userId !== 'string' || !o.userId) return null;
    if (typeof o.password !== 'string' || !o.password) return null;
    if (typeof o.totpSecret !== 'string' || !o.totpSecret) return null;
    out.push({ key: letter, handle: o.handle, userId: o.userId });
  }
  return out[0].userId === out[1].userId ? null : out;
}

async function signInTestOperatorPair(gctx, gates) {
  const pair = enrolledTestOperatorPair(readJson(gctx.paths.operators, null));
  if (!pair) return null;
  let sessions;
  try {
    sessions = await gates.operatorSessions(gctx);
  } catch (err) {
    return { ok: false, refusal: `${KYB_FOUNDERS_MISSING} (${oneLine(err.message)})` };
  }
  const out = [];
  for (const letter of ['a', 'b']) {
    const sess = sessions[letter];
    const token = await sess.approvalToken();
    let claims = {};
    try {
      claims = JSON.parse(Buffer.from(String(sess.token).split('.')[1], 'base64url').toString('utf8'));
    } catch {}
    const expected = pair.find((p) => p.key === letter)?.userId;
    if (!expected || claims.sub !== expected || sess.op.userId !== expected) {
      return { ok: false, refusal: `${KYB_FOUNDERS_MISSING} (operator ${letter.toUpperCase()} signed in as a different account)` };
    }
    out.push({ token, loginToken: sess.token, letter, userId: sess.op.userId, sessionId: sess.op.sessionId, tier: claims.tier ?? 'none' });
  }
  return { ok: true, sessions: out };
}

function loadEnrolledFounders(gctx) {
  for (const file of founderVaultFiles({ stateDir: gctx?.paths?.stateDir })) {
    const pair = enrolledLocalFounders(readJson(file, null));
    if (pair) return pair;
  }
  return null;
}

function listOpenKybApprovals(secrets, payloadHash, run = psql) {
  return run(secrets, 'svc_identity', openKybApprovalSql(payloadHash)).map(
    ([approvalId, operationId, actionType, payloadHashRow, status, requesterId]) => ({
      approvalId,
      operationId,
      actionType,
      payloadHash: payloadHashRow,
      status,
      requesterId,
    }),
  );
}

async function signInLocalFounders(gctx, gates, founders) {
  const sessions = [];
  for (const founder of founders) {
    let code;
    try {
      code = await gates.founderTotp(gctx, founder.key ?? founder.handle, founder.totpSecret);
    } catch (err) {
      return { ok: false, refusal: `${KYB_FOUNDERS_MISSING} (${oneLine(err.message)})` };
    }
    const login = await gctx.edge.mutate('identity', 'auth.login', {
      identifier: founder.handle,
      password: founder.password,
      deviceKey: LOCAL_TEST_DEVICE_KEY,
      totpCode: code,
    });
    const data = trpcData(login);
    if (!data?.accessToken) return { ok: false, refusal: `${KYB_FOUNDERS_MISSING} (${gates.refusalText(login)})` };
    let claims;
    try {
      claims = JSON.parse(Buffer.from(String(data.accessToken).split('.')[1], 'base64url').toString('utf8'));
    } catch {
      return { ok: false, refusal: KYB_FOUNDERS_MISSING };
    }
    if (claims.sub !== founder.userId || claims.mfa !== true || typeof claims.sid !== 'string') {
      return { ok: false, refusal: KYB_FOUNDERS_MISSING };
    }
    sessions.push({
      token: data.accessToken,
      userId: claims.sub,
      sessionId: claims.sid,
      tier: claims.tier,
    });
  }
  return { ok: true, sessions };
}

async function founderComplianceToken(gctx, session) {
  const tier = ['none', 'basic', 'full', 'institutional'].includes(session.tier) ? session.tier : 'none';
  const minted = await gctx.tokens.issueAccessToken(
    { userId: session.userId, sessionId: session.sessionId, scopes: ['admin:compliance'], tier, mfa: true },
    { secret: gctx.secrets.jwt, issuer: 'intafaced', audience: 'intafaced.api', accessTtlSeconds: 300 },
  );
  return minted.token;
}

async function ensureDecidersKycFull(log) {
  const gates = await gatesApi();
  const gctx = await gates.makeContext({ log: (m) => log(`merchant kyb: ${m}`) });
  const founders = loadEnrolledFounders(gctx);
  const signedIn = founders ? await signInLocalFounders(gctx, gates, founders) : await signInTestOperatorPair(gctx, gates);
  if (!signedIn) return { ok: false, refusal: KYB_FOUNDERS_MISSING };
  if (!signedIn.ok) return signedIn;
  const missing = signedIn.sessions.filter((s) => s.tier !== 'full' && s.tier !== 'institutional');
  if (missing.length === 0) return { ok: true };
  const pendingFor = (userId) => gates.listAccountsAndTiers(gctx.secrets).pending.some((r) => r.userId === userId && r.tier === 'full');
  for (const s of missing) {
    if (pendingFor(s.userId)) continue;
    const sub = await gctx.edge.mutate(
      'identity',
      'kyc.submit',
      { tier: 'full', jurisdiction: gates.MARKERS.kycJurisdiction },
      s.loginToken ?? s.token,
    );
    if (!trpcData(sub)) return { ok: false, refusal: `KYB pending: decider kyc.submit refused (${gates.refusalText(sub)})` };
  }
  const rows = await gates.approvePending(gctx, null, { userIds: missing.map((s) => s.userId) });
  const failed = rows.find((r) => !r.ok);
  if (failed) return { ok: false, refusal: `KYB pending: decider verification refused (${oneLine(failed.why, 200)})` };
  return { ok: true };
}

async function decideKybByFounderPair(log, merchantId, deps = WORLD_DEPS) {
  const gates = await deps.gates();
  const gctx = await gates.makeContext({ log: (m) => log(`merchant kyb: ${m}`) });
  const founders = loadEnrolledFounders(gctx);
  const signedIn = founders ? await signInLocalFounders(gctx, gates, founders) : await signInTestOperatorPair(gctx, gates);
  if (!signedIn) return { ok: false, refusal: KYB_FOUNDERS_MISSING };
  if (!signedIn.ok) return signedIn;

  let compliance;
  try {
    compliance = await founderComplianceToken(gctx, signedIn.sessions[0]);
  } catch (err) {
    return { ok: false, refusal: `KYB pending: founder session could not be used (${oneLine(err.message)})` };
  }

  const bindingRes = await gctx.edge.query('pay', 'kyb.decisionBinding', { merchantId }, compliance);
  const identityHash = trpcData(bindingRes)?.identityHash;
  if (!KYB_HASH_RE.test(String(identityHash ?? ''))) {
    const why = gates.refusalText(bindingRes);
    return {
      ok: false,
      refusal: why && !/^\s*$/.test(why) ? why : 'KYB pending: decision binding has no identityHash',
    };
  }

  let pending = [];
  try {
    pending = listOpenKybApprovals(gctx.secrets, kybDecidePayloadHash({ merchantId, decision: 'approved', identityHash }), deps.psql);
  } catch (err) {
    return { ok: false, refusal: `KYB pending: could not read open approvals (${oneLine(err.message)})` };
  }

  const plan = planKybFounderApproval({
    founders: signedIn.sessions.map((s) => ({ userId: s.userId })),
    pending,
    merchantId,
    decision: 'approved',
    identityHash,
    policyVersion: gates.MARKERS.policyVersion,
  });
  if (!plan.proposal) return { ok: false, refusal: plan.refusal };

  let approval = plan.reuse ?? null;
  if (plan.propose) {
    const proposer = signedIn.sessions.find((s) => s.userId === plan.proposerUserId);
    const proposed = await gctx.edge.mutate('identity', 'actionApproval.propose', plan.proposal, proposer.token);
    const row = trpcData(proposed);
    if (!row?.approvalId || !row?.operationId) return { ok: false, refusal: gates.refusalText(proposed) };
    approval = {
      approvalId: row.approvalId,
      operationId: row.operationId,
      status: row.status ?? 'PENDING',
      requesterId: plan.proposerUserId,
    };
  }

  if (approval.status === 'PENDING') {
    const approver = signedIn.sessions.find((s) => s.userId === plan.approverUserId);
    if (!approver) return { ok: false, refusal: KYB_FOUNDERS_MISSING };
    const approved = await gctx.edge.mutate(
      'identity',
      'actionApproval.approve',
      { approvalId: approval.approvalId, expectedPayloadHash: plan.payloadHash },
      approver.token,
    );
    if (trpcData(approved)?.status !== 'APPROVED') return { ok: false, refusal: gates.refusalText(approved) };
  }

  const decided = await gctx.edge.mutate(
    'pay',
    'merchant.decideKyb',
    { merchantId, decision: 'approved', approvalId: approval.approvalId, operationId: approval.operationId },
    compliance,
  );
  const data = trpcData(decided);
  if (!data?.kybStatus) return { ok: false, refusal: gates.refusalText(decided) };
  return { ok: true, kybStatus: data.kybStatus, approvalId: approval.approvalId, operationId: approval.operationId };
}

async function main() {
  const cmd = process.argv[2];
  if (cmd === 'approve-kyb') await cmdApproveKyb(process.argv[3]);
  else if (cmd === 'open-dispute') await cmdOpenDispute(process.argv.slice(3));
  else die('usage: local-test-world.mjs approve-kyb <merchantId> | open-dispute <paymentId> <reason>', 2);
}

async function cmdApproveKyb(merchantId) {
  if (!/^[0-9a-f-]{36}$/i.test(String(merchantId ?? ''))) die('usage: local-test-world.mjs approve-kyb <merchantId>', 2);
  assertActiveLocalStack();
  const log = (m) => console.error(m);
  const ready = await ensureDecidersKycFull(log);
  if (!ready.ok) die(ready.refusal, 3);
  const out = await decideKybByFounderPair(log, merchantId);
  if (!out.ok) die(out.refusal, 3);
  console.log(JSON.stringify({ merchantId, kybStatus: out.kybStatus, approvalId: out.approvalId }));
}

const OPEN_DISPUTE_USAGE = 'usage: local-test-world.mjs open-dispute <paymentId> <reason>';
const DISPUTE_REASON_MAX = 64 - 'LOCAL-TEST '.length;

function openDisputeArgs(argv) {
  const [paymentId, reason] = argv;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(paymentId ?? ''))) return null;
  const why = String(reason ?? '').trim();
  if (!why || why.length > DISPUTE_REASON_MAX || /[^\x20-\x7e]/.test(why)) return null;
  return { paymentId: paymentId.toLowerCase(), reasonCode: `LOCAL-TEST ${why}` };
}

function planOpenDispute({ paymentId, payment, existing }) {
  const disputeId = `LOCAL-TEST-dispute-${paymentId}`;
  if (existing) return { kind: 'exists', disputeId, dispute: existing };
  if (!payment) return { kind: 'refuse', reason: `dispute not opened: no payment ${paymentId} on this stack` };
  if (payment.status !== 'captured' && payment.status !== 'settled') {
    return { kind: 'refuse', reason: `dispute not opened: the payment is ${payment.status}, only a captured payment is disputed` };
  }
  if (!/^\d+(\.\d+)?$/.test(payment.capturedAmount) || !/[1-9]/.test(payment.capturedAmount)) {
    return { kind: 'refuse', reason: 'dispute not opened: the payment has no captured amount' };
  }
  return {
    kind: 'open',
    disputeId,
    fields: { disputeId, paymentId, merchantId: payment.merchantId, amount: payment.capturedAmount, assetId: payment.assetId },
  };
}

async function cmdOpenDispute(argv) {
  const args = openDisputeArgs(argv);
  if (!args) die(`${OPEN_DISPUTE_USAGE} (a reason of 1 to ${DISPUTE_REASON_MAX} plain characters)`, 2);
  const { paths: p } = guard();
  assertActiveLocalStack({ stateDir: p.stateDir, services: ['edge', 'identity', 'pay', 'ledger'] });
  const secrets = readJson(p.secrets, null);
  if (!secrets) die('secrets.json missing in the local stack state directory');
  const id = args.paymentId;
  const [row] = psql(
    secrets,
    'svc_pay',
    `SELECT p.merchant_id, p.status, p.currency,
            COALESCE((SELECT SUM((e.payload->>'amount')::numeric) FROM pay.payment_events e
                       WHERE e.payment_id = p.id AND e.event = 'captured'), 0)::text
       FROM pay.payments p WHERE p.id = '${id}'`,
  );
  const [found] = psql(
    secrets,
    'svc_pay',
    `SELECT status, amount, asset_id FROM pay.dispute_cases WHERE dispute_id = 'LOCAL-TEST-dispute-${id}'`,
  );
  const plan = planOpenDispute({
    paymentId: id,
    payment: row ? { merchantId: row[0], status: row[1], assetId: row[2], capturedAmount: trimAmount(row[3]) } : null,
    existing: found ? { status: found[0], amount: found[1], assetId: found[2] } : null,
  });
  if (plan.kind === 'refuse') die(plan.reason, 3);
  if (plan.kind === 'exists') {
    console.log(JSON.stringify({ disputeId: plan.disputeId, status: plan.dispute.status, opened: false }));
    return;
  }
  const out = await openDisputeByApprovalPair((m) => console.error(m), plan.fields, args.reasonCode);
  if (!out.ok) die(out.refusal, 3);
  console.log(JSON.stringify({ disputeId: plan.disputeId, status: out.status, ledgerWire: out.ledgerWire, opened: true }));
}

function trimAmount(text) {
  return String(text).includes('.') ? String(text).replace(/0+$/, '').replace(/\.$/, '') : String(text);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
