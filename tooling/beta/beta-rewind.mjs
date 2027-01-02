#!/usr/bin/env node
/**
 * One-command offline REWIND replayer, deterministic in-page causal sequencer host,
 * counterfactual bridge CLI, and regression test emitter (project-state#5648).
 *
 * Usage:
 *   node tooling/beta/beta-rewind.mjs --at 10m                 # stop at the moment ten minutes ago
 *   node tooling/beta/beta-rewind.mjs                           # replays owner's latest session
 *   node tooling/beta/beta-rewind.mjs --list                    # lists recent recorded sessions
 *   node tooling/beta/beta-rewind.mjs --session <id> --compare  # recorded vs today side-by-side
 *   node tooling/beta/beta-rewind.mjs --tape <file> --swap 4,5  # perturb one causal race
 *   node tooling/beta/beta-rewind.mjs --emit-test [path]        # emit standalone node:test regression
 */
import { execFileSync } from 'node:child_process';
import { createECDH, createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertHeadlessBrowserAllowed, findChromiumExecutable, headlessChromiumArgs } from '../uiproof/playwright-browsers.mjs';
import { buildAnswers } from './beta-rewind-answers.mjs';
import { emitRegressionTest } from './beta-rewind-emit-test.mjs';
import { loadFlightEngine, readTapeFile, sessionRecordToFlightTape } from './beta-rewind-flight.mjs';
import { actorHash, assertZeroLeaks } from './beta-rewind-scrub.mjs';
import { buildSequencerInitScript } from './beta-rewind-sequencer.mjs';
import { LIVE_BETA_DIR, LIVE_REWIND_DIR, RewindStore, loadOrCreateSalt, refuseLiveFilesUnderTest } from './beta-rewind-store.mjs';

const SELF = fileURLToPath(import.meta.url);
const DEFAULT_REPO_ROOT = path.resolve(path.dirname(SELF), '..', '..');
const SYSTEM_CHROMIUM_BINARIES = Object.freeze([
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
]);

let cachedMainCheckoutRoot = null;
function resolveMainCheckoutRoot(repoRoot = DEFAULT_REPO_ROOT) {
  const fromEnv = typeof process.env.INTAFACED_REPO_ROOT === 'string' ? process.env.INTAFACED_REPO_ROOT.trim() : '';
  if (fromEnv) return path.resolve(fromEnv);
  if (repoRoot === DEFAULT_REPO_ROOT && cachedMainCheckoutRoot) return cachedMainCheckoutRoot;
  let resolved = path.resolve(repoRoot);
  try {
    const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    }).trim();
    if (common && path.basename(common) === '.git') resolved = path.dirname(common);
  } catch {
    // fallback to repoRoot
  }
  if (repoRoot === DEFAULT_REPO_ROOT) cachedMainCheckoutRoot = resolved;
  return resolved;
}

function resolveReplayChromiumExecutable() {
  const fromPlaywright = findChromiumExecutable();
  if (fromPlaywright) return fromPlaywright;
  for (const candidate of SYSTEM_CHROMIUM_BINARIES) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

const DEFAULT_WINDOW_SEC = 120;
const DEFAULT_MAX_FULL_SESSION_MS = 180_000;
const ACTOR_RE = /^a_[0-9a-f]{16}$/;
const SAFE_COMMIT_RE = /^[0-9a-f]{7,40}$/i;

const MIME = Object.freeze({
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
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
});

// --- Pure-JS Keccak-256 (Ethereum domain 0x01) for zero-dep throwaway EVM address derivation ---
const MASK64 = 0xffffffffffffffffn;
const KECCAK_RC = [
  0x0000000000000001n,
  0x0000000000008082n,
  0x800000000000808an,
  0x8000000080008000n,
  0x000000000000808bn,
  0x0000000080000001n,
  0x8000000080008081n,
  0x8000000000008009n,
  0x000000000000008an,
  0x0000000000000088n,
  0x0000000080008009n,
  0x000000008000000an,
  0x000000008000808bn,
  0x800000000000008bn,
  0x8000000000008089n,
  0x8000000000008003n,
  0x8000000000008002n,
  0x8000000000000080n,
  0x000000000000800an,
  0x800000008000000an,
  0x8000000080008081n,
  0x8000000000008080n,
  0x0000000080000001n,
  0x8000000080008008n,
];
const KECCAK_ROTC = [1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 2, 14, 27, 41, 56, 8, 25, 43, 62, 18, 39, 61, 20, 44];
const KECCAK_PILN = [10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4, 15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1];

function rotl64(x, s) {
  const shift = BigInt(s);
  return ((x << shift) | (x >> (64n - shift))) & MASK64;
}

function keccakF1600(st) {
  const bc = Array.from({ length: 5 }, () => 0n);
  for (let round = 0; round < 24; round += 1) {
    for (let i = 0; i < 5; i += 1) {
      bc[i] = st[i] ^ st[i + 5] ^ st[i + 10] ^ st[i + 15] ^ st[i + 20];
    }
    for (let i = 0; i < 5; i += 1) {
      const t = bc[(i + 4) % 5] ^ rotl64(bc[(i + 1) % 5], 1);
      for (let j = 0; j < 25; j += 5) st[j + i] = (st[j + i] ^ t) & MASK64;
    }
    let t = st[1];
    for (let i = 0; i < 24; i += 1) {
      const j = KECCAK_PILN[i];
      bc[0] = st[j];
      st[j] = rotl64(t, KECCAK_ROTC[i]);
      t = bc[0];
    }
    for (let j = 0; j < 25; j += 5) {
      for (let i = 0; i < 5; i += 1) bc[i] = st[j + i];
      for (let i = 0; i < 5; i += 1) {
        st[j + i] = (bc[i] ^ (~bc[(i + 1) % 5] & MASK64 & bc[(i + 2) % 5])) & MASK64;
      }
    }
    st[0] = (st[0] ^ KECCAK_RC[round]) & MASK64;
  }
}

export function keccak256(bytes) {
  const input = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  const rate = 136;
  const st = Array.from({ length: 25 }, () => 0n);

  const paddedLen = Math.ceil((input.length + 1) / rate) * rate;
  const buf = Buffer.alloc(paddedLen);
  input.copy(buf);
  buf[input.length] ^= 0x01;
  buf[paddedLen - 1] ^= 0x80;

  for (let off = 0; off < paddedLen; off += rate) {
    for (let i = 0; i < rate / 8; i += 1) {
      st[i] = (st[i] ^ buf.readBigUInt64LE(off + i * 8)) & MASK64;
    }
    keccakF1600(st);
  }

  const out = Buffer.alloc(32);
  for (let i = 0; i < 4; i += 1) {
    out.writeBigUInt64LE(st[i], i * 8);
  }
  return out;
}

/**
 * Derives a deterministic, ephemeral throwaway EVM trading keypair for offline replay only.
 * Never persisted to disk and never derived from any real user key.
 */
export function generateThrowawayWallet(seedInput = 'offline-replay') {
  const keyBytes = createHash('sha256')
    .update(`intafaced-rewind-throwaway-key:v1:${String(seedInput)}`)
    .digest();
  // Ensure scalar is non-zero and valid for secp256k1.
  if (keyBytes.every((b) => b === 0)) keyBytes[31] = 1;
  const ecdh = createECDH('secp256k1');
  ecdh.setPrivateKey(keyBytes);
  const uncompressedPub = ecdh.getPublicKey(); // 65 bytes: 0x04 || X(32) || Y(32)
  const hash = keccak256(uncompressedPub.subarray(1));
  const address = `0x${hash.subarray(12).toString('hex')}`.toLowerCase();
  const privateKey = `0x${keyBytes.toString('hex')}`.toLowerCase();
  return { address, privateKey };
}

function viewerTokenLocal(email) {
  const e = String(email ?? '')
    .trim()
    .toLowerCase();
  if (!e.includes('@')) return null;
  const readable = e.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `${readable}-${createHash('sha256').update(e).digest('hex').slice(0, 10)}`;
}

export function parseRelativeTime(expr, nowMs = Date.now()) {
  const raw = String(expr ?? '').trim();
  if (!raw) throw new Error('empty --at timestamp');
  const rel = /^(\d+(?:\.\d+)?)\s*([smhd])$/i.exec(raw);
  if (rel) {
    const amount = Number(rel[1]);
    const unit = rel[2].toLowerCase();
    const mult = unit === 's' ? 1000 : unit === 'm' ? 60_000 : unit === 'h' ? 3_600_000 : 86_400_000;
    return Math.round(nowMs - amount * mult);
  }
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) {
    throw new Error(`invalid --at value "${raw}": pass an ISO timestamp or relative duration like 10m, 2h, 30s`);
  }
  return parsed;
}

