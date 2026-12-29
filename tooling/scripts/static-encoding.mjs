import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const brotli = promisify(zlib.brotliCompress);
const unpack = promisify(zlib.brotliDecompress);
const gzip = promisify(zlib.gzip);
const zstd = promisify(zlib.zstdCompress);

const TEXT = new Set(['.js', '.mjs', '.css', '.json', '.svg', '.txt', '.html', '.webmanifest', '.wasm']);
const MIN_BYTES = 1024;
const BROTLI_STATIC = 5;
const GZIP_STATIC = 6;
const DEFAULT_MAX_CACHE_BYTES = 16 * 1024 * 1024;
const LARGE_SCRIPT = 64 * 1024;
/** Level 19 makes the start file's difference an eighth smaller and takes thirty times as long; this one takes about 20 ms, so none is made ahead. */
const DIFFERENCE = { [zlib.constants.ZSTD_c_compressionLevel]: 9, [zlib.constants.ZSTD_c_windowLog]: 23 };
/** RFC 9842: what a zstd difference begins with, before the print of the file it is a difference from. */
const DCZ = Buffer.from([0x5e, 0x2a, 0x4d, 0x18, 0x20, 0, 0, 0]);

/** The runner packs the large scripts once, alongside the originals in the beta build. */
export async function packScripts(dir) {
  const scripts = fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.endsWith('.js'));
  const packed = await Promise.allSettled(
    scripts.map(async ({ name }) => {
      const file = path.join(dir, name);
      if (fs.statSync(file).size < LARGE_SCRIPT) return;
      const raw = fs.readFileSync(file);
      const body = await brotli(raw, {
        params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 10, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length },
      });
      if (body.length >= raw.length) return;
      fs.writeFileSync(`${file}.br`, body);
      return true;
    }),
  );
  return packed.filter((one) => one.status === 'fulfilled' && one.value).length;
}

/** Only a byte-for-byte match may replace the normal encoding, even after a partial build swap. */
async function packedScript(file, raw) {
  try {
    const copy = `${file}.br`;
    const stat = fs.lstatSync(copy, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size >= raw.length) return null;
    const body = fs.readFileSync(copy);
    const { engine, buffer } = await unpack(body, { info: true, maxOutputLength: raw.length });
    return engine.bytesWritten === body.length && buffer.equals(raw) ? body : null;
  } catch {
    return null;
  }
}

function compressible(file, size) {
  return TEXT.has(path.extname(file).toLowerCase()) && size >= MIN_BYTES;
}

/** The files a page may keep at hand for its own next version: `start-1a2b3c4d.js` is good for every `start-*.js`. Null: nothing that has versions. */
export function nextVersions(pathname) {
  const all = /^(\/assets\/[\w.-]+)-(?:[\w-]{8}|[0-9a-f]{10})(\.(?:js|css))$/.exec(pathname);
  return all && `match="${all[1]}-*${all[2]}"`;
}

/** Which content this browser says it has, when it also understands a difference from it. */
export function hasAtHand(headers) {
  const print = /^:([A-Za-z0-9+/]{43}=):$/.exec(String(headers['available-dictionary'] ?? ''))?.[1];
  return print && /(?:^|,)\s*dcz\s*(?:,|$)/.test(String(headers['accept-encoding'] ?? '')) ? print : null;
}

function pickEncoding(header) {
  const taken = new Map();
  for (const part of String(header ?? '').split(',')) {
    const [name, ...params] = part.trim().toLowerCase().split(';');
    if (!name) continue;
    const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
    taken.set(name, q ? Number(q.slice(2)) : 1);
  }
  const ok = (name) => (taken.has(name) ? taken.get(name) > 0 : taken.has('*') && taken.get('*') > 0);
  if (ok('br')) return 'br';
  if (ok('gzip')) return 'gzip';
  return null;
}

const API_TYPES = new Set(['application/json', 'image/svg+xml', 'text/css', 'application/javascript']);
const API_BROTLI = 5;

