#!/usr/bin/env node
import { execFile, spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OWN_EMAIL_HEADER, PUBLIC_ORIGIN, viewerToken } from './beta-front.mjs';
import { AGENTS_INVITE_PREFIX, TOKEN_RE, invitedPaths, readInvited, readRevoked, recordInvited } from './beta-invited.mjs';
import { limitsLine, limitsReport, readLimits } from './beta-limits.mjs';
import { BETA_BACKUP_AT, backupDue, backupPaths } from './beta-backup.mjs';
import { ROOMS, partSettings } from './beta-rooms-list.mjs';
import { roomsOnly } from './beta-rooms-parts.mjs';
import { DEFAULT_PUSH_GATEWAY_PORT, ensurePushSecrets } from './beta-push-gateway.mjs';
import { liveDeps } from './beta-testnet.mjs';
import { refusedIssuePath, refusedPass } from './beta-refused.mjs';
import { downIssuePath, downPass } from './beta-down.mjs';
import { ghDeps } from './beta-reports.mjs';
import { RETENTION_MS, REWIND_SETTINGS, hostRecords, hourKeyOf, keptBuilds, pruneExpired } from './beta-rewind-store.mjs';
import { isMainRun } from '../ci/journey-verdict.mjs';
import { building } from '../ci/phase.mjs';
import { BETA_SLOT } from '../scripts/stack-rule.mjs';
import { HL_TESTNET_BALANCE_NODE, HL_TESTNET_WALLET_NODE } from '../scripts/local-test-venue.mjs';
import { processRecordMatches, readKernelStart, readProcessIdentity } from '../scripts/local-test-state.mjs';
import { voiceAssetsFastReady } from '../voice/prepare-assets.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SELF = fileURLToPath(import.meta.url);
const PHASE_FILE = path.join(HERE, '..', 'ci', 'phase.mjs');
const APP_REPO = 'INTAFACED/intafaced';
// The switch and the list of parts are read when this file starts, so a change of either brings the new copy up too. Else a part that was just
// switched on for the beta stays off until something else restarts this file (31 December: a tested idea that trades by itself).
export const READ_AT_START = Object.freeze([SELF, PHASE_FILE, path.join(HERE, 'beta-rooms-list.mjs')]);
const selfHash = () => READ_AT_START.map(fileHash).join(' ');

export { BETA_SLOT };
export const BETA_LINK = `http://localhost:${3210 + 1000 * BETA_SLOT}/`;
const MAILBOX_PORT = 6290;
const MAILBOX_LINK = `http://localhost:${MAILBOX_PORT}/`;
const BANNER_MARK = 'data-money-mode="test"';
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
export function reservedHost(host) {
  if (/^(192\.0\.2|198\.51\.100|203\.0\.113)\.\d{1,3}$/.test(host)) return true;
  if (/(^|\.)(example|invalid|test|localhost)$/.test(host)) return true;
  return /(^|\.)example\.(com|net|org)$/.test(host);
}

export function betaPaths(home = os.homedir()) {
  const root = path.join(home, '.intafaced', 'beta');
  return {
    root,
    checkout: path.join(root, 'checkout'),
    state: path.join(root, 'state'),
    status: path.join(root, 'status.json'),
    log: path.join(root, 'round.log'),
    screening: path.join(root, 'state', 'screening.local.json'),
    ...invitedPaths(root),
    unit: path.join(home, '.config', 'systemd', 'user', 'intafaced-beta.service'),
    roomsUnit: path.join(home, '.config', 'systemd', 'user', 'intafaced-beta-rooms.service'),
    dataUnit: path.join(home, '.config', 'systemd', 'user', 'intafaced-beta-data.service'),
    frontUnit: path.join(home, '.config', 'systemd', 'user', 'intafaced-beta-front.service'),
    tunnelUnit: path.join(home, '.config', 'systemd', 'user', 'intafaced-beta-tunnel.service'),
    tunnelDropIn: path.join(home, '.config', 'systemd', 'user', 'intafaced-beta-tunnel.service.d', '50-beta-priority.conf'),
    front: path.join(root, 'front.json'),
    anvil: path.join(root, 'anvil'),
    settings: path.join(root, 'stack-settings'),
    served: path.join(root, 'served.json'),
    moveNow: path.join(root, 'move-now'),
    wanted: path.join(root, 'wanted.json'),
    waiting: path.join(root, 'waiting.json'),
    pause: path.join(root, 'pause'),
    backTo: path.join(root, 'back-to.json'),
    hold: path.join(root, 'hold.json'),
    ownerWalk: path.join(root, 'owner-walk'),
    userVenue: path.join(root, 'user-venue'),
    leadersPart: path.join(root, 'leaders-part'),
    cardArt: path.join(root, 'card-art'),
    voiceAssets: path.join(home, '.intafaced', 'voice-assets'),
    pushSecrets: path.join(root, 'state', 'push-gateway.json'),
    pushPid: path.join(root, 'state', 'run', 'push-gateway.json'),
    pushLog: path.join(root, 'state', 'logs', 'push-gateway.log'),
    pushDedup: path.join(root, 'state', 'push-gateway-sent.jsonl'),
  };
}

const BETA_CADENCE_SECONDS = 300;

/** The exchange behind the beta: Hyperliquid's test network, or play money at the real market's prices (project-state decision PR #5418). */
const BETA_USER_VENUES = ['hl-testnet', 'practice'];

export function betaUserVenue(paths) {
  try {
    const venue = fs.readFileSync(paths.userVenue, 'utf8').trim();
    return BETA_USER_VENUES.includes(venue) ? venue : BETA_USER_VENUES[0];
  } catch {
    return BETA_USER_VENUES[0];
  }
}

/** Whether an order on the desk carries the part of its owner's partner desk leader. Off until somebody says `leaders-part on` on the box. */
const leadersPartOn = (paths) => {
  try {
    return fs.readFileSync(paths.leadersPart, 'utf8').trim() === 'on';
  } catch {
    return false;
  }
};
const PARTNER_DESK = ROOMS.find((room) => room.service === 'svc-partner-desk');

export const BETA_PAID_SIGNATURES_PER_MONTH = 400;

export const BETA_WALLET_PROVIDER = walletProviderFor(BETA_PAID_SIGNATURES_PER_MONTH);

function walletProviderFor(ceiling) {
  return ceiling === null ? 'test' : 'turnkey';
}

export function invitesRefused(provider = BETA_WALLET_PROVIDER) {
  return provider === 'turnkey'
    ? null
    : 'the beta is not open to new testers yet: its wallets are on the TEST wallet provider until the owner opens the invites (#11092)';
}

const PROVIDER_WORDS = { test: 'the TEST provider', turnkey: "the owner's wallet provider" };

const BETA_WS_SOCKETS = '1000';
const BETA_VENUE_CONNECTION_TTL_SECONDS = '86400';
const BETA_REFRESH_RECOVERY_SECONDS = '600';
const betaStackSettings = (ceiling) =>
  Object.freeze({
    LOCAL_STACK_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
    LOCAL_STACK_USER_VENUE: BETA_USER_VENUES[0],
    LOCAL_STACK_VENUE_LISTINGS: 'traded',
    LOCAL_STACK_LIVE_TEST_NETWORK: 'on',
    LOCAL_STACK_DESK_OUTSIDE_SOURCES: 'on',
    LOCAL_STACK_TEST_MARKETS: 'off',
    LOCAL_STACK_HOSTS: 'off',
    LOCAL_STACK_SUPPORT_OFFICIAL_CHANNELS: 'off',
    LOCAL_STACK_VALUATION_PRICES: 'test',
    LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET: walletProviderFor(ceiling),
    LOCAL_STACK_EMBEDDED_WALLET_WALKERS: AGENTS_INVITE_PREFIX,
    ...(ceiling === null ? {} : { LOCAL_STACK_PAID_SIGNATURES_PER_MONTH: String(ceiling) }),
    LOCAL_STACK_PROFILE: 'launch-desk',
    LOCAL_STACK_CHAIN_HISTORY: '3600',
    LOCAL_STACK_WS_MAX_CONNECTIONS: BETA_WS_SOCKETS,
    LOCAL_STACK_WS_PER_IP_MAX_CONNECTIONS: BETA_WS_SOCKETS,
    LOCAL_STACK_VENUE_CONNECTION_TTL_SECONDS: BETA_VENUE_CONNECTION_TTL_SECONDS,
    LOCAL_STACK_IDENTITY_REFRESH_RECOVERY_SECONDS: BETA_REFRESH_RECOVERY_SECONDS,
    BETA_PUSH_GATEWAY: 'on',
    LOCAL_STACK_ROOMS: 'on',
  });
export function ownerWalkEmail(paths) {
  let raw;
  try {
    raw = fs.readFileSync(paths.ownerWalk, 'utf8');
  } catch {
    return null;
  }
  return walkerEmail(raw);
}

function walkerEmail(raw) {
  const email = String(raw ?? '')
    .trim()
    .toLowerCase();
  return email.startsWith(AGENTS_INVITE_PREFIX) && /^[a-z0-9._-]{1,120}@local-test\.invalid$/.test(email) ? email : null;
}

export function stackSettings(paths, ceiling = BETA_PAID_SIGNATURES_PER_MONTH) {
  const settings = {
    ...betaStackSettings(ceiling),
    ...partSettings('on'),
    LOCAL_STACK_USER_VENUE: betaUserVenue(paths),
    ...(PARTNER_DESK && leadersPartOn(paths) ? { LOCAL_STACK_PARTNER_DESK_URL: `http://127.0.0.1:${PARTNER_DESK.port}` } : {}),
  };
  const email = ownerWalkEmail(paths);
  return email ? { ...settings, LOCAL_STACK_EMBEDDED_WALLET_OWNER_WALK: email } : settings;
}

const settingsLine = (paths, ceiling) =>
  Object.entries(stackSettings(paths, ceiling))
    .map(([k, v]) => `${k}=${v}`)
    .join(' ');

function pushGatewayEnv(paths) {
  if (!paths?.pushSecrets) return {};
  const secret = readJson(paths.pushSecrets, null);
  if (
    !secret ||
    typeof secret.publicKey !== 'string' ||
    typeof secret.token !== 'string' ||
    secret.publicKey.length < 16 ||
    secret.token.length < 32
  ) {
    return {};
  }
  return {
    NOTIFY_PUSH_GATEWAY_URL: `http://127.0.0.1:${DEFAULT_PUSH_GATEWAY_PORT}/push`,
    NOTIFY_PUSH_GATEWAY_TOKEN: secret.token,
    NOTIFY_PUSH_PUBLIC_KEY: secret.publicKey,
  };
}

export const stackEnv = (paths, env = process.env, hasAnvil = fs.existsSync(paths.anvil), ceiling = BETA_PAID_SIGNATURES_PER_MONTH) => ({
  ...env,
  ...(hasAnvil && !env.LOCAL_STACK_ANVIL_BIN ? { LOCAL_STACK_ANVIL_BIN: paths.anvil } : {}),
  ...(paths.voiceAssets && !env.INTAFACED_VOICE_ASSETS_DIR ? { INTAFACED_VOICE_ASSETS_DIR: paths.voiceAssets } : {}),
  LOCAL_STACK_SLOT: String(BETA_SLOT),
  LOCAL_STACK_STATE: paths.state,
  EDGE_CARD_ART_DIR: paths.cardArt ?? '',
  LOCAL_STACK_RESTART_ON_SETTINGS: 'on',
  LOCAL_STACK_PG_DURABLE: '1',
  LOCAL_STACK_MARKET_INTERVAL: String(BETA_CADENCE_SECONDS),
  LOCAL_STACK_QUANT_LAKE_CAPTURE_SECONDS: String(BETA_CADENCE_SECONDS),
  LOCAL_STACK_BUILD_SCOPE: 'low',
  ...stackSettings(paths, ceiling),
  ...pushGatewayEnv(paths),
});

function settingsChanged(paths, ceiling) {
  try {
    return fs.readFileSync(paths.settings, 'utf8').trim() !== settingsLine(paths, ceiling);
  } catch {
    return true;
  }
}

export const ANVIL_IMAGE = 'ghcr.io/foundry-rs/foundry:v1.9.0';
const ANVIL_DIR_LABEL = 'intafaced.beta.anvil';
const ANVIL_SLOT_LABEL = 'intafaced.beta.slot';

const shQuote = (value) => `'${String(value).replaceAll("'", "'\\''")}'`;

const anvilLauncher = (paths, image = ANVIL_IMAGE, slot = BETA_SLOT) => {
  const dir = path.resolve(path.dirname(paths.anvil));
  return (
    '#!/bin/sh\n' +
    `exec docker run --rm --init --network host --label ${shQuote(`${ANVIL_DIR_LABEL}=${dir}`)} --label ${shQuote(`${ANVIL_SLOT_LABEL}=${slot}`)} ${image} "anvil $*"\n`
  );
};

export function ensureAnvil(paths, sh = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 15 * 60_000 })) {
  const have = sh('docker', ['image', 'inspect', '--format', '{{.Id}}', ANVIL_IMAGE]).status === 0;
  const pulled = have || sh('docker', ['pull', '--quiet', ANVIL_IMAGE]).status === 0;
  if (!pulled) {
    fs.rmSync(paths.anvil, { force: true });
    return { line: `anvil: no ${ANVIL_IMAGE} (docker missing or the pull failed); the stack starts with no TEST chain`, fresh: false };
  }
  const text = anvilLauncher(paths);
  const fresh = !fs.existsSync(paths.anvil) || fs.readFileSync(paths.anvil, 'utf8') !== text;
  if (fresh) fs.writeFileSync(paths.anvil, text);
  fs.chmodSync(paths.anvil, 0o755);
  return { line: `anvil: ${ANVIL_IMAGE} ${have ? 'on the box' : 'pulled'}; the stack runs its TEST chain with ${paths.anvil}`, fresh };
}

const VOICE_RETRY_BACKOFF_MS = 60 * 60_000;
const voiceAssetTasks = new Map();

export function ensureVoiceAssets(
  paths,
  {
    spawnChild = (cmd, args) => {
      const child = spawn(cmd, args, { stdio: 'ignore' });
      child.unref();
      return child;
    },
    ready = voiceAssetsFastReady,
    now = () => Date.now(),
    backoffMs = VOICE_RETRY_BACKOFF_MS,
    tasks = voiceAssetTasks,
  } = {},
) {
  if (!paths.voiceAssets) return { ready: false, pending: false, line: 'voice: no voice-assets directory configured' };
  const key = path.resolve(paths.voiceAssets);
  const state = tasks.get(key) ?? { inFlight: false, failedAt: null, lastError: null };
  tasks.set(key, state);

  if (ready(paths.voiceAssets)) {
    state.failedAt = null;
    state.lastError = null;
    return { ready: true, pending: false, line: `voice: self-hosted speech assets ready in ${paths.voiceAssets}` };
  }
  if (state.inFlight) {
    return { ready: false, pending: true, line: `voice: preparing self-hosted speech assets in background (${paths.voiceAssets})` };
  }
  if (state.failedAt !== null && now() - state.failedAt < backoffMs) {
    return {
      ready: false,
      pending: false,
      line: `voice: prepare-assets backed off after failure (${state.lastError ?? 'unknown'}); retrying later`,
    };
  }
  const script = path.join(paths.checkout, 'tooling', 'voice', 'prepare-assets.mjs');
  if (!fs.existsSync(script)) {
    return {
      ready: false,
      pending: false,
      line: 'voice: checkout has no tooling/voice/prepare-assets.mjs; browser falls back to native speech',
    };
  }

  let child;
  try {
    child = spawnChild(process.execPath, [script, '--out', paths.voiceAssets]);
  } catch (err) {
    state.failedAt = now();
    state.lastError = err instanceof Error ? err.message : String(err);
    return { ready: false, pending: false, line: `voice: could not start prepare-assets (${state.lastError})` };
  }
  state.inFlight = true;
  const finish = (ok, why) => {
    if (!state.inFlight) return;
    state.inFlight = false;
    if (ok && ready(paths.voiceAssets)) {
      state.failedAt = null;
      state.lastError = null;
      log(paths, `voice: prepared and verified self-hosted speech assets in ${paths.voiceAssets}`);
    } else {
      state.failedAt = now();
      state.lastError = why;
      log(paths, `voice: prepare-assets failed (${why}); backing off before retry`);
    }
  };
  child.once('error', (err) => finish(false, err instanceof Error ? err.message : String(err)));
  child.once('exit', (code, signal) => finish(code === 0, signal ? `signal ${signal}` : `exit ${code ?? 'null'}`));
  return {
    ready: false,
    pending: true,
    line: `voice: started background preparation of self-hosted speech assets into ${paths.voiceAssets}`,
  };
}

function chainAlive(paths, { readRecord = readJson, readIdentity = readProcessIdentity } = {}) {
  const rec = readRecord(path.join(paths.state, 'run', 'processes.json'), null)?.chain;
  return Boolean(rec && processRecordMatches(rec, readIdentity(rec.pid)));
}

