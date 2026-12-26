/**
 * The landing page's film at an address of the beta (`/film/`), so that somebody opens one link, scrolls it and sits down at the desk in the same
 * tab. It is the app's own origin, behind the same lock: the front asks here only after it has let the visitor in. Its files lie on the beta's machine
 * and in no repository, `film/<version>/` with the name of the one that shows in `film/now`. Without them the address doesn't exist.
 *
 * The page goes out under the app's own security headers, so nothing it brings may do more than the app may: scripts only from files, no other server.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { createGzip } from 'node:zlib';

export const FILM_PATH = '/film/';
/** What the browser may open before somebody presses, as Chrome reads it. It comes by a header, because the page may hold no script of its own. */
const RULES = 'rules.json';
const VERSION = /^[a-z0-9][a-z0-9-]{0,40}$/;
/** Plain names only, so no address leads out of the folder. */
const FILE = /^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.(\w+)$/;
/** A name that carries what is in the file never means anything else. */
const NAMED_AFTER_CONTENT = /[.-][0-9a-f]{8,}\.\w+$/;
const TYPES = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
  woff2: 'font/woff2',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
};
const ZIPPED = new Set(['html', 'js', 'css', 'json', 'svg']);

/** The film's file that this address means, or null: then the app answers, as it does for every address it doesn't know. */
export function filmFile(dir, pathname) {
  if (pathname !== FILM_PATH.slice(0, -1) && !pathname.startsWith(FILM_PATH)) return null;
  let version;
  try {
    version = fs.readFileSync(path.join(dir, 'film', 'now'), 'utf8').trim();
  } catch {
    return null;
  }
  if (!VERSION.test(version)) return null;
  const name = pathname.slice(FILM_PATH.length) || 'index.html';
  const type = name === RULES ? 'application/speculationrules+json' : TYPES[FILE.exec(name)?.[1]];
  const file = path.join(dir, 'film', version, name);
  const stat = type ? fs.statSync(file, { throwIfNoEntry: false }) : null;
  if (!stat?.isFile()) return null;
  return { name, file, type, size: stat.size, tag: `"${version}-${stat.size.toString(36)}-${Math.trunc(stat.mtimeMs).toString(36)}"` };
}

/** External (RFC 9110): one span of bytes. Whatever else is asked for gets the whole file, as a server may answer. */
export function spanOf(header, size) {
  const asked = /^bytes=(\d*)-(\d*)$/.exec(String(header ?? ''));
  if (!asked || (!asked[1] && !asked[2])) return null;
  const first = asked[1] ? Number(asked[1]) : Math.max(0, size - Number(asked[2]));
  const last = asked[1] && asked[2] ? Math.min(Number(asked[2]), size - 1) : size - 1;
  return first > last || first >= size ? 'none' : { first, last };
}

/** `pageHeaders` are the app's own, asked for only when the page itself goes out. */
export async function sendFilm(req, res, { name, file, type, size, tag }, pageHeaders) {
  const kept = NAMED_AFTER_CONTENT.test(name);
  const page = type === TYPES.html;
  const headers = {
    ...(page ? await pageHeaders() : { 'x-content-type-options': 'nosniff' }),
    'content-type': type,
    // The page is asked for anew each time but may be kept for Back: `no-store` would have it start again from the top. A picture or a video that
    // never changes may be kept along the way too: the lock stands in front of that copy as well, and 100 MB needn't leave this machine each time.
    'cache-control': kept ? 'public, max-age=31536000, immutable' : 'private, no-cache',
    etag: tag,
  };
  if (page && fs.existsSync(path.join(path.dirname(file), RULES))) headers['speculation-rules'] = `"${FILM_PATH}${RULES}"`;
  if (!kept && req.headers['if-none-match'] === tag) {
    res.writeHead(304, headers);
    return void res.end();
  }
  const zip = ZIPPED.has(name.split('.').at(-1)) && /\bgzip\b/.test(String(req.headers['accept-encoding']));
  const span = zip ? null : spanOf(req.headers.range, size);
  if (span === 'none') {
    res.writeHead(416, { 'content-range': `bytes */${size}` });
    return void res.end();
  }
  if (zip) Object.assign(headers, { 'content-encoding': 'gzip', vary: 'Accept-Encoding' });
  else headers['content-length'] = span ? span.last - span.first + 1 : size;
  if (!ZIPPED.has(name.split('.').at(-1))) headers['accept-ranges'] = 'bytes';
  if (span) headers['content-range'] = `bytes ${span.first}-${span.last}/${size}`;
  res.writeHead(span ? 206 : 200, headers);
  if (req.method === 'HEAD') return void res.end();
  const from = fs.createReadStream(file, span ? { start: span.first, end: span.last } : {});
  pipeline([from, ...(zip ? [createGzip()] : []), res], () => {});
}