export function parseCliArgs(argv) {
  const args = {
    session: null,
    tape: null,
    who: null,
    latest: false,
    at: null,
    against: 'recorded',
    compare: false,
    speed: 'max',
    windowSec: DEFAULT_WINDOW_SEC,
    perturbations: [],
    whatIf: null,
    emitTest: null,
    out: null,
    dir: null,
    list: false,
    json: false,
    help: false,
  };

  const nextVal = (i, flag) => {
    if (i + 1 >= argv.length) throw new Error(`${flag} requires a value`);
    return argv[i + 1];
  };

  for (let i = 0; i < argv.length; i += 1) {
    const tok = argv[i];
    switch (tok) {
      case '-h':
      case '--help':
        args.help = true;
        break;
      case '--session':
        args.session = nextVal(i, tok);
        i += 1;
        break;
      case '--tape':
        args.tape = nextVal(i, tok);
        i += 1;
        break;
      case '--who':
        args.who = nextVal(i, tok);
        i += 1;
        break;
      case '--latest':
        args.latest = true;
        break;
      case '--at':
        args.at = nextVal(i, tok);
        i += 1;
        break;
      case '--against':
        args.against = nextVal(i, tok);
        i += 1;
        break;
      case '--compare':
        args.compare = true;
        break;
      case '--speed': {
        const v = nextVal(i, tok);
        i += 1;
        if (v === 'max') {
          args.speed = 'max';
        } else {
          const num = Number(v);
          if (!Number.isFinite(num) || num <= 0) throw new Error(`invalid --speed value: ${v}`);
          args.speed = num;
        }
        break;
      }
      case '--window': {
        const v = Number(nextVal(i, tok));
        i += 1;
        if (!Number.isFinite(v) || v <= 0) throw new Error(`invalid --window value: ${argv[i]}`);
        args.windowSec = v;
        break;
      }
      case '--swap': {
        const v = nextVal(i, tok);
        i += 1;
        const parts = v.split(',').map((s) => Number(s.trim()));
        if (parts.length !== 2 || !Number.isSafeInteger(parts[0]) || !Number.isSafeInteger(parts[1])) {
          throw new Error(`invalid --swap value "${v}": expected <seqA,seqB>`);
        }
        args.perturbations.push({ kind: 'swap', seqA: parts[0], seqB: parts[1] });
        break;
      }
      case '--delay': {
        const v = nextVal(i, tok);
        i += 1;
        const colon = v.indexOf(':');
        if (colon <= 0) throw new Error(`invalid --delay value "${v}": expected <seq:deltaMs>`);
        const seq = Number(v.slice(0, colon));
        const deltaMs = Number(v.slice(colon + 1));
        if (!Number.isSafeInteger(seq) || !Number.isFinite(deltaMs)) {
          throw new Error(`invalid --delay value "${v}": expected <seq:deltaMs>`);
        }
        args.perturbations.push({ kind: 'delay', seq, deltaMs });
        break;
      }
      case '--drop': {
        const seq = Number(nextVal(i, tok));
        i += 1;
        if (!Number.isSafeInteger(seq)) throw new Error(`invalid --drop value "${argv[i]}": expected integer seq`);
        args.perturbations.push({ kind: 'drop', seq });
        break;
      }
      case '--override': {
        const v = nextVal(i, tok);
        i += 1;
        const colon = v.indexOf(':');
        if (colon <= 0) throw new Error(`invalid --override value "${v}": expected <seq:json>`);
        const seq = Number(v.slice(0, colon));
        if (!Number.isSafeInteger(seq)) throw new Error(`invalid --override seq in "${v}"`);
        let patch;
        try {
          patch = JSON.parse(v.slice(colon + 1));
        } catch (err) {
          throw new Error(`invalid --override JSON in "${v}": ${err.message}`);
        }
        if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
          throw new Error(`--override patch must be a JSON object`);
        }
        args.perturbations.push({ kind: 'override', seq, patch });
        break;
      }
      case '--what-if': {
        const raw = nextVal(i, tok);
        i += 1;
        try {
          args.whatIf = JSON.parse(raw);
        } catch (err) {
          throw new Error(`invalid --what-if JSON: ${err.message}`);
        }
        break;
      }
      case '--emit-test': {
        const maybeNext = argv[i + 1];
        if (maybeNext && !maybeNext.startsWith('-')) {
          args.emitTest = maybeNext;
          i += 1;
        } else {
          args.emitTest = true;
        }
        break;
      }
      case '--out':
        args.out = nextVal(i, tok);
        i += 1;
        break;
      case '--dir':
        args.dir = nextVal(i, tok);
        i += 1;
        break;
      case '--list':
        args.list = true;
        break;
      case '--json':
        args.json = true;
        break;
      default:
        throw new Error(`unknown argument: ${tok}`);
    }
  }
  return args;
}

function candidateActorsForWho(salt, who) {
  const trimmed = String(who ?? '').trim();
  if (!trimmed) return [];
  if (ACTOR_RE.test(trimmed)) return [trimmed];
  const out = new Set();
  const direct = actorHash(salt, trimmed);
  if (direct) out.add(direct);
  const tok = viewerTokenLocal(trimmed);
  if (tok) {
    const viaTok = actorHash(salt, tok);
    if (viaTok) out.add(viaTok);
  }
  return [...out];
}

const OWNER_FILE = 'owner.json';

function resolveOwnerActorCandidates({ betaDir = LIVE_BETA_DIR, env = process.env, salt }) {
  const candidates = new Set();
  // The address stays on this machine: the code is public.
  let named = [];
  try {
    named = JSON.parse(fs.readFileSync(path.join(betaDir, OWNER_FILE), 'utf8')).emails;
  } catch {
    // no file, nobody named
  }
  for (const email of [env.BETA_OWNER_EMAIL, ...(Array.isArray(named) ? named : [])]) {
    for (const a of candidateActorsForWho(salt, email)) candidates.add(a);
  }
  if (candidates.size > 0) return [...candidates];
  const invitedPath = path.join(betaDir, 'invited.json');
  try {
    if (fs.existsSync(invitedPath)) {
      const doc = JSON.parse(fs.readFileSync(invitedPath, 'utf8'));
      const emails = doc?.emails && typeof doc.emails === 'object' ? Object.values(doc.emails) : [];
      const tokens = doc?.tokens && typeof doc.tokens === 'object' ? Object.keys(doc.tokens) : [];
      if (emails.length === 1) {
        for (const a of candidateActorsForWho(salt, emails[0])) candidates.add(a);
      } else if (tokens.length === 1) {
        for (const a of candidateActorsForWho(salt, tokens[0])) candidates.add(a);
      }
    }
  } catch {
    // ignore unreadable invited.json
  }
  return [...candidates];
}

/**
 * Resolves a session or standalone tape file according to CLI flags (defaulting to the owner's latest session).
 */
