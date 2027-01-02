import { createHash, createHmac, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { brotliDecompressSync, gunzipSync, gzipSync, inflateSync } from 'node:zlib';
import { classifyHttpPath, findSecretLeaks, scrubEvent, scrubHttpExchange, scrubRoute, scrubString } from './beta-rewind-scrub.mjs';

export const LIVE_BETA_DIR = path.join(os.homedir(), '.intafaced', 'beta');
export const LIVE_REWIND_DIR = path.join(LIVE_BETA_DIR, 'rewind');
export const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_TOTAL_BYTES = 1024 * 1024 * 1024;
export const MAX_COMPRESSED_BYTES = 2 * 1024 * 1024;
export const MAX_DECOMPRESSED_BYTES = 4 * 1024 * 1024;

const MAX_BATCH_BYTES = 256 * 1024;
const HOUR_MS = 60 * 60 * 1000;
const HOUR_DIR_RE = /^(\d{4})-(\d{2})-(\d{2})-(\d{2})$/;
const SESSION_ID_RE = /^[A-Za-z0-9_-]{4,80}$/;
const ACTOR_RE = /^a_[0-9a-f]{16}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const SAFE_COMMIT_RE = /^[0-9a-f]{7,40}$/i;

let tmpCounter = 0;

export function refuseLiveFilesUnderTest(dir) {
  if (!process.env.NODE_TEST_CONTEXT && !process.execArgv.includes('--test')) return;
  const resolved = path.resolve(String(dir ?? ''));
  const liveRewind = path.resolve(LIVE_REWIND_DIR);
  const liveBeta = path.resolve(LIVE_BETA_DIR);
  if (
    resolved === liveRewind ||
    resolved.startsWith(liveRewind + path.sep) ||
    resolved === liveBeta ||
    resolved.startsWith(liveBeta + path.sep)
  ) {
    throw new Error(
      `beta-rewind under node --test would touch live beta files in ${LIVE_REWIND_DIR}: pass a temp dir via fs.mkdtempSync(...)`,
    );
  }
}

// The front and the build archiver both need an explicit opt-in on a test stack.
export function rewindOptedIn(env = process.env) {
  return env.BETA_REWIND === '1' && env.INTAFACED_MONEY_MODE === 'test' && env.APP_ENV === 'beta';
}

/** What the beta's host writes into its front's unit, so that setting up the box again can't switch the recorder off unseen. */
export const REWIND_SETTINGS = Object.freeze({ BETA_REWIND: '1', INTAFACED_MONEY_MODE: 'test', APP_ENV: 'beta' });

/** Whether this machine's beta records. Its own environment overrules the settings: real money, production or BETA_REWIND=0 there refuse. */
export function hostRecords(env = process.env) {
  return rewindOptedIn({ ...REWIND_SETTINGS, ...env });
}

const WALLET_ADDRESS_RE = /0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/g;

/** Anyone can look a wallet address up, so a tape holds a stand-in: the same one for the same address in this folder. The empty address stays. */
export function standInAddresses(salt, text) {
  return text.replace(WALLET_ADDRESS_RE, (address) =>
    /^0x0+$/.test(address)
      ? address
      : `0x${createHmac('sha256', salt).update(`address:${address.toLowerCase()}`).digest('hex').slice(0, 40)}`,
  );
}

/**
 * Fail-closed play-money / beta recording gate.
 */
export function isRewindAllowed(opts) {
  if (!opts || typeof opts !== 'object') return false;
  const env = opts.env ?? process.env;
  if (!env || typeof env !== 'object') return false;
  if (
    String(env.APP_ENV ?? '')
      .trim()
      .toLowerCase() === 'production'
  )
    return false;
  if (
    String(env.INTAFACED_MONEY_MODE ?? '')
      .trim()
      .toLowerCase() === 'real'
  )
    return false;
  const flag = String(env.BETA_REWIND ?? '')
    .trim()
    .toLowerCase();
  if (flag === 'off' || flag === '0' || flag === 'false') return false;
  if (opts.disabled) return false;
  if (opts.isTry) return false;
  if (opts.isTour) return false;
  if (opts.isServiceWalker) return false;
  if (opts.hasViewer !== true) return false;
  if (opts.html !== undefined) {
    if (typeof opts.html !== 'string' || !opts.html.includes('data-money-mode="test"')) return false;
  }
  return true;
}

export function hourKeyOf(ms) {
  const d = new Date(ms);
  const yyyy = String(d.getUTCFullYear()).padStart(4, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}-${hh}`;
}

export function hourStartMs(hourKey) {
  const m = HOUR_DIR_RE.exec(String(hourKey ?? ''));
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const h = Number(m[4]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h < 0 || h > 23) return null;
  const ms = Date.UTC(y, mo - 1, d, h, 0, 0, 0);
  return hourKeyOf(ms) === hourKey ? ms : null;
}

export function loadOrCreateSalt(rewindDir) {
  refuseLiveFilesUnderTest(rewindDir);
  fs.mkdirSync(rewindDir, { recursive: true, mode: 0o700 });
  const saltPath = path.join(rewindDir, 'salt');
  try {
    const existing = fs.readFileSync(saltPath);
    if (existing.length >= 32) return existing;
  } catch {}
  const fresh = randomBytes(32);
  try {
    const fd = fs.openSync(saltPath, 'wx', 0o600);
    try {
      fs.writeSync(fd, fresh);
    } finally {
      fs.closeSync(fd);
    }
    return fresh;
  } catch (err) {
    if (err?.code === 'EEXIST') return fs.readFileSync(saltPath);
    throw err;
  }
}

function toBuffer(input) {
  if (input === null || input === undefined) return null;
  if (Buffer.isBuffer(input)) return input;
  if (input instanceof Uint8Array) return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (typeof input === 'string') return Buffer.from(input, 'utf8');
  return null;
}

/**
 * Bounded decompression for HTTP response/request buffers (br / gzip / deflate / raw).
 * Returns `{ ok: true, buffer }` or `{ ok: false, reason }`, never throwing on bombs or corrupt data.
 */
export function decompressBounded(
  input,
  contentEncoding,
  { maxCompressedBytes = MAX_COMPRESSED_BYTES, maxDecompressedBytes = MAX_DECOMPRESSED_BYTES } = {},
) {
  const buf = toBuffer(input);
  if (!buf) return { ok: true, buffer: null };
  const enc = String(contentEncoding ?? '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (!enc || enc === 'identity') {
    if (buf.byteLength > maxDecompressedBytes) return { ok: false, reason: 'body_too_large' };
    return { ok: true, buffer: buf };
  }
  if (buf.byteLength > maxCompressedBytes) return { ok: false, reason: 'compressed_body_too_large' };
  try {
    let out;
    if (enc === 'br') {
      out = brotliDecompressSync(buf, { maxOutputLength: maxDecompressedBytes });
    } else if (enc === 'gzip' || enc === 'x-gzip') {
      out = gunzipSync(buf, { maxOutputLength: maxDecompressedBytes });
    } else if (enc === 'deflate') {
      out = inflateSync(buf, { maxOutputLength: maxDecompressedBytes });
    } else {
      return { ok: false, reason: 'unsupported_encoding' };
    }
    if (out.byteLength > maxDecompressedBytes) return { ok: false, reason: 'decompressed_body_too_large' };
    return { ok: true, buffer: out };
  } catch (err) {
    if (err?.code === 'ERR_BUFFER_TOO_LARGE') return { ok: false, reason: 'decompressed_body_too_large' };
    return { ok: false, reason: 'decompress_failed' };
  }
}

/** `seen` counts a file once however many builds share it as a hard link. */
function dirStats(dir, seen = new Set()) {
  let bytes = 0;
  let newestMtimeMs = 0;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return { bytes: 0, newestMtimeMs: 0 };
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      const sub = dirStats(full, seen);
      bytes += sub.bytes;
      if (sub.newestMtimeMs > newestMtimeMs) newestMtimeMs = sub.newestMtimeMs;
    } else {
      try {
        const st = fs.statSync(full);
        if (st.nlink === 1 || !seen.has(st.ino)) bytes += st.size;
        if (st.nlink > 1) seen.add(st.ino);
        if (st.mtimeMs > newestMtimeMs) newestMtimeMs = st.mtimeMs;
      } catch {}
    }
  }
  return { bytes, newestMtimeMs };
}

function pruneSubdir(subDir, now, retentionMs) {
  const deleted = [];
  let entries;
  try {
    entries = fs.readdirSync(subDir, { withFileTypes: true });
  } catch {
    return deleted;
  }
  for (const e of entries) {
    const full = path.join(subDir, e.name);
    try {
      const st = fs.statSync(full);
      const newest = e.isDirectory() ? Math.max(st.mtimeMs, dirStats(full).newestMtimeMs) : st.mtimeMs;
      if (newest + retentionMs <= now) {
        fs.rmSync(full, { recursive: true, force: true });
        deleted.push(e.name);
      }
    } catch {}
  }
  return deleted;
}

/** The kept builds with the time each was last served, the oldest first. */
export function keptBuilds(rewindDir) {
  const builds = [];
  let entries = [];
  try {
    entries = fs.readdirSync(path.join(rewindDir, 'builds'), { withFileTypes: true });
  } catch {}
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const full = path.join(rewindDir, 'builds', entry.name);
    let servedMs = NaN;
    try {
      servedMs = Date.parse(JSON.parse(fs.readFileSync(path.join(full, 'meta.json'), 'utf8'))?.archivedAt ?? '');
    } catch {}
    try {
      if (!Number.isFinite(servedMs)) servedMs = fs.statSync(full).mtimeMs;
    } catch {
      continue;
    }
    builds.push({ name: entry.name, full, servedMs });
  }
  return builds.sort((a, b) => a.servedMs - b.servedMs);
}

/** Builds that no recording was made on, the oldest first. The newest may be on people's screens, and so may one from the last hour. */
function spareBuilds(rewindDir, now) {
  const named = new Set();
  for (const hour of fs.readdirSync(rewindDir)) {
    if (hourStartMs(hour) === null) continue;
    try {
      for (const [, sha] of fs.readFileSync(path.join(rewindDir, hour, 'index.ndjson'), 'utf8').matchAll(/"servedCommit":"([0-9a-f]+)"/gi))
        named.add(sha);
    } catch {}
  }
  return keptBuilds(rewindDir)
    .slice(0, -1)
    .filter((build) => build.servedMs + HOUR_MS <= now && !named.has(build.name));
}

/**
 * Deletes hourly folders whose hour end + retentionMs <= now, expired files under artifacts/ and tests/,
 * and, while the total size exceeds maxBytes, first the builds nobody was recorded on, then the oldest hourly folders.
 */
export function pruneExpired(rewindDir, { now = Date.now(), retentionMs = RETENTION_MS, maxBytes = MAX_TOTAL_BYTES } = {}) {
  refuseLiveFilesUnderTest(rewindDir);
  const deletedHours = [];
  let entries = [];
  try {
    entries = fs.readdirSync(rewindDir, { withFileTypes: true });
  } catch {
    return { deletedHours, deletedBuilds: [], deletedArtifacts: [], deletedTests: [], totalBytes: 0 };
  }

  const remainingHours = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const startMs = hourStartMs(e.name);
    if (startMs === null) continue;
    const full = path.join(rewindDir, e.name);
    if (startMs + HOUR_MS + retentionMs <= now) {
      fs.rmSync(full, { recursive: true, force: true });
      deletedHours.push(e.name);
    } else {
      remainingHours.push({ name: e.name, full, startMs });
    }
  }

  const deletedArtifacts = pruneSubdir(path.join(rewindDir, 'artifacts'), now, retentionMs);
  const deletedTests = pruneSubdir(path.join(rewindDir, 'tests'), now, retentionMs);

  let totalBytes = dirStats(rewindDir).bytes;
  remainingHours.sort((a, b) => a.startMs - b.startMs);
  const deletedBuilds = [];
  let spare = totalBytes > maxBytes ? spareBuilds(rewindDir, now) : [];
  while (totalBytes > maxBytes && spare.length + remainingHours.length > 0) {
    const build = spare.shift();
    const { full, name } = build ?? remainingHours.shift();
    fs.rmSync(full, { recursive: true, force: true });
    (build ? deletedBuilds : deletedHours).push(name);
    if (!build) spare = spareBuilds(rewindDir, now);
    totalBytes = dirStats(rewindDir).bytes;
  }

  return { deletedHours, deletedBuilds, deletedArtifacts, deletedTests, totalBytes };
}

function readGzipNdjson(filePath) {
  const raw = fs.readFileSync(filePath);
  if (raw.length === 0) return [];
  const text = gunzipSync(raw).toString('utf8');
  const lines = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      lines.push(JSON.parse(line));
    } catch {}
  }
  return lines;
}

/**
 * Deletes all sessions belonging to `actor` across all hourly folders, plus any orphaned blobs.
 */
export function deleteActorTapes(rewindDir, actor) {
  refuseLiveFilesUnderTest(rewindDir);
  if (typeof actor !== 'string' || !ACTOR_RE.test(actor)) {
    throw new Error('deleteActorTapes requires a valid hashed actor id (a_<16 hex>)');
  }
  let deletedSessions = 0;
  let deletedBlobs = 0;
  let deletedHours = 0;
  let entries;
  try {
    entries = fs.readdirSync(rewindDir, { withFileTypes: true });
  } catch {
    return { deletedSessions, deletedBlobs, deletedHours };
  }

  for (const e of entries) {
    if (!e.isDirectory() || hourStartMs(e.name) === null) continue;
    const hourDir = path.join(rewindDir, e.name);
    const indexPath = path.join(hourDir, 'index.ndjson');
    const actorSessions = new Set();
    const keptIndexLines = [];

    if (fs.existsSync(indexPath)) {
      for (const line of fs.readFileSync(indexPath, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try {
          const row = JSON.parse(line);
          if (row.actor === actor) {
            if (typeof row.sessionId === 'string') actorSessions.add(row.sessionId);
          } else {
            keptIndexLines.push(line);
          }
        } catch {}
      }
    }

    const hourFiles = fs.readdirSync(hourDir).filter((f) => f.endsWith('.ndjson.gz'));
    for (const file of hourFiles) {
      const sid = file.slice(0, -'.ndjson.gz'.length);
      if (actorSessions.has(sid)) continue;
      try {
        const events = readGzipNdjson(path.join(hourDir, file));
        if (events.some((ev) => ev?.actor === actor)) actorSessions.add(sid);
      } catch {}
    }

    if (actorSessions.size === 0) continue;

    for (const sid of actorSessions) {
      const tapePath = path.join(hourDir, `${sid}.ndjson.gz`);
      if (fs.existsSync(tapePath)) {
        fs.rmSync(tapePath, { force: true });
        deletedSessions += 1;
      }
    }

    const survivingFiles = fs.readdirSync(hourDir).filter((f) => f.endsWith('.ndjson.gz'));
    if (survivingFiles.length === 0 && keptIndexLines.length === 0) {
      fs.rmSync(hourDir, { recursive: true, force: true });
      deletedHours += 1;
      continue;
    }

    if (keptIndexLines.length > 0) {
      const tmp = `${indexPath}.${process.pid}.${(tmpCounter += 1)}.tmp`;
      fs.writeFileSync(tmp, `${keptIndexLines.join('\n')}\n`, { mode: 0o600 });
      fs.renameSync(tmp, indexPath);
    } else if (fs.existsSync(indexPath)) {
      fs.rmSync(indexPath, { force: true });
    }

    const referencedRefs = new Set();
    for (const file of survivingFiles) {
      try {
        for (const ev of readGzipNdjson(path.join(hourDir, file))) {
          if (typeof ev?.bodyRef === 'string') referencedRefs.add(ev.bodyRef);
          if (typeof ev?.reqBodyRef === 'string') referencedRefs.add(ev.reqBodyRef);
        }
      } catch {}
    }

    const blobsDir = path.join(hourDir, 'blobs');
    if (fs.existsSync(blobsDir)) {
      for (const blob of fs.readdirSync(blobsDir)) {
        if (!blob.endsWith('.json.gz')) continue;
        const hash = blob.slice(0, -'.json.gz'.length);
        if (!referencedRefs.has(hash)) {
          fs.rmSync(path.join(blobsDir, blob), { force: true });
          deletedBlobs += 1;
        }
      }
    }
  }

  return { deletedSessions, deletedBlobs, deletedHours };
}

function isFaultEvent(ev) {
  if (!ev || typeof ev !== 'object') return false;
  if (ev.fault === true) return true;
  if (ev.type === 'error' || ev.type === 'fault' || ev.type === 'rejection' || ev.type === 'console_error') return true;
  if ((ev.type === 'http_body' || ev.type === 'http_meta') && ev.ok === false) return true;
  return false;
}

function parseJsonBuffer(buf) {
  if (!buf || buf.byteLength === 0) return { ok: true, value: undefined };
  try {
    return { ok: true, value: JSON.parse(buf.toString('utf8')) };
  } catch {
    return { ok: false, value: undefined };
  }
}

/** The browser stamps some events and the front others. */
const CLOCKS_APART_MS = 10_000;

/** What only a person does. An open tab reports by itself every minute, and that is nobody's hand. */
const HAND_KINDS = new Set(['ui.press', 'ui.hold', 'ui.key', 'ui.input', 'ui.nav']);

export class RewindStore {
  constructor({
    dir,
    onAlarm = null,
    now = () => Date.now(),
    retentionMs = RETENTION_MS,
    maxBytes = MAX_TOTAL_BYTES,
    eventScrubber = scrubEvent,
    httpScrubber = scrubHttpExchange,
    batchWrites = false,
  } = {}) {
    if (!dir || typeof dir !== 'string') throw new Error('RewindStore requires dir');
    refuseLiveFilesUnderTest(dir);
    this.dir = path.resolve(dir);
    this.onAlarm = onAlarm;
    this.now = now;
    this.retentionMs = retentionMs;
    this.maxBytes = maxBytes;
    this._scrubEvent = eventScrubber;
    this._scrubHttp = httpScrubber;
    this.tripped = false;
    this.tripReason = null;
    this._salt = null;
    this._batchWrites = batchWrites;
    this._pending = new Map();
    this._pendingBytes = 0;
  }

  getSalt() {
    if (!this._salt) this._salt = loadOrCreateSalt(this.dir);
    return this._salt;
  }

  resetCircuitBreaker() {
    this.tripped = false;
    this.tripReason = null;
  }

  _checkCanary(serialized, canaryContext, { allowedBodyRefs = null, allowedSessionId = null } = {}) {
    if (this.tripped) {
      return { ok: false, tripped: true, categories: this.tripReason ?? [] };
    }
    const categories = findSecretLeaks(serialized, {
      ...(canaryContext && typeof canaryContext === 'object' ? canaryContext : {}),
      ...(allowedBodyRefs && allowedBodyRefs.length > 0 ? { allowedBodyRefs } : {}),
      ...(allowedSessionId ? { allowedSessionId } : {}),
    });
    if (categories.length > 0) {
      this.tripped = true;
      this._pending.clear();
      this._pendingBytes = 0;
      this.tripReason = categories;
      try {
        this.onAlarm?.({ kind: 'leak_canary_tripped', categories, ts: this.now() });
      } catch {}
      return { ok: false, tripped: true, categories };
    }
    return { ok: true };
  }

  _validateSessionActor(sessionId, actor) {
    if (typeof sessionId !== 'string' || !SESSION_ID_RE.test(sessionId)) {
      throw new Error('invalid rewind sessionId');
    }
    if (typeof actor !== 'string' || !ACTOR_RE.test(actor)) {
      throw new Error('invalid rewind actor id');
    }
  }

  _writeBlobAtomic(blobsDir, hash, serializedJson) {
    const target = path.join(blobsDir, `${hash}.json.gz`);
    if (fs.existsSync(target)) return { bytes: 0, deduplicated: true };
    const gz = gzipSync(Buffer.from(serializedJson, 'utf8'), { level: 1 });
    const tmp = path.join(blobsDir, `${hash}.json.gz.${process.pid}.${(tmpCounter += 1)}.tmp`);
    fs.writeFileSync(tmp, gz, { mode: 0o600 });
    fs.renameSync(tmp, target);
    return { bytes: gz.length, deduplicated: false };
  }

  appendEvents({ sessionId, actor, header = null, events = [], ts = this.now(), canaryContext = {} } = {}) {
    if (this.tripped) {
      return { written: 0, bytes: 0, tripped: true, categories: this.tripReason ?? [] };
    }
    this._validateSessionActor(sessionId, actor);

    const lines = [];
    let startMs = ts;
    let endMs = ts;
    let servedCommit = null;
    let lastRoute = null;
    let faults = 0;
    let handMs = null;

    if (header && typeof header === 'object') {
      const rawCommit = typeof header.servedCommit === 'string' ? header.servedCommit.trim() : null;
      servedCommit = rawCommit && SAFE_COMMIT_RE.test(rawCommit) ? rawCommit : rawCommit ? scrubString(rawCommit, { canaryContext }) : null;
      const route = typeof header.route === 'string' ? scrubRoute(header.route, { canaryContext }) : null;
      if (route) lastRoute = route;
      const cleanViewport =
        header.viewport && typeof header.viewport === 'object' && !Array.isArray(header.viewport)
          ? this._scrubEvent({ type: 'viewport', ...header.viewport }, { canaryContext })
          : null;
      if (cleanViewport) delete cleanViewport.type;
      lines.push({
        type: 'header',
        ts,
        sessionId,
        actor,
        ...(servedCommit ? { servedCommit } : {}),
        ...(route ? { route } : {}),
        ...(cleanViewport ? { viewport: cleanViewport } : {}),
      });
    }

    const list = Array.isArray(events) ? events : [];
    for (const rawEv of list) {
      const cleanEv = this._scrubEvent(rawEv, { canaryContext });
      if (!cleanEv) continue;
      if (typeof cleanEv.ts === 'number' && Number.isFinite(cleanEv.ts)) {
        if (cleanEv.ts < startMs) startMs = cleanEv.ts;
        if (cleanEv.ts > endMs) endMs = cleanEv.ts;
      }
      if (typeof cleanEv.route === 'string') lastRoute = cleanEv.route;
      if (isFaultEvent(cleanEv)) faults += 1;
      if (HAND_KINDS.has(cleanEv.kind)) handMs = ts;
      lines.push(cleanEv);
    }

    if (lines.length === 0) return { written: 0, bytes: 0 };

    const said = `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`;
    const eventCheck = this._checkCanary(said, canaryContext, { allowedSessionId: sessionId });
    if (!eventCheck.ok) {
      return { written: 0, bytes: 0, tripped: true, categories: eventCheck.categories };
    }

    const ndjson = standInAddresses(this.getSalt(), said);
    const row = {
      sessionId,
      actor,
      startMs,
      endMs,
      servedCommit,
      lastRoute: lastRoute && standInAddresses(this.getSalt(), lastRoute),
      events: lines.length,
      faults,
      handMs,
    };
    // Keep browser time for replay. The host's receipt time determines expiry.
    const result = this._appendTape(ndjson, row, [], canaryContext, ts);
    if (result.tripped) return { written: 0, ...result };
    return { written: lines.length, bytes: result.bytes, hourKey: result.hourKey };
  }

  storeHttpBody({
    sessionId,
    actor,
    rid,
    method = 'GET',
    rawUrl,
    status = null,
    ok = null,
    contentType = '',
    rawBodyBuffer = null,
    contentEncoding = '',
    reqBodyBuffer = null,
    reqContentEncoding = '',
    ts = this.now(),
    servedCommit = null,
    canaryContext = {},
  } = {}) {
    if (this.tripped) {
      return { stored: false, tripped: true, categories: this.tripReason ?? [] };
    }
    this._validateSessionActor(sessionId, actor);

    const cls = classifyHttpPath(rawUrl);
    if (cls.mode === 'ignore' || cls.mode === 'omit') {
      return { stored: false, reason: cls.reason ?? cls.mode };
    }

    const safeRid = typeof rid === 'string' && rid.trim() ? scrubString(rid.trim(), { canaryContext }).slice(0, 80) : null;
    const safeMethod = String(method ?? 'GET')
      .toUpperCase()
      .slice(0, 12);
    const safeStatus = typeof status === 'number' && Number.isInteger(status) ? status : null;
    const safeOk = typeof ok === 'boolean' ? ok : safeStatus !== null ? safeStatus >= 200 && safeStatus < 400 : null;
    const safeCommit = typeof servedCommit === 'string' && SAFE_COMMIT_RE.test(servedCommit.trim()) ? servedCommit.trim() : null;

    let resParsed;
    let reqParsed;
    let bodyOmitted = null;

    if (cls.mode !== 'meta_only') {
      const isJsonType = !contentType || /\bjson\b/i.test(String(contentType));
      if (rawBodyBuffer != null) {
        const decompressed = decompressBounded(rawBodyBuffer, contentEncoding);
        if (!decompressed.ok) {
          bodyOmitted = decompressed.reason;
        } else if (!isJsonType) {
          bodyOmitted = 'non_json';
        } else if (decompressed.buffer && decompressed.buffer.byteLength > 0) {
          const parsed = parseJsonBuffer(decompressed.buffer);
          if (!parsed.ok) bodyOmitted = 'invalid_json';
          else resParsed = parsed.value;
        }
      }
      if (cls.allowReqBody === true && safeMethod === 'POST' && reqBodyBuffer != null) {
        const reqDec = decompressBounded(reqBodyBuffer, reqContentEncoding);
        if (reqDec.ok && reqDec.buffer && reqDec.buffer.byteLength > 0) {
          const parsedReq = parseJsonBuffer(reqDec.buffer);
          if (parsedReq.ok) reqParsed = parsedReq.value;
        }
      }
    }

    const salt = this.getSalt();
    const exchanged = this._scrubHttp({
      method: safeMethod,
      sessionId,
      rawUrl,
      reqBody: reqParsed,
      resBody: resParsed,
      salt,
      nowMs: ts,
      canaryContext,
    });
    if (!exchanged || exchanged.record === false) {
      return { stored: false, reason: exchanged?.reason ?? 'omitted' };
    }

    const blobsToWrite = [];
    const allowedBodyRefs = [];
    let bodyRef = null;
    let reqBodyRef = null;
    let inlineBody;

    if (exchanged.mode !== 'meta_only' && exchanged.resBody !== undefined) {
      const serializedRes = standInAddresses(salt, JSON.stringify(exchanged.resBody));
      const resCheck = this._checkCanary(serializedRes, canaryContext);
      if (!resCheck.ok) {
        return { stored: false, tripped: true, categories: resCheck.categories };
      }
      // Short, changing replies compress with their neighbours. Avoid a separate
      // disk allocation per tick. Large replies still share content-addressed blobs.
      if (this._batchWrites && Buffer.byteLength(serializedRes) <= 4096) {
        inlineBody = JSON.parse(serializedRes);
      } else {
        bodyRef = createHash('sha256').update(serializedRes, 'utf8').digest('hex');
        allowedBodyRefs.push(bodyRef);
        blobsToWrite.push({ hash: bodyRef, serialized: serializedRes });
      }
    }

    if (exchanged.mode !== 'meta_only' && exchanged.reqBody !== undefined) {
      const serializedReq = standInAddresses(salt, JSON.stringify(exchanged.reqBody));
      const reqCheck = this._checkCanary(serializedReq, canaryContext);
      if (!reqCheck.ok) {
        return { stored: false, tripped: true, categories: reqCheck.categories };
      }
      reqBodyRef = createHash('sha256').update(serializedReq, 'utf8').digest('hex');
      allowedBodyRefs.push(reqBodyRef);
      blobsToWrite.push({ hash: reqBodyRef, serialized: serializedReq });
    }

    // Which questions a large bundle answers in full, so that a replay finds the last answer to each without opening them all.
    const { questions: asked, answers } = exchanged.resBody ?? {};
    const questions =
      Array.isArray(asked) && Array.isArray(answers)
        ? JSON.parse(standInAddresses(salt, JSON.stringify(asked.filter((one, i) => one && answers[i]?.body !== undefined))))
        : null;

    const eventRecord = {
      type: exchanged.mode === 'meta_only' ? 'http_meta' : 'http_body',
      ts,
      ...(safeRid ? { rid: safeRid } : {}),
      method: safeMethod,
      url: standInAddresses(salt, exchanged.url),
      status: safeStatus,
      ok: safeOk,
      mode: exchanged.mode,
      ...(exchanged.reason ? { reason: exchanged.reason } : {}),
      ...(bodyRef ? { bodyRef } : {}),
      ...(bodyRef && questions ? { questions } : {}),
      ...(inlineBody !== undefined ? { body: inlineBody } : {}),
      ...(reqBodyRef ? { reqBodyRef } : {}),
      ...(bodyOmitted ? { bodyOmitted } : {}),
    };

    const ndjson = `${JSON.stringify(eventRecord)}\n`;
    const evCheck = this._checkCanary(ndjson, canaryContext, { allowedBodyRefs });
    if (!evCheck.ok) {
      return { stored: false, tripped: true, categories: evCheck.categories };
    }

    const row = {
      sessionId,
      actor,
      startMs: ts,
      endMs: ts,
      servedCommit: safeCommit,
      lastRoute: null,
      events: 1,
      faults: safeOk === false ? 1 : 0,
      handMs: null,
    };
    const result = this._appendTape(ndjson, row, blobsToWrite, canaryContext);
    if (result.tripped) return { stored: false, tripped: true, categories: result.categories };
    return { stored: true, mode: exchanged.mode, bodyRef, reqBodyRef, ...result };
  }

  // Only the worker batches. It receives private copies of each message and
  // checks each event and body before it can join a batch (project-state decision PR #5648).
  _appendTape(ndjson, row, blobs, canaryContext, receivedMs = row.endMs) {
    const hourKey = hourKeyOf(receivedMs);
    const tape = path.join(this.dir, hourKey, `${row.sessionId}.ndjson.gz`);
    const chunk = { hourKey, tape, ndjson, row, blobs, canaryContext };
    if (!this._batchWrites) return this._writeTape(chunk);

    const bytes = Buffer.byteLength(ndjson) + blobs.reduce((sum, b) => sum + Buffer.byteLength(b.serialized), 0);
    let pending = this._pending.get(tape);
    if (
      this._pendingBytes + bytes > MAX_BATCH_BYTES ||
      (pending && (pending.row.actor !== row.actor || !isDeepStrictEqual(pending.canaryContext, canaryContext)))
    ) {
      this.flushPending();
      if (this.tripped) return { bytes: 0, tripped: true, categories: this.tripReason };
      pending = null;
    }
    if (!pending) {
      // Write the first member immediately so a separate purge can find this
      // session. Never recreate a removed tape when a delayed write drains.
      const stat = fs.statSync(tape, { throwIfNoEntry: false });
      if (!stat || bytes > MAX_BATCH_BYTES) return this._writeTape(chunk);
      this._pending.set(tape, { ...chunk, ino: stat.ino });
    } else {
      pending.ndjson += ndjson;
      pending.blobs.push(...blobs);
      const prev = pending.row;
      prev.startMs = Math.min(prev.startMs, row.startMs);
      prev.endMs = Math.max(prev.endMs, row.endMs);
      if (row.servedCommit) prev.servedCommit = row.servedCommit;
      if (row.lastRoute) prev.lastRoute = row.lastRoute;
      prev.events += row.events;
      prev.faults += row.faults;
      prev.handMs = Math.max(prev.handMs ?? 0, row.handMs ?? 0) || null;
    }
    this._pendingBytes += bytes;
    return { bytes: 0, hourKey, buffered: true };
  }

  get hasPending() {
    return this._pending.size > 0;
  }

  flushPending() {
    const pending = this._pending;
    this._pending = new Map();
    this._pendingBytes = 0;
    for (const chunk of pending.values()) {
      if (this._writeTape(chunk).tripped) break;
    }
  }

  _writeTape({ hourKey, tape, ndjson, row, blobs, canaryContext, ino }) {
    const gz = gzipSync(ndjson, { level: 1 });
    const indexLine = `${JSON.stringify({ ...row, bytes: gz.length })}\n`;
    const check = this._checkCanary(indexLine, canaryContext, { allowedSessionId: row.sessionId });
    if (!check.ok) return { bytes: 0, tripped: true, categories: check.categories };

    const hourDir = path.dirname(tape);
    const blobsDir = path.join(hourDir, 'blobs');
    if (ino === undefined) fs.mkdirSync(blobsDir, { recursive: true, mode: 0o700 });
    else if (fs.statSync(tape, { throwIfNoEntry: false })?.ino !== ino) return { bytes: 0 };
    let bytes = gz.length;
    let deduplicated = false;
    for (const b of blobs) {
      const result = this._writeBlobAtomic(blobsDir, b.hash, b.serialized);
      bytes += result.bytes;
      if (result.deduplicated) deduplicated = true;
    }
    const options = ino === undefined ? { mode: 0o600 } : { flag: fs.constants.O_WRONLY | fs.constants.O_APPEND };
    fs.appendFileSync(tape, gz, options);
    fs.appendFileSync(path.join(hourDir, 'index.ndjson'), indexLine, options);
    return { bytes, hourKey, deduplicated };
  }

  listSessions({ actor = null, sinceMs = null, untilMs = null } = {}) {
    const bySession = new Map();
    let entries;
    try {
      entries = fs.readdirSync(this.dir, { withFileTypes: true });
    } catch {
      return [];
    }
    const hourDirs = entries.filter((e) => e.isDirectory() && hourStartMs(e.name) !== null).sort((a, b) => a.name.localeCompare(b.name));

    for (const e of hourDirs) {
      const indexPath = path.join(this.dir, e.name, 'index.ndjson');
      if (!fs.existsSync(indexPath)) continue;
      for (const line of fs.readFileSync(indexPath, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        let row;
        try {
          row = JSON.parse(line);
        } catch {
          continue;
        }
        if (!row.sessionId) continue;
        const prev = bySession.get(row.sessionId);
        if (!prev) {
          bySession.set(row.sessionId, {
            sessionId: row.sessionId,
            actor: row.actor,
            startMs: row.startMs,
            endMs: row.endMs,
            servedCommit: row.servedCommit ?? null,
            lastRoute: row.lastRoute ?? null,
            events: row.events ?? 0,
            faults: row.faults ?? 0,
            bytes: row.bytes ?? 0,
          });
        } else {
          if (typeof row.startMs === 'number' && row.startMs < prev.startMs) prev.startMs = row.startMs;
          if (typeof row.endMs === 'number' && row.endMs > prev.endMs) prev.endMs = row.endMs;
          if (row.servedCommit) prev.servedCommit = row.servedCommit;
          if (row.lastRoute) prev.lastRoute = row.lastRoute;
          prev.events += row.events ?? 0;
          prev.faults += row.faults ?? 0;
          prev.bytes += row.bytes ?? 0;
        }
      }
    }

    let results = [...bySession.values()];
    if (actor) results = results.filter((s) => s.actor === actor);
    if (typeof sinceMs === 'number') results = results.filter((s) => s.endMs >= sinceMs);
    if (typeof untilMs === 'number') results = results.filter((s) => s.startMs <= untilMs);
    results.sort((a, b) => b.endMs - a.endMs);
    return results;
  }

  /**
   * A whole visit, or the events of a whole visit with only the large bodies that a moment needs: those of the last
   * `bodiesForMs` before `untilMs`, and of everything older the last answer to each question. A visit of an hour has more
   * bodies than fit in memory.
   */
  loadSessionTape(sessionId, { untilMs = Infinity, bodiesForMs = Infinity } = {}) {
    if (typeof sessionId !== 'string' || !SESSION_ID_RE.test(sessionId)) {
      throw new Error('invalid rewind sessionId');
    }
    let entries;
    try {
      entries = fs.readdirSync(this.dir, { withFileTypes: true });
    } catch {
      return null;
    }
    const hourDirs = entries.filter((e) => e.isDirectory() && hourStartMs(e.name) !== null).sort((a, b) => a.name.localeCompare(b.name));

    const lines = [];
    const events = [];
    const httpByRid = {};
    let actor = null;
    let header = null;
    let found = false;
    const loadedBlobs = new Set();

    const readBlob = (blobsDir, ref) => {
      if (typeof ref !== 'string' || !SHA256_RE.test(ref)) return undefined;
      const blobPath = path.join(blobsDir, `${ref}.json.gz`);
      if (!fs.existsSync(blobPath)) return undefined;
      loadedBlobs.add(`${blobsDir}:${ref}`);
      return JSON.parse(gunzipSync(fs.readFileSync(blobPath)).toString('utf8'));
    };

    for (const e of hourDirs) {
      const hourDir = path.join(this.dir, e.name);
      const tapePath = path.join(hourDir, `${sessionId}.ndjson.gz`);
      if (!fs.existsSync(tapePath)) continue;
      found = true;
      const blobsDir = path.join(hourDir, 'blobs');
      for (const ev of readGzipNdjson(tapePath)) lines.push({ ev, blobsDir });
    }

    if (!found) return null;

    const fromMs = bodiesForMs === Infinity ? -Infinity : untilMs - bodiesForMs;
    const answered = new Set();
    const wanted = new Set();
    for (const line of [...lines].reverse()) {
      const { ts, bodyRef, questions, url } = line.ev;
      if (untilMs === Infinity || !Number.isFinite(ts) || (ts >= fromMs && ts <= untilMs + CLOCKS_APART_MS)) wanted.add(line);
      else if (ts < fromMs && typeof bodyRef === 'string') {
        const names = questions ?? [url];
        if (names.some((name) => !answered.has(name))) wanted.add(line);
        for (const name of names) answered.add(name);
      }
    }
    for (const line of lines) {
      const { ev, blobsDir } = line;
      if (ev.type === 'header') {
        header = ev;
        if (!actor && typeof ev.actor === 'string') actor = ev.actor;
      }
      const hydrated = { ...ev };
      if (typeof ev.bodyRef === 'string' && wanted.has(line)) hydrated.body = readBlob(blobsDir, ev.bodyRef);
      if (typeof ev.reqBodyRef === 'string' && wanted.has(line)) hydrated.reqBody = readBlob(blobsDir, ev.reqBodyRef);
      if ((hydrated.type === 'http_body' || hydrated.type === 'http_meta') && typeof hydrated.rid === 'string') {
        httpByRid[hydrated.rid] = hydrated;
      }
      events.push(hydrated);
    }

    // Join server HTTP bodies onto client HTTP events sharing the same `rid`.
    const joinedEvents = events.map((ev) => {
      if (ev.type !== 'http_body' && ev.type !== 'http_meta' && typeof ev.rid === 'string' && Object.hasOwn(httpByRid, ev.rid)) {
        const srv = httpByRid[ev.rid];
        return {
          ...ev,
          ...(srv.body !== undefined ? { body: srv.body } : {}),
          ...(srv.reqBody !== undefined ? { reqBody: srv.reqBody } : {}),
          serverStatus: srv.status,
          serverMode: srv.mode,
        };
      }
      return ev;
    });

    if (!actor) {
      const meta = this.listSessions().find((s) => s.sessionId === sessionId);
      if (meta) actor = meta.actor;
    }

    return {
      sessionId,
      actor,
      header,
      events: joinedEvents,
      httpByRid,
      blobsCount: loadedBlobs.size,
    };
  }
}
