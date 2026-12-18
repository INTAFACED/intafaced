import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { MAX_FUNDED_PER_PERSON, invitedOwner } from './beta-invited.mjs';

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

export function judgeAccount(email, token) {
  return String(token ?? '').startsWith('zenyoda') && /^[^@]+\.ready\d{12}@local-test\.invalid$/.test(String(email ?? ''));
}

export const JUDGE_LIVE_MS = 30 * 60_000;

export function judgeLive(email, now = Date.now()) {
  const m = /\.ready(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})@/.exec(String(email ?? ''));
  if (!m) return false;
  const started = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  return now - started <= JUDGE_LIVE_MS && started - now <= JUDGE_LIVE_MS;
}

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
    const judge = judgeAccount(u.email, token);
    if (judge && !judgeLive(u.email, now)) continue;
    if (!judge && (perPerson.get(token) ?? 0) >= MAX_FUNDED_PER_PERSON) continue;
    out.push({ userId: u.id, email: u.email, token });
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
function walkOwnsWallet(root, email, address, createdAt, now) {
  if (!judgeLive(email, now)) return false;
  const stamp = email.match(/\.ready(\d{12})@/)[1];
  const lock = path.join(root, 'walk.lock');
  try {
    const pid = Number(fs.readFileSync(lock, 'utf8'));
    if (!Number.isSafeInteger(pid) || pid <= 0) return false;
    process.kill(pid, 0);
    const since = fs.statSync(lock).mtimeMs;
    const minute = (ms) => new Date(ms).toISOString().replace(/\D/g, '').slice(0, 12);
    if (stamp < minute(since) || stamp > minute(now)) return false;
    const current = (file) => (fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) >= since;
    const owns = (r) => r?.who?.email === email && r.wallet?.id && r.wallet.address?.toLowerCase() === address;
    const first = path.join(root, 'testers', stamp, 'tester.json');
    if (current(first)) {
      const tester = readJson(first, null);
      if (tester?.firstRunning && !tester.ended && owns(tester)) return true;
    }
    const desk = path.join(root, 'desk-walk');
    for (const dir of fs.existsSync(desk) ? fs.readdirSync(desk) : []) {
      const file = path.join(desk, dir, 'device.json');
      if (!current(file)) continue;
      const kept = readJson(file, null);
      if (owns(kept) && Array.isArray(kept.credentials) && kept.credentials.length) return true;
    }
    const created = Date.parse(createdAt);
    if (!Number.isFinite(created) || created + 1000 <= since) return false;
    const ready = path.join(root, 'ready');
    const dirs = fs.existsSync(ready) ? fs.readdirSync(ready).map((d) => path.join(ready, d)) : [];
    const args = process.platform === 'linux' ? fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0') : [];
    const out = args.indexOf('--out');
    if (out > 0 && args[out + 1] && args.some((s) => path.basename(s) === 'ready.mjs')) {
      dirs.push(path.resolve(fs.readlinkSync(`/proc/${pid}/cwd`), args[out + 1]));
    }
    return dirs.some((dir) =>
      ['', 'phone-'].some((side) => {
        const time = (name) => fs.statSync(path.join(dir, side + name), { throwIfNoEntry: false })?.mtimeMs;
        const invite = time('01-invite.png');
        return invite >= since && invite < created + 1000 && created <= time('02-signup.png') && !(time('03-wallet.png') >= since);
      }),
    );
  } catch {
    return false;
  }
}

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
  const eligible = (r, signupEmail) => {
    if (!r.token?.startsWith('zenyoda')) return true;
    const user = deps.userOf?.(r.userId);
    const email = signupEmail ?? user?.email;
    if (!email) return false;
    return !judgeAccount(email, r.token) || walkOwnsWallet(path.dirname(file), email, r.address, user?.createdAt, now());
  };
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

  let next, signupEmail;
  for (const r of Object.values(doc.accounts)) {
    if (r.state !== 'failed' || r.tries >= MAX_TRIES || r.walkEnded || !(age(r) >= RETRY_AFTER_MS)) continue;
    if (eligible(r)) {
      next = r;
      break;
    }
    if (await held(r.address)) sent(r, 'the walk ended but the address holds it');
    else {
      r.walkEnded = true;
      log(`invited ${r.userId}: the walk ended without a return path; no testnet retry`);
    }
    save();
  }
  if (!next) {
    const existing = new Set(Object.values(doc.accounts).map((r) => r.userId));
    const records = (token) => Object.values(doc.accounts).filter((r) => r.token === token).length;
    for (const c of candidates) {
      if (existing.has(c.userId)) continue;
      if (!judgeAccount(c.email, c.token) && records(c.token) >= MAX_FUNDED_PER_PERSON) continue;
      const address = await deps.walletOf(c.userId);
      if (!address) continue;
      if (!ADDRESS_RE.test(address)) {
        log(`invited ${c.userId}: testnet TEST USDC NOT sent: the wallet record's address "${address}" is not an 0x address`);
        continue;
      }
      const candidate = { userId: c.userId, token: c.token, address: address.toLowerCase(), amount: TESTNET_GRANT.amount, tries: 0 };
      if (!eligible(candidate, c.email)) continue;
      signupEmail = c.email;
      next = candidate;
      break;
    }
  }
  if (!next) return;

  doc.funder ??= await deps.funderAddress().catch(() => null);
  const free = doc.funder ? await deps.spotFree(doc.funder) : null;
  if (free === null || units(free) < grantCost(next.amount)) {
    const why =
      free === null
        ? 'the funder is unknown (no successful hl-testnet-send run names it)'
        : `the funder ${doc.funder} holds ${free} free TEST USDC`;
    if (doc.funderLow !== why) {
      doc.funderLow = why;
      save();
      const refill = free === null ? '' : `; its one faucet claim is spent: ${FUNDER_REFILL}`;
      log(
        `invited ${next.userId}: testnet TEST USDC NOT sent to ${next.address}: ${why}, under ${fmt(grantCost(next.amount))} (${next.amount} plus ${ACTIVATION_FEE} activation gas)${refill}`,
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
  if (!eligible(r, signupEmail)) return;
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

export function giftReports(doc, reported = {}) {
  const out = [];
  for (const [key, r] of Object.entries(doc.accounts ?? {})) {
    const state = GIFT_STATE[r.state];
    if (!state || !r.userId || !ADDRESS_RE.test(String(r.address ?? '')) || !r.at) continue;
    const report = {
      userId: r.userId,
      address: r.address.toLowerCase(),
      state,
      retrying: state === 'failed' && !r.walkEnded && (r.tries ?? 0) < MAX_TRIES,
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

export async function info(body, fetchImpl, wait = (ms) => new Promise((r) => setTimeout(r, ms))) {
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