export function resolveSession({
  rewindDir = LIVE_REWIND_DIR,
  betaDir = path.dirname(rewindDir),
  env = process.env,
  sessionId = null,
  tapePath = null,
  who = null,
  latest = false,
  at = null,
  nowMs = Date.now(),
  windowMs = DEFAULT_WINDOW_SEC * 1000,
} = {}) {
  const around = (untilMs) => ({ untilMs, bodiesForMs: Math.max(windowMs, DEFAULT_MAX_FULL_SESSION_MS) + 60_000 });
  if (tapePath) {
    const resolved = path.resolve(tapePath);
    const tape = readTapeFile(resolved);
    return { source: 'file', tapePath: resolved, tape, sessionMeta: null };
  }

  refuseLiveFilesUnderTest(rewindDir);
  const store = new RewindStore({ dir: rewindDir });

  if (sessionId) {
    const sessionMeta = store.listSessions().find((s) => s.sessionId === sessionId) ?? null;
    const loaded = store.loadSessionTape(sessionId, around(at ? parseRelativeTime(at, nowMs) : (sessionMeta?.endMs ?? Infinity)));
    if (!loaded) throw new Error(`rewind session "${sessionId}" not found in ${rewindDir}`);
    return { source: 'store', tape: sessionRecordToFlightTape(loaded), sessionMeta };
  }

  const allSessions = store.listSessions();
  if (allSessions.length === 0) {
    throw new Error(`no recorded rewind sessions found in ${rewindDir}`);
  }

  let pool = allSessions;
  const salt = loadOrCreateSalt(rewindDir);
  const ownerActors = new Set(resolveOwnerActorCandidates({ betaDir, env, salt }));
  if (who) {
    const wanted = who === 'owner' ? ownerActors : new Set(candidateActorsForWho(salt, who));
    if (who === 'owner' && !ownerActors.size)
      throw new Error(`nobody is named as the owner here: put {"emails": ["…"]} in ${path.join(betaDir, OWNER_FILE)}`);
    pool = allSessions.filter((s) => wanted.has(s.actor));
    if (pool.length === 0) {
      throw new Error(`no recorded rewind sessions matched --who in ${rewindDir}`);
    }
  } else if (!latest && !at) {
    const distinctActors = new Set(allSessions.map((s) => s.actor));
    if (distinctActors.size > 1) {
      const ownerPool = allSessions.filter((s) => ownerActors.has(s.actor));
      if (ownerPool.length > 0) pool = ownerPool;
    }
  }

  let chosen;
  let others = [];
  if (at || (who && !latest)) {
    // Without a time it is the last thing this person did, on whichever of
    // their tabs or devices: one left open keeps recording and ends last.
    const targetMs = at ? parseRelativeTime(at, nowMs) : pool[0].endMs;
    const backMs = at ? 60_000 : 600_000;
    // A report can arrive just after the tab closed. Never reach back to a
    // previous day, or select the tab that happened to stay open longest.
    const nearby = pool.filter((s) => s.startMs <= targetMs && s.endMs >= targetMs - backMs);
    if (!nearby.length) {
      const last = who ? `; their last one ended ${new Date(pool[0].endMs).toISOString()}` : '';
      throw new Error(`no recording at the requested time or in the preceding minute${last}`);
    }
    if (nearby.length > 1) {
      const ranked = nearby.map((session) => {
        let fault = -1;
        let action = -1;
        for (const ev of store.loadSessionTape(session.sessionId, { untilMs: -Infinity })?.events ?? []) {
          if (!Number.isFinite(ev.ts) || ev.ts > targetMs || ev.ts < targetMs - backMs) continue;
          if (ev.kind === 'fault') fault = Math.max(fault, ev.ts);
          if (['ui.press', 'ui.hold', 'ui.key', 'ui.input', 'ui.nav'].includes(ev.kind)) action = Math.max(action, ev.ts);
        }
        return { session, fault, action };
      });
      if (at) ranked.sort((a, b) => b.fault - a.fault || b.action - a.action);
      else ranked.sort((a, b) => Math.max(b.fault, b.action) - Math.max(a.fault, a.action));
      if (at && ranked[0].fault === ranked[1].fault && ranked[0].action === ranked[1].action) {
        throw new Error('multiple recordings match this time equally well. Use --list and --session to choose one');
      }
      chosen = ranked[0].session;
      others = ranked.slice(1).map((one) => one.session);
    } else chosen = nearby[0];
  } else {
    chosen = pool[0]; // listSessions() is already sorted newest endMs first
  }

  const loaded = store.loadSessionTape(chosen.sessionId, around(at ? parseRelativeTime(at, nowMs) : chosen.endMs));
  if (!loaded) throw new Error(`rewind session "${chosen.sessionId}" could not be loaded`);
  return {
    source: 'store',
    tape: sessionRecordToFlightTape(loaded),
    sessionMeta: chosen,
    others,
    // Null when nobody is named as the owner here.
    ownersVisit: ownerActors.size > 0 ? ownerActors.has(chosen.actor) : null,
  };
}

// Keep the complete session available to callers of resolveSession. Every CLI
// mode, including comparisons and emitted tests, uses the same bounded prefix.
export function resolveReplay(options) {
  const nowMs = options.nowMs ?? Date.now();
  const resolved = resolveSession({ ...options, nowMs });
  if (!options.at) return resolved;
  const { tape } = resolved;
  const cutoff = parseRelativeTime(options.at, nowMs) - tape.startedAtMs;
  const events = tape.events.filter((ev) => (ev.kind === 'ui.hold' ? ev.upMs : ev.tMs) <= cutoff);
  if (!events.length) throw new Error('recording has no events at or before the requested time');
  return { ...resolved, tape: { ...tape, events } };
}

export function resolveDistDir({
  against = 'recorded',
  servedCommit = null,
  rewindDir = LIVE_REWIND_DIR,
  repoRoot = DEFAULT_REPO_ROOT,
} = {}) {
  const mainCheckoutRoot = resolveMainCheckoutRoot(repoRoot);
  const todayCandidates = [
    path.join(path.resolve(repoRoot), 'apps', 'customer', 'dist'),
    ...(mainCheckoutRoot !== path.resolve(repoRoot) ? [path.join(mainCheckoutRoot, 'apps', 'customer', 'dist')] : []),
  ];
  const findToday = () => todayCandidates.find((d) => fs.existsSync(path.join(d, 'index.html'))) ?? null;

  if (against === 'today') {
    const today = findToday();
    if (!today) throw new Error(`today's customer build was not found (checked ${todayCandidates.join(', ')})`);
    return { distDir: today, label: 'today' };
  }

  if (against === 'recorded') {
    if (typeof servedCommit === 'string' && SAFE_COMMIT_RE.test(servedCommit)) {
      const archived = path.join(path.resolve(rewindDir), 'builds', servedCommit);
      if (fs.existsSync(path.join(archived, 'index.html'))) {
        return { distDir: archived, label: `recorded:${servedCommit.slice(0, 8)}` };
      }
    }
    // Another build would look like the moment and not be it (project-state#5648).
    throw new Error(
      `cannot show this moment without the archived build it was recorded on (${servedCommit ?? 'unknown'}, looked in ${path.join(rewindDir, 'builds')}). To replay it on this folder's own build: --against today`,
    );
  }

  const custom = path.resolve(against);
  if (!fs.existsSync(path.join(custom, 'index.html'))) {
    throw new Error(`--against folder "${custom}" does not contain index.html`);
  }
  return { distDir: custom, label: custom };
}

/**
 * Dynamically locates and loads Playwright (`playwright` or `playwright-core`) without requiring pnpm install.
 */
export async function loadPlaywright({ repoRoot = DEFAULT_REPO_ROOT } = {}) {
  for (const name of ['playwright', 'playwright-core']) {
    try {
      const mod = await import(name);
      if (mod?.chromium) return mod;
      if (mod?.default?.chromium) return mod.default;
    } catch {
      // try next candidate
    }
  }

  const mainCheckoutRoot = resolveMainCheckoutRoot(repoRoot);
  const roots = mainCheckoutRoot !== path.resolve(repoRoot) ? [path.resolve(repoRoot), mainCheckoutRoot] : [path.resolve(repoRoot)];
  const directCandidates = [];
  for (const root of roots) {
    directCandidates.push(
      path.join(root, 'node_modules', '.pnpm', 'node_modules', 'playwright-core', 'index.mjs'),
      path.join(root, 'node_modules', 'playwright-core', 'index.mjs'),
    );
    const pnpmDir = path.join(root, 'node_modules', '.pnpm');
    try {
      for (const entry of fs.readdirSync(pnpmDir)) {
        if (entry.startsWith('playwright-core@')) {
          directCandidates.push(path.join(pnpmDir, entry, 'node_modules', 'playwright-core', 'index.mjs'));
        }
      }
    } catch {}
  }

  for (const candidate of directCandidates) {
    if (!fs.existsSync(candidate)) continue;
    try {
      const mod = await import(pathToFileURL(candidate).href);
      if (mod?.chromium) return mod;
      if (mod?.default?.chromium) return mod.default;
    } catch {}
  }

  throw new Error('Could not locate playwright or playwright-core. Install or run inside a workspace with Playwright available.');
}

/**
 * Launches a headless Chromium browser for reuse across isolated per-replay BrowserContexts.
 */
export async function launchReplayBrowser({ repoRoot = DEFAULT_REPO_ROOT } = {}) {
  assertHeadlessBrowserAllowed();
  const pw = await loadPlaywright({ repoRoot });
  const executablePath = resolveReplayChromiumExecutable();
  const args = headlessChromiumArgs();
  return pw.chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    args,
  });
}

function insideDir(baseDir, targetPath) {
  return targetPath === baseDir || targetPath.startsWith(baseDir + path.sep);
}

/**
 * Creates an in-memory offline responder for a `distDir` so `replayTape` can fulfill
 * same-origin navigations and assets through Playwright's CDP route handler without
 * opening a loopback TCP socket (immune to Linux Chromium `net::ERR_NETWORK_CHANGED`).
 * Refuses to serve real-money builds (`data-money-mode="real"`).
 */
