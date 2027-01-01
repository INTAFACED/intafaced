#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { keepFilled, keptWhole } from './active-account-kept.mjs';
import { viewerToken } from './beta-front.mjs';
import { atHome, bringHome, homeChain, homeFile, payFirst, payForgotten, planFirst, readHome, staysFor } from './beta-home.mjs';
import { actorHash } from './beta-rewind-scrub.mjs';
import { deleteActorTapes, loadOrCreateSalt } from './beta-rewind-store.mjs';
import { CHAIN_HOST, CHAIN_PORTS } from '../scripts/local-test-facts.mjs';
import { giftReports, liveDeps, readTestnet, testnetAddress, testnetCandidates, testnetStep } from './beta-testnet.mjs';

const SELF = fileURLToPath(import.meta.url);

export const GRANT = Object.freeze({ asset: 'USDC', amount: '1000' });
export const MAX_FUNDED_PER_PERSON = 3;
const INVITED_DOMAIN = 'local-test.invalid';
export const TOKEN_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*-[0-9a-f]{10}$/;

export function invitedOwner(email, tokens) {
  const e = String(email ?? '')
    .trim()
    .toLowerCase();
  const own = tokens.emails?.get(e);
  if (own && tokens.has(own)) return own;
  const at = e.lastIndexOf('@');
  if (at < 1 || e.slice(at + 1) !== INVITED_DOMAIN) return null;
  const local = e.slice(0, at);
  const token = local.split('.')[0];
  return tokens.has(token) && (local === token || local.length > token.length + 1) ? token : null;
}

export const AGENTS_INVITE_PREFIX = 'zenyoda';
const AGENTS_ACCESS_EMAIL_SHA256 = Object.freeze(['97b039f8f2b54de85d748a95fd4fc5777c2394b6f7c7c2d9ab5cac5c5e659691']);
export const agentsInvite = (token) => {
  const t = String(token ?? '');
  return t.startsWith(AGENTS_INVITE_PREFIX) || AGENTS_ACCESS_EMAIL_SHA256.some((h) => t.endsWith(`-${h.slice(0, 10)}`));
};

const PAYIN_AGAIN = `http://${CHAIN_HOST}:${CHAIN_PORTS.relay}/payin-again`;

export const PARTNER_FUND_ID = 'beta-invite:v2';

export function readBankInstance(gates) {
  const stateDir = gates?.gatePaths?.()?.stateDir;
  if (!stateDir) return null;
  const bank = readJson(path.join(stateDir, 'run', 'processes.json'), null)?.bank;
  if (!bank || !Number.isSafeInteger(bank.pid) || typeof bank.startedAt !== 'string' || !bank.startedAt) return null;
  return `${bank.pid}:${bank.kernelStart ?? bank.startedAt}`;
}

/** `whole`: whose Spending somebody else gives back, the grant in it. `home`: the first dollars come into the own wallet, and nobody new gets any here. */
export function planPartner({ granted, tokens, bankInstance = null, whole = new Set(), home = false }) {
  return Object.entries(granted)
    .filter(([userId, g]) => !whole.has(userId) && !g.homeWallet && !(home && !g.partnerAt))
    .filter(([, g]) => tokens.has(g.token) && !(bankInstance && g.partnerAt && g.partnerInstance === bankInstance))
    .map(([userId, g]) => ({ userId, first: !g.partnerAt }));
}

/**
 * From here on the beta gives the first dollars into somebody's own wallet, and waits for no ID with them: it asks nobody for one, and it is play money
 * (project-state decision PR #5589). Whoever came before keeps what they have.
 */
export const AT_HOME_FROM = '2027-01-01T15:44:00Z';