export function stopLeftoverAnvils(
  paths,
  {
    sh = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 30_000 }),
    alive = () => chainAlive(paths),
    slot = BETA_SLOT,
  } = {},
) {
  if (alive()) return { stopped: [], line: null };
  const dir = path.resolve(path.dirname(paths.anvil));
  const listed = sh('docker', [
    'ps',
    '-aq',
    '--filter',
    `label=${ANVIL_DIR_LABEL}=${dir}`,
    '--filter',
    `label=${ANVIL_SLOT_LABEL}=${slot}`,
  ]);
  if (listed.status !== 0) return { stopped: [], line: null };
  const ids = String(listed.stdout ?? '')
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (ids.length === 0) return { stopped: [], line: null };
  const rm = sh('docker', ['rm', '-f', ...ids]);
  if (rm.status !== 0) {
    const removed = String(rm.stdout ?? '')
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const err = String(rm.stderr ?? '').trim();
    return {
      stopped: removed,
      line: `anvil: could not stop leftover TEST chain container(s) on slot ${slot} (${ids.join(', ')})${err ? `: ${err}` : ''}`,
    };
  }
  return {
    stopped: ids,
    line: `anvil: stopped ${ids.length} leftover TEST chain container(s) on slot ${slot} (${ids.join(', ')})`,
  };
}

const NO_HOSTS = new Set();

export const BETA_OWN_HOSTS = Object.freeze(new Set([new URL(PUBLIC_ORIGIN).host]));

export const BETA_ROUND_HOSTS = Object.freeze(
  new Set([...BETA_OWN_HOSTS, new URL(HL_TESTNET_WALLET_NODE.url).host, new URL(HL_TESTNET_BALANCE_NODE.url).host]),
);

const NODE_NETWORKS = new Map(
  [HL_TESTNET_WALLET_NODE, HL_TESTNET_BALANCE_NODE].map(({ chainId, url }) => [new URL(url).host, String(chainId)]),
);
/** How a host off this machine may be reached: never in the open. */
const SEALED = new Set(['https', 'wss']);

/** Every text in a setting. One that is JSON is also read as JSON, where an address can be written in other letters, and under the name it has there. */
function textsIn(value) {
  const out = [{ text: value, under: null }];
  let json;
  try {
    json = JSON.parse(value);
  } catch {
    return out;
  }
  const walk = (at, under) => {
    if (typeof at === 'string') out.push({ text: at, under });
    else if (at && typeof at === 'object')
      for (const [name, one] of Object.entries(at)) {
        // `{"1": "https://…"}` and `{"chainId": 1, "url": "https://…"}` both say which network that node is for.
        const id = /^\d+$/.test(name) && !Array.isArray(at) ? name : Object.hasOwn(at, 'chainId') ? String(at.chainId) : under;
        walk(one, id);
      }
  };
  walk(json, null);
  return out;
}

export function outsideAddresses(entries, allow = NO_HOSTS) {
  const out = [];
  const add = (one) => {
    if (!out.some((it) => it.key === one.key && it.scheme === one.scheme && it.host === one.host)) out.push(one);
  };
  for (const [key, value] of entries) {
    // A proxy can be just host:port, with or without credentials. Never
    // echo any part of the setting. NO_PROXY only excludes destinations.
    // The stack's two inbound trust settings name its local peer; the services'
    // host carries them under its own prefix (encodeHostSpawnEnv).
    const localPeer = /^(?:INTAFACED_HOST_ENV__(?:EDGE|WS)__)?(?:EDGE|WS)_TRUST_PROXY$/.test(key) && value === '127.0.0.1';
    if (!localPeer && /^(?:.*_)?proxy$/i.test(key) && !/^no_proxy$/i.test(key) && String(value).trim()) {
      out.push({ key, scheme: 'proxy', host: 'configured' });
      continue;
    }
    for (const { text, under } of textsIn(String(value)))
      // External: a browser and Node read `https:\\host` and `https:/host` as `https://host` (https://url.spec.whatwg.org/#special-authority-ignore-slashes-state).
      for (const m of text.matchAll(
        /\b(?:([a-z][a-z0-9+.-]*):\/\/|(https?|wss?):[\\/]+)(?:[^/\\\s@"',;]*@)?(\[[^\]]+\]|[^/\\\s:,;"'?#]+)/gi,
      )) {
        const scheme = (m[1] ?? m[2]).toLowerCase();
        const host = m[3].toLowerCase();
        if (LOOPBACK.has(host) || reservedHost(host)) continue;
        if (!allow.has(host) || !SEALED.has(scheme)) add({ key, scheme, host });
        // Each of these nodes serves one test network and is named for no other.
        else if (under !== null && (NODE_NETWORKS.get(host) ?? under) !== under) add({ key, scheme, host: `${host} for network ${under}` });
      }
  }
  return out;
}

export const environEntries = (text) =>
  text
    .split('\0')
    .filter(Boolean)
    .map((kv) => {
      const i = kv.indexOf('=');
      return i < 0 ? [kv, ''] : [kv.slice(0, i), kv.slice(i + 1)];
    });

export function procHost(hex) {
  const words = hex.match(/.{8}/g).map((w) => w.match(/../g).reverse().join(''));
  if (words.length === 1)
    return words[0]
      .match(/../g)
      .map((b) => parseInt(b, 16))
      .join('.');
  const all = words.join('').toLowerCase();
  if (/^0{32}$/.test(all)) return '::';
  if (/^0{31}1$/.test(all)) return '::1';
  if (/^0{20}ffff/.test(all)) return `::ffff:${procHost(hex.slice(24))}`;
  return all.match(/.{4}/g).join(':');
}

export function listeningSockets(text) {
  const out = [];
  for (const line of String(text).split('\n').slice(1)) {
    const f = line.trim().split(/\s+/);
    if (f.length < 10 || f[3] !== '0A') continue;
    const [hex, port] = f[1].split(':');
    out.push({ inode: f[9], host: procHost(hex), port: parseInt(port, 16) });
  }
  return out;
}

const loopbackListen = (host) => host.startsWith('127.') || host === '::1' || host.startsWith('::ffff:127.');

export function fundsCheck({ records, readEnviron, readListeners = () => null, page, allow = NO_HOSTS }) {
  const findings = [];
  const passes = [];
  const named = Object.entries(records ?? {}).filter(([, r]) => Number.isInteger(r?.pid));
  if (named.length === 0) findings.push('no process: the stack is not running, so nothing could be read');
  let read = 0;
  let clean = 0;
  const running = [];
  for (const [name, r] of named) {
    const text = readEnviron(r.pid);
    if (text == null) continue;
    read++;
    running.push(name);
    const outside = outsideAddresses(environEntries(text), allow);
    if (outside.length === 0) clean++;
    const off = allow.size ? 'off this machine and the hosted allow list' : 'off this machine';
    for (const a of outside) findings.push(`${name} (pid ${r.pid}): ${a.key} names ${a.scheme}://${a.host}, ${off}`);
    for (const l of readListeners(r.pid) ?? []) {
      if (!loopbackListen(l.host)) findings.push(`${name} (pid ${r.pid}): listens on ${l.host} port ${l.port}, reachable off this machine`);
    }
  }
  if (named.length && read === 0) findings.push('no running process could be read');
  const where = allow.size ? 'this machine, a reserved name or the hosted allow list' : 'this machine or a reserved name';
  if (clean) passes.push(`${clean} of ${read} running processes: every address in their environments is ${where}`);
  if (read) passes.push(`the ${read} running processes: ${running.join(', ')}`);
  if (page == null) findings.push('the Customer page did not answer');
  else if (!page.includes(BANNER_MARK)) findings.push(`the Customer page lacks the TEST banner ("${BANNER_MARK}")`);
  else passes.push(`the Customer page carries the TEST banner ("${BANNER_MARK}")`);
  return { ok: findings.length === 0, lines: [...findings.map((f) => `FAIL ${f}`), ...passes.map((p) => `ok   ${p}`)] };
}

const readJson = (file, fallback = null) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
const readEnviron = (pid) => {
  try {
    return fs.readFileSync(`/proc/${pid}/environ`, 'utf8');
  } catch {
    return null;
  }
};
export const readListeners = (pid) => {
  let inodes;
  try {
    inodes = new Set(
      fs
        .readdirSync(`/proc/${pid}/fd`)
        .map((fd) => {
          try {
            return /^socket:\[(\d+)\]$/.exec(fs.readlinkSync(`/proc/${pid}/fd/${fd}`))?.[1];
          } catch {
            return undefined;
          }
        })
        .filter(Boolean),
    );
  } catch {
    return null;
  }
  const tables = ['tcp', 'tcp6'].map((t) => {
    try {
      return fs.readFileSync(`/proc/${pid}/net/${t}`, 'utf8');
    } catch {
      return '';
    }
  });
  return tables.flatMap(listeningSockets).filter((l) => inodes.has(l.inode));
};
function getText(url, { refusals = false } = {}) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: 10_000 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve(res.statusCode === 200 || refusals ? body : null));
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => req.destroy());
  });
}

async function checkStack(state, link, allow = NO_HOSTS) {
  const records = { ...readJson(path.join(state, 'run', 'processes.json'), {}) };
  const pushRec = readJson(path.join(state, 'run', 'push-gateway.json'), null);
  if (Object.keys(records).length > 0 && pushRec && Number.isInteger(pushRec.pid)) records['push-gateway'] = pushRec;
  return fundsCheck({ records, readEnviron, readListeners, page: await getText(link), allow });
}

export function venueReadied(text) {
  let read;
  try {
    read = JSON.parse(text ?? '');
  } catch {
    return { ok: false, answered: false, why: "the venue's prices did not answer" };
  }
  if (!read || typeof read !== 'object') return { ok: false, answered: false, why: "the venue's prices did not answer" };
  const rows = typeof read.value === 'object' && read.value ? Object.values(read.value) : null;
  const code = read.intafacedCode ?? read.code ?? null;
  if (!rows)
    return {
      ok: false,
      answered: String(code ?? '').startsWith('trade.') && code !== 'trade.user_venue_off',
      why: `the venue's prices did not answer (${code ?? 'no value'})`,
    };
  const has = (t, kind) => Number.isFinite(Number.parseFloat(t?.[kind]));
  // The practice exchange reads the trades of the few busiest markets only; the others have the market's own price, which the app shows.
  const prices = rows.filter((t) => has(t, 'last') || has(t, 'mark')).length;
  return rows.some((t) => has(t, 'last'))
    ? { ok: true, answered: true, prices, why: `${prices} of ${rows.length} of the venue's markets (${read.venueId}) have a price` }
    : { ok: false, answered: true, why: `none of the venue's ${rows.length} markets has a price yet` };
}

export async function readiedNow(link) {
  return venueReadied(await getText(`${link}api/v1/venue/tickers`, { refusals: true }));
}

/** After a switch the door stays shut until the exchange has its prices again, asked for so long: the front holds what the app asks for 8 seconds, and a line that is out must not keep the door shut. */
export const PRICES_WAIT_MS = 4_000;
const NEARLY_ALL = 0.95;
export const READY_WAIT_MS = 5 * 60_000;
const READY_EVERY_MS = 10_000;

export function mailboxRows(text, { now = Date.now(), hours = 24, max = 60, viewer } = {}) {
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('LOCAL-TEST ')) continue;
    const field = (k) => new RegExp(`\\b${k}=(\\S+)`).exec(line)?.[1] ?? null;
    const expires = field('expires');
    const at = expires ? Date.parse(expires) : NaN;
    if (Number.isFinite(at) && at < now - hours * 3600_000) continue;
    rows.push({ purpose: field('purpose'), email: field('email'), expires, code: field('code'), link: field('link') ?? field('freeze') });
  }
  return (viewer === undefined ? rows : viewerRows(rows, viewer)).reverse().slice(0, max);
}

export function viewerRows(rows, token) {
  if (!token) return [];
  return rows.filter((r) => {
    const local = String(r.email ?? '')
      .toLowerCase()
      .split('@')[0];
    return local === token || local.startsWith(`${token}.`);
  });
}

// Notify writes JSON separately from identity mail. Only the generated actions belong here,
// never a notice's body, an arbitrary destination, or anything the sign-in code reader can see.
function letterLinks({ purpose, text }) {
  if (purpose === 'guest-verify') {
    const address = text.split('\n').find((line) => line.includes('/support/guest/verify#token='));
    if (!address) return [];
    const link = new URL(address);
    if (
      link.username ||
      link.password ||
      ![PUBLIC_ORIGIN, new URL(BETA_LINK).origin, new URL(BETA_LINK.replace('localhost', '127.0.0.1')).origin].includes(link.origin)
    )
      return [];
    if (link.pathname !== '/support/guest/verify' || link.search || !/^#token=[\w-]{16,64}\.[\w-]{32,128}$/.test(link.hash)) return [];
    return [['Confirm Support request', link.pathname + link.hash]];
  }
  if (purpose !== 'status') return [];
  const footer =
    /\nChoose what you get: (\/status\/manage\?token=[\w.-]+)\nStop these updates: (\/status\/unsubscribe\?token=[\w.-]+)$/.exec(text);
  if (footer)
    return [
      ['Manage status updates', footer[1]],
      ['Stop status updates', footer[2]],
    ];
  const confirm =
    /^Open this link to start getting status updates: (\/status\/confirm\?token=[\w.-]+)\nNothing is sent to you until you do\./.exec(text);
  return confirm ? [['Confirm status updates', confirm[1]]] : [];
}

function statusMailboxRows(text, viewer, now = Date.now()) {
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('LOCAL-TEST ')) continue;
    try {
      const mail = JSON.parse(line.slice('LOCAL-TEST '.length));
      if (typeof mail?.to !== 'string' || !/^[^@\s]+@local-test\.invalid$/i.test(mail.to) || typeof mail.text !== 'string') continue;
      const at = typeof mail.at === 'string' ? Date.parse(mail.at) : NaN;
      if (!Number.isFinite(at) || at > now || now - at > 86400_000) continue;
      const links = letterLinks(mail);
      if (links.length) rows.push({ email: mail.to, at: mail.at, links });
    } catch {
      // A partial line or a malformed link must not hide the rest of the mailbox.
    }
  }
  return (viewer === undefined ? rows : viewerRows(rows, viewer)).reverse().slice(0, 60);
}

const TOUR_CODE_PURPOSES = Object.freeze(['signup-code', 'login-code', 'new-device-code']);

function tourCode(text, viewer, purposes, now = Date.now()) {
  const wanted = [].concat(purposes).filter((p) => TOUR_CODE_PURPOSES.includes(p));
  if (!viewer || wanted.length === 0) return null;
  const row = mailboxRows(text, { now, hours: 0, max: Infinity, viewer }).find(
    (r) => wanted.includes(r.purpose) && /^\d{4,12}$/.test(r.code ?? '') && Date.parse(r.expires) > now,
  );
  return row ? { purpose: row.purpose, email: row.email, code: row.code, expires: row.expires } : null;
}

function ownCode(text, email, purposes, now = Date.now()) {
  const wanted = [].concat(purposes).filter((p) => TOUR_CODE_PURPOSES.includes(p));
  if (!email || wanted.length === 0) return null;
  const row = mailboxRows(text, { now, hours: 0, max: Infinity }).find(
    (r) =>
      String(r.email ?? '').toLowerCase() === email &&
      wanted.includes(r.purpose) &&
      /^\d{4,12}$/.test(r.code ?? '') &&
      Date.parse(r.expires) > now,
  );
  return row ? { purpose: row.purpose, code: row.code, expires: row.expires } : null;
}