export function apiEncoding(method, status, headers, acceptEncoding) {
  const type = String(headers['content-type'] ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const vary = API_TYPES.has(type);
  const length = headers['content-length'] === undefined ? Infinity : Number(headers['content-length']);
  const bodied = method !== 'HEAD' && status !== 204 && status !== 304 && status >= 200;
  const plain = headers['content-encoding'] === undefined || headers['content-encoding'] === 'identity';
  return { encoding: vary && bodied && plain && length >= MIN_BYTES ? pickEncoding(acceptEncoding) : null, vary };
}

function apiEncoder(encoding) {
  return encoding === 'br'
    ? zlib.createBrotliCompress({ params: { [zlib.constants.BROTLI_PARAM_QUALITY]: API_BROTLI } })
    : zlib.createGzip({ level: 6 });
}

// External: Sends a service's answer to the browser through the encoder. A browser that has already gone (a page navigated
// away mid-request) leaves `res` destroyed; from Node 24 `pipeline` then throws ERR_STREAM_UNABLE_TO_PIPE at once,
// outside its callback, which took the whole stack's proxy down with it (#13192). The answer is dropped instead.
export function sendEncoded(answer, encoding, res) {
  if (res.destroyed || res.writableEnded) return void answer.resume();
  pipeline(answer, apiEncoder(encoding), res, () => undefined);
}

export function encodedFiles({ maxCacheBytes = DEFAULT_MAX_CACHE_BYTES } = {}) {
  const kept = new Map();
  let cachedBytes = 0;

  const encode = async (file, encoding) => {
    const body = fs.readFileSync(file);
    if (encoding === 'br' && body.length >= LARGE_SCRIPT && file.endsWith('.js')) {
      const packed = await packedScript(file, body);
      if (packed) return packed;
    }
    return encoding === 'br'
      ? brotli(body, {
          params: { [zlib.constants.BROTLI_PARAM_QUALITY]: BROTLI_STATIC, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length },
        })
      : gzip(body, { level: GZIP_STATIC });
  };

  const drop = (key) => {
    const prev = kept.get(key);
    if (!prev) return;
    kept.delete(key);
    cachedBytes -= prev.bytes;
  };

  const trim = (protectKey) => {
    if (cachedBytes <= maxCacheBytes) return;
    for (const [k, v] of kept) {
      if (cachedBytes <= maxCacheBytes) break;
      if (k === protectKey || v.bytes === 0) continue;
      kept.delete(k);
      cachedBytes -= v.bytes;
    }
  };

  async function read(file, acceptEncoding) {
    const stat = fs.statSync(file);
    const vary = compressible(file, stat.size);
    const encoding = vary ? pickEncoding(acceptEncoding) : null;
    if (!encoding) return { body: fs.readFileSync(file), encoding: null, vary };
    const key = `${encoding}:${file}`;
    const sig = `${stat.size}:${stat.mtimeMs}`;
    let entry = kept.get(key);
    if (entry && entry.sig === sig) {
      kept.delete(key);
      kept.set(key, entry);
    } else {
      drop(key);
      entry = { sig, body: encode(file, encoding), bytes: 0 };
      kept.set(key, entry);
      entry.body.then(
        (buf) => {
          if (kept.get(key) !== entry) return;
          if (buf.length > maxCacheBytes) {
            kept.delete(key);
            return;
          }
          entry.bytes = buf.length;
          cachedBytes += buf.length;
          trim(key);
        },
        () => {
          if (kept.get(key) === entry) drop(key);
        },
      );
    }
    try {
      return { body: await entry.body, encoding, vary };
    } catch {
      if (kept.get(key) === entry) drop(key);
      return { body: fs.readFileSync(file), encoding: null, vary };
    }
  }

  /** What changed in a file since the older one with this print, where that is less than the `whole`. Null: send the whole. */
  async function difference(file, print, older, whole) {
    const stat = fs.statSync(file);
    const key = `dcz:${print}:${file}`;
    const sig = `${stat.size}:${stat.mtimeMs}`;
    let entry = kept.get(key);
    if (entry?.sig !== sig) {
      drop(key);
      const old = older(print);
      if (!old) return null;
      entry = { sig, body: zstd(fs.readFileSync(file), { params: DIFFERENCE, dictionary: old }), bytes: 0 };
      kept.set(key, entry);
      entry.body.then(
        (buf) => {
          if (kept.get(key) !== entry) return;
          entry.bytes = buf.length;
          cachedBytes += buf.length;
          trim(key);
        },
        () => {
          if (kept.get(key) === entry) drop(key);
        },
      );
    }
    try {
      const body = Buffer.concat([DCZ, Buffer.from(print, 'base64'), await entry.body]);
      return body.length < whole.length ? body : null;
    } catch {
      return null;
    }
  }

  // Static assets compress lazily on first request at fast Brotli quality and stay in the bounded LRU cache.
  // Eager startup warming of whole asset folders burned 18-180 CPU-s and 100+ MB RSS on idle stacks, so it only runs when opted in.
  async function warm(dir, { eager = false, since = 0 } = {}) {
    if (!eager) return 0;
    let names = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      return 0;
    }
    let done = 0;
    for (const name of names) {
      const file = path.join(dir, name);
      try {
        const stat = fs.statSync(file);
        if (!stat.isFile() || stat.mtimeMs < since || !compressible(file, stat.size)) continue;
        if ((await read(file, 'br')).encoding) done += 1;
        if (cachedBytes >= maxCacheBytes) break;
      } catch {}
    }
    return done;
  }

  return {
    read,
    difference,
    warm,
    stats: () => ({ entries: kept.size, bytes: cachedBytes }),
  };
}