export function createOfflineStaticResponder({ distDir }) {
  const realDist = fs.realpathSync(path.resolve(distDir));
  const indexPath = path.join(realDist, 'index.html');
  if (!fs.existsSync(indexPath)) {
    throw new Error(`offline static server: index.html missing in ${realDist}`);
  }
  const rawIndexHtml = fs.readFileSync(indexPath, 'utf8');
  if (/data-money-mode\s*=\s*["']real["']/i.test(rawIndexHtml)) {
    throw new Error(`refusing offline replay against real-money build in ${realDist}`);
  }
  const indexHtml = /data-money-mode\s*=/i.test(rawIndexHtml)
    ? rawIndexHtml
    : rawIndexHtml.replace(/<html(\b[^>]*)>/i, '<html$1 data-money-mode="test">');
  const indexBuf = Buffer.from(indexHtml, 'utf8');

  function respond(pathname, method = 'GET') {
    const p = pathname || '/';
    if (p.startsWith('/api/') || p.startsWith('/ws/') || p === '/api' || p === '/ws') {
      const body = Buffer.from(JSON.stringify({ error: 'offline_replay_no_upstream', path: p }), 'utf8');
      return {
        status: 503,
        headers: { 'content-type': 'application/json; charset=utf-8', 'content-length': String(body.length) },
        body: method === 'HEAD' ? Buffer.alloc(0) : body,
      };
    }

    let decoded;
    try {
      decoded = decodeURIComponent(p);
    } catch {
      return { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: Buffer.from('bad request', 'utf8') };
    }

    const rel = path.normalize(decoded).replace(/^([/\\])+/, '');
    if (rel && rel !== 'index.html' && !rel.split(path.sep).some((seg) => seg.startsWith('.'))) {
      const candidate = path.join(realDist, rel);
      try {
        const realFile = fs.realpathSync(candidate);
        if (insideDir(realDist, realFile) && fs.statSync(realFile).isFile()) {
          const data = fs.readFileSync(realFile);
          return {
            status: 200,
            headers: {
              'content-type': MIME[path.extname(realFile).toLowerCase()] ?? 'application/octet-stream',
              'content-length': String(data.length),
              'cache-control': 'no-store',
            },
            body: method === 'HEAD' ? Buffer.alloc(0) : data,
          };
        }
      } catch {}
    }

    if (p.startsWith('/assets/')) {
      return { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: Buffer.from('not found', 'utf8') };
    }

    return {
      status: 200,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'content-length': String(indexBuf.length),
        'cache-control': 'no-store',
      },
      body: method === 'HEAD' ? Buffer.alloc(0) : indexBuf,
    };
  }

  return { respond };
}

/**
 * Starts a strictly offline loopback static HTTP server (`127.0.0.1:0`) for a dist folder.
 * Refuses to serve real-money builds (`data-money-mode="real"`).
 */