function ownEmailOf(header, viewer) {
  const email = String(header ?? '')
    .trim()
    .toLowerCase();
  return email && viewer !== undefined && viewerToken(email) === String(viewer) ? email : null;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function signUpLead(viewer, link) {
  const address = `${String(viewer).replace(/[^a-z0-9-]/g, '')}.1@local-test.invalid`;
  return `<section class="lead"><p class="big">Sign up with <code id="signup-address">${esc(address)}</code></p>
<p><button type="button" id="copy-address">Copy</button> <a href="${esc(link)}">Back to the beta</a></p>
<p>Enter this address under Create your account. The code appears below. If you use your beta login email, the app fills in the code automatically. It won’t appear here.</p></section>
<script>document.getElementById('copy-address').onclick=function(){navigator.clipboard.writeText(${JSON.stringify(address)}).then(()=>{this.textContent='Copied'})}</script>`;
}

// A person sees these labels. The local walk helpers read the original purpose in the first cell without a viewer.
const CODE_TITLES = new Map([
  ['signup-code', 'Sign-up code'],
  ['login-code', 'Sign-in code'],
  ['new-device-code', 'New device'],
]);

export function mailboxPage(rows, { link = BETA_LINK, status = null, viewer = null, letters = [] } = {}) {
  const actions = letters
    .map(({ email, at, links }) => {
      const buttons = links.map(([name, path]) => `<a href="${esc(new URL(path, link))}">${esc(name)}</a>`).join('<br>');
      return `<tr><td>${buttons}</td><td>${esc(email)}</td><td>${esc(at)}</td></tr>`;
    })
    .join('');
  const body = rows.length
    ? rows
        .map(
          (r) =>
            `<tr><td>${esc(viewer ? (CODE_TITLES.get(r.purpose) ?? r.purpose) : r.purpose)}</td><td>${esc(r.email)}</td><td class="code">${r.code ? esc(r.code) : r.link ? `<a href="${esc(new URL(r.link.replace(/^\//, ''), link))}">Open link</a>` : ''}</td><td>${esc(r.expires)}</td></tr>`,
        )
        .join('\n')
    : letters.length
      ? ''
      : '<tr><td colspan="4">No mail yet. Request a code in the app. This page updates automatically.</td></tr>';
  const state = status
    ? `<p>Beta: ${esc(status.state)}${status.sha ? ` on main ${esc(status.sha.slice(0, 9))}` : ''}${status.mainAt && status.sha && status.mainAt !== status.sha ? ` (main is at ${esc(status.mainAt.slice(0, 9))}${status.why ? '' : '; the beta moves to it in its next round'})` : ''}${status.why ? `: ${esc(status.why)}` : ''}${status.reason ? `: ${esc(status.reason)}` : ''}</p>`
    : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="10"><title>TEST mailbox</title>
<style>body{background:#0b0b0b;color:#eee;font:16px/1.4 system-ui,sans-serif;margin:0;padding:1rem}h1{font-size:1.2rem}
.test{background:#F5A915;color:#0b0b0b;font-weight:600;padding:.3rem .6rem;display:inline-block}table{border-collapse:collapse;width:100%}
td,th{border-bottom:1px solid #333;padding:.4rem;text-align:start;word-break:break-all}.code{font:600 1.3rem ui-monospace,monospace}a{color:#9cf}.lead{border:1px solid #F5A915;padding:.6rem 1rem;margin:1rem 0}.big{font-size:1.2rem}.lead code{font:600 1.1rem ui-monospace,monospace;word-break:break-all}button{font:inherit;padding:.3rem .9rem;margin-inline-end:1rem}</style></head>
<body><p class="test">TEST MAILBOX: test accounts only, not real mail</p>
${viewer ? signUpLead(viewer, link) : ''}<h1>Verification codes and links</h1>${state}
${viewer ? `<p>Only mail for <b>${esc(viewer)}@local-test.invalid</b> and its aliases appears here. To create an alias, add a dot and a name before @.</p>` : ''}
<p><a href="${esc(link)}">Open the beta app</a>. This page reloads every 10 seconds.</p>
${actions ? `<table><thead><tr><th>Support and status</th><th>To</th><th>Sent</th></tr></thead><tbody>${actions}</tbody></table>` : ''}
${body ? `<table><thead><tr><th>What</th><th>To</th><th>Code</th><th>Expires</th></tr></thead><tbody>${body}</tbody></table>` : ''}</body></html>`;
}

export function serveMailbox(paths, port = MAILBOX_PORT, { walletProvider = BETA_WALLET_PROVIDER, onViewer = null } = {}) {
  const closed = invitesRefused(walletProvider);
  const server = http.createServer((req, res) => {
    const viewer = req.headers['x-beta-viewer'];
    if (viewer !== undefined && readRevoked(paths.invited).has(String(viewer))) {
      const body = 'Your beta invite was removed.\n';
      res.writeHead(403, {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
        'content-length': Buffer.byteLength(body),
      });
      return void res.end(body);
    }
    if (closed && viewer !== undefined && !readInvited(paths.invited).has(String(viewer))) {
      const body = `${closed}\n`;
      res.writeHead(403, {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
        'content-length': Buffer.byteLength(body),
      });
      return void res.end(body);
    }
    let text = '';
    try {
      text = fs.readFileSync(path.join(paths.state, 'email-outbox.log'), 'utf8');
    } catch {}
    const own = ownEmailOf(req.headers[OWN_EMAIL_HEADER], viewer);
    if (viewer !== undefined) {
      if (recordInvited(paths.invited, String(viewer), new Date(), own)) log(paths, `mailbox: a new invited viewer, ${viewer}`);
      onViewer?.();
    }
    const url = new URL(req.url ?? '/', 'http://mailbox.invalid');
    if (url.pathname === '/code') {
      const purposes = (url.searchParams.get('purpose') ?? '').split(',');
      const found =
        viewer === undefined
          ? null
          : url.searchParams.get('own') === '1'
            ? ownCode(text, own, purposes)
            : tourCode(text, String(viewer), purposes);
      const body = JSON.stringify(found ?? { code: null });
      res.writeHead(viewer === undefined ? 403 : found ? 200 : 404, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'content-length': Buffer.byteLength(body),
      });
      return void res.end(body);
    }
    let letters = [];
    try {
      letters = statusMailboxRows(fs.readFileSync(path.join(paths.state, 'status-mail-outbox.log'), 'utf8'), viewer);
    } catch {}
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY' });
    res.end(
      mailboxPage(mailboxRows(text, { viewer: viewer === undefined ? undefined : String(viewer) }), {
        letters,
        status: readJson(paths.status),
        viewer: viewer ?? null,
      }),
    );
  });
  server.on('error', (err) => log(paths, `mailbox: ${err.message}`));
  server.listen(port, '127.0.0.1');
  return server;
}

function log(paths, line) {
  const stamped = `${new Date().toISOString()} ${line}`;
  console.log(stamped);
  try {
    fs.mkdirSync(paths.root, { recursive: true, mode: 0o700 });
    fs.appendFileSync(paths.log, `${stamped}\n`);
  } catch {}
}

function writeStatus(paths, status, provider = BETA_WALLET_PROVIDER) {
  fs.mkdirSync(paths.root, { recursive: true, mode: 0o700 });
  const tmp = `${paths.status}.${process.pid}.tmp`;
  fs.writeFileSync(
    tmp,
    `${JSON.stringify({ link: BETA_LINK, mailbox: MAILBOX_LINK, at: new Date().toISOString(), walletProvider: provider, invitesRefused: invitesRefused(provider), ...status }, null, 2)}\n`,
  );
  fs.renameSync(tmp, paths.status);
}

const limitPaths = (paths) => ({
  testnet: paths.testnet,
  invited: paths.invited,
  venueLog: path.join(paths.state, 'logs', 'test-venue.log'),
  protocolLog: path.join(paths.state, 'logs', 'protocol.log'),
  backupRecord: backupPaths(paths.root).record,
  backupOffBox: backupPaths(paths.root).offBox,
});

export async function recordLimits(paths, deps = {}) {
  const limits = await readLimits(limitPaths(paths), {
    spotFree: liveDeps().spotFree,
    walletProvider: BETA_WALLET_PROVIDER,
    paidCeiling: BETA_PAID_SIGNATURES_PER_MONTH,
    ...deps,
  });
  const s = readJson(paths.status, null);
  if (s) {
    const said = new Set((s.limits ?? []).filter((l) => l.state === 'warn').map((l) => l.line));
    for (const l of limits) if (l.state === 'warn' && !said.has(l.line)) log(paths, `limit: warn: ${l.line}`);
    const tmp = `${paths.status}.${process.pid}.tmp`;
    const next = { ...s, limits, limitsLine: limitsLine(limits), limitsAt: new Date().toISOString() };
    fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
    fs.renameSync(tmp, paths.status);
  }
  return limits;
}

const git = (cwd, ...args) => spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });

function run(paths, cmd, args, { cwd, env }) {
  return new Promise((resolve) => {
    const out = fs.openSync(paths.log, 'a');
    const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', out, out] });
    child.on('close', (code) => {
      fs.closeSync(out);
      resolve(code ?? 1);
    });
    child.on('error', () => resolve(127));
  });
}

export function decide({ screening, head, target, refused = null }) {
  if (!screening) return 'blocked';
  if (head === target || target === refused) return 'launch';
  return 'update';
}

// What judges a version of main. From the launch the beta takes main's newest version that passed all of it, and a version
// that broke something waits for the one that puts it right (project-state#5207).
const [WALKS, CI] = ['real-app-journeys.yml', 'ci.yml'];
const JUDGES = [WALKS, CI];

// Until the launch it waits for less (tooling/ci/phase.mjs, project-state decision PR #5549): the short walks on the very
// build it takes, and every check of CI. A red one of the long walks opens its own repair.
// The new front's always, and every other one the run has: the beta judges a version by the script of the one it serves, so
// a list of names here would wait for ever for a walk that left.
export const SHORT_WALK = 'Short walk (the new front)';
const isShortWalk = (j) => j.name.startsWith('Short walk (');
export const CI_FIRST = 'Affected tests'; // CI's other jobs exist once this one ended
export const CI_BUILD = 'Typecheck & build';
const PASSED = new Set(['success', 'skipped']);
const passedJob = (jobs, name) => jobs.some((j) => j.name === name && j.conclusion === 'success');
const FAILED = new Set(['failure', 'timed_out']);
const ENOUGH = {
  [WALKS]: (jobs) => passedJob(jobs, SHORT_WALK) && jobs.filter(isShortWalk).every((j) => j.conclusion === 'success'),
  [CI]: (jobs) => [CI_FIRST, CI_BUILD].every((name) => passedJob(jobs, name)) && jobs.every((j) => PASSED.has(j.conclusion)),
};

const newestFirst = (runs) => [...runs].sort((a, b) => b.run_number - a.run_number);

/**
 * `runs`: each judge's runs on main, by its file. A judge's newest run on a version speaks for it. A journeys run in which a
 * machine sent no report never ends in success (its step "Red when a shard was red or sent no report"). `jobsOf`: a run's
 * jobs, of its newest attempt or of `every` one; null when they can't be read.
 */
export async function passedAll(sha, runs, { jobsOf = async () => null, early = building } = {}) {
  const short = String(sha).slice(0, 9);
  for (const judge of JUDGES) {
    const on = newestFirst(runs[judge]).filter((r) => r.head_sha === sha);
    const [run] = on;
    if (!run) return { ok: false, why: `${judge} has not run on ${short}` };
    if (judge === WALKS) {
      // The short walks move money, so one that failed stays failed on this version, however often it runs again.
      const tries = await Promise.all(on.map((r) => jobsOf(r, { every: true })));
      if (tries.includes(null)) return { ok: false, why: `whether a short walk failed on ${short} is unread` };
      const lost = tries.flat().find((j) => isShortWalk(j) && FAILED.has(j.conclusion));
      if (lost) return { ok: false, why: `${lost.name} failed on ${short}, and a later pass doesn't clear it` };
    }
    if (run.conclusion === 'success') continue;
    const jobs = early ? await jobsOf(run) : null;
    if (jobs && ENOUGH[judge](jobs)) continue;
    if (run.status !== 'completed') return { ok: false, why: `${judge} is still running on ${short}` };
    return { ok: false, why: `${judge} ended ${run.conclusion} on ${short} (run ${run.run_number})` };
  }
  return { ok: true, why: `${short} passed ${early ? 'its fast checks and the short walk' : 'everything'}` };
}

export const ASKED_AT_ONCE = 2;
/**
 * Never looks past the version served, so a re-run of its checks can't take the beta back to an older one. `fits`: whether the
 * beta may take a version now (`mayTake`); the newest that has to wait is in `waits`.
 */
export async function provenHead(runs, served = null, { jobsOf, early = building, fits = () => true } = {}) {
  const all = early ? 'its fast checks and the short walk' : 'everything';
  let waits = null;
  const versions = newestFirst(runs[JUDGES[0]]);
  const verdicts = [];
  for (const [i, { head_sha: sha, run_number: run }] of versions.entries()) {
    // An answer of GitHub's takes about 6 seconds, so the next few versions are asked about side by side.
    while (verdicts.length < Math.min(i + ASKED_AT_ONCE, versions.length)) {
      if (served && versions[verdicts.length - 1]?.head_sha === served) break;
      const verdict = passedAll(versions[verdicts.length].head_sha, runs, { jobsOf, early });
      verdict.catch(() => {}); // it throws below, when its turn comes
      verdicts.push(verdict);
    }
    if ((await verdicts[i]).ok) {
      const which = waits ? 'that restarts no service, among those' : 'version';
      if (fits(sha)) return { sha, run, why: `main's newest ${which} that passed ${all} (journeys run ${run})`, waits };
      waits ??= sha;
    }
    if (sha === served) {
      const why = waits ? `${waits.slice(0, 9)} waits, because it restarts services` : `none after it on main has passed ${all} yet`;
      return { sha, run, why: `its version: ${why}`, waits };
    }
  }
  return { sha: null, why: `no version of main that passed ${all} was found, so the beta stays` };
}

function ghApi(...args) {
  const r = spawnSync('gh', ['api', ...args], { encoding: 'utf8', timeout: 60_000, maxBuffer: 1 << 26 });
  if (r.status !== 0)
    throw new Error(
      String(r.stderr || r.error?.message || '')
        .trim()
        .slice(0, 200),
    );
  return r.stdout;
}
const actionsAt = (p) => `repos/${APP_REPO}/actions/${p}`;

// Which runs count as main's is the merge check's own rule.
const ofMain = (answer) => answer.workflow_runs.filter((r) => isMainRun(r, APP_REPO));
const mainRuns = (judge, more) => actionsAt(`workflows/${judge}/runs?branch=main&${more}`);
const judgesOf = async (more, ask) =>
  Object.fromEntries(
    await Promise.all(JUDGES.map(async (judge) => [judge, ofMain((await ask(mainRuns(judge, more))) ?? { workflow_runs: [] })])),
  );
const judgesNow = (more) => judgesOf(more, askNow);
async function askNow(p) {
  const r = await ghConditional(p);
  if (r.status !== 200) throw new Error(`GitHub answered ${r.status || 'nothing'} for ${p}`);
  return JSON.parse(r.body);
}
/** Reads a run's jobs, of which GitHub gives a hundred at a time. `ask` answers one page, or null. */
function jobsBy(ask) {
  const asked = new Map();
  const list = (id, filter) => {
    const pages = async () => {
      const jobs = [];
      for (let page = 1; ; page++) {
        const got = await ask(actionsAt(`runs/${id}/jobs?filter=${filter}&per_page=100&page=${page}`));
        if (!got) return null;
        jobs.push(...got.jobs);
        if (!got.jobs.length || jobs.length >= got.total_count) return jobs;
      }
    };
    const key = `${filter} ${id}`;
    if (!asked.has(key)) asked.set(key, pages());
    return asked.get(key);
  };
  return async (run, { every = false } = {}) => {
    const latest = await list(run.id, 'latest');
    // Jobs that all belong to the first try have no earlier one to ask about.
    return !every || !latest || latest.every((j) => j.run_attempt === 1) ? latest : list(run.id, 'all');
  };
}

async function passedNow(sha) {
  try {
    return await passedAll(sha, await judgesNow(`head_sha=${sha}&per_page=20`), { jobsOf: jobsBy(askNow) });
  } catch (e) {
    return { ok: false, why: `what judged ${String(sha).slice(0, 9)} is unread (${e.message})` };
  }
}

async function provenNow(served = null, { fits } = {}) {
  try {
    return await provenHead(await judgesNow('per_page=50'), served, { jobsOf: jobsBy(askNow), fits });
  } catch (e) {
    return { sha: null, why: `main's runs are unread (${e.message}), so the beta stays` };
  }
}

export function statusLine(s) {
  const short = (sha) => String(sha ?? '').slice(0, 9);
  const parts = [`${s.state}: serves ${s.sha ? short(s.sha) : 'no commit yet'}`];
  if (s.mainAt && s.mainAt !== s.sha) parts.push(`main is at ${short(s.mainAt)}`);
  if (s.reason) parts.push(s.reason);
  if (s.why) parts.push(s.why);
  if (s.notice) parts.push(s.notice);
  if (s.walletProvider) {
    parts.push(`new wallets at ${PROVIDER_WORDS[s.walletProvider] ?? s.walletProvider}`);
    if (invitesRefused(s.walletProvider)) parts.push('invites refused');
  }
  return parts.join('; ');
}

/** `sha`: a change somebody waits for. The first version with it that passes is taken at once, whatever restarts. */
export function askMove(paths, { sha = null } = {}, now = new Date()) {
  fs.mkdirSync(paths.root, { recursive: true, mode: 0o700 });
  if (sha) fs.writeFileSync(paths.wanted, `${JSON.stringify({ sha, at: now.toISOString() })}\n`);
  fs.writeFileSync(paths.moveNow, `${now.toISOString()}\n`);
}

export function askBack(paths, { sha, bad }, now = new Date()) {
  fs.mkdirSync(paths.root, { recursive: true, mode: 0o700 });
  fs.writeFileSync(paths.backTo, `${JSON.stringify({ sha, bad, at: now.toISOString() })}\n`);
}

/**
 * One version of main that the beta stays on while main goes on (`hold`), named in one file, until that file is gone. A file that
 * can't be read holds what serves: it never lets a newer version in.
 */
export function readHold(paths) {
  let raw;
  try {
    raw = fs.readFileSync(paths.hold, 'utf8');
  } catch (e) {
    return e.code === 'ENOENT' ? null : { sha: null, at: null };
  }
  try {
    const { sha, at = null } = JSON.parse(raw);
    return { sha: /^[0-9a-f]{40}$/.test(sha) ? sha : null, at };
  } catch {
    return { sha: null, at: null };
  }
}

/** Asks for a hold, or ends it (`sha` null). The supervisor looks at it within 15 seconds. */
export function askHold(paths, { sha }, now = new Date()) {
  fs.mkdirSync(paths.root, { recursive: true, mode: 0o700 });
  if (sha) {
    fs.writeFileSync(`${paths.hold}.new`, `${JSON.stringify({ sha, at: now.toISOString() })}\n`);
    fs.renameSync(`${paths.hold}.new`, paths.hold);
  } else fs.rmSync(paths.hold, { force: true });
  askMove(paths, {}, now);
}

function holdFor({ held = null, ask = null, asked = false, main, served }) {
  if (ask?.sha) {
    const bad = ask.bad ?? served ?? null;
    return {
      held: { sha: ask.sha, bad, mainAt: main, at: ask.at ?? null },
      line: `back: asked to ${ask.sha.slice(0, 9)}, held until main moves past ${main.slice(0, 9)}`,
    };
  }
  if (!held) return { held: null, line: null };
  if (asked) return { held: null, line: `back: the hold on ${held.sha.slice(0, 9)} ends on demand (beta-host.mjs move)` };
  if (main !== held.mainAt && main !== held.bad)
    return {
      held: null,
      line: `back: main moved past ${held.mainAt.slice(0, 9)} to ${main.slice(0, 9)}, so the hold on ${held.sha.slice(0, 9)} ends`,
    };
  return { held, line: null };
}

async function pushGatewayHealthy(port = DEFAULT_PUSH_GATEWAY_PORT) {
  const body = await getText(`http://127.0.0.1:${port}/health`);
  if (!body) return false;
  try {
    return JSON.parse(body)?.ok === true;
  } catch {
    return false;
  }
}

export async function stopPushGateway(
  paths,
  {
    readRecord = readJson,
    readIdentity = readProcessIdentity,
    kill = (pid, sig) => process.kill(pid, sig),
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = {},
) {
  if (!paths?.pushPid) return { stopped: false, line: null };
  const rec = readRecord(paths.pushPid, null);
  if (rec && Number.isInteger(rec.pid) && processRecordMatches(rec, readIdentity(rec.pid))) {
    try {
      kill(rec.pid, 'SIGTERM');
    } catch {}
    for (let i = 0; i < 30; i++) {
      if (!processRecordMatches(rec, readIdentity(rec.pid))) break;
      await sleep(100);
    }
    if (processRecordMatches(rec, readIdentity(rec.pid))) {
      try {
        kill(rec.pid, 'SIGKILL');
      } catch {}
    }
    fs.rmSync(paths.pushPid, { force: true });
    return { stopped: true, line: `push-gateway: stopped pid ${rec.pid}` };
  }
  fs.rmSync(paths.pushPid, { force: true });
  return { stopped: false, line: null };
}

export async function ensurePushGateway(
  paths,
  {
    port = DEFAULT_PUSH_GATEWAY_PORT,
    healthy = () => pushGatewayHealthy(port),
    readRecord = readJson,
    readIdentity = readProcessIdentity,
    kill = (pid, sig) => process.kill(pid, sig),
    spawnGateway = (script, args, logPath) => {
      fs.mkdirSync(path.dirname(logPath), { recursive: true, mode: 0o700 });
      const out = fs.openSync(logPath, 'a', 0o600);
      const gatewayEnv = Object.fromEntries(
        ['PATH', 'HOME', 'TMPDIR', 'TZ', 'NODE_ENV', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR']
          .map((k) => [k, process.env[k]])
          .filter(([, v]) => typeof v === 'string' && v.length > 0),
      );
      try {
        const child = spawn(process.execPath, [script, ...args], {
          cwd: paths.checkout,
          env: gatewayEnv,
          detached: true,
          stdio: ['ignore', out, out],
        });
        child.unref();
        return child;
      } finally {
        fs.closeSync(out);
      }
    },
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = {},
) {
  if (!paths?.pushSecrets || !paths?.pushPid || !paths?.pushLog) {
    return { ok: false, line: 'push-gateway: paths not configured' };
  }
  const script = path.join(paths.checkout, 'tooling', 'beta', 'beta-push-gateway.mjs');
  if (!fs.existsSync(script)) {
    return { ok: false, line: 'push-gateway: checkout has no tooling/beta/beta-push-gateway.mjs' };
  }
  await ensurePushSecrets(paths.pushSecrets);
  const hash = fileHash(script);
  const rec = readRecord(paths.pushPid, null);
  const alive = Boolean(rec && Number.isInteger(rec.pid) && processRecordMatches(rec, readIdentity(rec.pid)));
  if (alive && rec.hash === hash && rec.port === port && (await healthy())) {
    return { ok: true, line: `push-gateway: healthy on 127.0.0.1:${port} (pid ${rec.pid})` };
  }
  if (alive) await stopPushGateway(paths, { readRecord, readIdentity, kill, sleep });
  const args = ['--secrets', paths.pushSecrets, '--port', String(port), ...(paths.pushDedup ? ['--dedup', paths.pushDedup] : [])];
  const argv = [process.execPath, script, ...args];
  const child = spawnGateway(script, args, paths.pushLog);
  const identity = child.pid ? readIdentity(child.pid) : null;
  const record = {
    pid: child.pid,
    argv,
    ...identity,
    port,
    hash,
    startedAt: identity?.startedAt ?? new Date().toISOString(),
  };
  fs.mkdirSync(path.dirname(paths.pushPid), { recursive: true, mode: 0o700 });
  fs.writeFileSync(paths.pushPid, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  for (let i = 0; i < 50; i++) {
    if (child.exitCode !== null && child.exitCode !== undefined) {
      fs.rmSync(paths.pushPid, { force: true });
      return { ok: false, line: `push-gateway: exited with code ${child.exitCode} before answering /health` };
    }
    if (identity && !processRecordMatches(record, readIdentity(child.pid))) {
      fs.rmSync(paths.pushPid, { force: true });
      return { ok: false, line: `push-gateway: pid ${child.pid} exited before answering /health` };
    }
    if (await healthy()) return { ok: true, line: `push-gateway: started on 127.0.0.1:${port} (pid ${child.pid})` };
    await sleep(100);
  }
  return { ok: false, line: `push-gateway: did not answer /health on 127.0.0.1:${port} within 5s` };
}

async function stopStack(paths, runWith = run, reapWith = stopLeftoverAnvils) {
  const stop = [path.join(paths.checkout, 'tooling', 'scripts', 'local-test-stack.mjs'), 'stop'];
  const code = await runWith(paths, 'node', stop, { cwd: paths.checkout, env: stackEnv(paths) });
  const pushStopped = await stopPushGateway(paths).catch(() => null);
  if (pushStopped?.line) log(paths, pushStopped.line);
  const reaped = reapWith(paths);
  if (reaped?.line) log(paths, reaped.line);
  return code;
}

function mainRepo() {
  const r = spawnSync('git', ['-C', HERE, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('beta: this script is not inside a git checkout');
  return path.dirname(r.stdout.trim());
}

function ensureCheckout(paths) {
  if (fs.existsSync(path.join(paths.checkout, '.git'))) return null;
  const repo = mainRepo();
  git(repo, 'fetch', '--quiet', 'origin', 'main');
  const add = git(repo, 'worktree', 'add', '--detach', paths.checkout, 'origin/main');
  return add.status === 0 ? null : `could not make the checkout: ${add.stderr.trim()}`;
}

// Files the beta never runs or builds from: tests, the pages for agents and people, and GitHub's own settings.
const NOT_SERVED = /^(?:docs|\.github|\.claude|apps\/customer\/tests)\/|^[^/]+\.md$|\.(?:test|pw)\.(?:tsx?|mjs)$/;

/** Between these two versions nothing changed that the beta runs, so moving needs no build and no closing. */
export function servesTheSame(gitWith, checkout, from, to) {
  const diff = gitWith(checkout, 'diff', '--name-only', '--no-renames', from, to);
  const files = String(diff.stdout ?? '')
    .split('\n')
    .filter(Boolean);
  return diff.status === 0 && files.length > 0 && files.every((file) => NOT_SERVED.test(file));
}

/** The run of main whose build the beta takes. Until the launch its other walks may still be going, or one of them red. */
const builtBy = (runs, early) => newestFirst(runs).find((r) => r.event === 'push' && (early || r.conclusion === 'success'));
// What the stack's services never load: the two sites, whose files are swapped under them while open pages keep the old ones.
const SITES = /^(?:apps\/(?!customer\/deployment\/)|packages\/ui\/|tooling\/ci\/)/;
/** Between these two versions no service changed, so moving restarts nothing and nobody notices it. */
export function restartsNothing(gitWith, checkout, from, to) {
  const diff = gitWith(checkout, 'diff', '--name-only', '--no-renames', from, to);
  const files = String(diff.stdout ?? '')
    .split('\n')
    .filter(Boolean);
  return diff.status === 0 && files.every((file) => NOT_SERVED.test(file) || SITES.test(file));
}

/** So long after somebody's last move in the app nobody is in the middle of something, and the services may restart. */
export const HANDS_OFF_MS = 3 * 60_000;
/** When the services may restart: three minutes after the last move a person made on the beta (our own walks leave no recording); null when they may now. */
export function handsOff(paths, now = Date.now()) {
  const rewind = path.join(paths.root, 'rewind');
  let last = 0;
  for (const hour of [now - 60 * 60_000, now].map(hourKeyOf)) {
    let rows = '';
    try {
      rows = fs.readFileSync(path.join(rewind, hour, 'index.ndjson'), 'utf8');
    } catch {
      continue; // nobody was on in that hour
    }
    for (const line of rows.split('\n')) {
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        continue; // an empty line, or one still being written
      }
      // `handMs` is null where a page only reported by itself. A row from before it existed counts whole.
      const ms = row.handMs === undefined ? row.endMs : row.handMs;
      if (ms && ms <= now) last = Math.max(last, ms);
    }
  }
  return last + HANDS_OFF_MS > now ? last + HANDS_OFF_MS : null;
}
/** In % of the last minute that something waited for the disk. At 74 to 77 a switch kept the door shut for 72 seconds instead of 3 to 11 (1 January 2027). */
export const DISK_BUSY_ABOVE = 50;
/** The beta is always the newest: so long after a version was ready the box no longer holds it back. */
export const BOX_WAIT_MOST_MS = 20 * 60_000;
const diskWaits = () => {
  try {
    return Number(/^some .*?\bavg60=([\d.]+)/m.exec(fs.readFileSync('/proc/pressure/io', 'utf8'))?.[1] ?? 0);
  } catch {
    return 0; // only Linux tells
  }
};
/** What a version that is ready waits for, in words; null when none waits. */
export function waitLine(paths) {
  const wait = readJson(paths.waiting, null);
  if (!wait) return null;
  const last = new Date(wait.since + BOX_WAIT_MOST_MS).toISOString().slice(11, 16);
  return wait.disk === null
    ? `${wait.sha.slice(0, 9)} waits until nobody has touched the app for ${HANDS_OFF_MS / 60_000} minutes, because it restarts services`
    : `${wait.sha.slice(0, 9)} waits for the box, because it restarts services: something waited for the disk ${Math.round(wait.disk)} % of the last minute (it goes at ${DISK_BUSY_ABOVE} or less, and at ${last} UTC in any case)`;
}
/**
 * Whether the beta may leave `from` for a version now. The newest always goes at once; only a restart waits, until nobody is in the
 * middle of something and the box can do it quickly, unless somebody asked. What waits is noted for `status`.
 */
export function mayTake(paths, from, { gitWith = git, now = Date.now(), asked = fs.existsSync(paths.moveNow), disk = diskWaits } = {}) {
  if (asked || readJson(paths.status, {})?.state !== 'up') return () => true;
  const hands = handsOff(paths, now);
  const busy = disk();
  if (!hands && busy <= DISK_BUSY_ABOVE) return () => true;
  const wanted = readJson(paths.wanted, null)?.sha;
  return (sha) => {
    if (sha === from) return true;
    if (gitWith(paths.checkout, 'cat-file', '-e', sha).status !== 0) gitWith(paths.checkout, 'fetch', '--quiet', 'origin', 'main');
    if (wanted && gitWith(paths.checkout, 'merge-base', '--is-ancestor', wanted, sha).status === 0) return true;
    if (restartsNothing(gitWith, paths.checkout, from, sha)) return true;
    const had = readJson(paths.waiting, null);
    const since = had?.since ?? now;
    if (!hands && now - since >= BOX_WAIT_MOST_MS) return true;
    fs.writeFileSync(paths.waiting, `${JSON.stringify({ since, sha, disk: hands ? null : busy })}\n`);
    if (!hands && typeof had?.disk !== 'number') log(paths, `wait: ${waitLine(paths)}`);
    return false;
  };
}

const walksNow = (sha) => ofMain(JSON.parse(ghApi(mainRuns(JUDGES[0], `head_sha=${sha}&per_page=20`))));
const BUILT_PARTS = ['packages', 'services', 'crates'];
const BUILT_FROM = [...BUILT_PARTS, 'pnpm-lock.yaml', 'Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml'];

// The walks passed on this very build, so the beta runs those files instead of compiling them again.
export async function takeTestedBuild(paths, sha, { runWith = run, walksOf = walksNow, gitWith = git, early = building } = {}) {
  const short = sha.slice(0, 9);
  const noteFile = path.join(paths.state, 'build-stamp.json');
  const note = readJson(noteFile, {}) ?? {};
  // About half of main's changes leave these sources alone. Their build already lies there, and the services go on running.
  if (note.head && gitWith(paths.checkout, 'diff', '--quiet', note.head, sha, '--', ...BUILT_FROM).status === 0) return true;
  const from = path.join(paths.root, 'tested-build');
  const step = async (what, cmd, ...args) => {
    if ((await runWith(paths, cmd, args, { cwd: paths.root, env: process.env })) !== 0) throw new Error(`${what} failed (round.log)`);
  };
  try {
    fs.rmSync(from, { recursive: true, force: true });
    const passed = builtBy(walksOf(sha), early);
    if (!passed) throw new Error('no walks of main hold one');
    const get = ['run', 'download', String(passed.id), '-n', 'real-app-journeys-build', '-R', APP_REPO, '-D', from];
    await step('its download', 'timeout', '300', 'gh', ...get);
    if (readJson(path.join(from, 'build-stamp.json'), {})?.head !== sha) throw new Error('it is of another version');
    const inside = BUILT_PARTS.map((part) => `${part}/*/dist`);
    await step('unpacking it', 'tar', '-xf', path.join(from, 'outputs.tar'), '-C', from, '--wildcards', ...inside);
    const distsIn = (root) =>
      BUILT_PARTS.flatMap((part) => fs.readdirSync(path.join(root, part)).map((name) => path.join(part, name, 'dist'))).filter((dist) =>
        fs.existsSync(path.join(root, dist)),
      );
    const tested = distsIn(from);
    const rooms = roomsOnly(paths.checkout);
    // From here the folders no longer hold what the note says, so a way back takes or builds its own files again.
    fs.writeFileSync(noteFile, JSON.stringify({ ...note, head: null }, null, 2), { mode: 0o600 });
    // The old version may still serve from these folders: each is gone for a moment only, and the deleting comes last.
    for (const old of distsIn(paths.checkout)) {
      if (!tested.includes(old) && rooms.has(path.dirname(old))) continue;
      fs.mkdirSync(path.join(from, 'old', path.dirname(old)), { recursive: true });
      fs.renameSync(path.join(paths.checkout, old), path.join(from, 'old', old));
      if (tested.includes(old)) fs.renameSync(path.join(from, old), path.join(paths.checkout, old));
    }
    for (const dist of distsIn(from)) fs.renameSync(path.join(from, dist), path.join(paths.checkout, dist));
    log(paths, `build: ${short} runs the build its walks passed on (run ${passed.run_number}, ${tested.length} parts)`);
    return true;
  } catch (err) {
    log(paths, `build: ${short} is built here, because the tested build can't be taken: ${err.message}`);
    return false;
  } finally {
    fs.rmSync(from, { recursive: true, force: true });
  }
}

/** The two pages GitHub built on the beta's own settings beside the walks (`fronts` below): the stack takes them, or builds its own. */
export async function takeTestedFronts(paths, sha, { runWith = run, walksOf = walksNow, early = building } = {}) {
  if (readJson(path.join(paths.state, 'build-stamp.json'), {})?.head === sha) return null;
  const from = path.join(paths.root, 'tested-fronts');
  try {
    fs.rmSync(from, { recursive: true, force: true });
    const passed = builtBy(walksOf(sha), early);
    if (!passed) throw new Error('no walks of main hold them');
    const get = ['300', 'gh', 'run', 'download', String(passed.id), '-n', 'beta-fronts', '-R', APP_REPO, '-D', from];
    if ((await runWith(paths, 'timeout', get, { cwd: paths.root, env: process.env })) !== 0)
      throw new Error('their download failed (round.log)');
    return from;
  } catch (err) {
    log(paths, `build: the pages of ${sha.slice(0, 9)} are built here, because the tested ones can't be taken: ${err.message}`);
    return null;
  }
}

/** On GitHub, beside the walks and on their build: the Customer app and the invitation site as this beta serves them. */
function buildFronts(into) {
  const paths = { ...betaPaths(path.join(into, 'home')), state: path.join(into, 'state') };
  const env = { ...stackEnv(paths, process.env, false), LOCAL_STACK_BACKEND_PREBUILT: '1' };
  const repo = path.join(HERE, '..', '..');
  const r = spawnSync('node', [path.join(repo, 'tooling', 'scripts', 'local-test-stack.mjs'), 'build', '--no-admin'], {
    cwd: repo,
    env,
    stdio: 'inherit',
  });
  if (r.status !== 0) throw new Error(`the build exited ${r.status}`);
  const out = path.join(into, 'fronts');
  for (const app of ['customer', 'invitation']) fs.cpSync(path.join(repo, 'apps', app, 'dist'), path.join(out, app), { recursive: true });
  fs.copyFileSync(path.join(paths.state, 'build-stamp.json'), path.join(out, 'build-stamp.json'));
}

const DEPS_GROUPS = ['apps', 'services', 'packages', 'tooling'];

/** Content hash of the lockfile, workspace manifest, patches and workspace package.json files; null when no lockfile exists. */
export function depsHash(checkout) {
  const lock = path.join(checkout, 'pnpm-lock.yaml');
  if (!fs.existsSync(lock)) return null;
  const files = ['pnpm-lock.yaml', 'package.json', 'pnpm-workspace.yaml', '.npmrc'];
  const patchesDir = path.join(checkout, 'patches');
  if (fs.existsSync(patchesDir)) {
    for (const entry of fs.readdirSync(patchesDir, { withFileTypes: true })) {
      if (entry.isFile()) files.push(path.join('patches', entry.name));
    }
  }
  for (const group of DEPS_GROUPS) {
    const dir = path.join(checkout, group);
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const pkg = path.join(group, entry.name, 'package.json');
      if (fs.existsSync(path.join(checkout, pkg))) files.push(pkg);
    }
  }
  const hash = crypto.createHash('sha256');
  for (const rel of files.sort()) {
    const full = path.join(checkout, rel);
    if (!fs.existsSync(full)) continue;
    hash.update(rel).update('\0').update(fs.readFileSync(full)).update('\0');
  }
  return hash.digest('hex');
}

/** Runs `pnpm install --frozen-lockfile` only when the dependency inputs changed or `node_modules` is missing. */
export async function installDeps(paths, env, runWith = run) {
  const stampFile = path.join(paths.state, 'deps-stamp.sha256');
  const modulesFile = path.join(paths.checkout, 'node_modules', '.modules.yaml');
  const want = depsHash(paths.checkout);
  if (want && fs.existsSync(modulesFile)) {
    try {
      if (fs.readFileSync(stampFile, 'utf8').trim() === want) {
        log(paths, 'install: dependencies unchanged, skipping pnpm install');
        return 0;
      }
    } catch {}
  }
  fs.rmSync(stampFile, { force: true });
  const code = await runWith(paths, 'pnpm', ['install', '--frozen-lockfile'], { cwd: paths.checkout, env });
  if (code === 0 && want && fs.existsSync(modulesFile)) {
    fs.mkdirSync(paths.state, { recursive: true, mode: 0o700 });
    fs.writeFileSync(stampFile, `${want}\n`, { mode: 0o600 });
  }
  return code;
}

const roundIo = {
  git,
  run,
  check: (state, link) => checkStack(state, link, BETA_ROUND_HOSTS),
  readied: readiedNow,
  proven: provenNow,
  gate: passedNow,
  anvil: ensureAnvil,
  voice: ensureVoiceAssets,
  pushGateway: ensurePushGateway,
  reapAnvil: stopLeftoverAnvils,
  takeBuild: takeTestedBuild,
  takeFronts: takeTestedFronts,
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  now: () => Date.now(),
  paidCeiling: BETA_PAID_SIGNATURES_PER_MONTH,
  front: (paths) => {
    try {
      syncFront(paths);
    } catch (err) {
      log(paths, `front: ${err.message}`);
    }
  },
  disk: diskWaits,
  newer: (paths) => SELF.startsWith(paths.checkout + path.sep) && selfHash() !== LOADED,
};

export async function round(paths = betaPaths(), io = {}) {
  const {
    git,
    run,
    check: checkWith,
    readied: readiedWith,
    proven: provenWith,
    gate: gateWith,
    anvil,
    voice,
    pushGateway,
    reapAnvil,
    takeBuild,
    takeFronts,
    sleep,
    now,
    front,
    newer,
    disk,
    paidCeiling,
  } = {
    ...roundIo,
    ...io,
  };
  const provider = walletProviderFor(paidCeiling);
  const finish = (p, status) => finishRound(p, status, provider);
  fs.mkdirSync(paths.state, { recursive: true, mode: 0o700 });
  const noCheckout = ensureCheckout(paths);
  if (noCheckout) return finish(paths, { state: 'down', reason: noCheckout });
  const fetched = git(paths.checkout, 'fetch', '--quiet', 'origin', 'main');
  if (fetched.status !== 0) log(paths, `fetch failed (${fetched.stderr.trim()}); the round goes on with the last main it has`);
  const mainAt = git(paths.checkout, 'rev-parse', 'origin/main').stdout.trim();
  const head = git(paths.checkout, 'rev-parse', 'HEAD').stdout.trim();
  const proven = await provenWith(head, { fits: mayTake(paths, head, { gitWith: git, now: now(), disk }) });
  if (!proven.waits) fs.rmSync(paths.waiting, { force: true });
  const judged = proven.sha ?? head;
  // A hold and a refusal end with the newest version that passed, also while that one waits for the services' rest.
  const newest = proven.waits ?? judged;
  const prev = readJson(paths.status, {});
  const screening = fs.existsSync(paths.screening);
  const served = readJson(paths.served, {}) ?? {};
  let good = served.good ?? (prev.state === 'up' ? prev.sha : null) ?? null;
  const pinned = readHold(paths);
  // Of a held version that didn't come up only a new `hold` makes another try, not every step of main.
  const stillRefused = pinned
    ? served.refused?.sha === pinned.sha && !(Date.parse(pinned.at) > Date.parse(served.refused.at))
    : served.refused?.sha === newest || !proven.sha;
  let refused = stillRefused ? (served.refused ?? null) : null;
  const resumed = served.handover === head;
  let handover = null;
  const asked = fs.existsSync(paths.moveNow);
  const backAsk = readJson(paths.backTo, null);
  if (pinned && backAsk) log(paths, `hold: \`back\` to ${String(backAsk.sha).slice(0, 9)} is not taken while the beta is held`);
  const hold = pinned
    ? { held: { sha: pinned.sha ?? head, at: pinned.at, pinned: true }, line: null }
    : proven.sha
      ? holdFor({ held: served.held ?? null, ask: backAsk, asked, main: newest, served: prev.sha ?? head })
      : { held: served.held ?? null, line: null };
  if (hold.line) log(paths, hold.line);
  let held = hold.held;
  const askedTo = held?.sha ?? null;
  const askGate = askedTo && askedTo !== head ? await gateWith(askedTo) : null;
  const stayWhy =
    askGate && !askGate.ok
      ? `${pinned ? 'the hold on' : 'back to'} ${askedTo.slice(0, 9)} is refused: ${askGate.why}${pinned ? `; the beta stays on ${head.slice(0, 9)}, and no newer version comes while the hold stands` : ''}`
      : null;
  if (stayWhy) {
    log(paths, stayWhy);
    held = null;
  }
  const target = stayWhy ? head : held ? held.sha : judged;
  const heldWhy = held?.pinned
    ? `held on ${held.sha.slice(0, 9)} since ${held.at ?? 'an unreadable note'} (beta-host.mjs hold); no newer version comes until beta-host.mjs hold --end`
    : held
      ? `held on ${held.sha.slice(0, 9)} (beta-host.mjs back)${held.bad ? `: ${held.bad.slice(0, 9)} broke testers` : ''}; main waits until it moves past ${held.mainAt.slice(0, 9)} (beta-host.mjs move ends the hold now)`
      : null;
  // Testers were hurt by the version that serves (`back`). A `hold` says nothing against it.
  const hurt = Boolean(held) && !held.pinned;
  const step = decide({ screening, head, target, refused: hurt ? null : refused?.sha });
  log(paths, `round: ${step} (checkout ${head.slice(0, 9)}, main ${target.slice(0, 9)})`);
  if (step === 'blocked')
    return finish(paths, {
      state: 'blocked',
      reason: `no TEST screening file at ${paths.screening}: Edge would refuse every call, so nothing is built (project-state's product/BETA.md says how to set it)`,
      sha: head,
    });
  if (asked) fs.rmSync(paths.moveNow, { force: true });
  if (backAsk && (proven.sha || pinned)) fs.rmSync(paths.backTo, { force: true });
  if (held?.pinned) log(paths, `hold: ${heldWhy}`);
  let why = stayWhy
    ? stayWhy
    : held
      ? held.pinned && refused
        ? `${heldWhy}; that one is refused (${refused.reason}), so the beta stays on ${head.slice(0, 9)}`
        : heldWhy
      : step === 'update'
        ? `moved to main ${target.slice(0, 9)}, ${proven.why}`
        : head === target
          ? `serves ${proven.sha ? proven.why : `its commit: ${proven.why}`}`
          : `main ${target.slice(0, 9)} is refused (${refused.reason}); the beta stays on ${head.slice(0, 9)} until main moves past it`;
  const record = () =>
    fs.writeFileSync(
      paths.served,
      `${JSON.stringify({ good, refused, ...(hurt ? { held } : {}), ...(handover ? { handover } : {}) }, null, 2)}\n`,
    );
  let underway = null;
  const end = async (ended) => {
    let status = ended;
    // Whatever failed, the old version was never stopped: the beta stays open on it, and the next round builds its files again.
    if (ended.state !== 'up' && serving() && (await stillServes())) {
      status = { state: 'up', sha: prev.sha, updatedAt: prev.updatedAt, mainAt, upSince: prev.upSince, check: prev.check };
      why = `${why}; ${prev.sha.slice(0, 9)} still serves (${ended.reason})`;
    }
    if (status.state === 'up') {
      good = status.sha;
      try {
        if (hostRecords()) archiveServedBuild(paths, status.sha, { now: now() });
      } catch (err) {
        log(paths, `rewind archive: ${err.message}`);
      }
    }
    record();
    const wanted = readJson(paths.wanted, null)?.sha;
    if (wanted && good && git(paths.checkout, 'merge-base', '--is-ancestor', wanted, good).status === 0) fs.rmSync(paths.wanted);
    const waits = proven.waits && !held && proven.waits !== refused?.sha;
    const noted = waits ? readJson(paths.waiting, null) : null;
    const box = typeof noted?.disk === 'number' ? noted.since + BOX_WAIT_MOST_MS : null;
    const rest = waits ? (handsOff(paths, now()) ?? box ?? now()) : null;
    const until = rest === null ? null : new Date(rest).toISOString();
    const started = underway ? Date.parse(underway.since) : NaN;
    const took = status.state === 'up' && Number.isFinite(started) ? Math.max(1, Math.round((now() - started) / 1000)) : prev.took;
    return finish(paths, {
      ...status,
      why,
      ...(refused ? { refused } : {}),
      ...(held ? { held } : {}),
      ...(until ? { rests: { sha: proven.waits, until } } : {}),
      ...(Number.isFinite(took) ? { took } : {}),
    });
  };
  const chain = anvil(paths);
  log(paths, chain.line);
  let speech = voice(paths);
  log(paths, speech.line);
  const push = await pushGateway(paths);
  if (push?.line) log(paths, push.line);
  const settingsNew = settingsChanged(paths, paidCeiling);
  const env = stackEnv(paths, process.env, fs.existsSync(paths.anvil), paidCeiling);
  // Noted as this round starts: a venue chosen while the stack is being launched isn't what it runs on, and the next round has to see that.
  const startsOn = settingsLine(paths, paidCeiling);
  const whole = chain.fresh || settingsNew;
  const halfBuilt = readJson(path.join(paths.state, 'build-stamp.json'), {})?.head === null;
  const moves = step === 'update' || resumed || (prev.state === 'up' && (prev.sha !== head || halfBuilt));
  // While the next version is installed and built, the one that serves goes on serving, and the switch holds what people ask
  // for a few seconds. The beta closes only when that switch fails.
  // It closes at once when testers were hurt by the version it leaves (`back`), or when its TEST chain was just replaced.
  const mayServe = prev.state === 'up' && (moves ? !hurt && !chain.fresh : !whole);
  // The version that served until now had no prices either, so the venue is out and not the version that comes next.
  let venueOut = false;
  let pricesBefore = 0;
  const stillServes = async () => {
    // On a crowded box one answer can take longer than the time it gets.
    for (let tries = 3; tries > 0; tries--) {
      const seen = await readiedWith(BETA_LINK);
      if (seen.ok || seen.answered) {
        venueOut = !seen.ok;
        pricesBefore = seen.prices ?? 0;
        return true;
      }
      if (tries > 1) await sleep(READY_EVERY_MS);
    }
    return false;
  };
  const serves = mayServe && (await stillServes());
  const warm = serves && !moves;
  const beside = serves && moves;
  const updating = (reason, from, to, phase = 'building') => {
    underway = {
      state: 'updating',
      phase,
      reason,
      sha: from,
      target: to,
      since: new Date(now()).toISOString(),
      updatedAt: prev.updatedAt,
      mainAt,
      ...(Number.isFinite(prev.took) ? { took: prev.took } : {}),
    };
    writeStatus(paths, underway, provider);
  };
  const next = step === 'update' ? target : head;
  let moving = !moves ? 'starting what is down' : hurt ? `going back to ${next.slice(0, 9)}` : `moving to main ${next.slice(0, 9)}`;
  let switched = false;
  const serving = () => beside && !underway && !switched;
  const goingLive = (sha) => {
    if (underway?.phase === 'building') writeStatus(paths, (underway = { ...underway, phase: 'going-live' }), provider);
    else if (serving()) updating(moving, prev.sha, sha, 'going-live');
  };
  // Before the first launch on new settings the stack stops whole.
  let settled = !whole;
  const settle = async () => {
    if (settled) return false;
    settled = true;
    // The front reads the status once a second.
    await sleep(1000);
    await stopStack(paths, run, reapAnvil);
    return true;
  };
  if (beside) {
    const why = `${next.slice(0, 9)} is built beside it, then the beta switches`;
    writeStatus(paths, { ...prev, at: new Date(now()).toISOString(), mainAt, why }, provider);
  } else if (!warm) updating(moving, head, next);

  const bring = async (sha, { move, updatedAt }) => {
    const base = { sha, updatedAt, mainAt };
    const stackCli = path.join(paths.checkout, 'tooling', 'scripts', 'local-test-stack.mjs');
    if (move) {
      const co = git(paths.checkout, 'checkout', '--quiet', '--detach', sha);
      if (co.status !== 0) return { state: 'down', reason: `checkout of ${sha} failed: ${co.stderr.trim()}`, ...base };
      if (!speech.ready && !speech.pending) {
        speech = voice(paths);
        log(paths, speech.line);
      }
      if ((await installDeps(paths, env, run)) !== 0) return { state: 'down', reason: 'pnpm install failed (round.log)', ...base };
    }
    const [backend, fronts] = await Promise.all([takeBuild(paths, sha), takeFronts(paths, sha)]);
    const pushNow = await pushGateway(paths);
    if (pushNow?.line) log(paths, pushNow.line);
    const buildEnv = {
      ...env,
      ...pushGatewayEnv(paths),
      ...(backend ? { LOCAL_STACK_BACKEND_PREBUILT: '1' } : {}),
      ...(fronts ? { LOCAL_STACK_FRONTS_PREBUILT: fronts } : {}),
    };
    let doorShut = false;
    let builtBeside = false;
    let switchCheck = null;
    if (serving()) {
      // Exit 2: a version from before `--beside` refuses to build next to a running stack, so it builds in its launch.
      const built = await run(paths, 'node', [stackCli, 'build', '--beside'], { cwd: paths.checkout, env: buildEnv });
      if (built !== 0 && built !== 2) return { state: 'down', reason: `the build exited ${built} (round.log)`, ...base };
      builtBeside = built === 0;
      front(paths);
      fs.rmSync(paths.pause, { force: true });
      // Any other answer than 0 (a version from before `switch` has none): the launch below stops and starts, with the beta closed.
      // On new settings it is never asked: `settle` stops the stack whole, and that behind an open door was a 502 for whoever was on.
      if (
        settled &&
        (await run(paths, 'node', [stackCli, 'switch', '--pause', paths.pause], { cwd: paths.checkout, env: buildEnv })) === 0
      ) {
        switched = true;
        // The switch writes that file when it shuts the door, and leaves it alone when nothing restarts.
        doorShut = fs.existsSync(paths.pause);
        const { ok, lines } = await checkWith(paths.state, BETA_LINK);
        switchCheck = { ok, lines };
        if (!ok) {
          for (const l of lines) log(paths, `check: ${l}`);
          updating(moving, sha, sha, 'going-live');
          await stopStack(paths, run, reapAnvil);
          fs.rmSync(paths.pause, { force: true });
          return { state: 'refused', reason: 'the TEST funds check failed, so the stack was stopped', check: lines, ...base };
        }
        if (doorShut && pricesBefore) {
          const until = now() + PRICES_WAIT_MS;
          let has = (await readiedWith(BETA_LINK)).prices ?? 0;
          while (has < pricesBefore * NEARLY_ALL && now() < until) {
            await sleep(250);
            has = (await readiedWith(BETA_LINK)).prices ?? 0;
          }
          log(paths, `switch: the door opens with the prices of ${has} markets (${pricesBefore} before it shut)`);
        }
      } else goingLive(sha);
      fs.rmSync(paths.pause, { force: true });
    } else {
      goingLive(sha);
      front(paths);
    }
    const didSettle = await settle();
    if (didSettle || !switched) {
      const pushAfterSettle = await pushGateway(paths);
      if (pushAfterSettle?.line) log(paths, pushAfterSettle.line);
      Object.assign(buildEnv, pushGatewayEnv(paths));
    }
    let check;
    if (switched && !doorShut && builtBeside && !whole && switchCheck?.ok) {
      // Nothing restarted and settings/chain are unchanged: skip the ~30s `verify launch` re-probe of the untouched stack.
      log(paths, 'launch: switch restarted nothing, skipping verify launch');
      check = switchCheck;
      for (const l of check.lines) log(paths, `check: ${l}`);
      fs.writeFileSync(paths.settings, `${startsOn}\n`);
    } else {
      const reaped = reapAnvil(paths);
      if (reaped?.line) log(paths, reaped.line);
      const launch = () => run(paths, 'node', [stackCli, 'start', 'verify', 'launch'], { cwd: paths.checkout, env: buildEnv });
      let launched = await launch();
      if (launched !== 0) {
        // Seven launches failed in the week to 23 December, each on a slow answer or a port let go late, never on the version.
        log(paths, `launch: exited ${launched}; it is tried once more in a minute, before the beta closes or goes back`);
        await sleep(DOWN_RETRY_MS);
        launched = await launch();
      }
      if (launched === 0) fs.writeFileSync(paths.settings, `${startsOn}\n`);
      check = await checkWith(paths.state, BETA_LINK);
      for (const l of check.lines) log(paths, `check: ${l}`);
      if (!check.ok) {
        await stopStack(paths, run, reapAnvil);
        return { state: 'refused', reason: 'the TEST funds check failed, so the stack was stopped', check: check.lines, ...base };
      }
      if (launched !== 0) return { state: 'down', reason: `verify launch exited ${launched} (round.log)`, check: check.lines, ...base };
    }
    let ready = await readiedWith(BETA_LINK);
    // A stack that answers without prices ends up with a notice either way. While the venue is out, waiting only held up the
    // version after this one (24 December: 5 minutes in every update).
    const settledNow = () => ready.ok || (venueOut && ready.answered);
    for (const until = now() + READY_WAIT_MS; !settledNow() && now() < until;) {
      await sleep(READY_EVERY_MS);
      ready = await readiedWith(BETA_LINK);
    }
    log(paths, `readied: ${ready.ok ? 'ok' : 'not yet'}: ${ready.why}`);
    const keptUp = (warm || (switched && !doorShut)) && prev.upSince;
    if (!ready.ok && ready.answered)
      return {
        state: 'up',
        ...base,
        upSince: keptUp ? prev.upSince : new Date(now()).toISOString(),
        notice: `the venue's prices are missing (${ready.why}); the desk shows its own notice and everything else serves`,
        check: check.lines,
      };
    if (!ready.ok)
      return {
        state: 'down',
        reason: `not readied ${READY_WAIT_MS / 60_000} minutes after the launch: ${ready.why}`,
        check: check.lines,
        ...base,
      };
    return { state: 'up', ...base, upSince: keptUp ? prev.upSince : new Date(now()).toISOString(), check: check.lines };
  };

  if (chain.fresh) log(paths, 'anvil: new or changed, so the stack is stopped and started whole on its TEST chain');
  else if (settingsNew)
    log(paths, `settings: ${settingsLine(paths, paidCeiling)} are new, so the stack is stopped and started whole on them`);
  if (step === 'update') {
    const co = git(paths.checkout, 'checkout', '--quiet', '--detach', target);
    if (co.status !== 0) {
      const back = good ?? head;
      const failed = `checkout of main ${target.slice(0, 9)} failed: ${co.stderr.trim()}`;
      log(paths, `${failed}; launching ${back.slice(0, 9)}, the commit that works`);
      why = `${failed}; the beta stays on ${back.slice(0, 9)} and the next round tries main again`;
      return end(await bring(back, { move: back !== head, updatedAt: prev.updatedAt }));
    }
    const stampFile = path.join(paths.state, 'build-stamp.json');
    const stamp = readJson(stampFile, {}) ?? {};
    if (beside && !whole && head === prev.sha && head === good && stamp.head === head && servesTheSame(git, paths.checkout, head, target)) {
      // The build is this version's too, so no later round makes it again.
      fs.writeFileSync(stampFile, JSON.stringify({ ...stamp, head: target }, null, 2), { mode: 0o600 });
      log(paths, `serve: main ${target.slice(0, 9)} changes only tests and pages, so the beta stays open on what it runs`);
      return end({ state: 'up', sha: target, updatedAt: prev.updatedAt, mainAt, upSince: prev.upSince, check: prev.check });
    }
    const updatedAt = new Date(now()).toISOString();
    if ((await installDeps(paths, env, run)) !== 0) {
      const failed = { state: 'down', reason: 'pnpm install failed (round.log)', sha: target, updatedAt, mainAt };
      return end(await goBack(failed, updatedAt));
    }
    if (newer(paths)) {
      handover = target;
      record();
      log(paths, `serve: main ${target.slice(0, 9)} changes beta-host.mjs; the new copy launches it with its own settings`);
      return { state: 'updating', sha: target, handover: true };
    }
    return end(await goBack(await bring(target, { move: false, updatedAt }), updatedAt));
  }
  // An update that was cut off left a version here that never proved itself: it gets the same way back.
  if (head !== good) {
    const updatedAt = new Date(now()).toISOString();
    const known = !hurt && good && refused?.sha === head;
    const tried = known ? { state: 'down', reason: refused.reason } : await bring(head, { move: false, updatedAt });
    return end(await goBack(tried, updatedAt));
  }
  return end(await bring(head, { move: false, updatedAt: prev.updatedAt }));

  async function goBack(failed, updatedAt) {
    if (failed.state === 'up' || hurt || !good || good === next) return failed;
    const findings = (failed.check ?? []).filter((l) => l.startsWith('FAIL'));
    refused = { sha: next, reason: failed.reason, at: new Date(now()).toISOString(), ...(findings.length ? { findings } : {}) };
    record();
    log(paths, `back: main ${next.slice(0, 9)} did not come up (${failed.reason}); back to the last good commit ${good.slice(0, 9)}`);
    moving = `main ${next.slice(0, 9)} failed its check; going back to ${good.slice(0, 9)}`;
    // Never launched: the version before it still serves, while its own files are built again.
    if (!serving()) {
      updating(moving, next, good);
      await stopStack(paths, run, reapAnvil);
    }
    const back = await bring(good, { move: true, updatedAt });
    why =
      back.state === 'up'
        ? `back on the last good commit ${good.slice(0, 9)}: main ${next.slice(0, 9)} failed its check (${failed.reason}) and is refused until main moves past it`
        : `main ${next.slice(0, 9)} failed its check (${failed.reason}), and going back to ${good.slice(0, 9)} failed too`;
    return back;
  }
}

function finishRound(paths, status, provider) {
  writeStatus(paths, status, provider);
  log(paths, `round: ${status.state}${status.reason ? `: ${status.reason}` : ''}`);
  return status;
}

const fileHash = (file) => {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  } catch {
    return null;
  }
};
const LOADED = selfHash();

const LOG_ROTATE_BYTES = 100 * 1024 * 1024;
const LOG_BACKUP_MAX_AGE_MS = 24 * 60 * 60_000;

export function rotateLogs(dir, { maxBytes = LOG_ROTATE_BYTES, maxBackupAgeMs = LOG_BACKUP_MAX_AGE_MS, now = Date.now() } = {}) {
  let entries;
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const active = new Set(entries.filter((n) => n.endsWith('.log')));
  const rotated = [];
  for (const name of active) {
    const file = path.join(dir, name);
    if (fs.statSync(file).size <= maxBytes) continue;
    fs.copyFileSync(file, `${file}.1`);
    fs.truncateSync(file, 0);
    rotated.push(name);
  }
  for (const name of entries) {
    if (!name.endsWith('.log.1')) continue;
    const file = path.join(dir, name);
    const live = name.slice(0, -2);
    if (rotated.includes(live)) continue;
    try {
      if (!active.has(live) || now - fs.statSync(file).mtimeMs > maxBackupAgeMs) fs.rmSync(file, { force: true });
    } catch {}
  }
  return rotated;
}

export const STALE_ASSET_MAX_AGE_MS = 60 * 60_000;
const ASSET_REF_RE = /[A-Za-z0-9._-]+\.(?:js|mjs|css|woff2?|ttf|otf|svg|png|jpe?g|webp|gif|ico|wasm|json|map)/g;

/**
 * Prunes unreferenced hashed files from `<distDir>/assets` older than `maxAgeMs` relative to the current build's
 * timestamp. Files reachable from the build's HTML/manifests (transitively through JS/CSS) and files written within
 * `maxAgeMs` of the current build are kept so open browser tabs never 404 mid-reload.
 */
export function pruneStaleAssets(distDir, { maxAgeMs = STALE_ASSET_MAX_AGE_MS } = {}) {
  const assetsDir = path.join(distDir, 'assets');
  const indexFile = path.join(distDir, 'index.html');
  if (!fs.existsSync(assetsDir) || !fs.existsSync(indexFile)) return { removed: 0, kept: 0, freedBytes: 0 };
  let names;
  try {
    names = fs.readdirSync(assetsDir);
  } catch {
    return { removed: 0, kept: 0, freedBytes: 0 };
  }
  if (names.length === 0) return { removed: 0, kept: 0, freedBytes: 0 };
  const known = new Set(names);
  const referenced = new Set();
  const queue = [];
  const scanText = (text) => {
    for (const m of text.matchAll(ASSET_REF_RE)) {
      const name = m[0];
      if (known.has(name) && !referenced.has(name)) {
        referenced.add(name);
        if (/\.(?:js|mjs|css)$/.test(name)) queue.push(name);
      }
    }
  };
  for (const entry of fs.readdirSync(distDir, { withFileTypes: true })) {
    if (!entry.isFile() || !/\.(?:html|js|mjs|json|webmanifest)$/.test(entry.name)) continue;
    try {
      scanText(fs.readFileSync(path.join(distDir, entry.name), 'utf8'));
    } catch {}
  }
  while (queue.length > 0) {
    const file = queue.pop();
    try {
      scanText(fs.readFileSync(path.join(assetsDir, file), 'utf8'));
    } catch {}
  }
  let anchorMs = fs.statSync(indexFile).mtimeMs;
  const entries = [];
  for (const name of names) {
    const full = path.join(assetsDir, name);
    let st;
    try {
      st = fs.statSync(full);
    } catch {
      continue;
    }
    if (!st.isFile()) continue;
    if (st.mtimeMs > anchorMs) anchorMs = st.mtimeMs;
    entries.push({ name, full, mtimeMs: st.mtimeMs, size: st.size });
  }
  let removed = 0;
  let kept = 0;
  let freedBytes = 0;
  for (const entry of entries) {
    if (referenced.has(entry.name) || anchorMs - entry.mtimeMs <= maxAgeMs) {
      kept += 1;
      continue;
    }
    try {
      fs.rmSync(entry.full, { force: true });
      removed += 1;
      freedBytes += entry.size;
    } catch {
      kept += 1;
    }
  }
  return { removed, kept, freedBytes };
}

export const INVITED_EVERY_MS = 90_000;
const INVITED_WAKE_MS = 15_000;

export const invitedPassDue = ({ state, invited, running }) => state === 'up' && invited > 0 && !running;

function invitedLoop(paths, { script = path.join(paths.checkout, 'tooling', 'beta', 'beta-invited.mjs') } = {}) {
  return passLoop(paths, { script, args: ['pass', '--root', paths.root, '--checkout', paths.checkout], every: INVITED_EVERY_MS });
}

const REPORTS_EVERY_MS = 5 * 60_000;

function reportsLoop(paths, { script = path.join(paths.checkout, 'tooling', 'beta', 'beta-reports.mjs') } = {}) {
  return passLoop(paths, { script, args: ['pass', '--root', paths.root], every: REPORTS_EVERY_MS });
}

/** The page of the trader's day, from what main's walks left on GitHub (beta-day.mjs). */
function dayLoop(paths, { script = path.join(paths.checkout, 'tooling', 'beta', 'beta-day.mjs') } = {}) {
  return passLoop(paths, { script, args: ['pass', '--root', paths.root], every: 2 * 60_000 });
}

function passLoop(paths, { script, args, every, wakeDelay = INVITED_WAKE_MS }) {
  let running = false;
  let nextAt = 0;
  let wakeTimer = null;
  const tick = () => {
    if (Date.now() < nextAt) return;
    if (!invitedPassDue({ state: readJson(paths.status, {})?.state, invited: readInvited(paths.invited).size, running })) return;
    running = true;
    const out = fs.openSync(paths.log, 'a');
    const child = spawn('node', [script, ...args], { cwd: paths.checkout, env: stackEnv(paths), stdio: ['ignore', out, out] });
    const timer = setTimeout(() => child.kill('SIGTERM'), 120_000);
    let ended = false;
    const end = (code) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      fs.closeSync(out);
      if (code !== 0) nextAt = Date.now() + 60_000;
      running = false;
    };
    child.on('close', (code) => end(code ?? 1));
    child.on('error', () => end(127));
  };
  const timer = setInterval(tick, every);
  const wake = () => {
    if (wakeTimer) return;
    wakeTimer = setTimeout(() => {
      wakeTimer = null;
      tick();
    }, wakeDelay);
  };
  const stop = () => {
    clearInterval(timer);
    if (wakeTimer) {
      clearTimeout(wakeTimer);
      wakeTimer = null;
    }
  };
  return { stop, wake };
}

export const DOWN_RETRY_MS = 60_000;

export const nextRoundIn = (status, everyMin, now = Date.now()) => {
  if (status?.state === 'down') return DOWN_RETRY_MS;
  const rest = status?.rests ? Date.parse(status.rests.until) - now : Infinity;
  return Math.max(0, Math.min(everyMin * 60_000, rest));
};

const DOWN_PASS_EVERY_MS = 60_000;

export function downTick(paths, { deps = ghDeps(), now = Date.now() } = {}) {
  return downPass({ status: readJson(paths.status, null), file: downIssuePath(paths.root), deps, now });
}

export { DOWN_ISSUE_AFTER_MS } from './beta-down.mjs';

function downLoop(paths) {
  const tick = () => {
    try {
      for (const line of downTick(paths)) log(paths, line);
    } catch (err) {
      log(paths, `down issue: ${err.message}`);
    }
  };
  tick();
  const timer = setInterval(tick, DOWN_PASS_EVERY_MS);
  return () => clearInterval(timer);
}

async function backupIfDue(paths, now = Date.now()) {
  const record = readJson(backupPaths(paths.root).record, null);
  if (!backupDue({ record, now, at: process.env.BETA_BACKUP_AT ?? BETA_BACKUP_AT })) return;
  const code = await run(paths, 'node', [path.join(paths.checkout, 'tooling', 'beta', 'beta-backup.mjs'), 'run', '--root', paths.root], {
    cwd: paths.checkout,
    env: process.env,
  });
  if (code !== 0) log(paths, `backup: exited ${code}; see the line above and backup.json`);
}

export const ASK_POLL_MS = 15_000;
export const PROVEN_POLL_MS = 90_000;

function ghConditional(p, tag) {
  return new Promise((resolve) => {
    const args = ['api', '-i', ...(tag ? ['-H', `If-None-Match: ${tag}`] : []), p];
    execFile('gh', args, { encoding: 'utf8', timeout: 30_000, maxBuffer: 1 << 24 }, (_err, stdout) => {
      const [, head = '', body = ''] = /^([\s\S]*?)\r?\n\r?\n([\s\S]*)$/.exec(stdout ?? '') ?? [];
      resolve({
        status: Number(/^HTTP\/\S+ (\d{3})/.exec(head || (stdout ?? ''))?.[1] ?? 0),
        tag: /^etag: (.+?)\r?$/im.exec(head)?.[1] ?? null,
        body,
      });
    });
  });
}

// External: GitHub answers an unchanged list with 304 when it is asked with If-None-Match, and a 304 spends none of the hourly API budget.
/** `at()`: the version the beta serves and which it may take now (`mayTake`); going to the one it serves is no news. */
export function provenLook(ask = ghConditional, at = () => ({ served: null, fits: () => true })) {
  let kept = new Map();
  let marked = null;
  let refused = false;
  const look = async () => {
    const now = new Map();
    // An answer that didn't come leaves the last one standing: at worst a version that passed is seen at the next look.
    const read = async (p) => {
      const had = kept.get(p) ?? null;
      if (had) now.set(p, had);
      if (refused) return had?.answer ?? null;
      const r = await ask(p, had?.tag ?? null);
      refused ||= r.status === 403 || r.status === 429;
      try {
        if (r.status === 200) now.set(p, { tag: r.tag, answer: JSON.parse(r.body) });
      } catch {}
      return now.get(p)?.answer ?? null;
    };
    const runs = await judgesOf('per_page=30', read);
    const { served, fits } = at();
    const { sha } = await provenHead(runs, null, { fits, jobsOf: jobsBy(read) });
    kept = now;
    return { sha, news: sha !== null && sha !== served };
  };
  return {
    /** A round begins, so GitHub may be asked again after it refused. */
    begin: () => {
      refused = false;
    },
    /** Whether a version is there that no round was started for yet. */
    finished: async () => {
      const { sha, news } = await look();
      if (!news || sha === marked) return false;
      marked = sha;
      return true;
    },
  };
}

const askWaiting = (paths) => fs.existsSync(paths.moveNow) || fs.existsSync(paths.backTo);

/** A service that died is noticed within this time, not at the next round: at 18:19 on 25 December nobody could trade for 2 minutes 40. */
export const DIED_POLL_MS = 2_000;

const stillRuns = (rec) => {
  const now = readKernelStart(rec.pid);
  return now !== null && (typeof rec.kernelStart !== 'string' || now === rec.kernelStart);
};

/**
 * The processes of the stack that ran at an earlier look and are gone, each told once. `seen` is what the looks remember: a name and its
 * pid. The records also name processes of versions long gone, so only one that was seen running counts.
 */
export function goneProcesses(records, seen, runs = stillRuns) {
  const gone = [];
  for (const [name, rec] of Object.entries(records ?? {})) {
    if (!Number.isInteger(rec?.pid)) continue;
    if (runs(rec)) seen.set(name, rec.pid);
    else if (seen.delete(name)) gone.push(name);
  }
  return gone;
}

/** Why a process ended, by what its log says since byte `from`: only Node's own sentence, never a line of the service. */
export function lastWords(file, from = 0, read = fs.readFileSync) {
  try {
    const all = Buffer.from(read(file));
    // A log that was put away and begun again is shorter than it was.
    const since = all.subarray(from <= all.length ? from : 0).subarray(-65_536);
    return /FATAL ERROR: [^\n]{0,160}/.exec(since.toString('utf8'))?.[0] ?? null;
  } catch {
    return null;
  }
}

const sizeOf = (file) => fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0;

/**
 * Looks for processes that ended by themselves and starts them again, each alone. True: that wasn't enough, and a whole round has to do it.
 * `forget`: what ended just now was stopped on purpose, and stays stopped.
 */
export function bringBack(
  paths,
  {
    records = () => readJson(path.join(paths.state, 'run', 'processes.json'), {}),
    runs = stillRuns,
    revive = (names) =>
      run(paths, 'node', [path.join(paths.checkout, 'tooling', 'scripts', 'local-test-stack.mjs'), 'revive', ...names], {
        cwd: paths.checkout,
        env: stackEnv(paths, process.env, fs.existsSync(paths.anvil), BETA_PAID_SIGNATURES_PER_MONTH),
      }),
    clock = Date.now,
  } = {},
) {
  const seen = new Map();
  // Its log also holds how earlier ones of its name ended, so each is read from where it stood when this one was first seen.
  const logs = new Map();
  const logOf = (name) => path.join(paths.state, 'logs', `${name}.log`);
  const goneNow = (now) => {
    const gone = goneProcesses(now, seen, runs);
    for (const [name, pid] of seen) if (logs.get(name)?.pid !== pid) logs.set(name, { pid, from: sizeOf(logOf(name)) });
    return gone;
  };
  const look = async () => {
    const now = records();
    const gone = goneNow(now);
    if (gone.length === 0) return false;
    const began = clock();
    log(paths, `died: ${gone.map((name) => [name, lastWords(logOf(name), logs.get(name)?.from)].filter(Boolean).join(', ')).join('; ')}`);
    // Units of one host share its process: they end together and start together, with a round.
    const alone = gone.every((name) => !now[name].hosted);
    if (alone && (await revive(gone)) === 0) {
      log(paths, `died: ${gone.join(', ')} answers again after ${((clock() - began) / 1000).toFixed(1)} s`);
      return goneNow(records()).length > 0;
    }
    log(paths, 'died: a whole round starts what is missing');
    return true;
  };
  return { look, forget: () => seen.clear() };
}

/** What a round does to the services itself. */
const STARTS_OR_STOPS = new Set(['start', 'switch', 'stop']);

/**
 * The watch goes on while a round installs, builds and waits for prices: a service that died then kept a round waiting for it for up to
 * READY_WAIT_MS. It keeps its hands off while the round itself starts or stops services: `run` is the round's `run`, and tells it.
 */
export function watchBeside(paths, { back = bringBack(paths), runWith = run } = {}) {
  let touching = 0;
  let looking = null;
  let whole = false;
  return {
    look: async () => {
      if (touching > 0 || looking) return;
      looking = back
        .look()
        .then((more) => {
          whole ||= more;
        })
        .catch((err) => log(paths, `died: ${err.message}`))
        .finally(() => {
          looking = null;
        });
      await looking;
    },
    run: async (p, cmd, args, opts) => {
      if (!STARTS_OR_STOPS.has(args[1])) return runWith(p, cmd, args, opts);
      touching += 1;
      try {
        await looking;
        return await runWith(p, cmd, args, opts);
      } finally {
        if (args[1] === 'stop') back.forget();
        touching -= 1;
      }
    },
    /** Whether something is missing that only a whole round starts. Asked once, told once. */
    wantsRound: () => {
      const wants = whole;
      whole = false;
      return wants;
    },
  };
}

export async function waitForRound(
  paths,
  {
    ms,
    died = null,
    finished = async () => false,
    clock = Date.now,
    sleep = (t) => new Promise((r) => setTimeout(r, t)),
    pollMs = ASK_POLL_MS,
    provenEveryMs = PROVEN_POLL_MS,
  },
) {
  const until = clock() + ms;
  let nextProven = clock() + provenEveryMs;
  while (clock() < until && !askWaiting(paths)) {
    if (died?.()) return;
    if (clock() >= nextProven) {
      if (await finished()) return;
      nextProven = clock() + provenEveryMs;
    }
    const left = until - clock();
    if (left <= 0) return;
    await sleep(Math.min(died ? DIED_POLL_MS : pollMs, left));
  }
}

async function serve(paths) {
  const everyMin = Number(process.env.BETA_EVERY_MIN ?? 30);
  if (!Number.isFinite(everyMin) || everyMin < 5 || everyMin > 55) throw new Error('BETA_EVERY_MIN must be 5 to 55');
  const mine = selfHash();
  const invited = invitedLoop(paths);
  serveMailbox(paths, MAILBOX_PORT, { onViewer: invited.wake });
  reportsLoop(paths);
  dayLoop(paths);
  downLoop(paths);
  // A version that has to wait doesn't wake the beta: the round after the services' rest takes it, or a newer one.
  const proven = provenLook(ghConditional, () => {
    const served = git(paths.checkout, 'rev-parse', 'HEAD').stdout.trim();
    return { served, fits: mayTake(paths, served) };
  });
  // Nor does any version while the beta is held.
  const finished = async () => !readHold(paths) && proven.finished();
  // A held beta too: it keeps its version, and its services.
  const watch = watchBeside(paths);
  setInterval(watch.look, DIED_POLL_MS);
  for (;;) {
    proven.begin();
    try {
      await round(paths, { run: watch.run });
    } catch (err) {
      finishRound(paths, { state: 'down', reason: `round threw: ${err.message}` });
    }
    invited.wake();
    try {
      for (const line of refusedPass({ status: readJson(paths.status, {}), file: refusedIssuePath(paths.root), deps: ghDeps() }))
        log(paths, line);
    } catch (err) {
      log(paths, `refused issue: ${err.message}`);
    }
    try {
      await backupIfDue(paths);
    } catch (err) {
      log(paths, `backup: ${err.message}`);
    }
    try {
      await recordLimits(paths);
    } catch (err) {
      log(paths, `limits: ${err.message}`);
    }
    try {
      for (const name of rotateLogs(path.join(paths.state, 'logs'))) log(paths, `logs: ${name} rotated to ${name}.1`);
    } catch (err) {
      log(paths, `logs: ${err.message}`);
    }
    try {
      for (const app of ['customer', 'invitation']) {
        const { removed, kept, freedBytes } = pruneStaleAssets(path.join(paths.checkout, 'apps', app, 'dist'));
        if (removed > 0)
          log(
            paths,
            `assets: pruned ${removed} stale file(s) from apps/${app}/dist/assets (${(freedBytes / 1_048_576).toFixed(1)} MB freed, ${kept} kept)`,
          );
      }
    } catch (err) {
      log(paths, `assets: ${err.message}`);
    }
    try {
      const rewindDir = path.join(paths.root, 'rewind');
      if (fs.existsSync(rewindDir)) {
        const { prunedBuilds, prunedRewind } = archiveServedBuild(paths, null);
        const h = prunedRewind?.deletedHours.length ?? 0;
        const a = prunedRewind?.deletedArtifacts.length ?? 0;
        const t = prunedRewind?.deletedTests.length ?? 0;
        if (h + a + t + prunedBuilds.length > 0)
          log(paths, `rewind: pruned ${h} hour(s), ${prunedBuilds.length} build(s), ${a} artifact(s), ${t} test(s)`);
      }
    } catch (err) {
      log(paths, `rewind prune: ${err.message}`);
    }
    try {
      syncPriority(paths);
    } catch (err) {
      log(paths, `priority: ${err.message}`);
    }
    try {
      syncData(paths);
    } catch (err) {
      log(paths, `data: ${err.message}`);
    }
    try {
      syncRooms(paths);
    } catch (err) {
      log(paths, `rooms: ${err.message}`);
    }
    if (SELF.startsWith(paths.checkout + path.sep) && selfHash() !== mine) {
      if (selfRestart() === 'restart') {
        log(paths, 'serve: beta-host.mjs changed on main; systemd starts the new copy now');
        await new Promise((r) => setTimeout(r, 30_000));
      } else log(paths, 'serve: beta-host.mjs changed on main; exiting so the new copy starts');
      process.exit(0);
    }
    await waitForRound(paths, {
      ms: nextRoundIn(readJson(paths.status, null), everyMin),
      finished,
      died: watch.wantsRound,
    });
  }
}

const BETA_SERVICE = 'intafaced-beta.service';

export function selfRestart({
  pid = process.pid,
  systemctl = (...args) => spawnSync('systemctl', ['--user', ...args], { encoding: 'utf8', timeout: 10_000 }),
} = {}) {
  const show = systemctl('show', BETA_SERVICE, '-p', 'MainPID');
  if (show.status !== 0 || Number(/MainPID=(\d+)/.exec(show.stdout ?? '')?.[1]) !== pid) return 'exit';
  return systemctl('restart', '--no-block', BETA_SERVICE).status === 0 ? 'restart' : 'exit';
}

// Several chats' test stacks run at 1000 to 5000 on the same box. At 1000 beside them the beta took 264 s to restart for a move, at 6000 113 s (project-state#5338).
const BETA_PRIORITY = Object.freeze({ CPUWeight: '6000', IOWeight: '6000' });
const PRIORITY_LINES = Object.entries(BETA_PRIORITY)
  .map(([k, v]) => `${k}=${v}\n`)
  .join('');
const BETA_MEMORY_LOW = '2G';
const BETA_OOM_SCORE_ADJUST = '-500';

function tunnelDropInText() {
  return `# Written by intafaced tooling/beta/beta-host.mjs (#11062): the beta's public door runs ahead of the chats' own work.
[Service]
${PRIORITY_LINES}`;
}

function unitText(paths) {
  return `[Unit]
Description=INTAFACED beta link: the Customer app on main, TEST funds only (intafaced tooling/beta/beta-host.mjs, #9346)
After=network-online.target

[Service]
Type=simple
WorkingDirectory=${paths.checkout}
ExecStart=/bin/bash -lc 'exec node tooling/beta/beta-host.mjs serve'
Restart=always
RestartSec=60
KillMode=process
${PRIORITY_LINES}MemoryLow=${BETA_MEMORY_LOW}
OOMScoreAdjust=${BETA_OOM_SCORE_ADJUST}

[Install]
WantedBy=default.target
`;
}

const FRONT_SERVICE = 'intafaced-beta-front.service';
export const FRONT_FILES = Object.freeze([
  'beta-door.mjs',
  'beta-felt.mjs',
  'beta-film.mjs',
  'beta-front.mjs',
  'beta-rewind-probe.mjs',
  'beta-rewind-scrub.mjs',
  'beta-rewind-store.mjs',
  'beta-rewind-worker.mjs',
  'beta-rooms-list.mjs',
  'beta-tell-film.mjs',
  'beta-tell-page.js',
  'beta-tell.mjs',
]);

const FRONT_DEP_FILES = Object.freeze([
  'apps/customer/deployment/render-security-headers.mjs',
  'apps/customer/security-headers-voice.conf',
]);

export function frontFingerprint(checkout) {
  const betaDir = path.join(checkout, 'tooling', 'beta');
  if (!fs.existsSync(path.join(betaDir, 'beta-front.mjs'))) return null;
  const hash = crypto.createHash('sha256');
  for (const name of [...FRONT_FILES].sort()) {
    let bytes;
    try {
      bytes = fs.readFileSync(path.join(betaDir, name));
    } catch {
      continue;
    }
    hash.update(name).update('\0').update(bytes).update('\0');
  }
  for (const rel of FRONT_DEP_FILES) {
    let bytes;
    try {
      bytes = fs.readFileSync(path.join(checkout, rel));
    } catch {
      continue;
    }
    hash.update(rel).update('\0').update(bytes).update('\0');
  }
  return hash.digest('hex');
}

function copyTreeHardlinkOrCopy(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true, mode: 0o700 });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const src = path.join(srcDir, entry.name);
    const dst = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyTreeHardlinkOrCopy(src, dst);
    } else if (entry.isFile()) {
      try {
        fs.linkSync(src, dst);
      } catch {
        fs.copyFileSync(src, dst);
      }
    }
  }
}