export function planPass({ users, approved, pending, tokens, granted, revoked = new Set(), home = false }) {
  const owned = users.map((u) => ({ ...u, token: invitedOwner(u.email, tokens) })).filter((u) => u.token && !revoked.has(u.token));
  const waiting = new Set(pending.filter((r) => r.tier === 'full' || r.tier === 'basic').map((r) => r.userId));
  const approve = owned.filter((u) => waiting.has(u.id)).map((u) => u.id);
  const perPerson = new Map();
  for (const g of Object.values(granted)) perPerson.set(g.token, (perPerson.get(g.token) ?? 0) + 1);
  const fund = [];
  for (const u of owned) {
    const tiers = approved.get(u.id) ?? new Set();
    const isNew = home && u.createdAt >= AT_HOME_FROM;
    if (granted[u.id] || !(isNew || tiers.has('full') || tiers.has('institutional'))) continue;
    const n = perPerson.get(u.token) ?? 0;
    if (n >= MAX_FUNDED_PER_PERSON && !agentsInvite(u.token)) continue;
    perPerson.set(u.token, n + 1);
    fund.push({ userId: u.id, email: u.email, token: u.token });
  }
  return { approve, fund };
}

export const invitedPaths = (root = path.join(os.homedir(), '.intafaced', 'beta')) => ({
  invited: path.join(root, 'invited.json'),
  granted: path.join(root, 'granted.json'),
  changed: path.join(root, 'changed.json'),
  frontEvents: path.join(root, 'front-events.log'),
  answers: path.join(root, 'answers.json'),
  testnet: path.join(root, 'testnet-funded.json'),
  testnetReported: path.join(root, 'testnet-reported.json'),
});

const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
const writePrivate = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
};

const SEEN_EVERY_MS = 10 * 60_000;

export function readInvited(file) {
  const doc = readJson(file, {});
  const revoked = doc?.revoked ?? {};
  const tokens = Object.entries(doc?.tokens ?? {}).filter(([t]) => !Object.hasOwn(revoked, t));
  const kept = new Set(tokens.map(([t]) => t));
  return withEmails(
    kept,
    Object.entries(doc?.emails ?? {})
      .filter(([t]) => kept.has(t))
      .map(([t, e]) => [e, t]),
  );
}

function withEmails(tokens, pairs) {
  tokens.emails = new Map(pairs.map(([e, t]) => [String(e).trim().toLowerCase(), t]));
  return tokens;
}

export function recordInvited(file, token, now = new Date(), email = null) {
  if (!TOKEN_RE.test(String(token ?? ''))) return false;
  const doc = readJson(file, null) ?? { kind: 'intafaced-beta-invited', label: 'TEST beta: tokens of invited viewers', tokens: {} };
  if (Object.hasOwn(doc.revoked ?? {}, token)) return false;
  const own = email ? String(email).trim().toLowerCase() : null;
  const newEmail = own !== null && viewerToken(own) === token && doc.emails?.[token] !== own;
  if (newEmail) doc.emails = { ...doc.emails, [token]: own };
  const seen = doc.tokens?.[token];
  if (seen && !(now.getTime() - Date.parse(seen) >= SEEN_EVERY_MS)) {
    if (newEmail) writePrivate(file, doc);
    return false;
  }
  doc.tokens = { ...doc.tokens, [token]: now.toISOString() };
  writePrivate(file, doc);
  return !seen;
}

export function readRevoked(file) {
  return new Set(Object.keys(readJson(file, {})?.revoked ?? {}));
}

export function revokeInvited(file, token, now = new Date()) {
  if (!TOKEN_RE.test(String(token ?? ''))) return false;
  const doc = readJson(file, null) ?? { kind: 'intafaced-beta-invited', label: 'TEST beta: tokens of invited viewers', tokens: {} };
  doc.tokens = Object.fromEntries(Object.entries(doc.tokens ?? {}).filter(([t]) => t !== token));
  doc.revoked = { ...doc.revoked, [token]: now.toISOString() };
  writePrivate(file, doc);
  return true;
}

