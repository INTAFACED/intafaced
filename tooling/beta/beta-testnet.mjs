import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { MAX_FUNDED_PER_PERSON, agentsInvite, invitedOwner } from './beta-invited.mjs';

export const TESTNET_GRANT = Object.freeze({ asset: 'USDC', amount: '25' });
const SEND_REPO = 'INTAFACED/intafaced';
const SEND_WORKFLOW = 'hl-testnet-send.yml';
const TESTNET_INFO_URL = 'https://api.hyperliquid-testnet.xyz/info';
export const MAX_TRIES = 3;
export const RETRY_AFTER_MS = 5 * 60_000;
export const UNKNOWN_AFTER_MS = 20 * 60_000;
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const FUNDER_REFILL =
  "Hyperliquid's testnet faucet pays each mainnet address once and paid this one on 19 Nov 2026, so only a send from another funded testnet account refills it";

export function testnetAddress({ embedded, connections }) {
  if (embedded) return embedded;
  const live = (connections ?? []).filter((c) => c?.status === 'live' && c.address);
  live.sort((a, b) => String(b.connectedAt).localeCompare(String(a.connectedAt)));
  return live[0]?.address ?? null;
}

export const testnetKey = (userId, address) => `beta-testnet:${userId}:${String(address).toLowerCase()}`;

const SCALE = 8;
export function units(text) {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(String(text ?? '').trim());
  if (!m) throw new Error(`not a TEST USDC amount: "${text}"`);
  return BigInt(m[1]) * 10n ** BigInt(SCALE) + BigInt((m[2] ?? '').slice(0, SCALE).padEnd(SCALE, '0'));
}
// External: a fresh Hyperliquid address costs the sender 1 USDC in addition to the transfer.
export const ACTIVATION_FEE = '1';
export const grantCost = (amount = TESTNET_GRANT.amount) => units(amount) + units(ACTIVATION_FEE);
const holdsGrant = (amount) => units(amount) >= units(TESTNET_GRANT.amount);

// Our own agents sign up again and again, so no cap per person holds them, and any of them may try a change on the beta (project-state decision PR #5354).
// An old account of theirs has closed its browser: what it got would never come back.
export const OWN_FRESH_MS = 30 * 60_000;
// Whatever our own accounts use up, ten invited testers can still be paid.
const INVITED_RESERVE = 10n * grantCost();
const expired = ({ token, createdAt }, now) => agentsInvite(token) && !(now - Date.parse(createdAt) <= OWN_FRESH_MS);

export function testnetCandidates({ users, approved, tokens, accounts, now = Date.now() }) {
  const perPerson = new Map();
  const has = new Set();
  for (const r of Object.values(accounts)) {
    perPerson.set(r.token, (perPerson.get(r.token) ?? 0) + 1);
    has.add(r.userId);
  }
  const out = [];
  for (const u of users) {
    const token = invitedOwner(u.email, tokens);
    if (!token || has.has(u.id)) continue;
    if (!approved.get(u.id)?.size) continue;
    const candidate = { userId: u.id, email: u.email, token, createdAt: u.createdAt };
    if (expired(candidate, now) || (!agentsInvite(token) && (perPerson.get(token) ?? 0) >= MAX_FUNDED_PER_PERSON)) continue;
    out.push(candidate);
  }
  return out;
}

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
export const readTestnet = (file) => {
  const doc = readJson(file, null);
  return doc?.accounts
    ? doc
    : { kind: 'intafaced-beta-testnet', label: 'TEST beta: TEST USDC sent on the testnet to invited testers', accounts: {} };
};