/**
 * Archives the served `apps/customer/dist` build under `<root>/rewind/builds/<sha>` for offline replay
 * and prunes build archives & rewind tapes older than 7 days (`RETENTION_MS`).
 */
export function archiveServedBuild(paths, sha, { now = Date.now(), retentionMs = RETENTION_MS } = {}) {
  const cleanSha = typeof sha === 'string' && /^[0-9a-f]{7,40}$/i.test(sha.trim()) ? sha.trim() : null;
  const srcDist = path.join(paths.checkout, 'apps', 'customer', 'dist');
  const rewindDir = path.join(paths.root, 'rewind');
  const buildsDir = path.join(rewindDir, 'builds');
  let archived = false;
  let dir = null;

  if (cleanSha && fs.existsSync(srcDist)) {
    fs.mkdirSync(rewindDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(buildsDir, { recursive: true, mode: 0o700 });
    const targetDir = path.join(buildsDir, cleanSha);
    const metaPath = path.join(targetDir, 'meta.json');
    const meta = JSON.stringify({ sha: cleanSha, archivedAt: new Date(now).toISOString() }, null, 2) + '\n';
    if (fs.existsSync(targetDir)) {
      fs.writeFileSync(metaPath, meta, { mode: 0o600 });
      try {
        const at = new Date(now);
        fs.utimesSync(targetDir, at, at);
      } catch {}
    } else {
      const staging = path.join(buildsDir, `.${cleanSha}.${process.pid}.${Date.now()}.tmp`);
      fs.rmSync(staging, { recursive: true, force: true });
      try {
        copyTreeHardlinkOrCopy(srcDist, staging);
        fs.writeFileSync(path.join(staging, 'meta.json'), meta, { mode: 0o600 });
        fs.chmodSync(staging, 0o700);
        fs.renameSync(staging, targetDir);
      } catch (err) {
        fs.rmSync(staging, { recursive: true, force: true });
        throw err;
      }
    }
    archived = true;
    dir = targetDir;
  }

  const prunedBuilds = [];
  for (const { name, full, servedMs } of keptBuilds(rewindDir)) {
    if (name === cleanSha || servedMs + retentionMs > now) continue;
    fs.rmSync(full, { recursive: true, force: true });
    prunedBuilds.push(name);
  }

  const prunedRewind = fs.existsSync(rewindDir) ? pruneExpired(rewindDir, { now, retentionMs }) : null;
  prunedBuilds.push(...(prunedRewind?.deletedBuilds ?? []));
  return { archived, dir, prunedBuilds, prunedRewind };
}

export function frontUnitText(paths, env = process.env) {
  const recorder = Object.entries(REWIND_SETTINGS).map(([name, value]) => `${name}=${value}`);
  return `[Unit]
Description=INTAFACED beta public front: 127.0.0.1:6211 -> app :6210, 127.0.0.1:6291 -> TEST mailbox :6290, 127.0.0.1:6221 -> join :6220, for https://beta.intafaced.com and https://join.intafaced.com (cloudflared)
After=intafaced-beta.service

[Service]
Type=simple
WorkingDirectory=${paths.checkout}
ExecStart=/bin/bash -lc 'exec node tooling/beta/beta-front.mjs'
${hostRecords(env) ? `Environment=${recorder.join(' ')}\n` : ''}Restart=always
RestartSec=5
${PRIORITY_LINES}
[Install]
WantedBy=default.target
`;
}

const ROOMS_SERVICE = 'intafaced-beta-rooms.service';

/** What stands beside the app, kept far below it: the first to go when memory is short, and never more than this of the box. */
function roomsUnitText(paths) {
  return `[Unit]
Description=INTAFACED beta: the pages beside the app (intafaced tooling/beta/beta-rooms.mjs)
StartLimitIntervalSec=0

[Service]
Type=simple
WorkingDirectory=${paths.checkout}
ExecStart=/bin/bash -lc 'exec node tooling/beta/beta-rooms.mjs'
Restart=always
RestartSec=2
RestartSteps=4
RestartMaxDelaySec=30
TimeoutStopSec=30
CPUWeight=1000
CPUQuota=150%
IOWeight=500
MemoryMax=2G
OOMScoreAdjust=300

[Install]
WantedBy=default.target
`;
}

/**
 * Starts the pages beside the app (beta-rooms.mjs) once their unit is new. After that they look after themselves, so this reads one file a
 * round. The beta's round is over by then and nothing here is waited for: systemd is only told.
 */
export function syncRooms(
  paths,
  systemctl = (...args) => spawnSync('systemctl', ['--user', ...args], { encoding: 'utf8', timeout: 10_000 }),
) {
  const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
  if (read(paths.unit) === null || !fs.existsSync(path.join(paths.checkout, 'tooling', 'beta', 'beta-rooms.mjs'))) return 'none';
  const wanted = roomsUnitText(paths);
  if (read(paths.roomsUnit) === wanted) return 'keep';
  const steps = [['daemon-reload'], ['enable', ROOMS_SERVICE], ['restart', '--no-block', ROOMS_SERVICE]];
  const before = read(paths.roomsUnit);
  fs.writeFileSync(paths.roomsUnit, wanted);
  const failed = steps.find((step) => systemctl(...step).status !== 0);
  if (failed) {
    // The next round tries again.
    if (before === null) fs.rmSync(paths.roomsUnit, { force: true });
    else fs.writeFileSync(paths.roomsUnit, before);
  }
  log(paths, failed ? `rooms: systemctl ${failed.join(' ')} failed; the next round tries again` : 'rooms: told to start');
  return failed ? 'failed' : 'started';
}

const DATA_SERVICE = 'intafaced-beta-data.service';

/**
 * Does nothing until the user's session ends, with the machine or without it, and then stops the ledger and Postgres in order. The beta's own
 * service leaves both running when it restarts, so an update costs no outage, and that is why the stop can't be in it. `Before` turns round when
 * things stop: the beta's service is gone first and can't start again what is stopped here. Nobody can stop it by hand, and it is never restarted,
 * because that would be a stop.
 */
function dataUnitText(paths, { node = process.execPath, env = process.env } = {}) {
  const pgBin = env.LOCAL_STACK_PG_BIN ? ` LOCAL_STACK_PG_BIN=${env.LOCAL_STACK_PG_BIN}` : '';
  return `[Unit]
Description=INTAFACED beta: its ledger and database stop in order when the session ends (intafaced tooling/beta/beta-host.mjs, #21044)
Before=${BETA_SERVICE}
RefuseManualStop=yes

[Service]
Type=oneshot
RemainAfterExit=yes
Environment=LOCAL_STACK_SLOT=${BETA_SLOT} LOCAL_STACK_STATE=${paths.state} LOCAL_STACK_PG_DURABLE=1${pgBin}
ExecStart=/bin/true
ExecStop=${node} ${path.join(paths.checkout, 'tooling', 'scripts', 'local-test-stack.mjs')} park
TimeoutStopSec=30
${PRIORITY_LINES}
[Install]
WantedBy=default.target
`;
}

/** A changed text is only read again: systemd takes the new stop from it, and the databases go on. */
export function syncData(
  paths,
  systemctl = (...args) => spawnSync('systemctl', ['--user', ...args], { encoding: 'utf8', timeout: 10_000 }),
) {
  const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
  if (read(paths.unit) === null) return 'none';
  const before = read(paths.dataUnit);
  const wanted = dataUnitText(paths);
  if (before === wanted) return 'keep';
  fs.writeFileSync(paths.dataUnit, wanted);
  const failed = [['daemon-reload'], ['enable', DATA_SERVICE], ['start', DATA_SERVICE]].find((step) => systemctl(...step).status !== 0);
  if (failed) {
    // The next round tries again.
    if (before === null) fs.rmSync(paths.dataUnit, { force: true });
    else fs.writeFileSync(paths.dataUnit, before);
  }
  log(
    paths,
    failed ? `data: systemctl ${failed.join(' ')} failed; the next round tries again` : 'data: stops in order when the session ends',
  );
  return failed ? 'failed' : 'set';
}

function frontAction({ unitOnDisk, unitWanted, startedOn, fileHash: now }) {
  if (unitOnDisk == null || now == null) return 'none';
  if (unitOnDisk !== unitWanted) return 'install';
  return startedOn === now ? 'keep' : 'restart';
}

export function syncFront(paths, systemctl = (...args) => spawnSync('systemctl', ['--user', ...args], { encoding: 'utf8' })) {
  let unitOnDisk = null;
  try {
    unitOnDisk = fs.readFileSync(paths.frontUnit, 'utf8');
  } catch {}
  const unitWanted = frontUnitText(paths);
  const hash = frontFingerprint(paths.checkout);
  const action = frontAction({ unitOnDisk, unitWanted, startedOn: readJson(paths.front, {})?.sha256 ?? null, fileHash: hash });
  if (action === 'none' || action === 'keep') return action;
  if (action === 'install') {
    fs.writeFileSync(paths.frontUnit, unitWanted);
    systemctl('daemon-reload');
  }
  const r = systemctl('restart', FRONT_SERVICE);
  if (r.status === 0) fs.writeFileSync(paths.front, `${JSON.stringify({ sha256: hash, at: new Date().toISOString() })}\n`);
  log(paths, `front: ${action}${r.status === 0 ? '' : ` failed (systemctl exited ${r.status})`}`);
  return action;
}

function syncPriority(paths, systemctl = (...args) => spawnSync('systemctl', ['--user', ...args], { encoding: 'utf8' })) {
  const read = (file) => {
    try {
      return fs.readFileSync(file, 'utf8');
    } catch {
      return null;
    }
  };
  const wanted = [];
  if (read(paths.unit) != null) wanted.push([paths.unit, unitText(paths)]);
  if (read(paths.tunnelUnit) != null) wanted.push([paths.tunnelDropIn, tunnelDropInText()]);
  const written = [];
  for (const [file, text] of wanted) {
    if (read(file) === text) continue;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    written.push(file);
  }
  if (written.length) {
    const r = systemctl('daemon-reload');
    log(paths, `priority: wrote ${written.join(', ')}${r.status === 0 ? '' : `; daemon-reload exited ${r.status}`}`);
  }
  return written;
}

function mainCommit(paths, want) {
  if (want.startsWith('-')) throw new Error(`${want} is not a commit: name a commit, not an option`);
  const r = git(paths.checkout, 'rev-parse', '--verify', '--quiet', `${want}^{commit}`);
  const sha = r.stdout.trim();
  if (r.status !== 0 || !sha) throw new Error(`${want} is not a commit in the beta checkout (${paths.checkout})`);
  if (git(paths.checkout, 'merge-base', '--is-ancestor', sha, 'origin/main').status !== 0)
    throw new Error(`${sha.slice(0, 9)} is not on main: the beta serves only a commit main has had`);
  return sha;
}

async function main(argv) {
  const [cmd, ...rest] = argv;
  const paths = betaPaths();
  if (cmd === 'serve') return serve(paths);
  if (cmd === 'round') {
    const s = await round(paths);
    process.exit(s.state === 'up' || s.state === 'blocked' ? 0 : 1);
  }
  if (cmd === 'check') {
    const i = rest.indexOf('--state');
    const state = i >= 0 ? path.resolve(rest[i + 1]) : paths.state;
    const marker = readJson(path.join(state, 'LOCAL-TEST-STACK.json'), {});
    const link = state === paths.state || !marker.ports?.customer ? BETA_LINK : `http://127.0.0.1:${marker.ports.customer}/`;
    const allow = state === paths.state ? BETA_ROUND_HOSTS : NO_HOSTS;
    const c = await checkStack(state, link, allow);
    for (const l of c.lines) console.log(l);
    process.exit(c.ok ? 0 : 1);
  }
  if (cmd === 'status') {
    const s = readJson(paths.status);
    const limits = await readLimits(limitPaths(paths), {
      spotFree: liveDeps().spotFree,
      walletProvider: BETA_WALLET_PROVIDER,
      paidCeiling: BETA_PAID_SIGNATURES_PER_MONTH,
    });
    console.log(`${limitsLine(limits)}\n${limitsReport(limits)}`);
    const waits = waitLine(paths);
    if (waits) console.log(waits);
    console.log(s ? `${statusLine(s)}\n${JSON.stringify(s, null, 2)}` : `no round yet (${paths.status})`);
    return;
  }
  if (cmd === 'testers') {
    const r = spawnSync(process.execPath, [path.join(HERE, 'beta-testers.mjs'), '--root', paths.root, ...rest], {
      env: stackEnv(paths),
      stdio: 'inherit',
    });
    process.exit(r.status ?? 1);
  }
  if (cmd === 'hold') {
    const now = readHold(paths);
    if (!rest[0])
      return console.log(
        now ? `held on ${now.sha ?? 'what it serves (the note is unreadable)'} since ${now.at} (${paths.hold})` : 'not held',
      );
    if (rest[0] === '--end') {
      askHold(paths, { sha: null });
      return console.log(
        now ? 'asked: the hold ends, and the supervisor takes the newest version that passed within 15 seconds' : 'not held',
      );
    }
    git(paths.checkout, 'fetch', '--quiet', 'origin', 'main');
    const sha = mainCommit(paths, rest[0]);
    // The supervisor runs from the version it serves, so one from before `hold` would move on by itself.
    if (!/function readHold\(/.test(git(paths.checkout, 'show', `${sha}:tooling/beta/beta-host.mjs`).stdout ?? ''))
      throw new Error(`${sha.slice(0, 9)} is from before \`hold\`: it can't be held`);
    const gate = await passedNow(sha);
    if (!gate.ok) throw new Error(`${sha.slice(0, 9)} can't be held: ${gate.why}`);
    askHold(paths, { sha });
    return console.log(
      `asked: the supervisor takes ${sha.slice(0, 9)} within 15 seconds and nothing newer until \`beta-host.mjs hold --end\` (${paths.hold}); status: beta-host.mjs status`,
    );
  }
  if ((cmd === 'move' || cmd === 'back') && readHold(paths))
    throw new Error(`the beta is held (${paths.hold}): \`hold <sha>\` moves it to another version, \`hold --end\` lets it go on`);
  if (cmd === 'move') {
    if (rest[0]) git(paths.checkout, 'fetch', '--quiet', 'origin', 'main');
    const sha = rest[0] ? mainCommit(paths, rest[0]) : null;
    askMove(paths, { sha });
    log(paths, `move: asked for ${sha ? sha.slice(0, 9) : 'the newest version'}`);
    const first = sha ? `, and takes the first version with ${sha.slice(0, 9)} as soon as it passed, whatever restarts` : '';
    console.log(`asked: the supervisor looks at main within 15 seconds${first}, and ends a hold; status: beta-host.mjs status`);
    return;
  }
  if (cmd === 'fronts') {
    if (!rest[0]) throw new Error('fronts <folder>: where the two pages go');
    return buildFronts(path.resolve(rest[0]));
  }
  if (cmd === 'back') {
    const s = readJson(paths.status, {}) ?? {};
    const current = s.sha ?? git(paths.checkout, 'rev-parse', 'HEAD').stdout.trim();
    if (!current) throw new Error(`no commit served yet (${paths.status})`);
    const want = rest[0] ?? `${current}^`;
    const sha = mainCommit(paths, want);
    if (sha === current) throw new Error(`the beta already serves ${sha.slice(0, 9)}`);
    askBack(paths, { sha, bad: current });
    console.log(
      `asked: the supervisor moves the beta back to ${sha.slice(0, 9)} within 15 seconds and holds it until main moves past its current commit (${paths.backTo}); status: beta-host.mjs status`,
    );
    return;
  }
  if (cmd === 'backup') {
    const r = spawnSync(process.execPath, [path.join(HERE, 'beta-backup.mjs'), 'run', '--root', paths.root], { stdio: 'inherit' });
    process.exit(r.status ?? 1);
  }
  if (cmd === 'stop') process.exit(await stopStack(paths));
  if (cmd === 'owner-walk') {
    if (rest[0] === '--clear') {
      fs.rmSync(paths.ownerWalk, { force: true });
      console.log('owner-walk: cleared; walkers get the TEST provider again from the next round');
      return;
    }
    const email = walkerEmail(rest[0]);
    if (!email) throw new Error(`owner-walk needs a walker's TEST email: ${AGENTS_INVITE_PREFIX}…@local-test.invalid`);
    fs.mkdirSync(paths.root, { recursive: true, mode: 0o700 });
    fs.writeFileSync(paths.ownerWalk, `${email}\n`);
    console.log(`owner-walk: ${email} gets its wallet at the owner's provider from the next round, which restarts the stack`);
    return;
  }
  if (cmd === 'venue') {
    const [venue] = rest;
    if (!venue) return console.log(`venue: ${betaUserVenue(paths)}`);
    if (!BETA_USER_VENUES.includes(venue)) throw new Error(`venue is ${BETA_USER_VENUES.join(' or ')}, not ${venue}`);
    fs.mkdirSync(paths.root, { recursive: true, mode: 0o700 });
    fs.writeFileSync(paths.userVenue, `${venue}\n`);
    console.log(
      `venue: the beta trades on ${venue} from the next round, which restarts the stack; the accounts on the other one stay as they are`,
    );
    return;
  }
  if (cmd === 'leaders-part') {
    const [want] = rest;
    if (!want) return console.log(`leaders-part: ${leadersPartOn(paths) ? 'on' : 'off'}`);
    if (want !== 'on' && want !== 'off') throw new Error(`leaders-part is on or off, not ${want}`);
    fs.mkdirSync(paths.root, { recursive: true, mode: 0o700 });
    fs.writeFileSync(paths.leadersPart, `${want}\n`);
    console.log(`leaders-part: ${want} from the next round, which restarts the stack`);
    return;
  }
  if (cmd === 'ten') {
    if (!rest[0]) throw new Error('ten <private file with one address on a line> [--link <the link they get>]');
    const r = spawnSync(
      process.execPath,
      [path.join(HERE, 'beta-testers.mjs'), '--root', paths.root, '--people', path.resolve(rest[0]), ...rest.slice(1)],
      { env: stackEnv(paths), stdio: 'inherit' },
    );
    process.exit(r.status ?? 1);
  }
  if (cmd === 'door') {
    const { doorCommand, doorPaths } = await import('./beta-door.mjs');
    const out = doorCommand(rest, { paths: doorPaths(paths.root) });
    // Their way in is closed at once. Their sign-ins end as they do for any tester, where they had got that far.
    if (out !== null)
      spawnSync(
        process.execPath,
        [path.join(HERE, 'beta-invited.mjs'), 'revoke', viewerToken(out), '--root', paths.root, '--checkout', paths.checkout],
        { env: stackEnv(paths), stdio: 'inherit' },
      );
    return;
  }
  if (cmd === 'revoke') {
    const token = TOKEN_RE.test(rest[0] ?? '') ? rest[0] : viewerToken(rest[0]);
    if (!token) throw new Error("revoke needs the tester's Access email: beta-host.mjs revoke <email>");
    const r = spawnSync(
      process.execPath,
      [path.join(HERE, 'beta-invited.mjs'), 'revoke', token, '--root', paths.root, '--checkout', paths.checkout],
      { env: stackEnv(paths), stdio: 'inherit' },
    );
    process.exit(r.status ?? 1);
  }
  if (cmd === 'install') {
    if (process.platform !== 'linux') throw new Error('install writes a systemd user service: Linux only');
    const noCheckout = ensureCheckout(paths);
    if (noCheckout) throw new Error(noCheckout);
    if (!fs.existsSync(path.join(paths.checkout, 'tooling', 'beta', 'beta-host.mjs')))
      throw new Error(`the beta checkout (${paths.checkout}) has no tooling/beta/beta-host.mjs: install once it is on main`);
    fs.mkdirSync(path.dirname(paths.unit), { recursive: true });
    fs.writeFileSync(paths.unit, unitText(paths));
    if (fs.existsSync(paths.tunnelUnit)) {
      fs.mkdirSync(path.dirname(paths.tunnelDropIn), { recursive: true });
      fs.writeFileSync(paths.tunnelDropIn, tunnelDropInText());
    }
    for (const args of [['daemon-reload'], ['enable', '--now', 'intafaced-beta.service']]) {
      const r = spawnSync('systemctl', ['--user', ...args], { stdio: 'inherit' });
      if (r.status !== 0) process.exit(r.status ?? 1);
    }
    console.log(`installed ${paths.unit}; status: node tooling/beta/beta-host.mjs status`);
    return;
  }
  console.error(
    'usage: beta-host.mjs serve | round | move [<sha>] | back [<sha>] | hold [<sha> | --end] | check [--state <dir>] | status | fronts <folder> | testers [--json] | backup | stop | install | owner-walk <email> | owner-walk --clear | venue [hl-testnet|practice] | leaders-part [on|off] | revoke <email> | door [make <how many> | until <number|all> <day> | back <number> | open | shut] | ten <file>',
  );
  process.exit(2);
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`beta: ${err.message}`);
    process.exit(1);
  });
}