export async function startOfflineStaticServer({ distDir }) {
  const { respond } = createOfflineStaticResponder({ distDir });

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const reply = respond(url.pathname, req.method);
    res.writeHead(reply.status, reply.headers);
    res.end(req.method === 'HEAD' ? undefined : reply.body);
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const addr = server.address();
  const origin = `http://127.0.0.1:${addr.port}`;
  return {
    origin,
    port: addr.port,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

function inspectTapeForTradingWallet(tape) {
  let userId = null;
  let sessionActionKey = null;
  let needsSeed = false;

  const startsByRid = new Map();
  for (const ev of tape.events) {
    if (ev.kind === 'http.start') startsByRid.set(ev.rid, ev);
    if (ev.kind === 'http.body') {
      const start = startsByRid.get(ev.rid);
      const p = start?.path?.split(/[?#]/)[0] ?? '';
      if (ev.authProjection?.syntheticUserId && !userId) {
        userId = ev.authProjection.syntheticUserId;
      } else if (ev.body && typeof ev.body === 'object' && !Array.isArray(ev.body)) {
        if (typeof ev.body.syntheticUserId === 'string' && !userId) userId = ev.body.syntheticUserId;
        if (typeof ev.body?.result?.data?.userId === 'string' && !userId) userId = ev.body.result.data.userId;
      }
      if (p === '/api/v1/venue/session' && ev.body && typeof ev.body === 'object') {
        const cur = ev.body.current;
        if (cur && typeof cur === 'object') {
          if (typeof cur.actionKey === 'string' && cur.actionKey && cur.actionKey !== '[REDACTED]') {
            sessionActionKey = cur.actionKey;
          }
          if (cur.state === 'live' || ev.body.keptInBrowser === true) {
            needsSeed = true;
          }
        }
      }
      if (ev.walletProjection?.keptInBrowser === true) {
        needsSeed = true;
      }
    }
    if (ev.kind === 'ui.storage' && typeof ev.key === 'string' && ev.key.includes('trading')) {
      needsSeed = true;
    }
  }

  return {
    userId: userId ?? '11111111-1111-4111-8111-111111111111',
    sessionActionKey: sessionActionKey ?? 'session:replay:1',
    needsSeed,
  };
}

async function resolvePlaywrightTarget(page, target) {
  if (!target || typeof target !== 'object') return null;
  const candidates = [];
  if (typeof target.testId === 'string' && target.testId) {
    candidates.push(page.getByTestId(target.testId).first());
  }
  if (typeof target.role === 'string' && target.role && typeof target.name === 'string' && target.name) {
    candidates.push(page.getByRole(target.role, { name: target.name }).first());
  }
  if (typeof target.ariaLabel === 'string' && target.ariaLabel) {
    candidates.push(page.locator(`[aria-label=${JSON.stringify(target.ariaLabel)}]`).first());
  }
  if (typeof target.cssPath === 'string' && target.cssPath) {
    candidates.push(page.locator(target.cssPath).first());
  }
  if (typeof target.role === 'string' && target.role && !target.name) {
    candidates.push(page.getByRole(target.role).first());
  }

  const there = async () => {
    for (const locator of candidates) {
      try {
        if ((await locator.count()) > 0) return { locator, point: null };
      } catch {}
    }
    return null;
  };
  let found = await there();
  if (!found && candidates.length) {
    // The recorded seconds pass at once here, and the part of the page that they pressed can still be loading.
    await Promise.any(candidates.map((locator) => locator.waitFor({ state: 'attached', timeout: 1_500 }))).catch(() => {});
    found = await there();
  }
  if (found) return found;

  if (typeof target.x === 'number' && Number.isFinite(target.x) && typeof target.y === 'number' && Number.isFinite(target.y)) {
    return { locator: null, point: { x: target.x, y: target.y } };
  }
  return null;
}

// Holds arrive at pointer-up, so prices and even requests triggered by a hold may
// precede its marker. Keep other events in their recorded order (project-state decision PR #5648).
function replaySteps(events) {
  const pointers = [];
  for (const ev of events) {
    if (ev.kind !== 'ui.hold') continue;
    const down = ev.downMs ?? ev.tMs;
    const up = ev.upMs ?? down + (ev.durationMs ?? 0);
    pointers.push({ ...ev, phase: 'down', tMs: down });
    if (ev.peakDx || ev.peakDy) {
      const peak = Number.isFinite(ev.peakAtMs) ? ev.peakAtMs : down + (up - down) / 2;
      pointers.push({ ...ev, phase: 'peak', tMs: Math.max(down, Math.min(peak, up)) });
    }
    pointers.push({ ...ev, phase: 'up', tMs: up });
  }
  if (!pointers.length) return events;
  const compare = (a, b) => a.tMs - b.tMs || a.seq - b.seq;
  pointers.sort(compare);
  const steps = [];
  let i = 0;
  for (const ev of events) {
    if (ev.kind === 'ui.hold') continue;
    while (i < pointers.length && compare(pointers[i], ev) < 0) steps.push(pointers[i++]);
    steps.push(ev);
  }
  return steps.concat(pointers.slice(i));
}

/** They pressed a page that had come to rest. Here it can still be sliding in, and × was pressed beside it (#21444). */
async function atRest(page) {
  const still = page.evaluate(async () => {
    const moves = document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getComputedTiming().endTime <= 2_000);
    await Promise.allSettled(moves.map((a) => a.finished));
  });
  await Promise.race([still.catch(() => {}), paceWait(2_000)]);
}

/** Where the person's finger was, if that still lies on the button, else its middle. */
async function pointOf({ locator, point }, target, timeout) {
  const box = await locator?.boundingBox({ timeout });
  if (!box) return point;
  const { x, y } = target;
  // A small movement from the edge can leave the button even when it would not from the center.
  const inside = Number.isFinite(x) && Number.isFinite(y) && x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;
  return inside ? { x, y } : { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/**
 * What somebody typed into Search is never on the tape, only how long it was. Of a sentence they sent to us (beta-felt.mjs) we have the words, cleaned:
 * which input brings how much of them. `said`: `{ atMs, words }`, on the tape's clock. They stay beside the tape, for a test made from one is public.
 */
export function typedWords(events, said) {
  const typed = new Map();
  for (const { atMs, words } of said) {
    const before = events.filter((e) => e.tMs <= atMs + 2_000),
      enters = before.filter((e) => e.kind === 'ui.key' && e.key === 'Enter'),
      own = enters.length && atMs - enters.at(-1).tMs < 5_000 ? enters.pop() : null,
      from = enters.at(-1)?.tMs ?? -1,
      run = before.filter(
        (e) => e.kind === 'ui.input' && e.redacted && e.tMs > from && e.tMs > atMs - 180_000 && (!own || e.tMs <= own.tMs),
      ),
      field = run.at(-1)?.target?.cssPath,
      mine = run.filter((e) => e.target?.cssPath === field);
    mine.forEach((e, i) => typed.set(e.seq, i === mine.length - 1 ? words : words.slice(0, e.length ?? 0)));
  }
  return typed;
}
/** The sentences this person sent during this recording. */
export function saidDuring(tape, rewindDir) {
  const file = path.join(path.dirname(rewindDir), 'felt.log'),
    lines = [`${file}.1`, file].flatMap((f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n') : [])).filter(Boolean);
  if (!lines.length || !tape.actor) return [];
  const salt = loadOrCreateSalt(rewindDir);
  return lines.flatMap((line) => {
    try {
      const { time, viewer, words } = JSON.parse(line);
      return Number.isFinite(time) && typeof words === 'string' && actorHash(salt, viewer) === tape.actor ? [{ time, words }] : [];
    } catch {
      return [];
    }
  });
}

async function drivePlaywrightUiEvent(page, ev, uiDivergences, held, timeout, typed = new Map()) {
  if (ev.kind === 'ui.resize') {
    await page.setViewportSize({ width: ev.width, height: ev.height });
    return;
  }

  if (ev.kind !== 'ui.input') held.delete('out of reach');

  if (ev.kind === 'ui.press') {
    held.delete('unknown words');
    const resolved = await resolvePlaywrightTarget(page, ev.target);
    if (!resolved) {
      uiDivergences.push({ kind: 'ui_target_missing', seq: ev.seq, tMs: ev.tMs, eventKind: ev.kind, target: ev.target });
      return;
    }
    const button = ev.button === 2 ? 'right' : ev.button === 1 ? 'middle' : 'left';
    if (resolved.locator) {
      // Only the way to the button has a limit. The press has none: cut off halfway on a full machine, it was lost (#19192).
      await resolved.locator.click({ button, timeout, trial: true });
    }
    await atRest(page);
    const { x, y } = (await pointOf(resolved, ev.target, timeout)) ?? ev.target;
    await page.mouse.click(x, y, { button });
    return;
  }

  if (ev.kind === 'ui.hold') {
    if (ev.phase !== 'down') {
      const start = held.get(ev.seq);
      if (!start) return;
      if (ev.phase === 'peak') {
        await page.mouse.move(start.x + (ev.peakDx ?? 0), start.y + (ev.peakDy ?? 0));
        return;
      }
      if (ev.peakDx || ev.peakDy || ev.endDx || ev.endDy) {
        await page.mouse.move(start.x + (ev.endDx ?? 0), start.y + (ev.endDy ?? 0));
      } else if (ev.cancelled) {
        await page.mouse.move(start.x + (ev.movedPx > 0 ? ev.movedPx : 80), start.y);
      }
      await page.mouse.up();
      held.delete(ev.seq);
      return;
    }
    const resolved = await resolvePlaywrightTarget(page, ev.target);
    if (!resolved) {
      uiDivergences.push({ kind: 'ui_target_missing', seq: ev.seq, tMs: ev.tMs, eventKind: ev.kind, target: ev.target });
      return;
    }
    await atRest(page);
    const { x, y } = (await pointOf(resolved, ev.target, timeout)) ?? {};
    if (x === undefined || y === undefined) {
      uiDivergences.push({ kind: 'ui_target_missing', seq: ev.seq, tMs: ev.tMs, eventKind: ev.kind, target: ev.target });
      return;
    }

    await page.mouse.move(x, y);
    await page.mouse.down();
    held.set(ev.seq, { x, y });
    return;
  }

  if (ev.kind === 'ui.key') {
    if (ev.redacted || !ev.key) return;
    // Enter would take whatever stands first under an empty line: once it was "Sign in" (#21444).
    if (['Enter', 'Escape'].includes(ev.key) && held.delete('unknown words') && ev.key === 'Enter') return;
    if (ev.target) {
      const resolved = await resolvePlaywrightTarget(page, ev.target);
      if (resolved?.locator) {
        try {
          await resolved.locator.focus({ timeout });
        } catch {}
      }
    }
    const mods = [];
    if (ev.ctrl) mods.push('Control');
    if (ev.meta) mods.push('Meta');
    if (ev.alt) mods.push('Alt');
    if (ev.shift) mods.push('Shift');
    const chord = mods.length > 0 ? `${mods.join('+')}+${ev.key}` : ev.key;
    await page.keyboard.press(chord);
    return;
  }

  if (ev.kind === 'ui.input') {
    const value = typed.get(ev.seq) ?? (ev.redacted ? null : ev.value);
    if (typeof value !== 'string') {
      if (!(ev.length > 0)) held.delete('unknown words');
      else if (!held.has('unknown words')) {
        held.set('unknown words', true);
        uiDivergences.push({ kind: 'words_not_kept', seq: ev.seq, tMs: ev.tMs, eventKind: ev.kind, target: ev.target });
      }
      return;
    }
    held.delete('unknown words');
    // Every letter of a sentence would wait its full time for a field that something else covers.
    if (held.get('out of reach') === ev.target?.cssPath && ev.target?.cssPath) return;
    held.set('out of reach', ev.target?.cssPath);
    const resolved = await resolvePlaywrightTarget(page, ev.target);
    if (!resolved?.locator) {
      uiDivergences.push({ kind: 'ui_target_missing', seq: ev.seq, tMs: ev.tMs, eventKind: ev.kind, target: ev.target });
      return;
    }
    await resolved.locator.fill(value, { timeout });
    held.delete('out of reach');
  }
}

function paceWait(ms) {
  return new Promise((resolve) => {
    const timer = globalThis.setTimeout(resolve, ms);
    if (typeof timer?.unref === 'function') timer.unref();
  });
}

/**
 * Chromium refuses a picture when its graphics process stops during the capture, and starts that process again by itself (#19742).
 * The page's clock is held, so another take shows the same moment. Any other error, or a third refusal, still fails.
 */
async function takePicture(page, file) {
  for (let take = 1; ; take += 1) {
    try {
      await page.screenshot({ path: file });
      return;
    } catch (err) {
      if (take === 3 || !String(err?.message).includes('Unable to capture screenshot')) throw err;
      process.stderr.write(`beta-rewind: the browser refused ${path.basename(file)} (take ${take}), taking it again\n`);
    }
  }
}

/**
 * Replays a `FlightTape` completely offline inside headless Chromium with deterministic virtual clock,
 * exact causal HTTP/WS interleaving, dynamic ID learning, and throwaway trading key rewriting.
 */
export async function replayTape({
  tape,
  said = [],
  distDir,
  perturbations = [],
  speed = 'max',
  windowMs = DEFAULT_WINDOW_SEC * 1000,
  maxFullSessionMs = DEFAULT_MAX_FULL_SESSION_MS,
  targetMs = undefined,
  barrierTimeoutMs = 1500,
  strict = false,
  outDir = null,
  captureScreenshots = true,
  seedTradingKey = undefined,
  repoRoot = DEFAULT_REPO_ROOT,
  browser: externalBrowser = null,
  flightEngine: providedEngine = null,
} = {}) {
  if (!tape) throw new Error('replayTape requires tape');
  if (!distDir) throw new Error('replayTape requires distDir');

  const startedWall = Date.now();
  const engine = providedEngine ?? (await loadFlightEngine({ repoRoot }));

  let prepared = sessionRecordToFlightTape(tape);
  prepared = engine.normalizeTape(prepared);
  const whole = prepared;
  prepared = engine.sliceWindow(prepared, {
    windowMs,
    maxFullSessionMs: Math.max(maxFullSessionMs, windowMs),
    ...(targetMs !== undefined ? { targetMs } : {}),
  });
  if (Array.isArray(perturbations) && perturbations.length > 0) {
    prepared = engine.applyPerturbations(prepared, perturbations);
  }

  const walletHints = inspectTapeForTradingWallet(prepared);
  const throwaway = generateThrowawayWallet(`${prepared.sessionId}:${prepared.startedAtMs}`);
  const throwawayWallet = {
    address: throwaway.address,
    privateKey: throwaway.privateKey,
    userId: walletHints.userId,
    sessionActionKey: walletHints.sessionActionKey,
  };
  const shouldSeedTradingKey = typeof seedTradingKey === 'boolean' ? seedTradingKey : walletHints.needsSeed;

  const artifactsDir = outDir ? path.resolve(outDir) : null;
  if (artifactsDir) {
    fs.mkdirSync(artifactsDir, { recursive: true, mode: 0o700 });
  }

  const { respond } = createOfflineStaticResponder({ distDir });
  let ownedBrowser = null;
  let context = null;

  try {
    let browser = externalBrowser;
    if (!browser) {
      ownedBrowser = await launchReplayBrowser({ repoRoot });
      browser = ownedBrowser;
    }

    context = await browser.newContext({
      viewport: { width: prepared.viewport.width, height: prepared.viewport.height },
      deviceScaleFactor: prepared.viewport.dpr || 1,
      reducedMotion: prepared.reducedMotion ? 'reduce' : 'no-preference',
      ignoreHTTPSErrors: true,
    });

    const blockedExternalRequests = [];
    const localOrigin = 'http://127.0.0.1';

    await context.route('**/*', (route) => {
      const rawUrl = route.request().url();
      let parsed;
      try {
        parsed = new URL(rawUrl);
      } catch {
        blockedExternalRequests.push({ url: rawUrl, method: route.request().method(), reason: 'invalid_url' });
        return route.abort('blockedbyclient');
      }
      if (parsed.origin === localOrigin) {
        const reply = respond(parsed.pathname, route.request().method());
        return route.fulfill({ status: reply.status, headers: reply.headers, body: reply.body });
      }
      if (parsed.protocol === 'data:' || parsed.protocol === 'blob:' || parsed.protocol === 'about:') {
        return route.continue();
      }
      blockedExternalRequests.push({ url: rawUrl, method: route.request().method(), reason: 'external_origin' });
      return route.abort('blockedbyclient');
    });

    if (typeof context.routeWebSocket === 'function') {
      await context.routeWebSocket('**/*', (ws) => {
        let parsed;
        try {
          parsed = new URL(ws.url());
        } catch {
          parsed = null;
        }
        if (!parsed || parsed.host !== new URL(localOrigin).host) {
          blockedExternalRequests.push({ url: ws.url(), method: 'WS', reason: 'external_ws' });
          ws.close({ code: 1006, reason: 'offline_blocked' });
        }
      });
    }

    // Answers from before the window still stand on the page at its start.
    const cutMs = prepared.startedAtMs - whole.startedAtMs;
    const before = whole.events.filter((ev) => ev.tMs < cutMs).map((ev) => ({ ...ev, tMs: ev.tMs - cutMs }));
    const answers = buildAnswers([...before, ...prepared.events]);
    // The page gets every body once, with its question.
    if (answers) {
      prepared = { ...prepared, events: prepared.events.map((ev) => (answers.rids[ev.rid] ? { ...ev, body: undefined } : ev)) };
    }
    const initScript = buildSequencerInitScript({
      tape: prepared,
      answers,
      barrierTimeoutMs,
      strict,
      throwawayWallet,
      seedTradingKey: shouldSeedTradingKey,
    });
    await context.addInitScript(initScript);

    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (err) => {
      pageErrors.push({
        kind: 'fault',
        faultKind: 'error',
        name: err?.name || 'Error',
        message: err?.message || String(err),
      });
    });

    const initialUrl = `${localOrigin}${prepared.initialRoute.startsWith('/') ? prepared.initialRoute : `/${prepared.initialRoute}`}`;
    await page.goto(initialUrl, { waitUntil: 'domcontentloaded', timeout: 15_000 });
    await page.waitForFunction(() => Boolean(globalThis.__rewindDriver), null, { timeout: 10_000 });
    await page.evaluate(() => globalThis.__rewindDriver.flushMicrotasks(10));

    const screenshots = { before: null, start: null, fault: null, end: null };
    const wantShots = Boolean(artifactsDir && captureScreenshots);
    if (wantShots) {
      const beforePath = path.join(artifactsDir, 'before.png');
      await takePicture(page, beforePath);
      screenshots.before = beforePath;
      screenshots.start = beforePath;
    }

    const uiDivergences = [];
    const timeline = [];
    let prevTMs = 0;
    const stepStartedWall = Date.now();
    const isPlaywrightUi = (kind) =>
      kind === 'ui.press' || kind === 'ui.hold' || kind === 'ui.key' || kind === 'ui.input' || kind === 'ui.resize';
    const isPaced = speed !== 'max' && typeof speed === 'number' && speed > 0;

    const steps = replaySteps(prepared.events);
    const held = new Map(),
      typed = typedWords(
        prepared.events,
        said.map(({ time, words }) => ({ atMs: time - prepared.startedAtMs, words })),
      );
    let idx = 0;
    while (idx < steps.length) {
      const ev = steps[idx];
      if (isPaced && ev.tMs > prevTMs) {
        const delayReal = Math.min((ev.tMs - prevTMs) / speed, 2000);
        if (delayReal >= 4) await paceWait(delayReal);
      }

      if (isPlaywrightUi(ev.kind)) {
        prevTMs = ev.tMs;
        await page.evaluate(
          ({ seq, tMs }) => {
            globalThis.__rewindDriver.setCurrentSeq(seq);
            return globalThis.__rewindDriver.advanceTo(tMs);
          },
          { seq: ev.seq, tMs: ev.tMs },
        );
        // The beta's machine is often full, and a press given up after two seconds there lost the moment (#19192).
        const timeout = Math.max(5000, Math.min(10_000, 90_000 - (Date.now() - startedWall)));
        // A press that can't be made is told as a difference. It never costs the picture of the moment (project-state#5648).
        await drivePlaywrightUiEvent(page, ev, uiDivergences, held, timeout, typed).catch((err) => {
          if (page.isClosed()) throw err;
          uiDivergences.push({ kind: 'ui_action_failed', seq: ev.seq, tMs: ev.tMs, eventKind: ev.kind, target: ev.target });
        });
        const faultCheck = await page.evaluate(
          async (check) => {
            await globalThis.__rewindDriver.flushMicrotasks(10);
            if (!check) return false;
            const s = globalThis.__rewindDriver.snapshot();
            return s.faults.length > 0 || s.divergences.length > 0;
          },
          Boolean(wantShots && !screenshots.fault),
        );
        timeline.push({ seq: ev.seq, tMs: ev.tMs, kind: ev.kind, driver: 'playwright', ...(ev.phase ? { phase: ev.phase } : {}) });
        idx += 1;

        if (wantShots && !screenshots.fault) {
          if (faultCheck || uiDivergences.length > 0 || pageErrors.length > 0) {
            const faultPath = path.join(artifactsDir, 'fault.png');
            await takePicture(page, faultPath);
            screenshots.fault = faultPath;
          }
        }
      } else if (isPaced) {
        prevTMs = ev.tMs;
        const stepRes = await page.evaluate((eventObj) => globalThis.__rewindDriver.stepEvent(eventObj), ev);
        timeline.push({ seq: ev.seq, tMs: ev.tMs, kind: ev.kind, ok: stepRes?.ok !== false });
        idx += 1;
        if (wantShots && !screenshots.fault) {
          const faultCheck = await page.evaluate(() => {
            const s = globalThis.__rewindDriver.snapshot();
            return s.faults.length > 0 || s.divergences.length > 0;
          });
          if (faultCheck || uiDivergences.length > 0 || pageErrors.length > 0) {
            const faultPath = path.join(artifactsDir, 'fault.png');
            await takePicture(page, faultPath);
            screenshots.fault = faultPath;
          }
        }
      } else {
        // Batch consecutive non-Playwright events into a single V8 evaluate call for minimal CDP overhead.
        const batch = [];
        while (idx + batch.length < steps.length && !isPlaywrightUi(steps[idx + batch.length].kind)) {
          batch.push(steps[idx + batch.length]);
        }
        const stopOnFault = Boolean(wantShots && !screenshots.fault);
        const batchRes = await page.evaluate(({ eventsBatch, stop }) => globalThis.__rewindDriver.stepBatch(eventsBatch, stop), {
          eventsBatch: batch,
          stop: stopOnFault,
        });
        for (const r of batchRes.results) timeline.push(r);
        const consumed = Math.max(1, batchRes.processedCount || batch.length);
        prevTMs = batch[consumed - 1].tMs;
        idx += consumed;

        if (wantShots && !screenshots.fault && (batchRes.faultDetected || uiDivergences.length > 0 || pageErrors.length > 0)) {
          const faultPath = path.join(artifactsDir, 'fault.png');
          await takePicture(page, faultPath);
          screenshots.fault = faultPath;
        }
      }
    }

    await page.evaluate(() => globalThis.__rewindDriver.flushMicrotasks(12));
    const stepElapsedMs = Date.now() - stepStartedWall;
    const snap = await page.evaluate(() => globalThis.__rewindDriver.snapshot());

    if (wantShots) {
      if (!screenshots.fault && (snap.faults.length || snap.divergences.length || uiDivergences.length || pageErrors.length)) {
        screenshots.fault = path.join(artifactsDir, 'fault.png');
        await takePicture(page, screenshots.fault);
      }
      const endPath = path.join(artifactsDir, 'end.png');
      await takePicture(page, endPath);
      screenshots.end = endPath;
    }

    // Deduplicate backup pageErrors against in-page captured window.error / unhandledrejection events.
    const allFaults = [...snap.faults];
    for (const pe of pageErrors) {
      const peMsg = String(pe.message ?? '').trim();
      const dup = allFaults.some((f) => {
        const fMsg = String(f.message ?? '').trim();
        return fMsg === peMsg || (fMsg.length > 0 && peMsg.includes(fMsg)) || (peMsg.length > 0 && fMsg.includes(peMsg));
      });
      if (!dup) {
        allFaults.push({
          kind: 'fault',
          seq: snap.currentSeq,
          tMs: snap.virtualPerf,
          faultKind: pe.faultKind,
          name: pe.name,
          message: pe.message,
          source: null,
          line: null,
          col: null,
        });
      }
    }

    const allDivergences = [...snap.divergences, ...uiDivergences];
    const allBlocked = [...blockedExternalRequests, ...snap.externalBlocked];
    const elapsedMs = Date.now() - startedWall;

    const verdict = engine.computeVerdict({
      recorded: prepared,
      replayed: [...snap.beliefs, ...allFaults],
      elapsedMs,
    });

    const result = {
      sessionId: prepared.sessionId,
      servedCommit: prepared.servedCommit,
      distDir: path.resolve(distDir),
      warmStart: Boolean(prepared.warmStart),
      engineSource: engine.engineSource,
      elapsedMs,
      stepElapsedMs,
      virtualEndMs: snap.virtualPerf,
      verdict,
      faults: allFaults,
      consoleErrors: snap.consoleErrors,
      beliefs: snap.beliefs,
      finalBelief: snap.finalBelief,
      divergences: allDivergences,
      blockedExternalRequests: allBlocked,
      learnedIds: snap.learnedIds,
      notKept: snap.notKept,
      throwawayAddress: throwawayWallet.address,
      screenshots,
      artifactsDir,
      timeline,
      tape: prepared,
    };

    if (artifactsDir) {
      const verdictDoc = {
        sessionId: result.sessionId,
        servedCommit: result.servedCommit,
        distDir: result.distDir,
        warmStart: result.warmStart,
        engineSource: result.engineSource,
        elapsedMs: result.elapsedMs,
        virtualEndMs: result.virtualEndMs,
        verdict: result.verdict,
        faults: result.faults,
        divergences: result.divergences,
        blockedExternalRequests: result.blockedExternalRequests,
        screenshots: result.screenshots,
      };
      const verdictJson = `${JSON.stringify(verdictDoc, null, 2)}\n`;
      const timelineJson = `${JSON.stringify(result.timeline, null, 2)}\n`;
      assertZeroLeaks(verdictJson, { allowedSessionId: result.sessionId });
      assertZeroLeaks(timelineJson, { allowedSessionId: result.sessionId });
      fs.writeFileSync(path.join(artifactsDir, 'verdict.json'), verdictJson, { mode: 0o600 });
      fs.writeFileSync(path.join(artifactsDir, 'timeline.json'), timelineJson, { mode: 0o600 });
    }

    return result;
  } finally {
    if (context) {
      try {
        await context.close();
      } catch {}
    }
    if (ownedBrowser) {
      try {
        await ownedBrowser.close();
      } catch {}
    }
  }
}

/**
 * Replays a tape against BOTH the recorded build and today's build side-by-side.
 */
export async function runCompare({
  tape,
  recordedDistDir,
  todayDistDir,
  perturbations = [],
  speed = 'max',
  windowMs = DEFAULT_WINDOW_SEC * 1000,
  outDir = null,
  captureScreenshots = true,
  repoRoot = DEFAULT_REPO_ROOT,
  browser: externalBrowser = null,
} = {}) {
  const ownedBrowser = externalBrowser ? null : await launchReplayBrowser({ repoRoot });
  const browser = externalBrowser ?? ownedBrowser;
  try {
    const recorded = await replayTape({
      tape,
      distDir: recordedDistDir,
      perturbations,
      speed,
      windowMs,
      outDir: outDir ? path.join(outDir, 'recorded') : null,
      captureScreenshots,
      repoRoot,
      browser,
    });

    const today = await replayTape({
      tape,
      distDir: todayDistDir,
      perturbations,
      speed,
      windowMs,
      outDir: outDir ? path.join(outDir, 'today') : null,
      captureScreenshots,
      repoRoot,
      browser,
    });

    // A missed click or reply can make the exception disappear without repairing anything.
    const incomplete = [recorded, today].some((r) => r.divergences.length || r.blockedExternalRequests.length);
    const fixed =
      !incomplete &&
      recorded.verdict.recordedFaultCount > 0 &&
      recorded.verdict.reproduced &&
      recorded.faults.length === recorded.verdict.recordedFaultCount &&
      !today.verdict.reproduced &&
      today.faults.length === 0;

    return {
      sessionId: recorded.sessionId,
      recorded,
      today,
      fixed,
      summary: incomplete
        ? 'Replay incomplete. Check divergences and blocked requests before judging the repair.'
        : fixed
          ? `Today's build fixed the fault (reproduced on recorded build, gone on today's build).`
          : recorded.verdict.reproduced && today.verdict.reproduced
            ? `Fault still reproduces on today's build.`
            : `Recorded build: ${recorded.verdict.summary}; Today's build: ${today.verdict.summary}`,
    };
  } finally {
    if (ownedBrowser) {
      try {
        await ownedBrowser.close();
      } catch {}
    }
  }
}

/**
 * Runs a counterfactual `--what-if` simulation via `packages/venue-practice/src/replay/flight`.
 */
export async function runWhatIf({ tape, whatIf, perturbations = [], repoRoot = DEFAULT_REPO_ROOT } = {}) {
  const engine = await loadFlightEngine({ repoRoot });
  const normalized = sessionRecordToFlightTape(tape);
  const request = whatIf && typeof whatIf === 'object' && 'decisionB' in whatIf ? whatIf : { decisionB: whatIf };
  const scenarioOptions = {
    ...request.scenarioOptions,
    ...(perturbations.length > 0 ? { perturbations } : {}),
  };
  const result = await engine.replayFlightCounterfactual(normalized, {
    ...request,
    scenarioOptions,
  });
  return { engineSource: engine.engineSource, result };
}

/** What a reader may conclude. Without a recorded error there is nothing to reproduce: the picture is the answer. */
function verdictLine({ verdict }) {
  if (verdict.recordedFaultCount > 0) {
    return `${verdict.reproduced ? 'REPRODUCED' : 'NOT REPRODUCED'} (${verdict.matchedReason}) — ${verdict.summary}`;
  }
  const last = Math.min(verdict.recordedBeliefCount, verdict.replayedBeliefCount) - 1;
  if (last < 0) return 'no error was recorded here, so judge the picture (there is nothing to compare it with)';
  const fields = (verdict.divergences ?? []).filter((d) => d.field && d.index === last).map((d) => d.field);
  const known = fields.length > 0 ? `what the page knew last differs in: ${fields.join(', ')}` : 'what the page knew last is the same';
  return `no error was recorded here, so judge the picture (${known})`;
}

/** A copied account is private, so its answer stays off the tape. Every sum on these parts waits for it (apps/customer/src/next/live/money/copied.ts). */
const PARTS_WITHOUT = Object.freeze({
  '/api/trade/trpc/accountCopy.get':
    "the total, the account boxes, the chart of everything, What you own and the list of what happened. Whether this is a copied account is private and not on the tape, so they load or say it can't be read. That comes from the replay, not from the app the person saw",
});

export function formatReport(result) {
  const lines = [
    `REWIND ${result.sessionId} (${result.engineSource})`,
    `  Build:    ${result.distDir} (recorded commit: ${result.servedCommit})`,
    `  Verdict:  ${verdictLine(result)}`,
    `  Timing:   ${result.elapsedMs}ms wall / ${result.virtualEndMs}ms virtual${result.warmStart ? ' (warm-start window)' : ''}`,
    `  Faults:   ${result.faults.length} replayed / ${result.verdict.recordedFaultCount} recorded`,
    `  Beliefs:  ${result.beliefs.length} replayed / ${result.verdict.recordedBeliefCount} recorded`,
  ];
  if (result.verdict.recordedBeliefCount > 0 && result.beliefs.length === 0) {
    lines.push('  NOT THE MOMENT: the page never opened in the replay, though it had for the person.');
  }
  const elsewhere = result.divergences.find((d) => d.kind === 'other_page');
  if (elsewhere) {
    lines.push(
      `  WRONG PAGE: a press hit something else (now ${elsewhere.replayed}, recorded ${elsewhere.recorded}). This picture is not the moment.`,
    );
  }
  const lost = result.divergences.filter((d) => d.kind === 'ui_action_failed' || d.kind === 'ui_target_missing').length;
  if (lost > 0) lines.push(`  A PRESS WAS LOST (${lost}): this picture may not be the moment. Run it again.`);
  if (result.divergences.some((d) => d.kind === 'words_not_kept')) {
    lines.push("  WORDS LEFT OUT: they typed something that isn't kept. The replay left that field empty and didn't press Enter there.");
  }
  if (result.divergences.length > 0) {
    lines.push(`  Divergences: ${result.divergences.length} (first: ${result.divergences[0].kind} at seq ${result.divergences[0].seq})`);
  }
  for (const read of result.notKept ?? []) {
    if (Object.hasOwn(PARTS_WITHOUT, read)) lines.push(`  NOT THE PERSON'S SCREEN: ${PARTS_WITHOUT[read]}.`);
  }
  if (result.notKept?.length > 0) {
    lines.push(`  Not kept on the tape, so failed, loading or missing in the picture: ${result.notKept.join(', ')}`);
  }
  if (result.blockedExternalRequests.length > 0) {
    lines.push(`  Blocked external requests: ${result.blockedExternalRequests.length}`);
  }
  if (result.artifactsDir) {
    if (result.screenshots.end) lines.push(`  The moment: ${result.screenshots.end}`);
    lines.push(`  Artifacts: ${result.artifactsDir}`);
  }
  return lines.join('\n');
}

function formatSessionList(sessions) {
  if (sessions.length === 0) return 'No recorded rewind sessions found.';
  const lines = ['SESSION ID | LAST SEEN (UTC) | ROUTE | FAULTS | EVENTS | COMMIT'];
  for (const s of sessions) {
    const when = Number.isFinite(s.endMs) ? new Date(s.endMs).toISOString().replace('T', ' ').slice(0, 19) : 'unknown';
    lines.push(
      `${s.sessionId} | ${when} | ${s.lastRoute ?? '/'} | ${s.faults} | ${s.events} | ${(s.servedCommit ?? 'unknown').slice(0, 8)}`,
    );
  }
  return lines.join('\n');
}

const HELP_TEXT = `Usage: node tooling/beta/beta-rewind.mjs [options]

Options:
  --session <id>               Replay a specific recorded session ID
  --tape <file>                Replay a standalone .json/.ndjson/.ndjson.gz tape
  --who <owner|email|actor>    Only this person's visits; without --at, the last thing they did
  --latest                     Pick the latest session across all actors
  --at <ISO|10m>               Stop at this time across all viewers, or limit with --who or --session
  --against <recorded|today|dir> Target build directory (default: recorded; refuses when that build was not kept)
  --compare                    Replay against both recorded and today's build side-by-side
  --speed <number|max>         Virtual clock speed multiplier or "max" (default: max)
  --window <seconds>           Warm-start window for sessions > 180s (default: 120)
  --swap <seqA,seqB>           Swap two causal event slots (repeatable)
  --delay <seq:deltaMs>        Delay an event by deltaMs (repeatable)
  --drop <seq>                 Drop an event (repeatable)
  --override <seq:json>        Deep-merge JSON patch into http.body/ws.in/ui.input (repeatable)
  --what-if <json>             Run counterfactual twin-future replay via venue-practice
  --emit-test [path]           Emit a standalone sanitized node:test regression file
  --out <dir>                  Output directory for screenshots, verdict.json, timeline.json
  --dir <rewindDir>            Rewind store directory (default: ~/.intafaced/beta/rewind)
  --list                       List recent recorded sessions
  --json                       Print machine-readable JSON output
  -h, --help                   Show this help
`;

export async function main(argv = process.argv.slice(2), { env = process.env, repoRoot = DEFAULT_REPO_ROOT } = {}) {
  const args = parseCliArgs(argv);
  if (args.help) {
    process.stdout.write(HELP_TEXT);
    return 0;
  }

  const rewindDir = args.dir ? path.resolve(args.dir) : LIVE_REWIND_DIR;

  if (args.list) {
    refuseLiveFilesUnderTest(rewindDir);
    const store = new RewindStore({ dir: rewindDir });
    const sessions = store.listSessions();
    if (args.json) process.stdout.write(`${JSON.stringify(sessions, null, 2)}\n`);
    else process.stdout.write(`${formatSessionList(sessions)}\n`);
    return 0;
  }

  const resolved = resolveReplay({
    rewindDir,
    env,
    sessionId: args.session,
    tapePath: args.tape,
    who: args.who,
    latest: args.latest,
    at: args.at,
  });

  if (args.whatIf) {
    const whatIfRes = await runWhatIf({
      tape: resolved.tape,
      whatIf: args.whatIf,
      perturbations: args.perturbations,
      repoRoot,
    });
    if (args.json) {
      process.stdout.write(`${JSON.stringify(whatIfRes, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2)}\n`);
    } else {
      process.stdout.write(`REWIND --what-if (${whatIfRes.engineSource}) completed for ${resolved.tape.sessionId}\n`);
    }
    return 0;
  }

  const runId = `${resolved.tape.sessionId}-${Date.now()}`;
  const outDir = args.out
    ? path.resolve(args.out)
    : args.tape
      ? null
      : (() => {
          refuseLiveFilesUnderTest(rewindDir);
          return path.join(rewindDir, 'artifacts', runId);
        })();

  if (args.compare) {
    const recDist = resolveDistDir({ against: 'recorded', servedCommit: resolved.tape.servedCommit, rewindDir, repoRoot });
    const todayDist = resolveDistDir({ against: 'today', servedCommit: resolved.tape.servedCommit, rewindDir, repoRoot });
    const cmp = await runCompare({
      tape: resolved.tape,
      recordedDistDir: recDist.distDir,
      todayDistDir: todayDist.distDir,
      perturbations: args.perturbations,
      speed: args.speed,
      windowMs: args.windowSec * 1000,
      outDir,
      repoRoot,
    });

    let emitted = null;
    if (args.emitTest) {
      emitted = emitRegressionTest({
        tape: cmp.recorded.tape,
        verdict: cmp.recorded.verdict,
        outPath: typeof args.emitTest === 'string' ? args.emitTest : null,
        rewindDir,
        recordedBuild: recDist.distDir,
        targetBuild: todayDist.distDir,
      });
    }

    if (args.json) {
      process.stdout.write(`${JSON.stringify({ ...cmp, emitted }, null, 2)}\n`);
    } else {
      process.stdout.write(`${cmp.summary}\n\nRecorded:\n${formatReport(cmp.recorded)}\n\nToday:\n${formatReport(cmp.today)}\n`);
      if (emitted) process.stdout.write(`\nEmitted test: ${emitted.outPath}\n`);
    }
    return 0;
  }

  const targetDist = resolveDistDir({
    against: args.against,
    servedCommit: resolved.tape.servedCommit,
    rewindDir,
    repoRoot,
  });

  const result = await replayTape({
    tape: resolved.tape,
    said: args.tape ? [] : saidDuring(resolved.tape, rewindDir),
    distDir: targetDist.distDir,
    perturbations: args.perturbations,
    speed: args.speed,
    windowMs: args.windowSec * 1000,
    outDir,
    repoRoot,
  });

  let emitted = null;
  if (args.emitTest) {
    // replayTape returns the prepared slice. Applying the CLI changes again undoes a swap.
    emitted = emitRegressionTest({
      tape: result.tape,
      verdict: result.verdict,
      outPath: typeof args.emitTest === 'string' ? args.emitTest : null,
      rewindDir,
      recordedBuild: args.against === 'recorded' ? targetDist.distDir : null,
      targetBuild: args.against !== 'recorded' ? targetDist.distDir : null,
    });
  }

  if (args.json) {
    const printable = { ...result, emitted };
    delete printable.tape;
    process.stdout.write(`${JSON.stringify(printable, null, 2)}\n`);
  } else {
    process.stdout.write(`${formatReport(result)}\n`);
    if (resolved.ownersVisit === false && !args.who) {
      process.stdout.write("  Whose: NOT the owner's visit. --who owner shows only theirs.\n");
    }
    for (const one of resolved.others ?? []) {
      process.stdout.write(
        `  Also open then: ${one.sessionId} (${one.lastRoute ?? 'page unknown'}). Add --session ${one.sessionId} to see it.\n`,
      );
    }
    if (emitted) process.stdout.write(`  Emitted test: ${emitted.outPath}\n`);
  }
  return 0;
}

function runningAsCli() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return fs.realpathSync(entry) === fs.realpathSync(SELF);
  } catch {
    return false;
  }
}

if (runningAsCli()) {
  main().then(
    (code) => {
      if (code) process.exitCode = code;
    },
    (err) => {
      process.stderr.write(`beta-rewind: ${err?.message ?? err}\n`);
      process.exitCode = 1;
    },
  );
}
