#!/usr/bin/env node
/**
 * LOCAL TEST WORLD — makes a new account on the LOCAL test stack feel used. Local only.
 *
 *   node tooling/scripts/local-test-world.mjs watch   welcome funds for every new account + a friend who sends money back
 *   node tooling/scripts/local-test-world.mjs seed    create `test_friend`, fund it, send the newest real user 3 small transfers
 *   node tooling/scripts/local-test-world.mjs status  who has been welcomed, what the friend has seen
 *   node tooling/scripts/local-test-world.mjs populate [--only a,b] [--login-file <path>] [--dry-run] [--verify]
 *                                                     fill every customer room of the test account with labelled
 *                                                     test data, created only through the real service doors
 *
 * Integrity: every balance change is a real svc-ledger entry. Welcome credits reuse `local:fund`
 * (rail "local-test", ref LOCAL-TEST-welcome-<userId>-<ASSET>, so a repeat is a ledger no-op).
 * Friend transfers go through the customer path: Edge -> svc-bank transfers.toUser, signed in as
 * the friend (its own generated password, saved mode 600). Nothing writes a balance to a database,
 * and nobody signs in as a real user.
 *
 * Containment (failure it prevents: funding or sending against a real environment): refuses unless
 * ~/.intafaced/local-test-stack/LOCAL-TEST-STACK.json exists and every target URL is
 * http://127.0.0.1:<a port that marker lists>.
 *
 * Limits found in the current services (see docs paragraph in the hand-off):
 *   - svc-bank transfers.toUser has no memo/label field, so "Lunch — test" cannot be stored.
 *   - the recipient needs a primary space for the asset (bank.dest_user_missing).
 *   - identity.register takes handle/email/password only: no display name, no hyphen in a handle.
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  assertActiveLocalStack,
  localEmailOutboxPath,
  localPgBin,
  readLatestEmailConfirmToken,
  stackCustodyOff,
  custodyOffRefusal,
} from './local-test-state.mjs';
import * as gatesLocal from './local-test-gates.mjs';
import { approvePending, makeContext as makeGatesContext, pendingKycCount } from './local-test-gates.mjs';
import { founderVaultFiles as testStackFounderVaultFiles } from './local-test-founders.mjs';
import { LOCAL_TEST_DEVICE_KEY } from './local-test-device.mjs';
import { STACK_PORTS, stackUrl } from './local-test-facts.mjs';

const SCRIPT = fileURLToPath(import.meta.url);
const STACK_SCRIPT = path.join(path.dirname(SCRIPT), 'local-test-stack.mjs');
const MARKER_KIND = 'intafaced-local-test-stack';
const LOCAL_HOST = '127.0.0.1';
const EDGE = stackUrl('edge', LOCAL_HOST);
const CUSTOMER_ORIGIN = stackUrl('customer', LOCAL_HOST);
const PSQL = path.join(localPgBin(), 'psql');
const DB_NAME = 'intafaced_local_test';
const POLL_MS = 5000;

export const WELCOME_AMOUNTS = { USDT: '10000', BTC: '0.25', ETH: '2' };

export const MERCHANT_OWNER = { handle: 'test_merchant_owner', email: 'test-merchant-owner@local-test.invalid' };

export const FRIEND = { handle: 'test_friend', email: 'test-friend@local.test' };

export const SEED_TRANSFERS = [
  { asset: 'USDT', amount: '25', label: 'Lunch — test' },
  { asset: 'BTC', amount: '0.001', label: 'Test transfer' },
  { asset: 'USDT', amount: '50', label: 'Rent split — test' },
];

const LABEL = 'LOCAL TEST WORLD — test funds and a test counterparty, not real money';

export class GuardError extends Error {}

export function stackStateDir(home = os.homedir(), env = process.env) {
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

export function assertLocalTarget({ home = os.homedir(), urls = [EDGE], env = process.env } = {}) {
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

export function isSkippedAccount(handle) {
  return /^test[-_](market[-_]maker|taker)/i.test(String(handle)) || isOperatorAccount(handle) || isLocalTestFounderAccount(handle);
}

export function isOperatorAccount(handle) {
  return /^local_test_operator_[ab]$/i.test(String(handle));
}

export function isLocalTestFounderAccount(handle) {
  return /^local_test_founder_[ab]$/i.test(String(handle));
}

export function isTestAccount(user) {
  return (
    /^test[-_]/i.test(String(user.handle)) ||
    isOperatorAccount(user.handle) ||
    isLocalTestFounderAccount(user.handle) ||
    /@(local\.test|local-test\.invalid|example\.invalid)$/i.test(String(user.email))
  );
}

export const welcomeRef = (userId, asset) => `welcome-${userId}-${asset}`;
export const doneKey = (userId, asset) => `${userId}:${asset}`;
export const seedTransferId = (founderId, n) => `world-seed-${founderId.slice(0, 8)}-${n}`;
export const returnTransferId = (txId) => `world-return-${txId.replace(/-/g, '').slice(0, 32)}`;

export function pickFounder(users) {
  const real = users.filter((u) => !isTestAccount(u));
  real.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  return real[0] ?? null;
}

export function pendingWelcomes({ users, ledgerAssets, done, amounts = WELCOME_AMOUNTS }) {
  const have = new Set(ledgerAssets);
  const out = [];
  for (const u of users) {
    if (isSkippedAccount(u.handle)) continue;
    for (const [asset, amount] of Object.entries(amounts)) {
      if (!have.has(asset) || done.has(doneKey(u.id, asset))) continue;
      out.push({ userId: u.id, handle: u.handle, asset, amount, ref: welcomeRef(u.id, asset) });
    }
  }
  return out;
}

export function planReturns({ incoming, friendId, cursor, answered, skipUserIds = new Set() }) {
  return incoming
    .filter((r) => r.seq > cursor && r.fromUserId && r.fromUserId !== friendId && !skipUserIds.has(r.fromUserId) && !answered.has(r.txId))
    .map((r) => ({ ...r, transferId: returnTransferId(r.txId) }));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nowIso = () => new Date().toISOString();

function die(msg, code = 1) {
  process.stderr.write(`\nlocal-test-world: ${msg}\n`);
  process.exit(code);
}

function makeLogger(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return (msg) => {
    const line = `${nowIso()} ${msg}`;
    process.stdout.write(`${line}\n`);
    try {
      fs.appendFileSync(file, `${line}\n`, { mode: 0o600 });
      fs.chmodSync(file, 0o600);
    } catch {}
  };
}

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

function writePrivateAtomic(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    fs.writeFileSync(fd, `${JSON.stringify(obj, null, 2)}\n`);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
  fs.chmodSync(file, 0o600);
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

const listUsers = (secrets, run = psql) =>
  run(
    secrets,
    'svc_identity',
    'SELECT id::text, handle::text, email::text, created_at::text FROM identity.users ORDER BY created_at, id',
  ).map(([id, handle, email, createdAt]) => ({ id, handle, email, createdAt }));
const listLedgerAssets = (secrets) => psql(secrets, 'svc_ledger', 'SELECT id FROM ledger.assets WHERE active').map(([id]) => id);
const maxTxSeq = (secrets) => Number(psql(secrets, 'svc_ledger', 'SELECT COALESCE(max(seq),0) FROM ledger.ledger_tx')[0][0]);

function listIncoming(secrets, friendId, sinceSeq) {
  const sql = `
    SELECT t.seq, t.id::text, da.owner_id, ce.asset_id, ce.amount::text
      FROM ledger.ledger_tx t
      JOIN ledger.ledger_entries ce ON ce.tx_id = t.id AND ce.direction = 'credit'
      JOIN ledger.accounts ca ON ca.id = ce.account_id AND ca.owner_type = 'user' AND ca.kind = 'available' AND ca.owner_id = '${friendId}'
      JOIN ledger.ledger_entries de ON de.tx_id = t.id AND de.direction = 'debit' AND de.asset_id = ce.asset_id
      JOIN ledger.accounts da ON da.id = de.account_id AND da.owner_type = 'user' AND da.kind = 'available'
     WHERE t.module = 'bank' AND t.seq > ${Number(sinceSeq)}
     ORDER BY t.seq`;
  return psql(secrets, 'svc_ledger', sql).map(([seq, txId, fromUserId, asset, amount]) => ({
    seq: Number(seq),
    txId,
    fromUserId,
    asset,
    amount,
  }));
}

export function pickStackScript({ marker, env = process.env, fallback = STACK_SCRIPT, exists = fs.existsSync }) {
  if (env.LOCAL_STACK_STATE === undefined) return fallback;
  const repo = marker?.repo;
  if (typeof repo !== 'string' || !path.isAbsolute(repo)) return fallback;
  const candidate = path.join(repo, 'tooling', 'scripts', 'local-test-stack.mjs');
  return exists(candidate) ? candidate : fallback;
}

const RUNTIME = { script: STACK_SCRIPT, env: process.env };

export const WORLD_DEPS = Object.freeze({
  fetch: (url, init) => fetch(url, init),
  assertStack: (opts) => assertActiveLocalStack(opts),
  gates: () => gatesApi(),
  psql: (secrets, role, sql) => psql(secrets, role, sql),
  outboxPath: () => localEmailOutboxPath(),
  guard: () => guard(),
  now: () => Date.now(),
  wait: (ms) => sleep(ms),
});

function fundViaStack(userId, asset, amount, ref) {
  const r = spawnSync(process.execPath, [RUNTIME.script, 'fund', userId, asset, amount, '--ref', ref], {
    encoding: 'utf8',
    env: RUNTIME.env,
  });
  const text = `${r.stdout || ''}${r.stderr || ''}`.trim();
  const txId = /ledger tx\s+(\S+)/.exec(text)?.[1];
  return { ok: r.status === 0, txId, text };
}

export function loginRequestBody(account, totpCode) {
  return {
    identifier: account.email,
    password: account.password,
    deviceKey: LOCAL_TEST_DEVICE_KEY,
    ...(typeof totpCode === 'string' && totpCode.length > 0 ? { totpCode } : {}),
  };
}

export const TOTP_STEP_MS = 30_000;
export const totpStepAt = (ms) => Math.floor(ms / TOTP_STEP_MS);

export async function freshTotpCode({ secret, lastStep = 0, totp, now = Date.now, wait = sleep }) {
  while (totpStepAt(now()) <= Number(lastStep ?? 0)) await wait(1000);
  const t = now();
  return { code: await totp(secret, t), step: totpStepAt(t) };
}

export class OwnerFactor {
  constructor({ file, totp, now = Date.now, wait = sleep, log = () => {} }) {
    this.file = file;
    this.totp = totp;
    this.now = now;
    this.wait = wait;
    this.log = log;
    const have = readJson(file, null);
    this.data = have && typeof have === 'object' ? have : {};
  }
  get secret() {
    return typeof this.data.secret === 'string' && this.data.secret ? this.data.secret : null;
  }
  get pendingSecret() {
    return typeof this.data.pendingSecret === 'string' && this.data.pendingSecret ? this.data.pendingSecret : null;
  }
  get account() {
    const a = this.data.account;
    return a && typeof a === 'object' && typeof a.password === 'string' && a.password ? a : null;
  }
  setAccount(account) {
    this.data.account = { handle: account.handle, email: account.email, password: account.password, userId: account.userId ?? null };
    this.save();
  }
  save() {
    writePrivateAtomic(this.file, {
      kind: 'intafaced-local-test-merchant-owner',
      label: LABEL,
      note: 'LOCAL TEST merchant-owner account and its second factor (TOTP). Not a person. Never valid outside this stack. Secrets: do not print.',
      ...this.data,
    });
  }
  async codeFor(secret, lastStep) {
    const before = totpStepAt(this.now());
    if (before <= Number(lastStep ?? 0)) this.log('waiting for the next TOTP step (identity refuses a repeated step)');
    return freshTotpCode({ secret, lastStep, totp: this.totp, now: this.now, wait: this.wait });
  }
  async nextCode() {
    const secret = this.secret;
    if (!secret) return undefined;
    const { code, step } = await this.codeFor(secret, this.data.lastStep);
    this.data.lastStep = step;
    this.save();
    return code;
  }
  savePending(secret, recoveryCodes) {
    this.data.pendingSecret = secret;
    this.data.pendingRecoveryCodes = Array.isArray(recoveryCodes) ? recoveryCodes : [];
    this.save();
  }
  markPendingStep(step) {
    this.data.pendingStep = step;
    this.save();
  }
  get pendingLastStep() {
    return Math.max(Number(this.data.pendingStep ?? 0), Number(this.data.lastStep ?? 0));
  }
  adoptPending(step) {
    this.data.secret = this.data.pendingSecret;
    this.data.recoveryCodes = this.data.pendingRecoveryCodes ?? [];
    delete this.data.pendingSecret;
    delete this.data.pendingRecoveryCodes;
    delete this.data.pendingStep;
    this.data.lastStep = step;
    this.data.enrolledAt = new Date().toISOString();
    this.save();
  }
}

export function readMerchantOwner(file) {
  const d = readJson(file, null);
  const a = d?.account;
  if (!a?.email || !a?.password) return null;
  return {
    handle: a.handle,
    email: a.email,
    password: a.password,
    userId: a.userId ?? null,
    totpSecret: typeof d.secret === 'string' ? d.secret : null,
    lastStep: Number(d.lastStep ?? 0),
  };
}

export class EdgeClient {
  constructor(account, factor = null, deps = WORLD_DEPS) {
    this.account = account;
    this.factor = factor;
    this.deps = deps;
    this.token = null;
    this.tokenAt = 0;
  }
  async http(method, route, body, auth = true, bearer = null) {
    if (method !== 'GET') this.deps.assertStack({ services: ['edge', 'identity', 'ledger', 'bank'] });
    if (auth && !bearer && (!this.token || Date.now() - this.tokenAt > 8 * 60_000)) await this.login();
    const headers = { origin: CUSTOMER_ORIGIN, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) };
    if (auth) headers.authorization = `Bearer ${bearer ?? this.token}`;
    const res = await this.deps.fetch(`${EDGE}${route}`, {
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
    } catch {}
    return { status: res.status, json, text };
  }
  adopt(data) {
    this.token = data.accessToken;
    this.tokenAt = Date.now();
    this.account.userId = data.userId;
  }
  async login() {
    const totpCode = this.factor ? await this.factor.nextCode() : undefined;
    let res = await this.http('POST', '/api/identity/trpc/auth.login', loginRequestBody(this.account, totpCode), false);
    if (
      !res.json?.result?.data?.accessToken &&
      !totpCode &&
      this.factor?.pendingSecret &&
      /mfa_required|Two-factor code required/i.test(refusalText(res))
    ) {
      const { code, step } = await this.factor.codeFor(this.factor.pendingSecret, this.factor.pendingLastStep);
      res = await this.http('POST', '/api/identity/trpc/auth.login', loginRequestBody(this.account, code), false);
      if (res.json?.result?.data?.accessToken) this.factor.adoptPending(step);
    }
    const data = res.json?.result?.data;
    if (!data?.accessToken) throw new Error(`login refused for ${this.account.handle} (${res.status}): ${refusalText(res)}`);
    this.adopt(data);
  }
  async ensureAccount() {
    const login = await this.http(
      'POST',
      '/api/identity/trpc/auth.login',
      { identifier: this.account.email, password: this.account.password, deviceKey: LOCAL_TEST_DEVICE_KEY },
      false,
    );
    if (login.json?.result?.data?.accessToken) {
      this.adopt(login.json.result.data);
      return 'existing';
    }
    const reg = await this.http(
      'POST',
      '/api/identity/trpc/auth.register',
      { handle: this.account.handle, email: this.account.email, password: this.account.password, deviceKey: LOCAL_TEST_DEVICE_KEY },
      false,
    );
    const data = reg.json?.result?.data;
    if (!data?.accessToken) throw new Error(`could not register ${this.account.handle} (${reg.status}): ${refusalText(reg)}`);
    this.adopt(data);
    return 'created';
  }
  async query(mod, proc, input, bearer = null) {
    return this.http(
      'GET',
      `/api/${mod}/trpc/${proc}${input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`}`,
      undefined,
      true,
      bearer,
    );
  }
  async mutate(mod, proc, input, bearer = null) {
    return this.http('POST', `/api/${mod}/trpc/${proc}`, input ?? {}, true, bearer);
  }
}

export function refusalText(res) {
  const e = res.json?.error;
  if (e) return `${e.message ?? e.json?.message ?? ''} [${e.data?.code ?? e.json?.data?.code ?? res.status}]`.trim();
  return res.text.slice(0, 300);
}

function loadFriend(p) {
  const have = readJson(p.accounts, {})?.friend;
  const friend = have?.password ? have : { ...FRIEND, password: crypto.randomBytes(18).toString('base64url'), userId: null };
  return friend;
}
function saveFriend(p, friend) {
  writePrivate(p.accounts, { kind: 'intafaced-local-test-world-accounts', label: 'LOCAL TEST account, not a real person', friend });
}

async function ensureFriendSpaces(client, assets, log) {
  const list = await client.query('bank', 'spaces.list', { limit: 200 });
  const rows = list.json?.result?.data;
  if (!Array.isArray(rows)) throw new Error(`friend spaces.list refused (${list.status}): ${refusalText(list)}`);
  for (const asset of assets) {
    if (rows.some((s) => s.assetId === asset && s.kind === 'primary')) continue;
    const created = await client.mutate('bank', 'spaces.create', { assetId: asset, name: 'Test wallet' });
    if (!created.json?.result?.data?.id)
      throw new Error(`friend spaces.create ${asset} refused (${created.status}): ${refusalText(created)}`);
    log(`friend: created ${asset} space (primary + "Test wallet") through svc-bank`);
  }
  const again = await client.query('bank', 'spaces.list', { limit: 200 });
  return again.json?.result?.data ?? [];
}

async function friendSend(client, fromSpaceId, toUserId, amount, transferId) {
  const res = await client.mutate('bank', 'transfers.toUser', { transferId, fromSpaceId, toUserId, amount });
  const data = res.json?.result?.data;
  if (data?.ledgerTxId) return { ok: true, ledgerTxId: data.ledgerTxId };
  return { ok: false, refusal: refusalText(res), status: res.status };
}

function runWelcomePass({ secrets, state, log, onlyUserIds }) {
  const users = listUsers(secrets).filter((u) => !onlyUserIds || onlyUserIds.has(u.id));
  const ledgerAssets = listLedgerAssets(secrets);
  const done = new Set(state.welcomed ?? []);
  const todo = pendingWelcomes({ users, ledgerAssets, done });
  let credited = 0;
  let failed = 0;
  let firstError = null;
  for (const w of todo) {
    const r = fundViaStack(w.userId, w.asset, w.amount, w.ref);
    if (!r.ok) {
      failed += 1;
      firstError ??= r.text.replace(/\s+/g, ' ').slice(0, 240);
      const key = `${w.ref}`;
      if (!state._warned?.has(key)) {
        (state._warned ??= new Set()).add(key);
        log(`welcome FAILED ${w.amount} ${w.asset} -> ${w.handle}: ${r.text.replace(/\s+/g, ' ').slice(0, 240)}`);
      }
      continue;
    }
    done.add(doneKey(w.userId, w.asset));
    credited += 1;
    log(
      `welcome ${w.amount} ${w.asset} -> ${w.handle} (${w.userId}) ledger tx ${r.txId ?? '?'} ref LOCAL-TEST-${w.ref} [TEST FUNDS, not real money]`,
    );
  }
  state.welcomed = [...done];
  return { credited, users, failed, firstError };
}

const saveState = (p, state) => {
  writePrivate(p.state, Object.fromEntries(Object.entries(state).filter(([k]) => !k.startsWith('_'))));
};

async function friendReplyPass({ secrets, p, state, log, skipUserIds }) {
  const friend = state._friend;
  if (!friend?.userId) return;
  const incoming = listIncoming(secrets, friend.userId, state.returnCursor ?? 0);
  const plan = planReturns({
    incoming,
    friendId: friend.userId,
    cursor: state.returnCursor ?? 0,
    answered: new Set(state.answered ?? []),
    skipUserIds,
  });
  if (plan.length === 0) return;
  const client = state._friendClient;
  const spaces = await ensureFriendSpaces(client, [...new Set(plan.map((r) => r.asset))], log);
  for (const r of plan) {
    const from = spaces.find((s) => s.assetId === r.asset && s.kind === 'primary');
    if (!from) {
      log(`friend: no ${r.asset} space to send back ${r.amount} from (tx ${r.txId})`);
      continue;
    }
    const out = await friendSend(client, from.id, r.fromUserId, r.amount, r.transferId);
    if (out.ok) {
      (state.answered ??= []).push(r.txId);
      log(
        `friend sent back ${r.amount} ${r.asset} to ${r.fromUserId} (answering ledger tx ${r.txId}) -> ledger tx ${out.ledgerTxId} [TEST transfer]`,
      );
    } else if (!state._warned?.has(r.txId)) {
      (state._warned ??= new Set()).add(r.txId);
      log(`friend could NOT send back ${r.amount} ${r.asset} to ${r.fromUserId}: ${out.refusal}`);
    }
  }
  const handled = plan.filter((r) => (state.answered ?? []).includes(r.txId));
  const lowestOpen = plan.find((r) => !(state.answered ?? []).includes(r.txId));
  state.returnCursor = lowestOpen ? lowestOpen.seq - 1 : Math.max(state.returnCursor ?? 0, ...handled.map((r) => r.seq));
}

async function verifyPass({ secrets, state, log }) {
  if (state._kycRetryAt && Date.now() < state._kycRetryAt) return;
  if (pendingKycCount(secrets) === 0) return;
  try {
    state._gates ??= await makeGatesContext({ log });
    const rows = await approvePending(state._gates);
    if (rows.some((r) => !r.ok)) state._kycRetryAt = Date.now() + 60_000;
  } catch (err) {
    state._kycRetryAt = Date.now() + 60_000;
    log(`verify pass failed (will retry in 60 s): ${String(err.message ?? err).slice(0, 240)}`);
  }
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

async function cmdWatch() {
  const { paths: p } = guard();
  assertActiveLocalStack({ stateDir: p.stateDir, services: ['edge', 'identity', 'ledger', 'bank'] });
  if (stackCustodyOff(p.stateDir))
    die(custodyOffRefusal('the welcome-funds watcher (welcome deposits to each new person, a friend who sends money back)'), 3);
  const log = makeLogger(p.log);
  const secrets = readJson(p.secrets, null);
  if (!secrets) die('secrets.json missing in the local stack state directory');
  const prior = readJson(p.pidFile, null);
  if (prior?.pid && prior.pid !== process.pid) {
    try {
      process.kill(prior.pid, 0);
      die(`already running (pid ${prior.pid})`);
    } catch (err) {
      if (err.code === 'EPERM') die(`already running (pid ${prior.pid})`);
    }
  }
  writePrivate(p.pidFile, { pid: process.pid, startedAt: nowIso(), label: LABEL });
  const state = readJson(p.state, {});
  let stop = false;
  const bye = () => {
    stop = true;
  };
  process.on('SIGINT', bye);
  process.on('SIGTERM', bye);
  log(`watch started (pid ${process.pid}). ${LABEL}. Welcome: ${JSON.stringify(WELCOME_AMOUNTS)}`);

  while (!stop) {
    try {
      const { users } = runWelcomePass({ secrets, state, log });
      await verifyPass({ secrets, state, log });
      const acct = readJson(p.accounts, {})?.friend;
      if (acct?.password) {
        const friend = { ...acct };
        if (!state._friendClient) {
          state._friend = friend;
          state._friendClient = new EdgeClient(friend);
          await state._friendClient.login();
          if (state.returnCursor === undefined) state.returnCursor = maxTxSeq(secrets);
          log(`friend ${friend.handle} online; answering payments after ledger seq ${state.returnCursor}`);
        }
        const skip = new Set(users.filter((u) => isSkippedAccount(u.handle)).map((u) => u.id));
        await friendReplyPass({ secrets, p, state, log, skipUserIds: skip });
      }
      saveState(p, state);
    } catch (err) {
      log(`tick error: ${String(err.message ?? err).slice(0, 300)}`);
    }
    for (let waited = 0; waited < POLL_MS && !stop; waited += 250) await sleep(250);
  }
  try {
    fs.rmSync(p.pidFile);
  } catch {}
  log('watch stopped');
}

async function cmdSeed() {
  const { paths: p } = guard();
  assertActiveLocalStack({ stateDir: p.stateDir, services: ['edge', 'identity', 'ledger', 'bank'] });
  if (stackCustodyOff(p.stateDir)) die(custodyOffRefusal('the TEST world seed (welcome deposits and person-to-person transfers)'), 3);
  const log = makeLogger(p.log);
  const secrets = readJson(p.secrets, null);
  if (!secrets) die('secrets.json missing in the local stack state directory');
  const state = readJson(p.state, {});

  const friend = loadFriend(p);
  saveFriend(p, friend);
  const client = new EdgeClient(friend);
  const how = await client.ensureAccount();
  saveFriend(p, friend);
  log(`friend ${friend.handle} ${how} (${friend.userId}); credentials in ${p.accounts} (mode 600)`);

  const welcome = runWelcomePass({ secrets, state, log });
  saveState(p, state);
  log(`welcome pass credited ${welcome.credited} line(s)`);

  const ledgerAssets = new Set(listLedgerAssets(secrets));
  const assets = Object.keys(WELCOME_AMOUNTS).filter((a) => ledgerAssets.has(a));
  const founder = pickFounder(listUsers(secrets));
  if (!founder) die('no non-test user registered yet; register in the app first, then re-run seed');
  log(`recipient: newest non-test user ${founder.handle} (${founder.id}, registered ${founder.createdAt})`);
  let spaces;
  try {
    spaces = await ensureFriendSpaces(client, assets, log);
  } catch (err) {
    const probe = await friendSend(client, '00000000-0000-4000-8000-000000000000', founder.id, '1', 'world-probe-0000');
    log(`seed BLOCKED at svc-bank: ${String(err.message).slice(0, 400)}`);
    log(`seed BLOCKED probe of transfers.toUser (Send): ${probe.refusal ?? 'unexpectedly accepted'}`);
    console.log(
      `\nseed: BLOCKED. Welcome funds were credited, but Bank refuses this account, so no transfer was attempted.\n  ${err.message}`,
    );
    process.exitCode = 3;
    return;
  }

  const results = [];
  for (const [i, t] of SEED_TRANSFERS.entries()) {
    const from = spaces.find((s) => s.assetId === t.asset && s.kind === 'primary');
    if (!from) {
      results.push({ ...t, ok: false, refusal: `friend has no ${t.asset} space` });
      continue;
    }
    const out = await friendSend(client, from.id, founder.id, t.amount, seedTransferId(founder.id, i + 1));
    results.push({ ...t, ...out });
    log(
      out.ok
        ? `seed: ${t.amount} ${t.asset} "${t.label}" -> ${founder.handle} ledger tx ${out.ledgerTxId}`
        : `seed REFUSED ${t.amount} ${t.asset} "${t.label}": ${out.refusal}`,
    );
  }
  const ok = results.filter((r) => r.ok).length;
  console.log(`\nseed: ${ok}/${results.length} transfers settled. ${LABEL}`);
  for (const r of results)
    console.log(`  ${r.ok ? 'OK     ' : 'REFUSED'} ${r.amount} ${r.asset} "${r.label}"  ${r.ok ? `ledger tx ${r.ledgerTxId}` : r.refusal}`);
  if (ok < results.length) process.exitCode = 3;
}

function cmdStatus() {
  const { paths: p } = guard();
  const state = readJson(p.state, {});
  const running = readJson(p.pidFile, null);
  console.log(
    JSON.stringify(
      {
        label: LABEL,
        watcherPid: running?.pid ?? null,
        welcomedLines: (state.welcomed ?? []).length,
        answered: (state.answered ?? []).length,
        returnCursor: state.returnCursor ?? null,
        friend: readJson(p.accounts, {})?.friend?.handle ?? null,
      },
      null,
      2,
    ),
  );
}

export const POPULATE_PREFIX = 'LOCAL-TEST-';
export const POPULATE_LABEL = 'LOCAL TEST';
export const DEFAULT_LOGIN_FILE = path.join(os.homedir(), '.codex', 'context', 'work', 'TEST-LOGIN.md');

export const populateRef = (name) => `${POPULATE_PREFIX}${name}`;

export function populateUuid(name) {
  const h = crypto.createHash('sha256').update(`local-test-populate:${name}`).digest('hex');
  const variant = ((Number.parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export const populateTransferId = (kind, userId, n) => `${POPULATE_PREFIX}${kind}-${String(userId).slice(0, 8)}-${n}`;

export function parseLoginFile(text) {
  const email = /^\s*Email:\s*(\S+)\s*$/im.exec(String(text))?.[1];
  const password = /^\s*Password:\s*(\S+)\s*$/im.exec(String(text))?.[1];
  return email && password ? { email, password } : null;
}

export const POPULATE_SPACES = [
  { key: 'savings', name: 'Savings (test)', assetId: 'USDT', goalTarget: '2000' },
  { key: 'travel', name: 'Travel (test)', assetId: 'USDT', goalTarget: '600' },
  { key: 'rainy', name: 'Rainy day, locked 90 days (test)', assetId: 'USDT', goalTarget: '1000', lockDays: 90 },
  { key: 'btc', name: 'Bitcoin stash (test)', assetId: 'BTC', goalTarget: '0.01' },
];

export const POPULATE_TRANSFERS = [
  { n: 1, from: 'primary:USDT', to: 'savings', amount: '300', label: 'Monthly saving — test' },
  { n: 2, from: 'primary:USDT', to: 'travel', amount: '120', label: 'Trip fund — test' },
  { n: 3, from: 'savings', to: 'travel', amount: '40', label: 'Top up travel from savings — test' },
  { n: 4, from: 'primary:USDT', to: 'rainy', amount: '50', label: 'Rainy day — test' },
];

export const POPULATE_FRIEND_TO_USER = [
  { n: 1, asset: 'USDT', amount: '25', label: 'Lunch — test' },
  { n: 2, asset: 'USDT', amount: '50', label: 'Rent split — test' },
  { n: 3, asset: 'BTC', amount: '0.001', label: 'Test transfer' },
];
export const POPULATE_USER_TO_FRIEND = [{ n: 1, asset: 'USDT', amount: '5', label: 'Coffee, paying back — test' }];

export function planSpaces(existing, specs = POPULATE_SPACES) {
  const have = new Set(existing.map((s) => s.name));
  return specs.filter((s) => !have.has(s.name));
}

const resolveSpaceRef = (ref, spaces, specs) => {
  if (ref.startsWith('primary:')) return spaces.find((s) => s.kind === 'primary' && s.assetId === ref.slice(8))?.id ?? null;
  const spec = specs.find((s) => s.key === ref);
  return spec ? (spaces.find((s) => s.name === spec.name)?.id ?? null) : null;
};

export function planInternalTransfers({ userId, spaces, specs = POPULATE_SPACES, transfers = POPULATE_TRANSFERS }) {
  const plan = [];
  const skipped = [];
  for (const t of transfers) {
    const fromSpaceId = resolveSpaceRef(t.from, spaces, specs);
    const toSpaceId = resolveSpaceRef(t.to, spaces, specs);
    if (!fromSpaceId || !toSpaceId) skipped.push({ ...t, reason: `missing space ${!fromSpaceId ? t.from : t.to}` });
    else plan.push({ ...t, transferId: populateTransferId('xfer', userId, t.n), fromSpaceId, toSpaceId });
  }
  return { plan, skipped };
}

export function toScaled(str, dp) {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(str));
  if (!m) throw new Error(`not a plain decimal: "${str}"`);
  const frac = (m[3] ?? '').padEnd(dp, '0').slice(0, dp);
  const v = BigInt(m[2]) * 10n ** BigInt(dp) + BigInt(frac || '0');
  return m[1] ? -v : v;
}
export function fromScaled(v, dp) {
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const base = 10n ** BigInt(dp);
  const whole = abs / base;
  const frac = dp === 0 ? '' : (abs % base).toString().padStart(dp, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`;
}
export function shiftPrice(price, bps, decimals) {
  const dp = Math.max(decimals, 8);
  const scaled = (toScaled(price, dp) * BigInt(10_000 + bps)) / 10_000n;
  const unit = 10n ** BigInt(dp - decimals);
  return fromScaled((scaled / unit) * unit, dp);
}

export function planAlerts({ marks, existing = [], wanted }) {
  const have = new Set(existing.map((a) => `${a.marketId}:${a.direction}:${a.targetPrice}`));
  const out = [];
  for (const w of wanted) {
    const m = marks[w.symbol];
    if (!m?.marketId || !m.last) continue;
    const targetPrice = shiftPrice(m.last, w.bps, w.decimals);
    const row = { symbol: w.symbol, marketId: m.marketId, direction: w.direction, targetPrice };
    if (!have.has(`${m.marketId}:${w.direction}:${targetPrice}`)) out.push(row);
  }
  return out;
}
export const ACADEMY_PATHS = ['foundations', 'markets'];
export const POPULATE_ALERTS = [
  { symbol: 'BTC/USDT', direction: 'above', bps: 500, decimals: 0 },
  { symbol: 'BTC/USDT', direction: 'below', bps: -500, decimals: 0 },
  { symbol: 'ETH/USDT', direction: 'above', bps: 500, decimals: 0 },
];

export function planAcademyProgress({ requiredItemSlugs, take = 4 }) {
  return requiredItemSlugs.slice(0, Math.max(0, Math.min(take, requiredItemSlugs.length - 1)));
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

export const MERCHANT_LEGAL_NAME = 'Test Data Coffee Co';
export const MERCHANT_DISPLAY_NAME = 'TEST DATA';
export const MERCHANT_KYB_REF = 'LOCAL-TEST-kyb-test-data-coffee';
export const MERCHANT_CUSTOMERS = [
  { key: 'ada', ref: 'LOCAL-TEST-customer-ada' },
  { key: 'ben', ref: 'LOCAL-TEST-customer-ben' },
  { key: 'cia', ref: 'LOCAL-TEST-customer-cia' },
];
export const MERCHANT_PAYMENTS = [
  { n: 1, amount: '4.50', customer: 'ada', want: 'created' },
  { n: 2, amount: '6.00', customer: 'ada', want: 'authorized' },
  { n: 3, amount: '12.00', customer: 'ben', want: 'captured' },
  { n: 4, amount: '3.00', customer: 'ben', want: 'failed' },
  { n: 5, amount: '8.00', customer: 'cia', want: 'refunded' },
  { n: 6, amount: '5.50', customer: 'cia', want: 'created' },
  { n: 7, amount: '18.00', customer: 'ada', want: 'captured' },
  { n: 8, amount: '2.50', customer: 'ben', want: 'created' },
  { n: 9, amount: '20.00', customer: 'ada', want: 'captured' },
  { n: 10, amount: '18.00', customer: 'ben', want: 'captured' },
];
export const MERCHANT_PAYOUT_PAYMENT_N = 9;
export const MERCHANT_LINKS = [
  { key: 'counter', label: 'TEST DATA — counter', amount: '4.50' },
  { key: 'online', label: 'TEST DATA — online', amount: '12.00' },
];
export const MERCHANT_INVOICES = [
  { n: 1, amount: '15.00', customer: 'ada', description: 'TEST DATA invoice — beans' },
  { n: 2, amount: '7.50', customer: 'ben', description: 'TEST DATA invoice — catering' },
];
export const MERCHANT_SUBSCRIPTION = {
  customer: 'cia',
  amount: '9.00',
  cadence: 'monthly',
  path: 'crypto_invoice',
  startsAt: '2026-10-17T00:00:00.000Z',
};
export const MERCHANT_SANDBOX_DECLINE_TOKEN = 'tok_decline';

export const merchantPaymentId = (userId, n) => populateUuid(`merchant-payment-${userId}-${n}`);
export const merchantInvoiceId = (userId, n) => populateUuid(`merchant-invoice-${userId}-${n}`);
export const merchantRefundId = (userId, n) => populateRef(`refund-${String(userId).slice(0, 8)}-${n}`);
export const merchantSubscriptionKey = (userId) => populateRef(`sub-${String(userId).slice(0, 8)}`);

export function publishedStarterFeeBps(env = process.env) {
  const raw = env.PAY_MERCHANT_STARTER_FEE_BPS;
  if (raw === undefined || String(raw).trim() === '') return null;
  if (!/^\d+$/.test(String(raw).trim())) return null;
  const n = Number(String(raw).trim());
  if (!Number.isSafeInteger(n) || n < 0 || n > 10_000) return null;
  return n;
}

export function isPayScopeRefusal(refusal) {
  return /Scope "pay:(onboard|read|write|refund|payout)" is required|merchant_pay_scope_grant_unpublished/i.test(String(refusal ?? ''));
}

const customerRef = (key) => MERCHANT_CUSTOMERS.find((c) => c.key === key)?.ref ?? null;

export function planMerchantPopulate({
  userId,
  scopeDenied = false,
  merchant = null,
  publishedFeeBps = null,
  sandboxRail = false,
  payments = [],
  linkLabels = [],
  invoiceDescriptions = [],
  mandateCustomerIds = [],
  hasSubscription = false,
  teamUserIds = [],
  friendUserId = null,
}) {
  if (scopeDenied) return { stop: 'pay-scope-unpublished', actions: [] };
  if (!merchant && publishedFeeBps == null) return { stop: 'starter-fee-unconfigured', actions: [] };
  const actions = [];
  if (!merchant) {
    actions.push({
      kind: 'create-merchant',
      legalName: MERCHANT_LEGAL_NAME,
      displayName: MERCHANT_DISPLAY_NAME,
      feeBps: publishedFeeBps,
    });
  }
  const kyb = merchant?.kybStatus ?? 'none';
  if (kyb === 'none' || kyb === 'rejected') actions.push({ kind: 'submit-kyb', kybRef: MERCHANT_KYB_REF });
  if (kyb !== 'approved') actions.push({ kind: 'decide-kyb' });
  const havePay = new Map(payments.map((p) => [p.id, p.status]));
  for (const spec of MERCHANT_PAYMENTS) {
    const id = merchantPaymentId(userId, spec.n);
    const ref = customerRef(spec.customer);
    const status = havePay.get(id) ?? null;
    if (!status) {
      actions.push({
        kind: 'create-payment',
        id,
        amount: spec.amount,
        customerRef: ref,
        rail: sandboxRail ? 'card-sandbox' : 'crypto-native',
        method: sandboxRail ? 'card' : 'crypto',
        want: spec.want,
      });
    }
    if (!sandboxRail || spec.want === 'created') continue;
    const at = status ?? 'created';
    if (at === 'refunded' || at === 'failed') continue;
    if (spec.want === 'failed') {
      if (at === 'created') actions.push({ kind: 'authorize-payment', id, decline: true });
      continue;
    }
    if (at === 'created') actions.push({ kind: 'authorize-payment', id, decline: false });
    if (spec.want === 'authorized') continue;
    if (at === 'created' || at === 'authorized') actions.push({ kind: 'capture-payment', id });
    if (spec.want === 'refunded' && at !== 'refunded') {
      actions.push({ kind: 'refund-payment', id, amount: spec.amount, refundId: merchantRefundId(userId, spec.n) });
    }
  }
  const labels = new Set(linkLabels);
  for (const spec of MERCHANT_LINKS) {
    if (!labels.has(spec.label)) actions.push({ kind: 'create-link', label: spec.label, amount: spec.amount });
  }
  const described = new Set(invoiceDescriptions);
  for (const spec of MERCHANT_INVOICES) {
    if (described.has(spec.description)) continue;
    actions.push({
      kind: 'create-invoice',
      requestId: merchantInvoiceId(userId, spec.n),
      amount: spec.amount,
      customerRef: customerRef(spec.customer),
      description: spec.description,
    });
  }
  const subRef = customerRef(MERCHANT_SUBSCRIPTION.customer);
  const mandateKnown = mandateCustomerIds.includes(subRef);
  if (!mandateKnown || !hasSubscription) {
    actions.push({
      kind: 'ensure-subscription',
      customerRef: subRef,
      amount: MERCHANT_SUBSCRIPTION.amount,
      cadence: MERCHANT_SUBSCRIPTION.cadence,
      path: MERCHANT_SUBSCRIPTION.path,
      startsAt: MERCHANT_SUBSCRIPTION.startsAt,
      idempotencyKey: merchantSubscriptionKey(userId),
    });
  }
  if (!friendUserId) actions.push({ kind: 'skip-invite', reason: 'test_friend is not registered' });
  else if (!teamUserIds.includes(friendUserId)) {
    actions.push({ kind: 'invite', userId: friendUserId, role: 'viewer', label: MERCHANT_DISPLAY_NAME });
  }
  return { stop: null, actions };
}

export const MERCHANT_SETTLEMENT_ASSET = 'USDT';
const MERCHANT_SETTLED_STATUSES = new Set(['captured', 'settled', 'disputed']);
export const MERCHANT_DISPUTE = { n: 3, reasonCode: 'LOCAL-TEST product_not_received' };
export const merchantDisputeId = (userId) => populateRef(`dispute-${String(userId).slice(0, 8)}-${MERCHANT_DISPUTE.n}`);
export const OPEN_DISPUTE_ACTION = 'pay.fraud_open_dispute';
const PAYOUT_REQUEST_LIVE_STATUSES = new Set(['pending', 'approved', 'consumed']);
export const MERCHANT_PAYOUT_FALLBACK_RAIL = 'crypto-native';

export function utcDayLabel(iso) {
  const t = Date.parse(String(iso ?? ''));
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
}

export function merchantSettlementWindows(userId, payments) {
  const byId = new Map((payments ?? []).map((p) => [p.id, p]));
  const days = new Set();
  for (const spec of MERCHANT_PAYMENTS) {
    if (spec.want !== 'captured') continue;
    const p = byId.get(merchantPaymentId(userId, spec.n));
    if (!p || !MERCHANT_SETTLED_STATUSES.has(p.status)) continue;
    const day = utcDayLabel(p.createdAt);
    if (day) days.add(day);
  }
  return [...days].sort();
}

export function planMerchantSettlement({ windows, settlements, assetId = MERCHANT_SETTLEMENT_ASSET }) {
  const have = new Map();
  for (const s of settlements ?? []) if (s.assetId === assetId) have.set(s.window, s);
  const run = [];
  const exists = [];
  for (const window of windows ?? []) {
    if (have.has(window)) exists.push(have.get(window));
    else run.push(window);
  }
  return { run, exists };
}

export function planMerchantPayoutRequest({ settlements, approvals }) {
  const target =
    [...(settlements ?? [])]
      .filter((s) => s.status === 'posted' && Number(s.net) > 0)
      .sort((a, b) => String(a.window).localeCompare(String(b.window)))[0] ?? null;
  if (!target) return { target: null, existing: null };
  const existing = (approvals ?? []).find((a) => a.settlementId === target.id && PAYOUT_REQUEST_LIVE_STATUSES.has(a.status)) ?? null;
  return { target, existing };
}

export const MERCHANT_REFUND = { n: 10, amount: '3.00' };
export const MERCHANT_REFUND_ATTEMPTS = 3;
export const merchantRefundAttemptId = (userId, n, attempt) =>
  attempt <= 1 ? merchantRefundId(userId, n) : `${merchantRefundId(userId, n)}-r${attempt}`;

export const MERCHANT_PAYOUT_DESTINATION = {
  railId: MERCHANT_PAYOUT_FALLBACK_RAIL,
  kind: 'crypto',
  ref: `0x${crypto.createHash('sha256').update('LOCAL-TEST merchant payout destination, no key exists').digest('hex').slice(0, 40)}`,
};
export const MERCHANT_CHECKER_ROLE = 'finance';
const CHECKER_ROLES_THAT_APPROVE = new Set(['finance', 'admin']);
const CHECKER_REASON = 'LOCAL TEST checker approval of the TEST DATA payout';

export function planMerchantRefund({ userId, payments, attempt = 1 }) {
  const paymentId = merchantPaymentId(userId, MERCHANT_REFUND.n);
  const refundId = merchantRefundAttemptId(userId, MERCHANT_REFUND.n, attempt);
  const payment = (payments ?? []).find((p) => p.id === paymentId);
  if (!payment) return { kind: 'skip', paymentId, refundId, reason: 'the payment to refund does not exist yet' };
  if (Number(payment.refundedAmount) >= Number(MERCHANT_REFUND.amount)) {
    return { kind: 'exists', paymentId, refundId, refunded: payment.refundedAmount };
  }
  if (payment.status !== 'captured' && payment.status !== 'settled') {
    return { kind: 'skip', paymentId, refundId, reason: `the payment is ${payment.status}, only a captured payment is refunded` };
  }
  return { kind: 'refund', paymentId, refundId, amount: MERCHANT_REFUND.amount };
}

export function planPayoutDestination({ destinations, spec = MERCHANT_PAYOUT_DESTINATION }) {
  const have = (destinations ?? []).find((d) => d.railId === spec.railId) ?? null;
  if (!have) return { kind: 'set', spec };
  if (have.state === 'held') return { kind: 'wait', destination: have, activatesAt: have.activatesAt };
  if (have.state === 'unverified') return { kind: 'unverified', destination: have };
  return { kind: 'exists', destination: have };
}

export const DESTINATION_HOLD_WAIT_MS = 120_000;

async function waitDestinationActive(ctx, merchantId, railId, activatesAt) {
  const deadline = Date.now() + DESTINATION_HOLD_WAIT_MS;
  const until = Date.parse(activatesAt ?? '');
  if (Number.isFinite(until)) await sleep(Math.max(0, Math.min(until - Date.now(), DESTINATION_HOLD_WAIT_MS)));
  for (;;) {
    const read = await call(ctx.user, 'q', 'pay', 'merchant.payoutDestinations.list', { merchantId, limit: 50 });
    if (!read.ok) return { ok: false, refusal: describeMoneyRefusal(read.refusal) };
    const row = (read.data.items ?? []).find((d) => d.railId === railId);
    if (row?.state === 'active') return { ok: true, destination: row };
    if (Date.now() >= deadline) return { ok: false, refusal: `the destination still reads ${row?.state ?? 'missing'} after the hold` };
    await sleep(1_000);
  }
}

export function planMerchantPayoutStage({ settlements, approvals, window }) {
  const target =
    (settlements ?? []).find(
      (s) => s.window === window && (s.status === 'posted' || s.status === 'paid_out' || s.status === 'failed') && Number(s.net) > 0,
    ) ?? null;
  if (!target) return { stage: 'none', target: null, approval: null };
  if (target.status === 'paid_out') return { stage: 'sent', target, approval: null };
  if (target.status === 'failed') return { stage: 'failed', target, approval: null };
  const mine = (approvals ?? []).filter((a) => a.settlementId === target.id && PAYOUT_REQUEST_LIVE_STATUSES.has(a.status));
  const approved = mine.find((a) => a.status === 'approved') ?? mine.find((a) => a.status === 'consumed') ?? null;
  if (approved) return { stage: 'send', target, approval: approved };
  const pending = mine.find((a) => a.status === 'pending') ?? null;
  if (pending) return { stage: pending.checkerUserId ? 'founders' : 'decide', target, approval: pending };
  return { stage: 'request', target, approval: null };
}

export function planPayoutChecker({ members, checkerUserId }) {
  const row = (members ?? []).find((m) => m.userId === checkerUserId) ?? null;
  if (!row) return { kind: 'invite' };
  if (row.status === 'invited') return { kind: 'accept', memberId: row.memberId };
  if (row.status === 'active') {
    return CHECKER_ROLES_THAT_APPROVE.has(row.role) ? { kind: 'ready', role: row.role } : { kind: 'wrong-role', role: row.role };
  }
  return { kind: 'unavailable', status: row.status };
}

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

export const MERCHANT_TIER_ARCHETYPE = 'standard';
const localTestTier = ({ id, name, approve, founder, payout, beneficiaries, intake }) => ({
  id,
  name,
  archetype: MERCHANT_TIER_ARCHETYPE,
  caps: [
    { kind: 'daily_payout', assetCode: MERCHANT_SETTLEMENT_ASSET, limit: payout },
    { kind: 'beneficiaries_per_day', limit: beneficiaries },
    { kind: 'per_payment', assetCode: MERCHANT_SETTLEMENT_ASSET, limit: intake.perPayment },
    { kind: 'daily_intake', assetCode: MERCHANT_SETTLEMENT_ASSET, limit: intake.daily },
    { kind: 'monthly_intake', assetCode: MERCHANT_SETTLEMENT_ASSET, limit: intake.monthly },
  ],
  reserve: null,
  approvalThresholds: [{ assetCode: MERCHANT_SETTLEMENT_ASSET, amount: approve }],
  founderThresholds: [{ assetCode: MERCHANT_SETTLEMENT_ASSET, amount: founder }],
  approvalTtlSeconds: 86_400,
  merchantVisible: true,
});
export const MERCHANT_TIERS = [
  {
    assign: true,
    tier: localTestTier({
      id: 'local-test-tier',
      name: 'LOCAL TEST tier',
      approve: '10',
      founder: '1000',
      payout: '500',
      beneficiaries: 500,
      intake: { perPayment: '1000', daily: '10000', monthly: '100000' },
    }),
  },
  {
    assign: false,
    tier: localTestTier({
      id: 'local-test-tier-2',
      name: 'LOCAL TEST tier 2',
      approve: '100',
      founder: '5000',
      payout: '5000',
      beneficiaries: 5000,
      intake: { perPayment: '10000', daily: '100000', monthly: '1000000' },
    }),
  },
];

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
export function tierChangeHash(target, expectedVersion) {
  return `sha256:${crypto.createHash('sha256').update(canonicalJson({ target, expectedVersion })).digest('hex')}`;
}
export const defineTierTarget = (tier) => ({ scope: 'tier', change: { kind: 'upsert_tier', tier } });
export const assignTierTarget = (merchantId, tierId, archetypeId = MERCHANT_TIER_ARCHETYPE) => ({
  scope: 'merchant',
  merchantId,
  change: { kind: 'set_tier', tierId, archetypeId },
});
export const tierDefineRequestId = (tierId, expectedVersion) => populateUuid(`merchant-tier-define-${tierId}-v${expectedVersion}`);
export const tierRedefineRequestId = (tier, expectedVersion) =>
  populateUuid(
    `merchant-tier-redefine-${tier.id}-v${expectedVersion}-${crypto.createHash('sha256').update(canonicalJson(tier)).digest('hex').slice(0, 16)}`,
  );
export const tierPricingLayerRequestId = (tierId, expectedVersion, rules) =>
  populateUuid(
    `merchant-tier-layer-${tierId}-v${expectedVersion}-${crypto.createHash('sha256').update(canonicalJson(rules)).digest('hex').slice(0, 16)}`,
  );
export const tierAssignRequestId = (merchantId, tierId, expectedVersion) =>
  populateUuid(`merchant-tier-assign-${merchantId}-${tierId}-v${expectedVersion}`);

const capLimit = (limit) => {
  const [whole, frac = ''] = String(limit).split('.');
  const f = frac.replace(/0+$/, '');
  return f ? `${BigInt(whole)}.${f}` : `${BigInt(whole)}`;
};
const sameCaps = (a, b) => {
  const key = (c) => (c.kind === 'beneficiaries_per_day' ? c.kind : `${c.kind}:${c.assetCode}`);
  const val = (c) => capLimit(c.limit);
  const ma = new Map((a ?? []).map((c) => [key(c), val(c)]));
  const mb = new Map((b ?? []).map((c) => [key(c), val(c)]));
  return ma.size === mb.size && [...ma].every(([k, v]) => mb.get(k) === v);
};

export function planTierDefinition({ listed, tier }) {
  const have = (listed ?? []).find((t) => t.id === tier.id || t.name === tier.name) ?? null;
  if (!have) return { kind: 'define', expectedVersion: '0' };
  const same =
    have.id === tier.id &&
    have.name === tier.name &&
    have.archetype === tier.archetype &&
    sameCaps(have.caps, tier.caps) &&
    (have.reserve ?? null) === null;
  if (same) return { kind: 'exists', tier: have };
  if (have.id === tier.id && have.name === tier.name) return { kind: 'redefine', tier: have, expectedVersion: String(have.version) };
  return { kind: 'differs', tier: have };
}

export function planTierAssignment({ profile, tierId, tierDefined }) {
  if (profile?.tierId === tierId) return { kind: 'exists' };
  if (profile?.tierId) return { kind: 'other', tierId: profile.tierId };
  if (!tierDefined) return { kind: 'skip', reason: 'the tier is not defined yet' };
  return { kind: 'assign', expectedVersion: String(profile?.version ?? '0') };
}

export function openDisputeApprovalFields({ disputeId, paymentId, merchantId, amount, assetId, reasonCode, markPaymentDisputed }) {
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

export function openDisputeHashedBody(input) {
  return { actionType: OPEN_DISPUTE_ACTION, ...openDisputeApprovalFields(input) };
}

export function openDisputePayloadHash(input) {
  return `sha256:${crypto
    .createHash('sha256')
    .update(JSON.stringify(openDisputeHashedBody(input)))
    .digest('hex')}`;
}

export function openDisputeApprovalSql(payloadHash) {
  if (!/^sha256:[0-9a-f]{64}$/.test(payloadHash)) throw new Error('dispute approval lookup refused: payload hash is not sha256');
  return `SELECT approval_id, operation_id, action_type, payload_hash, status, requester_id
            FROM identity.action_approvals
           WHERE action_type = '${OPEN_DISPUTE_ACTION}'
             AND payload_hash = '${payloadHash}'
             AND status IN ('PENDING', 'APPROVED')
             AND expires_at > now()
           ORDER BY created_at`;
}

export function planMerchantDispute({ userId, merchantId, payments, existing }) {
  const disputeId = merchantDisputeId(userId);
  if (existing) return { kind: 'exists', disputeId, dispute: existing };
  const paymentId = merchantPaymentId(userId, MERCHANT_DISPUTE.n);
  const payment = (payments ?? []).find((p) => p.id === paymentId);
  if (!payment) return { kind: 'skip', disputeId, reason: 'the payment to dispute does not exist yet' };
  if (payment.status !== 'captured' && payment.status !== 'settled') {
    return { kind: 'skip', disputeId, reason: `the payment is ${payment.status}, only a captured payment is disputed` };
  }
  if (!(Number(payment.capturedAmount) > 0)) return { kind: 'skip', disputeId, reason: 'the payment has no captured amount' };
  return {
    kind: 'open',
    disputeId,
    fields: { disputeId, paymentId, merchantId, amount: payment.capturedAmount, assetId: MERCHANT_SETTLEMENT_ASSET },
  };
}

export function planPairApproval({ pair, open, actionType, payloadHash, policyVersion, missing }) {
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

export const KYB_DECIDE_ACTION = 'pay.merchant_decide_kyb';
export const KYB_FOUNDERS_MISSING =
  'KYB pending: local test stack founder pair is not enrolled (pnpm local:stack seeds local_test_founder_a and local_test_founder_b; vault is founders.json in the stack state directory)';
const KYB_HASH_RE = /^sha256:[0-9a-f]{64}$/;
const DISPUTE_APPROVERS_MISSING =
  'dispute not opened: local test stack approver pair is not enrolled (pnpm local:stack seeds local_test_founder_a and local_test_founder_b, or two TEST operators in operators.json)';

export function kybDecideApprovalFields({ merchantId, decision, identityHash }) {
  return {
    decision,
    identityHash,
    merchantId,
  };
}

export function kybDecideHashedBody(input) {
  return { actionType: KYB_DECIDE_ACTION, ...kybDecideApprovalFields(input) };
}

export function kybDecidePayloadHash(input) {
  return `sha256:${crypto
    .createHash('sha256')
    .update(JSON.stringify(kybDecideHashedBody(input)))
    .digest('hex')}`;
}

export function enrolledLocalFounders(vault) {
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

export function founderVaultFiles({ stateDir } = {}) {
  return testStackFounderVaultFiles({ stateDir });
}

export function openKybApprovalSql(payloadHash) {
  if (!KYB_HASH_RE.test(payloadHash)) throw new Error('KYB approval lookup refused: payload hash is not sha256');
  return `SELECT approval_id, operation_id, action_type, payload_hash, status, requester_id
            FROM identity.action_approvals
           WHERE action_type = 'pay.merchant_decide_kyb'
             AND payload_hash = '${payloadHash}'
             AND status IN ('PENDING', 'APPROVED')
             AND expires_at > now()
           ORDER BY created_at`;
}

export function pickReusableKybApproval(rows, payloadHash) {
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

export function planKybFounderApproval({ founders, pending, merchantId, decision, identityHash, policyVersion }) {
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

export const RESULT_STATUSES = ['created', 'exists', 'refused', 'skipped', 'error'];

export function summarizeResults(results) {
  const total = Object.fromEntries(RESULT_STATUSES.map((s) => [s, 0]));
  const rooms = {};
  for (const r of results) {
    total[r.status] = (total[r.status] ?? 0) + 1;
    const room = (rooms[r.room] ??= Object.fromEntries(RESULT_STATUSES.map((s) => [s, 0])));
    room[r.status] = (room[r.status] ?? 0) + 1;
  }
  return { total, rooms };
}

export function parsePopulateArgs(argv) {
  const opts = { only: null, loginFile: DEFAULT_LOGIN_FILE, dryRun: false, verify: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--only')
      opts.only = String(argv[++i] ?? '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);
    else if (a === '--login-file') opts.loginFile = path.resolve(String(argv[++i] ?? ''));
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--verify') opts.verify = true;
    else throw new Error(`unknown option "${a}"`);
  }
  return opts;
}

export const POPULATE_STEPS = [
  'spaces',
  'transfers',
  'friend',
  'earn',
  'loans',
  'cards',
  'p2p',
  'alerts',
  'trade',
  'support',
  'academy',
  'academy-room',
  'referral',
  'blueprint',
  'quant',
  'market',
  'token',
  'agents',
  'merchant',
];

async function call(client, kind, mod, proc, input, bearer = null) {
  const res = kind === 'q' ? await client.query(mod, proc, input, bearer) : await client.mutate(mod, proc, input, bearer);
  if (res.status >= 200 && res.status < 300 && res.json && 'result' in res.json)
    return { ok: true, data: res.json.result.data, status: res.status };
  return { ok: false, refusal: refusalText(res), status: res.status };
}

async function restJson(client, route, body) {
  const res = await client.http(body === undefined ? 'GET' : 'POST', route, body, true);
  if (res.status >= 200 && res.status < 300) return { ok: true, data: res.json, status: res.status };
  return {
    ok: false,
    refusal: res.json?.message ? `${res.json.message} [${res.json.intafacedCode ?? res.status}]` : res.text.slice(0, 200),
    status: res.status,
  };
}

const oneLine = (x, n = 160) => String(x).replace(/\s+/g, ' ').slice(0, n);

async function populateSpacesStep(ctx) {
  const { user, record } = ctx;
  const listed = await call(user, 'q', 'bank', 'spaces.list', { limit: 200 });
  if (!listed.ok) return record('bank', 'spaces', 'refused', listed.refusal);
  const missing = planSpaces(listed.data);
  for (const spec of POPULATE_SPACES) {
    if (!missing.includes(spec)) {
      record('bank', `space "${spec.name}"`, 'exists', `${spec.assetId} space already there`);
      continue;
    }
    const input = { assetId: spec.assetId, name: spec.name, ...(spec.goalTarget ? { goalTarget: spec.goalTarget } : {}) };
    if (spec.lockDays) input.lockedUntil = new Date(Date.now() + spec.lockDays * 86_400_000).toISOString();
    const made = await call(user, 'm', 'bank', 'spaces.create', input);
    record(
      'bank',
      `space "${spec.name}"`,
      made.ok ? 'created' : 'refused',
      made.ok ? `${spec.assetId} space ${made.data.id}` : made.refusal,
    );
  }
  const again = await call(user, 'q', 'bank', 'spaces.list', { limit: 200 });
  ctx.spaces = again.ok ? again.data : listed.data;
}

async function populateTransfersStep(ctx) {
  const { user, record } = ctx;
  if (!ctx.spaces) ctx.spaces = (await call(user, 'q', 'bank', 'spaces.list', { limit: 200 })).data ?? [];
  const { plan, skipped } = planInternalTransfers({ userId: user.account.userId, spaces: ctx.spaces });
  for (const s of skipped) record('bank', `transfer #${s.n} ${s.label}`, 'skipped', s.reason);
  for (const t of plan) {
    const out = await call(user, 'm', 'bank', 'transfers.create', {
      transferId: t.transferId,
      fromSpaceId: t.fromSpaceId,
      toSpaceId: t.toSpaceId,
      amount: t.amount,
    });
    record(
      'bank',
      `transfer ${t.amount} "${t.label}"`,
      out.ok ? 'created' : 'refused',
      out.ok ? `ledger tx ${out.data.ledgerTxId}` : out.refusal,
    );
  }
}

async function gatesApi() {
  if (RUNTIME.script === STACK_SCRIPT) return gatesLocal;
  return import(pathToFileURL(path.join(path.dirname(RUNTIME.script), 'local-test-gates.mjs')).href);
}

export async function verifyFriend(ctx, friend, gates = undefined) {
  const { log, secrets } = ctx;
  gates ??= await (ctx.deps ?? WORLD_DEPS).gates();
  const gctx = await gates.makeContext({ log });
  const before = gates.listAccountsAndTiers(secrets);
  const submitted = await gates.submitOwnedAccounts(gctx, before);
  const after = gates.listAccountsAndTiers(secrets);
  const others = after.pending.filter((r) => r.userId !== friend.userId);
  if (others.length > 0)
    return {
      ok: false,
      why: `${others.length} other pending verification request(s) exist; populate approves only the friend's, so it stopped`,
    };
  const rows = await gates.approvePending(gctx, null, { userIds: [friend.userId] });
  const mine = rows.filter((r) => r.ok).length;
  return { ok: mine > 0 || submitted.some((x) => x.ok) || after.approved.get(friend.userId)?.has('full'), why: `${mine} approved` };
}

async function populateFriendStep(ctx) {
  const { user, record, p, secrets, log } = ctx;
  const friend = loadFriend(p);
  saveFriend(p, friend);
  const client = new EdgeClient(friend);
  let how;
  try {
    how = await client.ensureAccount();
  } catch (err) {
    return record('bank', 'test_friend account', 'refused', oneLine(err.message));
  }
  saveFriend(p, friend);
  record(
    'bank',
    'test_friend account',
    how === 'created' ? 'created' : 'exists',
    `${friend.handle} (${friend.userId}), credentials in ${p.accounts} (mode 600)`,
  );
  ctx.friend = { account: friend, client };

  const state = readJson(p.state, {});
  const welcome = runWelcomePass({ secrets, state, log, onlyUserIds: new Set([friend.userId]) });
  saveState(p, state);
  record(
    'bank',
    'test_friend funds',
    welcome.failed > 0 ? 'refused' : welcome.credited > 0 ? 'created' : 'exists',
    welcome.failed > 0
      ? `${welcome.failed} welcome credit(s) refused: ${welcome.firstError}`
      : `${welcome.credited} welcome line(s) credited through the ledger`,
  );

  const assets = [...new Set(POPULATE_FRIEND_TO_USER.map((t) => t.asset))];
  let friendSpaces;
  try {
    try {
      friendSpaces = await ensureFriendSpaces(client, assets, log);
    } catch (err) {
      if (!/Verification tier/i.test(String(err.message))) throw err;
      const v = await verifyFriend(ctx, friend);
      record('bank', 'test_friend verification (local test operators)', v.ok ? 'created' : 'refused', v.why);
      if (!v.ok) throw err;
      friendSpaces = await ensureFriendSpaces(client, assets, log);
    }
  } catch (err) {
    return record('bank', 'test_friend spaces', 'refused', oneLine(err.message, 300));
  }
  for (const t of POPULATE_FRIEND_TO_USER) {
    const from = friendSpaces.find((s) => s.assetId === t.asset && s.kind === 'primary');
    if (!from) {
      record('bank', `incoming ${t.amount} ${t.asset} "${t.label}"`, 'skipped', `friend has no ${t.asset} space`);
      continue;
    }
    const out = await friendSend(client, from.id, user.account.userId, t.amount, populateTransferId('in', user.account.userId, t.n));
    record(
      'bank',
      `incoming ${t.amount} ${t.asset} "${t.label}"`,
      out.ok ? 'created' : 'refused',
      out.ok ? `from test_friend, ledger tx ${out.ledgerTxId}` : out.refusal,
    );
  }
  const userSpaces = (await call(user, 'q', 'bank', 'spaces.list', { limit: 200 })).data ?? [];
  for (const t of POPULATE_USER_TO_FRIEND) {
    const from = userSpaces.find((s) => s.assetId === t.asset && s.kind === 'primary');
    if (!from) {
      record('bank', `outgoing ${t.amount} ${t.asset} "${t.label}"`, 'skipped', `no ${t.asset} primary space`);
      continue;
    }
    const out = await friendSend(user, from.id, friend.userId, t.amount, populateTransferId('out', user.account.userId, t.n));
    record(
      'bank',
      `outgoing ${t.amount} ${t.asset} "${t.label}"`,
      out.ok ? 'created' : 'refused',
      out.ok ? `to test_friend, ledger tx ${out.ledgerTxId}` : out.refusal,
    );
  }
}

async function populateEarnStep(ctx) {
  const { user, record } = ctx;
  const pools = await call(user, 'q', 'bank', 'earn.pools', { limit: 50 });
  if (!pools.ok) return record('earn', 'pools', 'refused', pools.refusal);
  const pool = pools.data.find((x) => x.assetId === 'USDT');
  if (!pool) return record('earn', 'deposit', 'skipped', 'no USDT earn pool is configured');
  const out = await call(user, 'm', 'bank', 'earn.deposit', {
    poolId: pool.id,
    amount: pool.minDeposit,
    positionId: populateUuid(`earn-${user.account.userId}-${pool.id}`),
  });
  record(
    'earn',
    `deposit ${pool.minDeposit} USDT into "${pool.name}"`,
    out.ok ? 'created' : 'refused',
    out.ok ? `position ${out.data.positionId}` : out.refusal,
  );
}

async function populateLoansStep(ctx) {
  const { user, record } = ctx;
  const products = await call(user, 'q', 'bank', 'loans.products', { limit: 50 });
  if (!products.ok) return record('loans', 'products', 'refused', products.refusal);
  if (products.data.length === 0)
    return record('loans', 'open a loan', 'skipped', 'no loan product is configured (loans.products is empty)');
  record(
    'loans',
    'open a loan',
    'skipped',
    `${products.data.length} product(s) exist; sizing collateral needs a priced LTV calculation that populate does not do yet`,
  );
}

async function populateCardsStep(ctx) {
  const { user, record } = ctx;
  const programme = await call(user, 'q', 'bank', 'cards.programme');
  if (!programme.ok) return record('cards', 'programme', 'refused', programme.refusal);
  if (programme.data.id === 'none')
    return record('cards', 'issue a card', 'skipped', `no card programme configured (cards.programme = "${programme.data.displayName}")`);
  const out = await call(user, 'm', 'bank', 'cards.issue', {
    cardId: populateUuid(`card-${user.account.userId}-1`),
    assetId: 'USDT',
    perAuthorizationLimit: '100',
  });
  record(
    'cards',
    'issue a card (USDT, 100 per authorization)',
    out.ok ? 'created' : 'refused',
    out.ok ? `card ${out.data.id}` : out.refusal,
  );
}

const P2P_TEST_COUNTRY = 'US';

async function populateP2pStep(ctx) {
  const { user, record } = ctx;
  const instrument = await call(user, 'm', 'p2p', 'instruments.create', {
    instrumentId: populateUuid(`p2p-instrument-${user.account.userId}-1`),
    methodId: 'local_test_bank',
    country: P2P_TEST_COUNTRY,
    fiatCurrency: 'USD',
    label: `${POPULATE_LABEL} bank details`,
    details: { holder: `${POPULATE_LABEL} holder`, reference: 'TEST-0001' },
  });
  record(
    'p2p',
    'payment details for the TEST method',
    instrument.ok ? 'created' : /already have an active/.test(instrument.refusal) ? 'exists' : 'refused',
    instrument.ok ? `instrument ${instrument.data.id ?? instrument.data.instrumentId}` : instrument.refusal,
  );
  const terms = await call(user, 'q', 'p2p', 'merchants.advertiserTerms');
  if (terms.ok) await call(user, 'm', 'p2p', 'merchants.acceptAdvertiserTerms', { version: terms.data.version });
  const offer = await call(user, 'm', 'p2p', 'offers.create', {
    side: 'sell',
    asset: 'USDT',
    fiatCurrency: 'USD',
    priceType: 'fixed',
    price: '1',
    minAmount: '10',
    maxAmount: '100',
    totalAmount: '100',
    methods: ['local_test_bank'],
    terms: `${POPULATE_LABEL}: test offer, not real money`,
    offerId: populateUuid(`p2p-offer-${user.account.userId}-1`),
  });
  record('p2p', 'sell offer (test)', offer.ok ? 'created' : 'refused', offer.ok ? `offer ${offer.data.id}` : offer.refusal);
  record(
    'p2p',
    'one order on that offer',
    'skipped',
    offer.ok ? 'an order needs a second account taking the offer; not automated yet' : 'there is no offer to order against',
  );
}

async function populateAlertsStep(ctx) {
  const { user, record } = ctx;
  const markets = await restJson(user, '/api/v1/markets?limit=500');
  if (!markets.ok) return record('alerts', 'markets', 'refused', markets.refusal);
  const marks = {};
  for (const sym of new Set(POPULATE_ALERTS.map((a) => a.symbol))) {
    const m = markets.data.find((x) => x.symbol === sym && x.orderable);
    if (!m) continue;
    const t = await restJson(user, `/api/v1/ticker/${encodeURIComponent(sym)}`);
    if (t.ok && t.data?.last) marks[sym] = { marketId: m.id, last: t.data.last };
  }
  const existing = await call(user, 'q', 'notify', 'notify.alerts', { limit: 50 });
  const have = existing.ok
    ? (existing.data.items ?? []).map((a) => ({ marketId: a.marketId, direction: a.direction, targetPrice: a.targetPrice }))
    : [];
  for (const sym of new Set(POPULATE_ALERTS.map((a) => a.symbol))) {
    if (!marks[sym]) record('alerts', `${sym} alerts`, 'skipped', 'no orderable market or last price to anchor them on');
  }
  const plan = planAlerts({ marks, existing: have, wanted: POPULATE_ALERTS });
  if (plan.length === 0) record('alerts', 'price alerts', 'exists', `${have.length} alert(s) already on the account`);
  for (const a of plan) {
    const out = await call(user, 'm', 'notify', 'notify.createAlert', {
      marketId: a.marketId,
      direction: a.direction,
      targetPrice: a.targetPrice,
    });
    record(
      'alerts',
      `${a.symbol} ${a.direction} ${a.targetPrice}`,
      out.ok ? 'created' : 'refused',
      out.ok ? `alert ${out.data.alert?.id ?? ''}`.trim() : out.refusal,
    );
  }
}

async function populateTradeStep(ctx) {
  const { user, record } = ctx;
  const sym = 'BTC/USDT';
  const markets = await restJson(user, '/api/v1/markets?limit=500');
  const m = markets.ok ? markets.data.find((x) => x.symbol === sym && x.orderable) : null;
  if (!m)
    return record('trade', 'resting order', 'skipped', `${sym} is not orderable (${markets.ok ? 'market missing' : markets.refusal})`);
  const t = await restJson(user, `/api/v1/ticker/${encodeURIComponent(sym)}`);
  if (!t.ok || !t.data?.last) return record('trade', 'resting order', 'skipped', 'no last price to anchor a test order');
  const { price, amount } = planRestingBuy({
    last: t.data.last,
    bpsBelow: 1000,
    notionalTarget: '25',
    pricePrecision: m.precision.price,
    amountPrecision: m.precision.amount,
    minAmount: m.limits.amount.min ?? m.precision.amount,
    minCost: m.limits.cost.min ?? '0',
  });
  const clientOrderId = `${POPULATE_PREFIX}resting-btc-1`;
  const out = await restJson(user, '/api/v1/orders', {
    symbol: sym,
    type: 'limit',
    side: 'buy',
    amount,
    price,
    timeInForce: 'GTC',
    clientOrderId,
  });
  const already = !out.ok && /client_order_id_conflict/.test(out.refusal);
  record(
    'trade',
    `resting buy ${amount} BTC at ${price} (10% under last, will not fill)`,
    out.ok ? 'created' : already ? 'exists' : 'refused',
    out.ok ? `order ${out.data?.id ?? clientOrderId}` : already ? `an earlier populate order uses ${clientOrderId}` : out.refusal,
  );
}

async function populateSupportStep(ctx) {
  const { user, record } = ctx;
  const subject = `${POPULATE_LABEL}: question about my order fills`;
  const mine = await call(user, 'q', 'support', 'listMine', { limit: 50 });
  if (!mine.ok) return record('support', 'tickets', 'refused', mine.refusal);
  let ticket = mine.data.find((x) => x.subject === subject);
  if (ticket) record('support', 'ticket', 'exists', `ticket ${ticket.id}`);
  else {
    const made = await call(user, 'm', 'support', 'create', {
      category: 'trading',
      subject,
      body: `${POPULATE_LABEL}, not a real person. Why did my BTC buy fill in two parts? This ticket was created by the local test world so the Support room has data.`,
    });
    if (!made.ok) return record('support', 'ticket', 'refused', made.refusal);
    ticket = made.data;
    record('support', 'ticket', 'created', `ticket ${ticket.id}`);
  }
  const comments = await call(user, 'q', 'support', 'listComments', { ticketId: ticket.id, limit: 20 });
  if (comments.ok && comments.data.length === 0) {
    const c = await call(user, 'm', 'support', 'comment', {
      ticketId: ticket.id,
      body: `${POPULATE_LABEL}: following up, same question as above.`,
    });
    record('support', 'ticket comment', c.ok ? 'created' : 'refused', c.ok ? 'comment added' : c.refusal);
  } else
    record(
      'support',
      'ticket comment',
      comments.ok ? 'exists' : 'refused',
      comments.ok ? `${comments.data.length} comment(s)` : comments.refusal,
    );
}

async function populateAcademyStep(ctx) {
  const { user, record } = ctx;
  const defs = await call(user, 'q', 'academy', 'certDefinitions');
  if (!defs.ok) return record('academy', 'paths', 'refused', defs.refusal);
  const def = defs.data[0];
  if (!def) return record('academy', 'enrol', 'skipped', 'no certification path is defined');
  for (const pathSlug of ACADEMY_PATHS) {
    const enrol = await call(user, 'm', 'academy', 'enrollCertPath', { pathSlug });
    record(
      'academy',
      `enrol in path "${pathSlug}"`,
      enrol.ok ? 'created' : 'refused',
      enrol.ok ? 'enrolled (repeat is a no-op)' : enrol.refusal,
    );
  }
  for (const slug of planAcademyProgress({ requiredItemSlugs: def.requiredItemSlugs })) {
    const done = await call(user, 'm', 'academy', 'markCurriculumComplete', { itemSlug: slug });
    record('academy', `lesson done: ${slug}`, done.ok ? 'created' : 'refused', done.ok ? 'marked complete' : done.refusal);
  }
  const prog = await call(user, 'q', 'academy', 'certProgress', { certId: def.id });
  if (prog.ok)
    record(
      'academy',
      'path progress',
      'exists',
      `${prog.data.completedCount} of ${prog.data.requiredCount} lessons; certificate not granted (left unfinished on purpose)`,
    );
}

async function populateAcademyRoomStep(ctx) {
  const { user, record } = ctx;
  const slug = 'local-test-study-room';
  const rooms = await call(user, 'q', 'academy', 'rooms', { limit: 100 });
  if (!rooms.ok) return record('academy', 'study room', 'refused', rooms.refusal);
  if (rooms.data.some((r) => r.slug === slug)) return record('academy', 'study room', 'exists', slug);
  const room = await call(user, 'm', 'academy', 'createRoom', {
    slug,
    name: `${POPULATE_LABEL} study room`,
    kind: 'general',
    access: 'free',
    capacity: 25,
  });
  record('academy', 'study room (free, 25 seats)', room.ok ? 'created' : 'refused', room.ok ? `room ${room.data.id}` : room.refusal);
  if (!room.ok) return;
  const startsAt = new Date(Date.now() + 2 * 86_400_000).toISOString();
  const session = await call(user, 'm', 'academy', 'scheduleSession', {
    roomId: room.data.id,
    title: `${POPULATE_LABEL}: orientation session`,
    startsAt,
  });
  record(
    'academy',
    'scheduled session (in 2 days)',
    session.ok ? 'created' : 'refused',
    session.ok ? `session ${session.data.id}` : session.refusal,
  );
}

async function populateReferralStep(ctx) {
  const { user, record } = ctx;
  const out = await call(user, 'm', 'identity', 'affiliates.createShare');
  record(
    'promotion',
    'referral share link',
    out.ok ? 'created' : 'refused',
    out.ok ? `share token ${out.data.token} (idempotent while unrevoked)` : out.refusal,
  );
}

async function populateBlueprintStep(ctx) {
  const { user, record } = ctx;
  const me = await call(user, 'q', 'blueprint', 'me');
  if (me.ok && me.data) return record('blueprint', 'profile', 'exists', 'profile already there');
  const out = await call(user, 'm', 'blueprint', 'onboard', {
    locale: 'en',
    responses: [{ key: 'intent', value: `${POPULATE_LABEL}: test answer from the local test world, not a real person` }],
    visibility: 'private',
    mentorAvailable: false,
  });
  record('blueprint', 'onboard a profile', out.ok ? 'created' : 'refused', out.ok ? 'private test profile' : out.refusal);
}

async function populateQuantStep(ctx) {
  const { user, record } = ctx;
  const list = await call(user, 'q', 'quant', 'studio.list', { limit: 50 });
  const name = `${POPULATE_PREFIX}momentum sketch`;
  if (list.ok && list.data.strategies.some((s) => s.name === name)) return record('quant', 'saved strategy', 'exists', name);
  const out = await call(user, 'm', 'quant', 'studio.save', {
    name,
    blocks: [{ side: 'buy', symbol: 'BTC-USD', qty: '0.01' }],
    risk: { maxDrawdown: '500', maxNotional: '1000', kill: '900' },
    cash: '10000',
    environment: 'paper',
  });
  record(
    'quant',
    'saved strategy (paper)',
    out.ok ? 'created' : 'refused',
    out.ok ? `strategy ${out.data.id} (svc-quant keeps these in memory only)` : out.refusal,
  );
}

async function populateMarketStep(ctx) {
  const { user, record } = ctx;
  const mine = await call(user, 'q', 'market', 'mine');
  if (mine.ok && mine.data) return record('market', 'vendor application', 'exists', `status ${mine.data.status ?? 'recorded'}`);
  const out = await call(user, 'm', 'market', 'applyAsVendor', {
    displayName: `${POPULATE_LABEL} vendor`,
    description: `${POPULATE_LABEL}: a test vendor application from the local test world, not a real business.`,
  });
  record('market', 'vendor application', out.ok ? 'created' : 'refused', out.ok ? 'pending operator review' : out.refusal);
  const listing = await call(user, 'm', 'market', 'createListing', {
    title: `${POPULATE_LABEL} listing`,
    description: `${POPULATE_LABEL}: test listing, not for sale.`,
    offerType: 'one_time',
    assetId: 'USDT',
    price: '1',
  });
  record('market', 'listing', listing.ok ? 'created' : 'refused', listing.ok ? `listing ${listing.data.id}` : listing.refusal);
}

async function populateTokenStep(ctx) {
  const { user, record } = ctx;
  const stakes = await call(user, 'q', 'token', 'listStakes', { limit: 10 });
  if (stakes.ok && stakes.data.length > 0) return record('token', 'stake', 'exists', `${stakes.data.length} stake(s)`);
  const ref = `populate-ifc-${user.account.userId}`;
  const fund = fundViaStack(user.account.userId, 'IFC', '1000', ref);
  record(
    'token',
    'test IFC funds',
    fund.ok ? 'created' : 'refused',
    fund.ok ? `1000 IFC through the ledger, ref ${populateRef(ref)}` : oneLine(fund.text, 240),
  );
  if (!fund.ok) return;
  const out = await call(user, 'm', 'token', 'stake', {
    amount: '100',
    tier: 'flex',
    stakeId: populateUuid(`stake-${user.account.userId}-1`),
  });
  record('token', 'stake 100 IFC (flex)', out.ok ? 'created' : 'refused', out.ok ? `stake ${out.data.id}` : out.refusal);
}

async function populateAgentsStep(ctx) {
  ctx.record(
    'agents',
    'agent sessions',
    'skipped',
    'opening a session or running an agent calls a language-model provider (real spend); not done by populate. The agent definitions and routes are readable without it',
  );
}

const MERCHANT_MONEY = new Set([
  'create-payment',
  'authorize-payment',
  'capture-payment',
  'refund-payment',
  'create-link',
  'create-invoice',
  'ensure-subscription',
  'invite',
]);

export { localEmailOutboxPath, readLatestEmailConfirmToken } from './local-test-state.mjs';

export function planEmailConfirm({ emailVerified, outboxText, email }) {
  if (emailVerified === true) return { action: 'already-confirmed', token: null };
  const token = typeof outboxText === 'string' ? readLatestEmailConfirmToken(outboxText, email) : null;
  return { action: 'confirm', token };
}

async function confirmSeededOwnerEmail(user, record, outboxPath = localEmailOutboxPath()) {
  const me = await call(user, 'q', 'identity', 'me');
  if (!me.ok) {
    record('merchant', 'email confirmation', 'refused', me.refusal);
    return false;
  }
  if (me.data?.emailVerified === true) {
    record('merchant', 'email confirmation', 'exists', 'already confirmed');
    return 'exists';
  }
  const requested = await call(user, 'm', 'identity', 'auth.requestEmailConfirmation');
  if (!requested.ok) {
    record('merchant', 'email confirmation', 'refused', requested.refusal);
    return false;
  }
  let text = '';
  try {
    text = fs.readFileSync(outboxPath, 'utf8');
  } catch {
    record('merchant', 'email confirmation', 'refused', 'LOCAL-TEST outbox has no confirm link for this account');
    return false;
  }
  const plan = planEmailConfirm({ emailVerified: false, outboxText: text, email: user.account.email });
  if (!plan.token) {
    record('merchant', 'email confirmation', 'refused', 'LOCAL-TEST outbox has no confirm link for this account');
    return false;
  }
  const confirmed = await call(user, 'm', 'identity', 'auth.confirmEmail', { token: plan.token });
  record(
    'merchant',
    'email confirmation',
    confirmed.ok ? 'created' : 'refused',
    confirmed.ok ? 'confirmed through auth.confirmEmail' : confirmed.refusal,
  );
  return confirmed.ok ? 'confirmed' : false;
}

async function resignInForMerchantScopes(user, record, why) {
  try {
    await user.login();
    record('merchant', why, 'created', 'signed in again so the new access token can carry the pay scopes');
    return true;
  } catch (err) {
    record('merchant', why, 'refused', oneLine(err instanceof Error ? err.message : String(err), 240));
    return false;
  }
}

export function accessTokenMfa(token) {
  try {
    return JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString('utf8')).mfa === true;
  } catch {
    return null;
  }
}

export function ownerFactorRefusal(refusal) {
  const why = String(refusal ?? '');
  if (/mfa_already_enrolled|already enrolled/i.test(why))
    return 'the TEST account already has a second factor whose secret populate does not hold (not in the populate owner-factor file); nothing was reset, so populate cannot sign in with it';
  if (/mfa_required|second factor|passkey|webauthn/i.test(why))
    return `the TEST account has a second factor populate cannot drive (${oneLine(why, 140)}); nothing was reset`;
  return why;
}

export async function ensureOwnerSecondFactor(ctx) {
  const { user, record, factor } = ctx;
  const item = 'second factor (TEST TOTP)';
  if (!factor) {
    record('merchant', item, 'refused', 'no owner-factor store in this run; nothing was enrolled');
    return { ok: false, changed: false };
  }
  if (factor.secret) {
    if (user.token && accessTokenMfa(user.token) === false) {
      record(
        'merchant',
        item,
        'refused',
        'populate holds a TOTP secret but this session has no second factor (stack reset?). Move merchant-owner.json aside and rerun; populate never deletes it',
      );
      return { ok: false, changed: false };
    }
    record('merchant', item, 'exists', 'LOCAL TEST secret held in the populate state file (mode 600)');
    return { ok: true, changed: false };
  }
  const confirmWith = async (secret) => {
    const { code, step } = await factor.codeFor(secret, 0);
    factor.markPendingStep(step);
    const confirmed = await call(user, 'm', 'identity', 'totp.confirm', { secret, code });
    return { confirmed, step };
  };
  if (factor.pendingSecret) {
    const resumed = await confirmWith(factor.pendingSecret);
    if (resumed.confirmed.ok) {
      factor.adoptPending(resumed.step);
      record('merchant', item, 'created', 'finished an enrolment started earlier; LOCAL TEST secret kept in the populate state file');
      return { ok: true, changed: true };
    }
  }
  const enrol = await call(user, 'm', 'identity', 'totp.enrol');
  if (!enrol.ok) {
    record('merchant', item, 'refused', ownerFactorRefusal(enrol.refusal));
    return { ok: false, changed: false };
  }
  factor.savePending(enrol.data.secret, enrol.data.recoveryCodes);
  const done = await confirmWith(enrol.data.secret);
  if (!done.confirmed.ok) {
    record('merchant', item, 'refused', `totp.confirm refused: ${done.confirmed.refusal}`);
    return { ok: false, changed: false };
  }
  factor.adoptPending(done.step);
  record(
    'merchant',
    item,
    'created',
    'enrolled through identity totp.enrol and totp.confirm; LOCAL TEST secret kept in the populate state file (mode 600)',
  );
  return { ok: true, changed: true };
}

function makeOwnerFactor(file, log, deps = WORLD_DEPS) {
  let totpFn = null;
  return new OwnerFactor({
    file,
    log,
    now: deps.now,
    wait: deps.wait,
    totp: async (secret, t) => {
      if (!totpFn) {
        const gates = await deps.gates();
        totpFn = (await gates.makeContext({ log })).totp.totp;
      }
      return totpFn(secret, { at: new Date(t) });
    },
  });
}

async function ensureMerchantOwner(ctx) {
  const { p, record, log } = ctx;
  const deps = ctx.deps ?? WORLD_DEPS;
  const item = 'merchant owner account (TEST)';
  const factor = makeOwnerFactor(p.merchantOwner, log, deps);
  let account = factor.account;
  if (!account) {
    account = { ...MERCHANT_OWNER, password: crypto.randomBytes(18).toString('base64url'), userId: null };
    factor.setAccount(account);
  }
  const client = new EdgeClient(account, factor, deps);
  let how;
  try {
    if (factor.secret || factor.pendingSecret) {
      await client.login();
      how = 'existing';
    } else {
      how = await client.ensureAccount();
    }
  } catch (err) {
    record(
      'merchant',
      item,
      'refused',
      `${oneLine(err instanceof Error ? err.message : String(err), 200)}. If this stack was reset or the factor is not held, move merchant-owner.json aside and rerun; populate never deletes or resets anything`,
    );
    return null;
  }
  factor.setAccount(account);
  record(
    'merchant',
    item,
    how === 'created' ? 'created' : 'exists',
    `${account.handle} (${account.userId}), LOCAL TEST, credentials in merchant-owner.json (mode 600)`,
  );
  return { client, factor };
}

async function ensureOwnerKycFull(ctx) {
  const { user, record, secrets, log } = ctx;
  const item = 'verification tier full (TEST, local operators)';
  const gates = await (ctx.deps ?? WORLD_DEPS).gates();
  const userId = user.account.userId;
  const tiers = () => gates.listAccountsAndTiers(secrets);
  const has = (t) => {
    const set = t.approved.get(userId);
    return Boolean(set && (set.has('full') || set.has('institutional')));
  };
  let now = tiers();
  if (has(now)) {
    record('merchant', item, 'exists', 'owner already holds tier full');
    return { ok: true, changed: false };
  }
  if (!now.pending.some((r) => r.userId === userId && r.tier === 'full')) {
    const sub = await call(user, 'm', 'identity', 'kyc.submit', { tier: 'full', jurisdiction: gates.MARKERS.kycJurisdiction });
    if (!sub.ok) {
      record('merchant', item, 'refused', `kyc.submit refused: ${sub.refusal}`);
      return { ok: false, changed: false };
    }
    now = tiers();
  }
  const others = now.pending.filter((r) => r.userId !== userId);
  if (others.length > 0) {
    record(
      'merchant',
      item,
      'refused',
      `${others.length} other pending verification request(s) exist; populate approves only the owner's, so it stopped`,
    );
    return { ok: false, changed: false };
  }
  const gctx = await gates.makeContext({ log });
  const rows = await gates.approvePending(gctx, null, { userIds: [userId] });
  const failed = rows.find((r) => !r.ok);
  if (failed || !has(tiers())) {
    record('merchant', item, 'refused', failed ? `approval refused: ${oneLine(failed.why, 200)}` : 'approval did not produce tier full');
    return { ok: false, changed: false };
  }
  record('merchant', item, 'created', 'owner submitted its own request; two LOCAL TEST operators approved tier full');
  return { ok: true, changed: true };
}

export async function populateMerchantStep(baseCtx) {
  const { record, secrets, log } = baseCtx;
  const deps = baseCtx.deps ?? WORLD_DEPS;
  const owner = await ensureMerchantOwner(baseCtx);
  if (!owner) return;
  const ctx = { ...baseCtx, user: owner.client, factor: owner.factor };
  const { user } = ctx;
  const emailState = await confirmSeededOwnerEmail(user, record, deps.outboxPath());
  const factorState = await ensureOwnerSecondFactor(ctx);
  if (!factorState.ok) return;
  const kycState = await ensureOwnerKycFull(ctx);
  if (!kycState.ok) return;
  if (emailState === 'confirmed' || factorState.changed || kycState.changed) {
    const signed = await resignInForMerchantScopes(user, record, 'sign-in after email confirmation and second factor');
    if (!signed) return;
  }
  let me = await call(user, 'q', 'pay', 'merchant.me');
  if (!me.ok && isPayScopeRefusal(me.refusal)) {
    record(
      'merchant',
      'TEST DATA merchant, payments, links, customers, invoices, refund, subscription, invite',
      'refused',
      `${me.refusal}. merchant.create and merchant.submitKyb need pay:onboard (active account, confirmed email, second factor). Nothing minted. Starter fee ${publishedStarterFeeBps() == null ? 'not configured' : 'published'}.`,
    );
    return;
  }
  if (!me.ok) return record('merchant', 'merchant.me', 'refused', me.refusal);

  let onboardedNow = false;
  if (me.data?.kybStatus !== 'approved') {
    const onboard = planMerchantPopulate({
      userId: user.account.userId,
      merchant: me.data,
      publishedFeeBps: publishedStarterFeeBps(),
    });
    if (onboard.stop === 'starter-fee-unconfigured') {
      record(
        'merchant',
        'TEST DATA merchant account',
        'refused',
        'starter fee is not configured (MerchantPortal starterFeeBps is null; PAY_MERCHANT_STARTER_FEE_BPS is unset). populate does not invent a fee',
      );
      return;
    }
    onboardedNow = true;
    let onboardingId = me.data?.id ?? null;
    for (const action of onboard.actions.filter((x) => ['create-merchant', 'submit-kyb', 'decide-kyb'].includes(x.kind))) {
      if (!onboardingId && action.kind !== 'create-merchant') {
        record('merchant', action.kind, 'skipped', 'merchant was not created');
        continue;
      }
      const out = await runMerchantAction(ctx, action, () => onboardingId);
      if (out.merchantId) onboardingId = out.merchantId;
      if (out.moneyClosed) return;
    }
    me = await call(user, 'q', 'pay', 'merchant.me');
    if (!me.ok) return record('merchant', 'merchant.me', 'refused', me.refusal);
    if (!me.data) return;
  }
  if (!onboardedNow) {
    record('merchant', `merchant "${MERCHANT_LEGAL_NAME}"`, 'exists', `${me.data.id}, KYB ${me.data.kybStatus}`);
  }

  const userId = user.account.userId;
  const friend = listUsers(secrets, deps.psql).find((u) => u.handle === FRIEND.handle);
  const health = await call(user, 'q', 'pay', 'railHealth');
  if (!health.ok) return record('merchant', 'rail health', 'refused', health.refusal);
  const sandboxRail = health.data.some((r) => r.id === 'card-sandbox' && r.mode === 'sandbox');
  const observed = me.data ? await observeMerchant(user, me.data.id) : emptyMerchantObservation();
  if (!observed.ok) return record('merchant', 'merchant catalogue', 'refused', observed.refusal);
  const plan = planMerchantPopulate({
    userId,
    merchant: me.data,
    publishedFeeBps: publishedStarterFeeBps(),
    sandboxRail,
    payments: observed.payments,
    linkLabels: observed.linkLabels,
    invoiceDescriptions: observed.invoiceDescriptions,
    mandateCustomerIds: observed.mandateCustomerIds,
    hasSubscription: observed.hasSubscription,
    teamUserIds: observed.teamUserIds,
    friendUserId: friend?.id ?? null,
  });
  if (plan.stop === 'starter-fee-unconfigured') {
    record(
      'merchant',
      'TEST DATA merchant account',
      'refused',
      'starter fee is not configured (MerchantPortal starterFeeBps is null; PAY_MERCHANT_STARTER_FEE_BPS is unset). populate does not invent a fee',
    );
    return;
  }

  let merchantId = me.data?.id ?? null;
  let moneyOpen = true;
  let tiered = Boolean(merchantId);
  if (merchantId) await populateMerchantTiers(ctx, merchantId);
  for (const action of plan.actions) {
    if (!merchantId && action.kind !== 'create-merchant') {
      record('merchant', action.kind, 'skipped', 'merchant was not created');
      continue;
    }
    if (!moneyOpen && MERCHANT_MONEY.has(action.kind)) {
      record('merchant', action.kind, 'skipped', 'KYB pending; live money stays closed');
      continue;
    }
    const out = await runMerchantAction(ctx, action, () => merchantId);
    if (out.merchantId) merchantId = out.merchantId;
    if (out.moneyClosed) moneyOpen = false;
    if (merchantId && !tiered) {
      tiered = true;
      await populateMerchantTiers(ctx, merchantId);
    }
  }
  if (merchantId && moneyOpen) await recordMerchantCounts(user, record, merchantId);
  if (merchantId && moneyOpen) await populateMerchantMoneyBlock(ctx, merchantId);
}

function emptyMerchantObservation() {
  return {
    ok: true,
    sandboxRail: false,
    payments: [],
    linkLabels: [],
    invoiceDescriptions: [],
    mandateCustomerIds: [],
    hasSubscription: false,
    teamUserIds: [],
  };
}

async function observeMerchant(user, merchantId) {
  const payments = [];
  for (const spec of MERCHANT_PAYMENTS) {
    const id = merchantPaymentId(user.account.userId, spec.n);
    const got = await call(user, 'q', 'pay', 'payment.get', { paymentId: id });
    if (got.ok) payments.push({ id, status: got.data.status });
    else if (!/NOT_FOUND|not found/i.test(got.refusal)) return { ok: false, refusal: got.refusal };
  }
  const links = await call(user, 'q', 'pay', 'merchant.listLinks', { merchantId, limit: 50 });
  if (!links.ok) return { ok: false, refusal: links.refusal };
  const invoices = await call(user, 'q', 'pay', 'merchantOps.invoices.list', { limit: 50 });
  if (!invoices.ok) return { ok: false, refusal: invoices.refusal };
  const mandates = await call(user, 'q', 'pay', 'mandate.list', { merchantId, limit: 50 });
  if (!mandates.ok) return { ok: false, refusal: mandates.refusal };
  const subs = await call(user, 'q', 'pay', 'subscription.list', { merchantId, limit: 50 });
  if (!subs.ok) return { ok: false, refusal: subs.refusal };
  const team = await call(user, 'q', 'pay', 'merchantOps.team.list', { limit: 50 });
  if (!team.ok) return { ok: false, refusal: team.refusal };
  const subRef = MERCHANT_CUSTOMERS.find((c) => c.key === MERCHANT_SUBSCRIPTION.customer).ref;
  const mandate = (mandates.data.items ?? []).find((m) => m.customerId === subRef);
  const hasSubscription = Boolean(mandate && (subs.data.items ?? []).some((s) => s.mandateId === mandate.id));
  return {
    ok: true,
    payments,
    linkLabels: (links.data.items ?? []).map((l) => l.label),
    invoiceDescriptions: (invoices.data.items ?? []).map((i) => i.description),
    mandateCustomerIds: (mandates.data.items ?? []).map((m) => m.customerId),
    hasSubscription,
    teamUserIds: (team.data.items ?? []).map((m) => m.userId),
  };
}

async function recordMerchantCounts(user, record, merchantId) {
  const pays = await call(user, 'q', 'pay', 'payment.list', { merchantId, limit: 50 });
  const links = await call(user, 'q', 'pay', 'merchant.listLinks', { merchantId, limit: 50 });
  const customers = await call(user, 'q', 'pay', 'merchantOps.customers.list', { limit: 50, search: 'LOCAL-TEST-customer-' });
  const invoices = await call(user, 'q', 'pay', 'merchantOps.invoices.list', { limit: 50 });
  const subs = await call(user, 'q', 'pay', 'subscription.list', { merchantId, limit: 50 });
  const team = await call(user, 'q', 'pay', 'merchantOps.team.list', { limit: 50, status: 'invited' });
  const n = (res, pick) => (res.ok ? pick(res.data) : `unreadable (${res.refusal})`);
  record(
    'merchant',
    'portal counts',
    'exists',
    `payments ${n(pays, (d) => d.items.length)}, links ${n(links, (d) => d.items.length)}, customers ${n(customers, (d) => d.items.length)}, invoices ${n(invoices, (d) => d.items.length)}, subscriptions ${n(subs, (d) => d.items.length)}, invites ${n(team, (d) => d.items.length)}`,
  );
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

export async function populateMerchantMoneyBlock(ctx, merchantId) {
  const { user, record, log } = ctx;
  const userId = user.account.userId;
  const payments = [];
  for (const spec of MERCHANT_PAYMENTS) {
    if (spec.want !== 'captured') continue;
    const got = await call(user, 'q', 'pay', 'payment.get', { paymentId: merchantPaymentId(userId, spec.n) });
    if (got.ok)
      payments.push({
        id: got.data.id,
        status: got.data.status,
        createdAt: got.data.createdAt,
        capturedAmount: got.data.capturedAmount,
        refundedAmount: got.data.refundedAmount,
      });
    else if (!/NOT_FOUND|not found/i.test(got.refusal)) return record('merchant', 'settlement', 'refused', got.refusal);
  }
  const listSettlements = () => call(user, 'q', 'pay', 'settlement.list', { merchantId, assetId: MERCHANT_SETTLEMENT_ASSET, limit: 200 });

  const windows = merchantSettlementWindows(userId, payments);
  let settlements = [];
  if (windows.length === 0) {
    record(
      'merchant',
      'settlement',
      'skipped',
      'no captured seed payment to settle (card-sandbox rail is off or payments are not captured yet)',
    );
  } else {
    const before = await listSettlements();
    if (!before.ok) record('merchant', 'settlement', 'refused', before.refusal);
    else {
      const plan = planMerchantSettlement({ windows, settlements: before.data.items ?? [] });
      for (const s of plan.exists) {
        record(
          'merchant',
          `settlement ${s.window} ${s.assetId}`,
          'exists',
          `${s.id} ${s.status} gross ${s.gross} fees ${s.fees} net ${s.net}`,
        );
      }
      for (const window of plan.run) {
        const out = await call(user, 'm', 'pay', 'settlement.run', { merchantId, window, assetId: MERCHANT_SETTLEMENT_ASSET });
        record(
          'merchant',
          `settlement ${window} ${MERCHANT_SETTLEMENT_ASSET}`,
          out.ok ? 'created' : 'refused',
          out.ok ? `${out.data.id} ${out.data.status} gross ${out.data.gross} fees ${out.data.fees} net ${out.data.net}` : out.refusal,
        );
      }
      const after = await listSettlements();
      settlements = after.ok ? (after.data.items ?? []) : (before.data.items ?? []);
    }
  }

  await populateMerchantStepUpMoney(ctx, merchantId, { payments, windows, settlements });

  const disputeId = merchantDisputeId(userId);
  const found = await call(user, 'q', 'pay', 'fraud.getDispute', { disputeId });
  if (!found.ok && !/not found|dispute_not_found/i.test(found.refusal)) {
    return record('merchant', 'dispute', 'refused', found.refusal);
  }
  const dplan = planMerchantDispute({ userId, merchantId, payments, existing: found.ok ? found.data : null });
  if (dplan.kind === 'exists') {
    record('merchant', 'dispute', 'exists', `${dplan.disputeId} ${dplan.dispute.status}, ${dplan.dispute.amount} ${dplan.dispute.assetId}`);
  } else if (dplan.kind === 'skip') {
    record('merchant', 'dispute', 'skipped', dplan.reason);
  } else {
    const out = await openDisputeByApprovalPair(log, dplan.fields, MERCHANT_DISPUTE.reasonCode, ctx.deps ?? WORLD_DEPS);
    record(
      'merchant',
      'dispute',
      out.ok ? 'created' : 'refused',
      out.ok ? `${dplan.disputeId} ${out.status} ledger ${out.ledgerWire ?? 'n/a'}, approval ${out.approvalId}` : out.refusal,
    );
  }
}

const OPERATORS_MISSING =
  'two TEST operators are not enrolled (operators.json); pnpm local:stack seeds them. They are the founder pair and the payout teammate on this stack';

export async function ensurePayStepUp(ctx, merchantId) {
  const held = ctx.payStepUp;
  if (held && (!held.ok || Date.parse(held.expiresAt) - Date.now() >= 30_000)) return held;
  const { user } = ctx;
  const fail = (refusal, extra = {}) => (ctx.payStepUp = { ok: false, refusal, ...extra });
  const probe = await user.mutate('identity', 'auth.stepUpPay', {});
  if (probe.status === 404 || /No procedure found/i.test(refusalText(probe))) {
    return fail(describeMoneyRefusal('No procedure found on path "auth.stepUpPay"'), { missing: true });
  }
  if (!user.factor?.secret) return fail('auth.step_up_required: the owner holds no second factor, so it cannot confirm');
  const totpCode = await user.factor.nextCode();
  const minted = await call(user, 'm', 'identity', 'auth.stepUpPay', {
    merchantId,
    scopes: ['pay:refund', 'pay:payout'],
    factorProof: { totpCode },
  });
  if (!minted.ok) return fail(describeMoneyRefusal(minted.refusal));
  if (typeof minted.data?.accessToken !== 'string' || minted.data.refreshable !== false) {
    return fail('auth.stepUpPay answered without a non-refreshable access token');
  }
  return (ctx.payStepUp = { ok: true, token: minted.data.accessToken, expiresAt: minted.data.expiresAt });
}

async function savePayoutDestination(ctx, merchantId, spec) {
  const { user } = ctx;
  if (!user.factor?.secret) return { ok: false, refusal: 'auth.step_up_required: the owner holds no second factor, so it cannot confirm' };
  const began = await call(user, 'm', 'identity', 'stepUp.begin', {
    scope: 'pay.step_up.payoutDestination.set',
    purpose: 'payoutDestination.set',
    target: spec.ref,
    fields: { merchantId, railId: spec.railId, kind: spec.kind, ref: spec.ref },
  });
  if (!began.ok) return { ok: false, refusal: describeMoneyRefusal(began.refusal) };
  if (began.data?.totp !== true)
    return { ok: false, refusal: 'auth.step_up_required: the owner cannot confirm with an authenticator code' };
  const totpCode = await user.factor.nextCode();
  const done = await call(user, 'm', 'identity', 'stepUp.complete', { challengeId: began.data.challengeId, totpCode });
  if (!done.ok) return { ok: false, refusal: describeMoneyRefusal(done.refusal) };
  const set = await call(user, 'm', 'pay', 'merchant.setPayoutDestination', {
    merchantId,
    railId: spec.railId,
    kind: spec.kind,
    ref: spec.ref,
    stepUpApprovalId: done.data.stepUpApprovalId,
  });
  return set.ok ? set : { ok: false, refusal: describeMoneyRefusal(set.refusal) };
}

export async function operatorPair(ctx) {
  if (ctx.opPair) return ctx.opPair;
  const gates = await (ctx.deps ?? WORLD_DEPS).gates();
  const gctx = await gates.makeContext({ log: (m) => ctx.log(`merchant operators: ${m}`) });
  const signedIn = await signInTestOperatorPair(gctx, gates);
  if (!signedIn) return (ctx.opPair = { ok: false, refusal: OPERATORS_MISSING });
  if (!signedIn.ok) return (ctx.opPair = signedIn);
  return (ctx.opPair = { ok: true, gates, gctx, a: signedIn.sessions[0], b: signedIn.sessions[1] });
}

async function operatorFreshTotp(gctx, letter) {
  const file = gctx.paths.operators;
  const data = readJson(file, null);
  const op = data?.operators?.[letter];
  if (!op?.totpSecret) throw new Error(`operator ${letter} holds no second factor`);
  const step = () => Math.floor(Date.now() / 30_000);
  while (step() <= Number(op.lastStep ?? 0)) await sleep(1000);
  const code = gctx.totp.totp(op.totpSecret);
  op.lastStep = step();
  writePrivateAtomic(file, data);
  return code;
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

async function populateMerchantTiers(ctx, merchantId) {
  const { user, record } = ctx;
  const item = (t) => `${t.name} (${t.id})`;
  const readProfile = () => call(user, 'q', 'pay', 'merchantControl.get', { merchantId });
  const readLadder = () => call(user, 'q', 'pay', 'merchantControl.tiers.list', { merchantId });
  let profile = await readProfile();
  let ladder = await readLadder();
  if (!profile.ok) return record('merchant', 'risk tiers', 'refused', describeMoneyRefusal(profile.refusal));
  if (!ladder.ok) return record('merchant', 'risk tiers', 'refused', describeMoneyRefusal(ladder.refusal));
  const listedOf = (l) => (l.data.status === 'configured' ? l.data.tiers : []);
  for (const { tier, assign } of MERCHANT_TIERS) {
    const plan = planTierDefinition({ listed: listedOf(ladder), tier });
    if (plan.kind === 'exists') {
      record(
        'merchant',
        `risk tier ${item(tier)}`,
        'exists',
        `version ${plan.tier.version}, caps ${tier.caps.map((c) => `${c.kind} ${c.limit}`).join(', ')}`,
      );
    } else if (plan.kind === 'differs') {
      record(
        'merchant',
        `risk tier ${item(tier)}`,
        'refused',
        `a tier with this id or name, but not both, exists with other terms (${plan.tier.id} "${plan.tier.name}" v${plan.tier.version}); populate rewrites only its own tier`,
      );
    } else {
      const pair = await operatorPair(ctx);
      if (!pair.ok) {
        record('merchant', `risk tier ${item(tier)}`, 'refused', pair.refusal);
        continue;
      }
      const reason = `LOCAL TEST: define ${tier.name} for the TEST DATA merchant ladder`;
      const out = await founderChange(pair, {
        submitProc: 'founderAdmin.control.configure.submit',
        confirmProc: 'founderAdmin.control.configure.confirm',
        input: {
          requestId:
            plan.kind === 'redefine'
              ? tierRedefineRequestId(tier, plan.expectedVersion)
              : tierDefineRequestId(tier.id, plan.expectedVersion),
          change: { kind: 'upsert_tier', tier },
          reason,
          expectedVersion: plan.expectedVersion,
        },
        target: defineTierTarget(tier),
        expectedVersion: plan.expectedVersion,
        reason,
      });
      record(
        'merchant',
        `risk tier ${item(tier)}`,
        out.ok ? (out.outcome === 'noop' ? 'exists' : 'created') : 'refused',
        out.ok
          ? `${out.outcome}: approval from ${tier.approvalThresholds[0].amount}, two founders from ${tier.founderThresholds[0].amount}, payout cap ${tier.caps[0].limit}/day, beneficiaries ${tier.caps[1].limit}, ttl 24h (operator A proposed, operator B confirmed)`
          : out.refusal,
      );
      ladder = await readLadder();
      if (!ladder.ok) return record('merchant', 'risk tiers', 'refused', describeMoneyRefusal(ladder.refusal));
    }
    if (!assign) continue;
    profile = await readProfile();
    if (!profile.ok) return record('merchant', 'risk tier assignment', 'refused', describeMoneyRefusal(profile.refusal));
    const defined = planTierDefinition({ listed: listedOf(ladder), tier }).kind === 'exists';
    const aplan = planTierAssignment({ profile: profile.data, tierId: tier.id, tierDefined: defined });
    if (aplan.kind === 'exists') {
      record('merchant', 'risk tier assignment', 'exists', `${merchantId} is on ${tier.id}`);
    } else if (aplan.kind === 'other') {
      record(
        'merchant',
        'risk tier assignment',
        'exists',
        `${merchantId} is on tier ${aplan.tierId}; populate does not move a merchant off its tier`,
      );
    } else if (aplan.kind === 'skip') {
      record('merchant', 'risk tier assignment', 'skipped', aplan.reason);
    } else {
      const pair = await operatorPair(ctx);
      if (!pair.ok) {
        record('merchant', 'risk tier assignment', 'refused', pair.refusal);
        continue;
      }
      const reason = `LOCAL TEST: put the TEST DATA merchant on ${tier.name}`;
      const out = await founderChange(pair, {
        submitProc: 'founderAdmin.changes.submit',
        confirmProc: 'founderAdmin.changes.confirm',
        input: {
          requestId: tierAssignRequestId(merchantId, tier.id, aplan.expectedVersion),
          merchantId,
          change: { kind: 'set_tier', tierId: tier.id, archetypeId: MERCHANT_TIER_ARCHETYPE },
          reason,
          expectedVersion: aplan.expectedVersion,
        },
        target: assignTierTarget(merchantId, tier.id),
        expectedVersion: aplan.expectedVersion,
        reason,
      });
      record(
        'merchant',
        'risk tier assignment',
        out.ok ? (out.outcome === 'noop' ? 'exists' : 'created') : 'refused',
        out.ok ? `${merchantId} on ${tier.id}: ${out.outcome} (operator A proposed, operator B confirmed)` : out.refusal,
      );
    }
    await populateTierPricing(ctx, tier, merchantId);
  }
}

async function populateTierPricing(ctx, tier, merchantId) {
  const { user, record } = ctx;
  const what = `fee on ${tier.name} (${tier.id})`;
  const profile = await call(user, 'q', 'pay', 'merchantControl.get', { merchantId });
  if (!profile.ok) return record('merchant', what, 'refused', describeMoneyRefusal(profile.refusal));
  if (profile.data.tierId !== tier.id)
    return record('merchant', what, 'skipped', `${merchantId} is not on ${tier.id}, so populate prices no tier for it`);
  const applies = (profile.data.pricing ?? []).find((r) => r.assetCode === MERCHANT_TIER_PRICING_RULE.assetCode);
  if (applies) return record('merchant', what, 'exists', `a ${applies.assetCode} rule applies to ${merchantId}`);
  const pair = await operatorPair(ctx);
  if (!pair.ok) return record('merchant', what, 'refused', pair.refusal);
  const { planPricingLayer } = await import('./local-test-merchant-pricing.mjs');
  const read = await pair.gctx.edge.query(
    'pay',
    'founderAdmin.control.pricing.rules',
    { layer: 'tier', scopeId: tier.id },
    pair.a.loginToken,
  );
  const live = trpcData(read);
  if (live === undefined) return record('merchant', what, 'refused', describeMoneyRefusal(pair.gates.refusalText(read)));
  const rules = [MERCHANT_TIER_PRICING_RULE];
  const plan = planPricingLayer({ live, wanted: rules });
  if (plan.kind === 'exists') return record('merchant', what, 'exists', `layer version ${plan.version}`);
  const target = { scope: 'pricing', change: { kind: 'set_pricing_layer', layer: 'tier', scopeId: tier.id, rules } };
  const reason = `LOCAL TEST: TEST fee for ${tier.name}`;
  const out = await founderChange(pair, {
    submitProc: 'founderAdmin.control.configure.submit',
    confirmProc: 'founderAdmin.control.configure.confirm',
    input: {
      requestId: tierPricingLayerRequestId(tier.id, plan.expectedVersion, rules),
      change: target.change,
      reason,
      expectedVersion: plan.expectedVersion,
    },
    target,
    expectedVersion: plan.expectedVersion,
    reason,
  });
  record(
    'merchant',
    what,
    out.ok ? (out.outcome === 'noop' ? 'exists' : 'created') : 'refused',
    out.ok
      ? `${out.outcome}: TEST ${rules.map((r) => r.assetCode).join(', ')} fee (operator A proposed, operator B confirmed)`
      : out.refusal,
  );
}

export async function ensurePayoutTeammate(ctx, pair) {
  const { user } = ctx;
  const mate = pair.b;
  const members = async () => {
    const team = await call(user, 'q', 'pay', 'merchantOps.team.list', { limit: 50 });
    return team.ok ? { ok: true, items: team.data.items ?? [] } : { ok: false, refusal: describeMoneyRefusal(team.refusal) };
  };
  let listed = await members();
  if (!listed.ok) return listed;
  let plan = planPayoutChecker({ members: listed.items, checkerUserId: mate.userId });
  if (plan.kind === 'invite') {
    const invited = await call(user, 'm', 'pay', 'merchantOps.team.invite', {
      userId: mate.userId,
      role: MERCHANT_CHECKER_ROLE,
      label: MERCHANT_DISPLAY_NAME,
    });
    if (!invited.ok) return { ok: false, refusal: `teammate invite: ${describeMoneyRefusal(invited.refusal)}` };
    listed = await members();
    if (!listed.ok) return listed;
    plan = planPayoutChecker({ members: listed.items, checkerUserId: mate.userId });
  }
  if (plan.kind === 'accept') {
    let token;
    try {
      token = await approverScopedToken(pair.gctx, mate, 'pay:write');
    } catch (err) {
      return { ok: false, refusal: `teammate accept: the operator session could not be used (${oneLine(err.message)})` };
    }
    const accepted = await call(user, 'm', 'pay', 'merchantOps.team.acceptInvite', { memberId: plan.memberId }, token);
    if (!accepted.ok) return { ok: false, refusal: `teammate accept: ${describeMoneyRefusal(accepted.refusal)}` };
    listed = await members();
    if (!listed.ok) return listed;
    plan = planPayoutChecker({ members: listed.items, checkerUserId: mate.userId });
  }
  if (plan.kind === 'ready') return { ok: true };
  return {
    ok: false,
    refusal:
      plan.kind === 'wrong-role'
        ? `the TEST teammate is a ${plan.role} on the merchant; only finance or admin can request and approve a payout (populate does not change roles)`
        : `the TEST teammate cannot act on the merchant (${plan.kind})`,
  };
}

async function teammateStepUp(pair, merchantId) {
  const mate = pair.b;
  const probe = await pair.gctx.edge.mutate('identity', 'auth.stepUpPay', {}, mate.loginToken);
  if (probe.status === 404 || /No procedure found/i.test(pair.gates.refusalText(probe))) {
    return { ok: false, refusal: describeMoneyRefusal('No procedure found on path "auth.stepUpPay"') };
  }
  let totpCode;
  try {
    totpCode = await operatorFreshTotp(pair.gctx, mate.letter);
  } catch (err) {
    return { ok: false, refusal: `auth.step_up_required: ${oneLine(err.message)}` };
  }
  const minted = await pair.gctx.edge.mutate(
    'identity',
    'auth.stepUpPay',
    { merchantId, scopes: ['pay:payout'], factorProof: { totpCode } },
    mate.loginToken,
  );
  const data = trpcData(minted);
  if (typeof data?.accessToken !== 'string' || data.refreshable !== false) {
    return { ok: false, refusal: describeMoneyRefusal(pair.gates.refusalText(minted)) };
  }
  return { ok: true, token: data.accessToken };
}

const shortRef = (ref) => `${String(ref).slice(0, 6)}...${String(ref).slice(-4)}`;

export async function populateMerchantStepUpMoney(ctx, merchantId, { payments, windows, settlements }) {
  const { user, record } = ctx;
  const userId = user.account.userId;
  const spec = MERCHANT_PAYOUT_DESTINATION;

  let destinationReady = false;
  const dests = await call(user, 'q', 'pay', 'merchant.payoutDestinations.list', { merchantId, limit: 50 });
  if (!dests.ok) record('merchant', 'payout destination', 'refused', describeMoneyRefusal(dests.refusal));
  else {
    const dplan = planPayoutDestination({ destinations: dests.data.items ?? [] });
    if (dplan.kind === 'unverified') {
      record(
        'merchant',
        'payout destination',
        'exists',
        `${dplan.destination.railId} ${dplan.destination.kind} ${dplan.destination.destinationMasked} unverified; payout waits`,
      );
    } else if (dplan.kind === 'wait') {
      const active = await waitDestinationActive(ctx, merchantId, dplan.destination.railId, dplan.activatesAt);
      destinationReady = active.ok;
      record(
        'merchant',
        'payout destination',
        active.ok ? 'exists' : 'refused',
        active.ok
          ? `${dplan.destination.railId} ${dplan.destination.kind} ${dplan.destination.destinationMasked} active after the hold`
          : active.refusal,
      );
    } else if (dplan.kind === 'exists') {
      destinationReady = true;
      record(
        'merchant',
        'payout destination',
        'exists',
        `${dplan.destination.railId} ${dplan.destination.kind} ${dplan.destination.destinationMasked}`,
      );
    } else {
      const out = await savePayoutDestination(ctx, merchantId, dplan.spec);
      if (!out.ok) record('merchant', 'payout destination', 'refused', out.refusal);
      else if (out.data.status === 'held') {
        const active = await waitDestinationActive(ctx, merchantId, out.data.railId, out.data.activatesAt);
        destinationReady = active.ok;
        record(
          'merchant',
          'payout destination',
          active.ok ? 'created' : 'refused',
          active.ok
            ? `${out.data.railId} ${out.data.kind} ${shortRef(out.data.ref)} verified after step-up, active after the hold (${out.data.activatesAt})`
            : active.refusal,
        );
      } else {
        destinationReady = out.data.status === 'active';
        record(
          'merchant',
          'payout destination',
          'created',
          out.data.status === 'active'
            ? `${out.data.railId} ${out.data.kind} ${shortRef(out.data.ref)} active after step-up`
            : `${out.data.railId} ${out.data.kind} ${shortRef(out.data.ref)} pending until ${out.data.activatesAt} (destination change hold); payout waits`,
        );
      }
    }
  }

  const rplan = planMerchantRefund({ userId, payments });
  if (rplan.kind === 'exists') {
    record('merchant', 'refund', 'exists', `${rplan.refundId} ${rplan.refunded} refunded on payment ${rplan.paymentId}`);
  } else if (rplan.kind === 'skip') {
    record('merchant', 'refund', 'skipped', rplan.reason);
  } else {
    const tok = await ensurePayStepUp(ctx, merchantId);
    if (!tok.ok) record('merchant', 'refund', 'refused', tok.refusal);
    else {
      let out = null;
      let used = rplan;
      for (let attempt = 1; attempt <= MERCHANT_REFUND_ATTEMPTS; attempt += 1) {
        used = planMerchantRefund({ userId, payments, attempt });
        out = await call(
          user,
          'm',
          'pay',
          'payment.refund',
          { paymentId: used.paymentId, amount: used.amount, refundId: used.refundId },
          tok.token,
        );
        if (out.ok || !/pay\.refund_id_spent/i.test(out.refusal)) break;
      }
      record(
        'merchant',
        'refund',
        out.ok ? 'created' : 'refused',
        out.ok
          ? `${used.refundId} ${used.amount} ${MERCHANT_SETTLEMENT_ASSET} of ${out.data.amount} on payment ${out.data.id}: status ${out.data.status}, refunded ${out.data.refundedAmount}`
          : describeMoneyRefusal(out.refusal),
      );
    }
  }

  const approvals = await call(user, 'q', 'pay', 'merchantControl.approvals.list', { merchantId, limit: 200 });
  if (!approvals.ok) return record('merchant', 'payout', 'refused', describeMoneyRefusal(approvals.refusal));
  const payoutPayment = payments.find((p) => p.id === merchantPaymentId(userId, MERCHANT_PAYOUT_PAYMENT_N));
  const staged = planMerchantPayoutStage({
    settlements,
    approvals: approvals.data.items ?? [],
    window: payoutPayment ? utcDayLabel(payoutPayment.createdAt) : null,
  });
  const { target } = staged;
  let { stage, approval } = staged;
  if (stage === 'none') {
    return record(
      'merchant',
      'payout',
      'skipped',
      'no settlement with a net above zero for the payout payment yet (it must be captured and settled first)',
    );
  }
  if (stage === 'sent') {
    return record('merchant', 'payout', 'exists', `settlement ${target.id} paid_out, net ${target.net} ${target.assetId}`);
  }
  if (stage === 'failed') {
    return record(
      'merchant',
      'payout',
      'skipped',
      `settlement ${target.id} has a failed payout; populate does not retry or re-request a failed payout`,
    );
  }
  if (!destinationReady) {
    return record('merchant', 'payout', 'skipped', 'no active saved payout destination yet (see "payout destination" above)');
  }
  if (stage === 'request') {
    const pair = await operatorPair(ctx);
    if (!pair.ok) return record('merchant', 'payout request', 'refused', pair.refusal);
    const mate = await ensurePayoutTeammate(ctx, pair);
    if (!mate.ok) return record('merchant', 'payout request', 'refused', mate.refusal);
    const tok = await teammateStepUp(pair, merchantId);
    if (!tok.ok) return record('merchant', 'payout request', 'refused', tok.refusal);
    const out = await call(
      user,
      'm',
      'pay',
      'merchantControl.approvals.request',
      { merchantId, settlementId: target.id, railId: spec.railId },
      tok.token,
    );
    if (out.ok) {
      approval = out.data;
      stage = approval.status === 'approved' ? 'send' : 'decide';
      record(
        'merchant',
        'payout request',
        'created',
        `${approval.approvalId} ${approval.status} ${approval.amount} ${approval.assetCode} on ${approval.railId}, filed by the finance teammate (TEST operator B)`,
      );
    } else if (/pay\.approval_not_required/i.test(out.refusal)) {
      stage = 'send';
      record('merchant', 'payout request', 'exists', 'no approval needed: the amount is under the tier approval threshold');
    } else {
      return record('merchant', 'payout request', 'refused', `${describeMoneyRefusal(out.refusal)} (rail ${spec.railId})`);
    }
  } else {
    record('merchant', 'payout request', 'exists', `${approval.approvalId} ${approval.status} for settlement ${target.id}`);
  }
  if (stage === 'decide') {
    if (approval.makerUserId === userId) {
      return record(
        'merchant',
        'payout approval',
        'refused',
        'the open request was filed by the owner, and the owner cannot approve their own request; cancel it so the teammate can file a new one',
      );
    }
    const pair = await operatorPair(ctx);
    const mismatch = !pair.ok
      ? pair.refusal
      : approval.makerUserId !== pair.b.userId
        ? 'it was not filed by the TEST teammate'
        : approval.railId !== spec.railId
          ? `it names rail ${approval.railId}, not ${spec.railId}`
          : approval.assetCode !== target.assetId || Number(approval.amount) !== Number(target.net)
            ? `it names ${approval.amount} ${approval.assetCode}, not the settlement's ${target.net} ${target.assetId}`
            : null;
    if (mismatch) {
      return record('merchant', 'payout approval', 'skipped', `an open request is not approved by populate: ${mismatch}`);
    }
    const decided = await call(user, 'm', 'pay', 'merchantControl.approvals.decide', {
      approvalId: approval.approvalId,
      decision: 'approve',
      expectedPayloadHash: approval.payloadHash,
      reason: CHECKER_REASON,
    });
    if (!decided.ok) return record('merchant', 'payout approval', 'refused', describeMoneyRefusal(decided.refusal));
    approval = decided.data;
    const done = approval.status === 'approved' || approval.status === 'pending';
    record(
      'merchant',
      'payout approval',
      done ? 'created' : 'refused',
      done
        ? `${approval.approvalId} ${approval.status}, approved by the owner (a different person from the requester)`
        : `the request is ${approval.status}, not approved (voided or expired requests need a new one on the next run)`,
    );
    if (!done) return;
    stage = approval.status === 'approved' ? 'send' : 'founders';
  }
  if (stage === 'founders') {
    return record(
      'merchant',
      'payout send',
      'skipped',
      'the amount needs two founders on top of the checker; populate does not act as a founder, so the payout is not sent',
    );
  }
  const tok = await ensurePayStepUp(ctx, merchantId);
  if (!tok.ok) return record('merchant', 'payout send', 'refused', tok.refusal);
  const sent = await call(user, 'm', 'pay', 'settlement.payout', { settlementId: target.id, railId: spec.railId }, tok.token);
  record(
    'merchant',
    'payout send',
    sent.ok ? 'created' : 'refused',
    sent.ok
      ? `settlement ${sent.data.id} ${sent.data.status}, net ${sent.data.net} ${sent.data.assetId} via ${sent.data.payoutMethod ?? spec.railId}`
      : describeMoneyRefusal(sent.refusal),
  );
}

export function trpcData(res) {
  const data = res?.json?.result?.data;
  if (data && typeof data === 'object' && 'json' in data) return data.json;
  return data;
}

export function enrolledTestOperatorPair(file) {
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

export async function signInTestOperatorPair(gctx, gates) {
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

export async function decideKybByFounderPair(log, merchantId, deps = WORLD_DEPS) {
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

async function runMerchantAction(ctx, action, merchantId) {
  const { user, record, log } = ctx;
  const id = () => {
    const merchant = merchantId();
    if (!merchant) throw new Error('merchant id missing after create');
    return merchant;
  };
  if (action.kind === 'create-merchant') {
    const out = await call(user, 'm', 'pay', 'merchant.create', {
      mode: 'gateway',
      pricing: { feeBps: action.feeBps },
      displayName: action.displayName,
      legalName: action.legalName,
      settlementPrefs: { businessDetails: { label: MERCHANT_DISPLAY_NAME } },
    });
    record(
      'merchant',
      `merchant "${action.legalName}"`,
      out.ok ? 'created' : 'refused',
      out.ok ? `${out.data.id} fee ${out.data.feeBps} bps from PAY_MERCHANT_STARTER_FEE_BPS` : out.refusal,
    );
    return out.ok ? { merchantId: out.data.id } : {};
  }
  if (action.kind === 'submit-kyb') {
    const out = await call(user, 'm', 'pay', 'merchant.submitKyb', { merchantId: id(), kybRef: action.kybRef });
    record('merchant', 'KYB submit', out.ok ? 'created' : 'refused', out.ok ? out.data.kybStatus : out.refusal);
    return {};
  }
  if (action.kind === 'decide-kyb') {
    const merchant = id();
    const stub = await call(user, 'm', 'pay', 'merchant.decideKybStub', { merchantId: merchant, decision: 'approved' });
    if (stub.ok) {
      record('merchant', 'KYB decision', 'created', `sandbox stub ${stub.data.kybStatus}`);
      const signed = await resignInForMerchantScopes(user, record, 'sign-in after KYB approval');
      return signed ? {} : { moneyClosed: true };
    }
    if (!/kyb_operator_required|"pay:write" is required/.test(stub.refusal)) {
      record('merchant', 'KYB decision', 'refused', stub.refusal);
      return {};
    }
    const founders = await decideKybByFounderPair(log, merchant, ctx.deps ?? WORLD_DEPS);
    if (!founders.ok) {
      record('merchant', 'KYB pending', 'refused', founders.refusal);
      return { moneyClosed: true };
    }
    record('merchant', 'KYB decision', 'created', `founder pair ${founders.kybStatus}, approval ${founders.approvalId}`);
    const signed = await resignInForMerchantScopes(user, record, 'sign-in after KYB approval');
    return signed ? {} : { moneyClosed: true };
  }
  if (action.kind === 'create-payment') {
    const out = await call(user, 'm', 'pay', 'payment.create', {
      requestId: action.id,
      merchantId: id(),
      amount: action.amount,
      assetId: 'USDT',
      method: action.method,
      railAdapter: action.rail,
      customerRef: action.customerRef,
      metadata: { label: MERCHANT_DISPLAY_NAME },
      ...(action.rail === 'card-sandbox' && action.want === 'failed'
        ? { instrument: { kind: 'card', token: MERCHANT_SANDBOX_DECLINE_TOKEN } }
        : action.rail === 'card-sandbox'
          ? { instrument: { kind: 'card', token: 'tok_ok' } }
          : {}),
    });
    record(
      'merchant',
      `payment ${action.amount} USDT`,
      out.ok ? 'created' : 'refused',
      out.ok
        ? `${out.data.status} ${action.rail}${action.rail === 'crypto-native' ? ' (sandbox rail is off, left created)' : ''}`
        : out.refusal,
    );
    return {};
  }
  if (action.kind === 'authorize-payment') {
    const out = await call(user, 'm', 'pay', 'payment.authorize', { paymentId: action.id });
    const declined = action.decline && /declin/i.test(out.refusal ?? '');
    record(
      'merchant',
      `authorize ${action.id.slice(0, 8)}`,
      out.ok || declined ? 'created' : 'refused',
      out.ok ? out.data.status : declined ? 'sandbox decline (payment failed)' : out.refusal,
    );
    return {};
  }
  if (action.kind === 'capture-payment') {
    const out = await call(user, 'm', 'pay', 'payment.capture', { paymentId: action.id });
    record('merchant', `capture ${action.id.slice(0, 8)}`, out.ok ? 'created' : 'refused', out.ok ? out.data.status : out.refusal);
    return {};
  }
  if (action.kind === 'refund-payment') {
    const out = await call(user, 'm', 'pay', 'payment.refund', {
      paymentId: action.id,
      amount: action.amount,
      refundId: action.refundId,
    });
    record('merchant', `refund ${action.amount} USDT`, out.ok ? 'created' : 'refused', out.ok ? out.data.status : out.refusal);
    return {};
  }
  if (action.kind === 'create-link') {
    const out = await call(user, 'm', 'pay', 'merchant.createLink', {
      merchantId: id(),
      label: action.label,
      amount: action.amount,
      currency: 'USDT',
    });
    record('merchant', `link "${action.label}"`, out.ok ? 'created' : 'refused', out.ok ? out.data.id : out.refusal);
    return {};
  }
  if (action.kind === 'create-invoice') {
    const out = await call(user, 'm', 'pay', 'merchantOps.invoices.create', {
      requestId: action.requestId,
      assetId: 'USDT',
      amount: action.amount,
      customerRef: action.customerRef,
      description: action.description,
    });
    record(
      'merchant',
      `invoice ${action.amount} USDT`,
      out.ok ? 'created' : 'refused',
      out.ok ? (out.data.status ?? out.data.id) : out.refusal,
    );
    return {};
  }
  if (action.kind === 'ensure-subscription') {
    const merchant = id();
    const listed = await call(user, 'q', 'pay', 'mandate.list', { merchantId: merchant, limit: 50 });
    if (!listed.ok) {
      record('merchant', 'subscription mandate', 'refused', listed.refusal);
      return {};
    }
    let mandate = (listed.data.items ?? []).find((m) => m.customerId === action.customerRef);
    if (!mandate) {
      const made = await call(user, 'm', 'pay', 'mandate.create', {
        merchantId: merchant,
        customerId: action.customerRef,
        assetId: 'USDT',
        amount: action.amount,
        cadence: action.cadence,
        startsAt: action.startsAt,
      });
      if (!made.ok) {
        record('merchant', 'subscription mandate', 'refused', made.refusal);
        return {};
      }
      mandate = made.data;
      record('merchant', 'subscription mandate', 'created', mandate.id);
    } else record('merchant', 'subscription mandate', 'exists', mandate.id);
    const subs = await call(user, 'q', 'pay', 'subscription.list', { merchantId: merchant, limit: 50 });
    if (!subs.ok) {
      record('merchant', 'subscription', 'refused', subs.refusal);
      return {};
    }
    const have = (subs.data.items ?? []).find((s) => s.mandateId === mandate.id);
    if (have) {
      record('merchant', 'subscription', 'exists', `${have.id} ${have.status}`);
      return {};
    }
    const out = await call(user, 'm', 'pay', 'subscription.create', {
      mandateId: mandate.id,
      path: action.path,
      idempotencyKey: action.idempotencyKey,
    });
    record('merchant', 'subscription', out.ok ? 'created' : 'refused', out.ok ? `${out.data.id} ${action.path}` : out.refusal);
    return {};
  }
  if (action.kind === 'invite') {
    const out = await call(user, 'm', 'pay', 'merchantOps.team.invite', {
      userId: action.userId,
      role: action.role,
      label: action.label,
    });
    record(
      'merchant',
      'team invite',
      out.ok ? 'created' : 'refused',
      out.ok ? `${out.data.role ?? action.role} ${action.userId}` : out.refusal,
    );
    return {};
  }
  if (action.kind === 'skip-invite') {
    record('merchant', 'team invite', 'skipped', action.reason);
    return {};
  }
  record('merchant', action.kind, 'error', 'unknown merchant action');
  return {};
}

const STEP_FNS = {
  spaces: populateSpacesStep,
  transfers: populateTransfersStep,
  friend: populateFriendStep,
  earn: populateEarnStep,
  loans: populateLoansStep,
  cards: populateCardsStep,
  p2p: populateP2pStep,
  alerts: populateAlertsStep,
  trade: populateTradeStep,
  support: populateSupportStep,
  academy: populateAcademyStep,
  'academy-room': populateAcademyRoomStep,
  referral: populateReferralStep,
  blueprint: populateBlueprintStep,
  quant: populateQuantStep,
  market: populateMarketStep,
  token: populateTokenStep,
  agents: populateAgentsStep,
  merchant: populateMerchantStep,
};

export const VERIFY_READS = [
  { room: 'bank', item: 'spaces', mod: 'bank', proc: 'spaces.list', input: { limit: 200 }, count: (d) => d.length },
  { room: 'bank', item: 'activity (first page)', mod: 'bank', proc: 'activity.list', input: { limit: 50 }, count: (d) => d.items.length },
  {
    room: 'bank',
    item: 'portfolio priced assets',
    mod: 'bank',
    proc: 'portfolio.summary',
    input: undefined,
    count: (d) => d.priced.length,
  },
  { room: 'earn', item: 'positions', mod: 'bank', proc: 'earn.positions', input: { limit: 50 }, count: (d) => d.length },
  { room: 'loans', item: 'loans', mod: 'bank', proc: 'loans.list', input: { limit: 50 }, count: (d) => d.length },
  { room: 'cards', item: 'cards', mod: 'bank', proc: 'cards.list', input: { limit: 50 }, count: (d) => d.length },
  { room: 'p2p', item: 'offers', mod: 'p2p', proc: 'offers.list', input: { limit: 50 }, count: (d) => d.length },
  { room: 'notifications', item: 'inbox items', mod: 'notify', proc: 'notify.list', input: { limit: 50 }, count: (d) => d.items.length },
  { room: 'alerts', item: 'price alerts', mod: 'notify', proc: 'notify.alerts', input: { limit: 50 }, count: (d) => d.items.length },
  { room: 'support', item: 'tickets', mod: 'support', proc: 'listMine', input: { limit: 50 }, count: (d) => d.length },
  { room: 'academy', item: 'rooms', mod: 'academy', proc: 'rooms', input: { limit: 50 }, count: (d) => d.length },
  { room: 'academy', item: 'certificates granted', mod: 'academy', proc: 'myCerts', input: { limit: 50 }, count: (d) => d.length },
  { room: 'quant', item: 'saved strategies', mod: 'quant', proc: 'studio.list', input: { limit: 50 }, count: (d) => d.strategies.length },
  { room: 'market', item: 'vendor application', mod: 'market', proc: 'mine', input: undefined, count: (d) => (d ? 1 : 0) },
  { room: 'token', item: 'stakes', mod: 'token', proc: 'listStakes', input: { limit: 50 }, count: (d) => d.length },
  { room: 'blueprint', item: 'profile', mod: 'blueprint', proc: 'me', input: undefined, count: (d) => (d ? 1 : 0) },
  { room: 'merchant', item: 'merchant account', mod: 'pay', proc: 'merchant.me', input: undefined, count: (d) => (d ? 1 : 0) },
];

async function populateVerify(ctx) {
  const { user, record } = ctx;
  for (const r of VERIFY_READS) {
    const out = await call(user, 'q', r.mod, r.proc, r.input);
    if (!out.ok) {
      record(r.room, r.item, 'refused', out.refusal);
      continue;
    }
    const n = r.count(out.data);
    record(r.room, r.item, n > 0 ? 'exists' : 'skipped', n > 0 ? `PRESENT (${n})` : 'EMPTY (0)');
  }
  const progress = await call(user, 'q', 'academy', 'certProgress', { certId: 'foundations-v1' });
  if (progress.ok)
    record('academy', 'path progress', 'exists', `${progress.data.completedCount} of ${progress.data.requiredCount} lessons done`);
}

function renderTable(results) {
  const lines = [];
  for (const r of results)
    lines.push(
      `  ${r.status.toUpperCase().padEnd(7)} ${r.room.padEnd(10)} ${r.item}  ${r.detail ? `- ${oneLine(r.detail, 220)}` : ''}`.trimEnd(),
    );
  return lines.join('\n');
}

export async function cmdPopulate(argv, deps = WORLD_DEPS) {
  let opts;
  try {
    opts = parsePopulateArgs(argv);
  } catch (err) {
    die(err.message, 2);
  }
  const unknown = (opts.only ?? []).filter((k) => !POPULATE_STEPS.includes(k));
  if (unknown.length) die(`unknown step(s): ${unknown.join(', ')}. Steps: ${POPULATE_STEPS.join(', ')}`, 2);
  const steps = opts.only ?? POPULATE_STEPS;
  const { paths: p } = deps.guard();
  const log = makeLogger(p.log);
  if (opts.dryRun) {
    console.log(`populate (dry run, nothing is changed). ${LABEL}\nstate: ${p.stateDir}\nsteps: ${steps.join(', ')}`);
    console.log(`spaces: ${POPULATE_SPACES.map((s) => `${s.name} [${s.assetId}]`).join('; ')}`);
    console.log(`internal transfers: ${POPULATE_TRANSFERS.map((t) => `${t.amount} ${t.from}->${t.to}`).join('; ')}`);
    console.log(
      `friend -> user: ${POPULATE_FRIEND_TO_USER.map((t) => `${t.amount} ${t.asset}`).join('; ')}; user -> friend: ${POPULATE_USER_TO_FRIEND.map((t) => `${t.amount} ${t.asset}`).join('; ')}`,
    );
    return;
  }
  const secrets = readJson(p.secrets, null);
  if (!secrets) die('secrets.json missing in the local stack state directory');
  let login;
  try {
    login = parseLoginFile(fs.readFileSync(opts.loginFile, 'utf8'));
  } catch {
    login = null;
  }
  if (!login) die(`no Email / Password lines in ${opts.loginFile} (the test account note). Nothing was changed.`);
  const account = { handle: 'local_test_account', email: login.email, password: login.password, userId: null };
  const user = new EdgeClient(account, null, deps);
  try {
    await user.login();
  } catch (err) {
    die(`the test account could not sign in: ${oneLine(err.message, 200)}`);
  }
  log(`populate started for ${account.email} (${account.userId}). ${LABEL}. Steps: ${steps.join(', ')}`);

  const results = [];
  const ctx = { user, p, secrets, log, spaces: null, friend: null, record: null, deps };
  let room = 'run';
  ctx.record = (r, item, status, detail = '') => {
    const row = { room: r, item, status, detail };
    results.push(row);
    room = r;
    log(`populate ${status.toUpperCase()} ${r}: ${item}${detail ? ` - ${oneLine(detail, 200)}` : ''}`);
  };
  for (const key of opts.verify ? [] : steps) {
    try {
      await STEP_FNS[key](ctx);
    } catch (err) {
      ctx.record(room === 'run' ? key : room, `step ${key}`, 'error', oneLine(err.message ?? err, 300));
    }
  }
  if (opts.verify) await populateVerify(ctx);
  const summary = summarizeResults(results);
  if (opts.verify) {
    console.log(`\npopulate --verify (read-only): ${JSON.stringify(summary.total)}  ${LABEL}\n${renderTable(results)}`);
    return;
  }
  writePrivate(path.join(p.stateDir, 'run', 'populate-last.json'), {
    label: LABEL,
    at: nowIso(),
    userId: account.userId,
    summary,
    results,
  });
  console.log(`\npopulate: ${JSON.stringify(summary.total)}  ${LABEL}\n${renderTable(results)}`);
  if (summary.total.error > 0) process.exitCode = 3;
}

async function main() {
  const cmd = process.argv[2];
  if (cmd === 'watch') await cmdWatch();
  else if (cmd === 'seed') await cmdSeed();
  else if (cmd === 'status') cmdStatus();
  else if (cmd === 'populate') await cmdPopulate(process.argv.slice(3));
  else if (cmd === 'approve-kyb') await cmdApproveKyb(process.argv[3]);
  else if (cmd === 'open-dispute') await cmdOpenDispute(process.argv.slice(3));
  else
    die(
      'usage: local-test-world.mjs watch | seed | status | approve-kyb <merchantId> | open-dispute <paymentId> <reason> | populate [--only a,b] [--login-file <path>] [--dry-run] [--verify]',
      2,
    );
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

export function openDisputeArgs(argv) {
  const [paymentId, reason] = argv;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(paymentId ?? ''))) return null;
  const why = String(reason ?? '').trim();
  if (!why || why.length > DISPUTE_REASON_MAX || /[^\x20-\x7e]/.test(why)) return null;
  return { paymentId: paymentId.toLowerCase(), reasonCode: `LOCAL-TEST ${why}` };
}

export function planOpenDispute({ paymentId, payment, existing }) {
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