export function revokePlan({ users, token, email = null }) {
  const one = withEmails(new Set([token]), email ? [[email, token]] : []);
  return users.filter((u) => invitedOwner(u.email, one) === token).map((u) => u.id);
}

export function purgeRevokedRewindTapes(rewindDir, token) {
  if (!rewindDir || !TOKEN_RE.test(String(token ?? ''))) {
    return { deletedSessions: 0, deletedBlobs: 0, deletedHours: 0, skipped: true };
  }
  const saltPath = path.join(rewindDir, 'salt');
  if (!fs.existsSync(rewindDir) || !fs.existsSync(saltPath)) {
    return { deletedSessions: 0, deletedBlobs: 0, deletedHours: 0, skipped: true };
  }
  const salt = loadOrCreateSalt(rewindDir);
  const actor = actorHash(salt, token);
  if (!actor) return { deletedSessions: 0, deletedBlobs: 0, deletedHours: 0, skipped: true };
  return { ...deleteActorTapes(rewindDir, actor), skipped: false };
}

async function revoke({ root, checkout, token }) {
  const files = invitedPaths(root);
  if (!revokeInvited(files.invited, token)) throw new Error(`${token} is not a tester's token`);
  try {
    const purged = purgeRevokedRewindTapes(path.join(root, 'rewind'), token);
    if (!purged.skipped && purged.deletedSessions > 0) {
      console.log(`revoke: purged ${purged.deletedSessions} rewind session(s) and ${purged.deletedBlobs} blob(s) for ${token}`);
    }
  } catch (err) {
    console.log(`revoke: rewind purge failed: ${err.message}`);
  }
  console.log(`revoked ${token}: off the invite list; the front and the mailbox refuse them, no pass approves or funds them`);
  const gates = await import(pathToFileURL(path.join(checkout, 'tooling', 'scripts', 'local-test-gates.mjs')).href);
  const secrets = readJson(gates.gatePaths().secrets, null);
  if (!secrets) return void console.log('revoke: the stack has no secrets.json (down?): no session to end');
  const email = readJson(files.invited, {})?.emails?.[token] ?? null;
  const userIds = revokePlan({ users: gates.listAccountsAndTiers(secrets).users, token, email });
  const ended = gates.endSessions(secrets, userIds);
  console.log(`revoke: ${userIds.length} account(s) of ${token}; ${ended} live session(s) ended`);
}

export function markChanged(file, token, now = new Date()) {
  if (!TOKEN_RE.test(String(token ?? ''))) return;
  const doc = readJson(file, null) ?? {
    kind: 'intafaced-beta-changed',
    label: 'TEST beta: when each invited viewer last changed',
    tokens: {},
  };
  doc.tokens = { ...doc.tokens, [token]: now.toISOString() };
  writePrivate(file, doc);
}

