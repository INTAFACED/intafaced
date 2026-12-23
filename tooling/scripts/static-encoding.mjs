import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

const TEXT = new Set(['.js', '.mjs', '.css', '.json', '.svg', '.map', '.txt', '.html', '.webmanifest', '.wasm']);
const MIN_BYTES = 1024;
const BROTLI_FIRST = 9;
const BROTLI_BEST = 11;
const BEST_AT_ONCE = 3;

function compressible(file, size) {
  return TEXT.has(path.extname(file).toLowerCase()) && size >= MIN_BYTES;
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

export function encodedFiles() {
  const kept = new Map();
  const encode = (body, encoding, quality = BROTLI_FIRST) =>
    encoding === 'br'
      ? brotli(body, {
          params: { [zlib.constants.BROTLI_PARAM_QUALITY]: quality, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length },
        })
      : gzip(body, { level: 9 });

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

  // `since`: files written before it wait until somebody asks for them. The folder also keeps a day of older builds for open tabs.
  async function warm(dir, { bestAfter = true, since = 0 } = {}) {
    let names = [];
    try {
      names = fs.readdirSync(dir).filter((name) => fs.statSync(path.join(dir, name)).mtimeMs >= since);
    } catch {
      return 0;
    }
    let done = 0;
    for (const name of names) {
      const file = path.join(dir, name);
      try {
        if (fs.statSync(file).isFile() && (await read(file, 'br')).encoding) done += 1;
      } catch {}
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