export async function testnetStep({ file, candidates, deps, log, now = () => Date.now() }) {
  const doc = readTestnet(file);
  const save = () => writePrivate(file, doc);
  const at = () => new Date(now()).toISOString();
  const age = (r) => now() - Date.parse(r.at);
  const held = async (address) => holdsGrant(await deps.usdcAt(address));
  const sent = (r, why) => {
    Object.assign(r, { state: 'sent', at: at() });
    log(`invited ${r.userId}: ${r.amount} TEST USDC on the testnet at ${r.address} (${why})`);
  };
  const failed = (r, why) => {
    Object.assign(r, { state: 'failed', at: at(), why });
    const last = r.tries >= MAX_TRIES;
    log(
      `invited ${r.userId}: testnet TEST USDC NOT sent to ${r.address}: ${why}${last ? `; not tried again (${r.tries} of ${MAX_TRIES} tries)` : `; tried again in ${RETRY_AFTER_MS / 60_000} min`}`,
    );
  };

  for (const r of Object.values(doc.accounts)) {
    if (r.state === 'dispatched') {
      const run = await deps.runOf(r.runId);
      if (run?.status !== 'completed') continue;
      if (run.conclusion === 'success') {
        doc.funder = (await deps.funderAddress(r.runId).catch(() => null)) ?? doc.funder;
        sent(r, `run ${r.runId}`);
      } else if (deps.runAccepted ? await deps.runAccepted(r.runId).catch(() => false) : false) {
        sent(r, `run ${r.runId} ended ${run.conclusion}, but the venue accepted the send`);
      } else if (await held(r.address)) sent(r, `run ${r.runId} ended ${run.conclusion}, but the address holds it`);
      else failed(r, `run ${r.runId} ended ${run.conclusion}`);
    } else if (r.state === 'dispatching') {
      if (await held(r.address)) sent(r, 'its dispatch left no run id; the address holds it');
      else if (age(r) >= UNKNOWN_AFTER_MS)
        failed(r, `no run id was kept for its dispatch and the address holds nothing after ${UNKNOWN_AFTER_MS / 60_000} min`);
    }
  }
  save();
  if (Object.values(doc.accounts).some((r) => r.state === 'dispatching' || r.state === 'dispatched')) return;

  const again = Object.values(doc.accounts).filter(
    (r) => r.state === 'failed' && r.tries < MAX_TRIES && age(r) >= RETRY_AFTER_MS && !expired(r, now()),
  );
  const invitedFirst = (a, b) => Number(agentsInvite(a.token)) - Number(agentsInvite(b.token));
  const existing = new Set(Object.values(doc.accounts).map((r) => r.userId));
  const records = (token) => Object.values(doc.accounts).filter((r) => r.token === token).length;
  let next;
  for (const c of [...again, ...candidates].sort(invitedFirst)) {
    if (c.state) {
      next = c;
      break;
    }
    if (existing.has(c.userId)) continue;
    if (!agentsInvite(c.token) && records(c.token) >= MAX_FUNDED_PER_PERSON) continue;
    const address = await deps.walletOf(c.userId);
    if (!address) continue;
    if (!ADDRESS_RE.test(address)) {
      log(`invited ${c.userId}: testnet TEST USDC NOT sent: the wallet record's address "${address}" is not an 0x address`);
      continue;
    }
    next = {
      userId: c.userId,
      token: c.token,
      createdAt: c.createdAt,
      address: address.toLowerCase(),
      amount: TESTNET_GRANT.amount,
      tries: 0,
    };
    break;
  }
  if (!next) return;

  doc.funder ??= await deps.funderAddress().catch(() => null);
  const free = doc.funder ? await deps.spotFree(doc.funder) : null;
  const kept = agentsInvite(next.token) ? INVITED_RESERVE : 0n;
  if (free === null || units(free) < grantCost(next.amount) + kept) {
    const why =
      free === null
        ? 'the funder is unknown (no successful hl-testnet-send run names it)'
        : `the funder ${doc.funder} holds ${free} free TEST USDC`;
    if (doc.funderLow !== why) {
      doc.funderLow = why;
      save();
      const refill = free === null ? '' : `; its one faucet claim is spent: ${FUNDER_REFILL}`;
      log(
        `invited ${next.userId}: testnet TEST USDC NOT sent to ${next.address}: ${why}, under ${fmt(grantCost(next.amount) + kept)} (${next.amount} plus ${ACTIVATION_FEE} activation gas${kept ? `, and ${fmt(kept)} kept for invited testers` : ''})${refill}`,
      );
    }
    return;
  }
  delete doc.funderLow;

  const key = testnetKey(next.userId, next.address);
  const r = (doc.accounts[key] = { ...next, ...doc.accounts[key] });
  if (await held(r.address)) {
    sent(r, 'it already held it; nothing sent');
    save();
    return;
  }
  Object.assign(r, { state: 'dispatching', at: at(), tries: (r.tries ?? 0) + 1, runId: undefined, why: undefined });
  save();
  const d = await deps.dispatch(r.address, r.amount);
  if (d.ok && d.runId) {
    Object.assign(r, { state: 'dispatched', runId: d.runId });
    log(
      `invited ${r.userId}: ${r.amount} TEST USDC on its way to ${r.address} on the testnet (${SEND_WORKFLOW} run ${d.runId}, try ${r.tries})`,
    );
  } else if (d.ok)
    log(`invited ${r.userId}: ${SEND_WORKFLOW} dispatched for ${r.address}, but gh named no run; it is settled from the address`);
  else failed(r, `the dispatch failed: ${d.why}`);
  save();
}