async function pass({ root, checkout }) {
  const files = invitedPaths(root);
  const tokens = readInvited(files.invited);
  if (tokens.size === 0) return;
  const gates = await import(pathToFileURL(path.join(checkout, 'tooling', 'scripts', 'local-test-gates.mjs')).href);
  const secrets = readJson(gates.gatePaths().secrets, null);
  if (!secrets) throw new Error('the stack has no secrets.json: is it running?');
  const ownerOf = new Map();
  // before this pass looks at anybody: whoever is looked at for the first time in it still gets their grant
  let whole;
  try {
    whole = keptWhole(gates.gatePaths().stateDir);
    await keepFilled({
      state: gates.gatePaths().stateDir,
      bank: readBankInstance(gates),
      partner: async () => partnerToolDoor(await gates.makeContext({ log: () => {} })),
      ...(atHome() ? { forgotten: () => payForgotten(PAYIN_AGAIN) } : {}),
    });
  } catch (err) {
    console.log(`filled accounts: ${err.message}`);
  }
  const read = () => {
    const { users, approved, pending } = gates.listAccountsAndTiers(secrets);
    for (const u of users) ownerOf.set(u.id, invitedOwner(u.email, tokens));
    const revoked = readRevoked(files.invited);
    return planPass({ users, approved, pending, tokens, granted: readJson(files.granted, {}), revoked, home: atHome() });
  };
  let plan = read();
  if (plan.approve.length) {
    const ctx = await gates.makeContext({ log: (l) => console.log(l) });
    const rows = await gates.approvePending(ctx, null, { userIds: plan.approve });
    for (const r of rows) if (r.ok) markChanged(files.changed, ownerOf.get(r.userId));
    for (const r of rows)
      console.log(
        `invited ${r.handle}: ${r.tier} ${r.ok ? "approved through the stack's two-person TEST door" : `NOT approved: ${r.why}`}`,
      );
    plan = read();
  }
  for (const f of plan.fund) {
    const granted = readJson(files.granted, {});
    granted[f.userId] = { token: f.token, asset: GRANT.asset, amount: GRANT.amount, at: new Date().toISOString() };
    writePrivate(files.granted, granted);
    console.log(
      `invited ${f.email}: ${GRANT.amount} TEST ${GRANT.asset} granted ${atHome() ? 'into their own wallet' : 'at the TEST partner'}`,
    );
  }
  if (atHome())
    await bringFirst({ root, gates, secrets, tokens, files }).catch((err) =>
      console.log(`invited: dollars for the own wallet: ${err.message}`),
    );
  await keepAtPartner({ gates, tokens, files, whole, home: atHome() });
  // On practice nobody needs dollars on the test network; what is on its way there waits and goes on after the switch back.
  if (process.env.LOCAL_STACK_USER_VENUE !== 'practice') await sendOnTestnet({ gates, secrets, tokens, files, checkout });
  await reportGifts({ gates, files });
}

/**
 * The first dollars of somebody new, into their own wallet: paid once, because the chain takes their name once. Which wallet is written down before it is
 * asked for, so another wallet that they connect in between gets nothing. And what came into Spending for somebody whose dollars are home goes there too.
 */
export async function bringFirst({
  root,
  gates,
  secrets,
  tokens,
  files,
  first = (one) => payFirst({ url: `http://${CHAIN_HOST}:${CHAIN_PORTS.relay}/payin-deliver`, ...one }),
  forgotten = () => payForgotten(PAYIN_AGAIN),
  chainOf = homeChain,
  door = partnerToolDoor,
  log = (l) => console.log(l),
}) {
  const wallets = gates.walletsOf(secrets);
  const keep = (user, more) => {
    const all = readJson(files.granted, {});
    all[user] = { ...all[user], ...more };
    writePrivate(files.granted, all);
  };
  for (const one of planFirst({ granted: readJson(files.granted, {}), tokens, wallets })) {
    keep(one.user, { homeWallet: one.wallet });
    try {
      const tx = await first(one);
      keep(one.user, { homeAt: new Date().toISOString(), homeTx: tx });
      markChanged(files.changed, readJson(files.granted, {})[one.user]?.token);
      log(`invited ${one.user}: ${one.amount} TEST ${GRANT.asset} lie in their own wallet`);
    } catch (err) {
      log(`invited ${one.user}: the first dollars are NOT in their wallet yet: ${err.message}`);
    }
  }
  try {
    const again = await forgotten();
    if (again) log(`invited: the TEST chain had forgotten ${again} payments, and they are made again`);
    // Each first payment is asked for once more under its name, so that it stands in the chain's own list, also one from before there was a list. From then on
    // the line above looks after it.
    for (const [user, g] of Object.entries(readJson(files.granted, {})).filter(([, one]) => one.homeAt && !one.homeNamed))
      keep(user, { homeTx: await first({ user, wallet: g.homeWallet, amount: g.amount }), homeNamed: true });
  } catch (err) {
    log(`invited: what the TEST chain may have forgotten could not be looked for: ${err.message}`);
  }
  const home = readHome(homeFile(root)).people,
    moved = new Set(Object.keys(home).filter((user) => !home[user].stays)),
    fresh = Object.entries(readJson(files.granted, {})).filter(([user, g]) => g.homeAt && !home[user]);
  for (const [user] of fresh) moved.add(user);
  if (moved.size === 0) return;
  const book = gates.spendingBook(secrets),
    monthly = gates.monthlyFromSpending(secrets),
    open = (user) => home[user]?.moves.some((m) => !m.sentAt && !m.dropped);
  const due = [...moved].filter((user) => {
    const free = book.get(user)?.free ?? 0n;
    return open(user) || staysFor({ free, wallet: wallets.get(user), monthly: monthly.has(user) }) === null;
  });
  if (due.length === 0) return;
  const chain = await chainOf(gates.gatePaths().stateDir);
  const ask = door(await gates.makeContext({ log: () => {} }));
  for (const user of due)
    try {
      const made = await bringHome({
        file: homeFile(root),
        user,
        wallet: wallets.get(user),
        free: book.get(user)?.free ?? 0n,
        ask,
        paid: chain.paid,
      });
      if (made) log(`invited ${user}: ${made.amount} TEST ${GRANT.asset} went from Spending into their own wallet`);
    } catch (err) {
      log(`invited ${user}: what came into Spending is NOT in their wallet yet: ${err.message}`);
    }
}

