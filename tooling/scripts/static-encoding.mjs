/**
 * The stack's Customer server sends its built text files compressed (project-state#4570, intafaced#14464): brotli where
 * the browser takes it, else gzip, else the file as built. The desk's first open was 4.3 MiB of raw JavaScript on the
 * beta's link and on the desk bench; brotli sends about a quarter of that.
 *
 * Each file is compressed once, off the main thread, and kept until it changes on disk (a rebuild); the server warms
 * the cache with the build's assets when it starts, so the first open does not wait for it. A compression that fails
 * serves the file as built.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

/** The kinds worth compressing; images and fonts already are. */
const TEXT = new Set(['.js', '.mjs', '.css', '.json', '.svg', '.map', '.txt', '.html', '.webmanifest', '.wasm']);
/** Below this a compressed answer saves less than its own headers cost (nginx's gzip_min_length in apps/customer/nginx.conf). */
const MIN_BYTES = 1024;
/**
 * Brotli quality 9 first: within 10% of quality 11's size at a thirteenth of its time (1.9 MB of JS: 301 ms, against
 * 3,955), so the cache is warm seconds after start. Then, one file at a time, each warmed file is compressed again at 11
 * and its answer swapped, the largest first and BEST_AT_ONCE at a time (the desk bench opens the desk soon after the
 * stack starts): the files are built once and their names carry their hash, so this costs about a minute of CPU per
 * start and every later answer is about 8% smaller (the desk's first open on a phone is bound by its bytes).
 */
const BROTLI_FIRST = 9;
const BROTLI_BEST = 11;
const BEST_AT_ONCE = 3;

/** Whether a file of this name and size is sent compressed at all, and so whether its answer varies by Accept-Encoding. */
function compressible(file, size) {
  return TEXT.has(path.extname(file).toLowerCase()) && size >= MIN_BYTES;
}

/** The encoding to send for an Accept-Encoding header: 'br', 'gzip' or null (as built). A coding with q=0 is refused. */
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

/** The service answers production's nginx compresses (apps/customer/nginx.conf `gzip_types`, beside the built files). */
const API_TYPES = new Set(['application/json', 'image/svg+xml', 'text/css', 'application/javascript']);
/**
 * Brotli quality 5 for an answer made on each request: about gzip 9's size or smaller, in less time; an answer is
 * compressed as it streams, so nothing waits for the whole body.
 */
const API_BROTLI = 5;

/**
 * How the stack's proxy sends a service answer (`/api/`), as production's nginx does: `{ encoding, vary }`. One of
 * nginx's gzip types, 1 KiB or more (an answer of unknown length counts), with a body and no encoding of its own, goes
 * out compressed as the browser takes it; each answer of those types varies by Accept-Encoding.
 */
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

/** A stream that compresses one answer in `encoding` ('br' or 'gzip'). */
export function apiEncoder(encoding) {
  return encoding === 'br'
    ? zlib.createBrotliCompress({ params: { [zlib.constants.BROTLI_PARAM_QUALITY]: API_BROTLI } })
    : zlib.createGzip({ level: 6 });
}

/** A cache of compressed bodies, one per file and encoding, replaced when the file's size or time changes. */
// Sends a service's answer to the browser through the encoder. A browser that has already gone (a page navigated
// away mid-request) leaves `res` destroyed; from Node 24 `pipeline` then throws ERR_STREAM_UNABLE_TO_PIPE at once,
// outside its callback, which took the whole stack's proxy down with it (#13192). The answer is dropped instead.
export function sendEncoded(answer, encoding, res) {
  if (res.destroyed || res.writableEnded) return void answer.resume();
  pipeline(answer, apiEncoder(encoding), res, () => undefined);
}

export function encodedFiles() {
  const kept = new Map();
  const encode = (body, encoding, quality = BROTLI_FIRST) =>
    encoding === 'br'
      ? brotli(body, {
          params: { [zlib.constants.BROTLI_PARAM_QUALITY]: quality, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length },
        })
      : gzip(body, { level: 9 });

  /** The answer for one file: `{ body, encoding, vary }`, the body compressed when the file and the browser allow it. */
  async function read(file, acceptEncoding) {
    const stat = fs.statSync(file);
    const vary = compressible(file, stat.size);
    const encoding = vary ? pickEncoding(acceptEncoding) : null;
    if (!encoding) return { body: fs.readFileSync(file), encoding: null, vary };
    const key = `${encoding}:${file}`;
    const sig = `${stat.size}:${stat.mtimeMs}`;
    let entry = kept.get(key);
    if (!entry || entry.sig !== sig) {
      entry = { sig, body: encode(fs.readFileSync(file), encoding) };
      kept.set(key, entry);
    }
    try {
      return { body: await entry.body, encoding, vary };
    } catch {
      if (kept.get(key) === entry) kept.delete(key);
      return { body: fs.readFileSync(file), encoding: null, vary };
    }
  }

  /** Compresses a kept brotli answer again at the best quality and swaps it in, if the file has not changed meanwhile. */
  async function best(file) {
    const key = `br:${file}`;
    const entry = kept.get(key);
    if (!entry || entry.best) return false;
    try {
      const body = await encode(fs.readFileSync(file), 'br', BROTLI_BEST);
      if (kept.get(key) !== entry) return false;
      kept.set(key, { sig: entry.sig, body: Promise.resolve(body), best: true });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Compresses a folder's files with brotli one after another, so a browser's first open finds them ready; then, unless
   * `bestAfter` is false, again at the best quality, the largest first, without holding the returned count.
   */
  async function warm(dir, { bestAfter = true } = {}) {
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
        if (fs.statSync(file).isFile() && (await read(file, 'br')).encoding) done += 1;
      } catch {
        /* gone or unreadable: its first request reads it as built */
      }
    }
    if (bestAfter) {
      const sizeOf = (file) => {
        try {
          return fs.statSync(file).size;
        } catch {
          return 0;
        }
      };
      const queue = names.map((name) => path.join(dir, name)).sort((a, b) => sizeOf(b) - sizeOf(a));
      const lane = async () => {
        for (let file = queue.shift(); file; file = queue.shift()) await best(file);
      };
      for (let i = 0; i < BEST_AT_ONCE; i++) void lane();
    }
    return done;
  }

  return { read, warm };
}