const GIFT_STATE = Object.freeze({ dispatching: 'queued', dispatched: 'sent', sent: 'accepted', failed: 'failed' });

export function giftReports(doc, reported = {}, now = Date.now()) {
  const out = [];
  for (const [key, r] of Object.entries(doc.accounts ?? {})) {
    const state = GIFT_STATE[r.state];
    if (!state || !r.userId || !ADDRESS_RE.test(String(r.address ?? '')) || !r.at) continue;
    const report = {
      userId: r.userId,
      address: r.address.toLowerCase(),
      state,
      retrying: state === 'failed' && (r.tries ?? 0) < MAX_TRIES && !expired(r, now),
      at: r.at,
    };
    const last = reported[key];
    if (last && last.state === report.state && last.retrying === report.retrying && last.at === report.at) continue;
    out.push({ key, report });
  }
  return out;
}

const gh = (args, timeout = 60_000) => spawnSync('gh', args, { encoding: 'utf8', timeout });
const lastLine = (r) =>
  String(r.stderr || r.stdout || r.error?.message || '')
    .trim()
    .split('\n')
    .at(-1);

async function info(body, fetchImpl, wait = (ms) => new Promise((r) => setTimeout(r, ms))) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetchImpl(TESTNET_INFO_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 429 && attempt < 3) {
      await wait(2000 * 2 ** attempt);
      continue;
    }
    if (!res.ok) throw new Error(`testnet info ${body.type}: HTTP ${res.status}`);
    return res.json();
  }
}
const fmt = (u) => `${u / 10n ** BigInt(SCALE)}.${String(u % 10n ** BigInt(SCALE)).padStart(SCALE, '0')}`.replace(/\.?0+$/, '');

export function liveDeps({ fetchImpl = fetch } = {}) {
  return {
    async usdcAt(address) {
      const perp = await info({ type: 'clearinghouseState', user: address }, fetchImpl);
      const spot = await info({ type: 'spotClearinghouseState', user: address }, fetchImpl);
      const spotUsdc = spot?.balances?.find((b) => b.coin === 'USDC')?.total ?? '0';
      return fmt(units(perp?.marginSummary?.accountValue ?? '0') + units(spotUsdc));
    },
    async spotFree(address) {
      const spot = await info({ type: 'spotClearinghouseState', user: address }, fetchImpl);
      const row = spot?.balances?.find((b) => b.coin === 'USDC');
      if (!row) return '0';
      const free = units(row.total) - units(row.hold ?? '0');
      return fmt(free < 0n ? 0n : free);
    },
    async funderAddress(runId) {
      let id = runId;
      if (!id) {
        const r = gh([
          'run',
          'list',
          '-R',
          SEND_REPO,
          '--workflow',
          SEND_WORKFLOW,
          '--status',
          'success',
          '-L',
          '1',
          '--json',
          'databaseId',
        ]);
        id = r.status === 0 ? JSON.parse(r.stdout)[0]?.databaseId : null;
        if (!id) return null;
      }
      const r = gh(['run', 'view', String(id), '-R', SEND_REPO, '--log'], 90_000);
      return /\bUSDC (0x[0-9a-f]{40}) -> 0x[0-9a-f]{40}/i.exec(r.stdout ?? '')?.[1]?.toLowerCase() ?? null;
    },
    async dispatch(to, amount) {
      const r = gh(['workflow', 'run', SEND_WORKFLOW, '-R', SEND_REPO, '--ref', 'main', '-f', `to=${to}`, '-f', `amount=${amount}`]);
      if (r.status !== 0) return { ok: false, why: `gh exit ${r.status}: ${lastLine(r)}` };
      return { ok: true, runId: /\/actions\/runs\/(\d+)/.exec(`${r.stdout}\n${r.stderr}`)?.[1] ?? null };
    },
    async runOf(runId) {
      const r = gh(['run', 'view', String(runId), '-R', SEND_REPO, '--json', 'status,conclusion']);
      return r.status === 0 ? JSON.parse(r.stdout) : null;
    },
    async runAccepted(runId) {
      const r = gh(['run', 'view', String(runId), '-R', SEND_REPO, '--log'], 90_000);
      return r.status === 0 && /\b(?:spotSend|usdSend|sendAsset) \(nonce \d+\): ok\r?$/m.test(r.stdout ?? '');
    },
  };
}