function giftDoor(ctx) {
  return async (report) => {
    const raw = JSON.stringify(report);
    const res = await fetch(`${ctx.url('protocol')}/internal/test-gift`, {
      redirect: 'error',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...ctx.contracts.serviceAuthHeadersForBody('local-test-stack', ctx.secrets.internal, raw),
      },
      body: raw,
      signal: AbortSignal.timeout(30_000),
    });
    return res.status === 200 ? null : `${res.status} ${(await res.text()).slice(0, 200)}`;
  };
}

export async function reportGifts({ gates, files, door = giftDoor, log = (l) => console.log(l) }) {
  const reported = readJson(files.testnetReported, {});
  const due = giftReports(readTestnet(files.testnet), reported);
  if (due.length === 0) return;
  let send;
  try {
    send = door(await gates.makeContext({ log: () => {} }));
  } catch (err) {
    log(`invited: TEST gift state NOT reported to svc-protocol: ${err.message}`);
    return;
  }
  for (const { key, report } of due) {
    const why = await send(report).catch((err) => err.message);
    if (why) {
      log(`invited ${report.userId}: TEST gift state ${report.state} NOT reported to svc-protocol: ${why}`);
      continue;
    }
    reported[key] = { state: report.state, retrying: report.retrying, at: report.at };
    writePrivate(files.testnetReported, reported);
  }
}

async function sendOnTestnet({ gates, secrets, tokens, files, checkout }) {
  const { users, approved } = gates.listAccountsAndTiers(secrets);
  const candidates = testnetCandidates({ users, approved, tokens, accounts: readTestnet(files.testnet).accounts });
  const inFlight = Object.values(readTestnet(files.testnet).accounts).some((r) => r.state !== 'sent');
  if (candidates.length === 0 && !inFlight) return;
  const { PROTOCOL_EMBEDDED_WALLET_STATUS, PROTOCOL_VENUE_WALLET_STATUS } = await import(
    pathToFileURL(path.join(checkout, 'packages', 'contracts', 'dist', 'protocol-wallet-procedures.js')).href
  );
  const sessions = gates.liveSessions(
    secrets,
    candidates.map((c) => c.userId),
  );
  let ctx = null;
  const walletOf = async (userId) => {
    const sessionId = sessions.get(userId);
    if (!sessionId) return null;
    ctx ??= await gates.makeContext({ log: () => {} });
    const token = await gates.personToken(ctx, { userId, sessionId }, 60, gates.PERSON_PROTOCOL_READ_SCOPES);
    const embedded = (await ctx.edge.record(PROTOCOL_EMBEDDED_WALLET_STATUS, undefined, token)).data?.wallet?.address ?? null;
    if (embedded) return embedded;
    const connections = (await ctx.edge.record(PROTOCOL_VENUE_WALLET_STATUS, undefined, token)).data?.connections;
    return testnetAddress({ embedded, connections });
  };
  try {
    await testnetStep({
      file: files.testnet,
      candidates,
      deps: { ...liveDeps(), walletOf },
      log: (l) => console.log(l),
    });
  } catch (err) {
    console.log(`invited: testnet TEST USDC step stopped: ${err.message}`);
  }
}

export async function keepGrantAtPartner(call, userId) {
  const refused = (res) =>
    res.status === 200 ? null : `${res.status} ${res.json?.error ?? ''} ${res.json?.message ?? res.text ?? ''}`.trim();
  const set = refused(await call('/set', { owner: userId, custody: 'off' }));
  if (set) return set;
  return refused(await call('/fund', { owner: userId, fundId: PARTNER_FUND_ID, assetId: GRANT.asset, amount: GRANT.amount }));
}

export function partnerToolDoor(ctx) {
  return async (route, body) => {
    const raw = JSON.stringify(body);
    const res = await fetch(`${ctx.url('bank')}/test-partner${route}`, {
      redirect: 'error',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...ctx.contracts.serviceAuthHeadersForBody('local-test-stack', ctx.secrets.internal, raw),
      },
      body: raw,
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: res.status, json, text: text.slice(0, 300) };
  };
}

export async function keepAtPartner({
  gates,
  tokens,
  files,
  door = partnerToolDoor,
  log = (l) => console.log(l),
  bankInstance = readBankInstance(gates),
  whole,
  home = false,
}) {
  const granted = readJson(files.granted, {});
  const plan = planPartner({ granted, tokens, bankInstance, whole, home });
  if (plan.length === 0) return;
  const ctx = await gates.makeContext({ log: () => {} });
  const call = door(ctx);
  let latest = null;
  let dirty = false;
  try {
    for (const p of plan) {
      const why = await keepGrantAtPartner(call, p.userId);
      if (why) {
        log(`invited ${p.userId}: TEST funds NOT kept at the TEST partner: ${why}`);
        continue;
      }
      if (!p.first && !bankInstance) continue;
      latest ??= readJson(files.granted, {});
      const prev = latest[p.userId] ?? granted[p.userId];
      latest[p.userId] = {
        ...prev,
        partnerAt: prev?.partnerAt ?? new Date().toISOString(),
        ...(bankInstance ? { partnerInstance: bankInstance } : {}),
      };
      dirty = true;
      if (!p.first) continue;
      writePrivate(files.granted, latest);
      dirty = false;
      markChanged(files.changed, granted[p.userId]?.token);
      log(`invited ${p.userId}: ${GRANT.amount} TEST ${GRANT.asset} kept in their TEST partner account (fund ${PARTNER_FUND_ID})`);
    }
  } finally {
    if (dirty && latest) writePrivate(files.granted, latest);
  }
}

function arg(argv, name, fallback) {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? path.resolve(argv[i + 1]) : fallback;
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  const argv = process.argv.slice(2);
  const run = { pass, revoke }[argv[0]];
  if (!run || (argv[0] === 'revoke' && !TOKEN_RE.test(argv[1] ?? ''))) {
    console.error('usage: beta-invited.mjs pass | revoke <token> [--root <dir>] [--checkout <dir>]');
    process.exit(2);
  }
  run({
    root: arg(argv, '--root', path.join(os.homedir(), '.intafaced', 'beta')),
    checkout: arg(argv, '--checkout', path.resolve(path.dirname(SELF), '..', '..')),
    token: argv[1],
  }).catch((err) => {
    console.error(`beta-invited: ${err.message}`);
    process.exit(1);
  });
}
