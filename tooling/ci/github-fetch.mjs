import { execFile } from 'node:child_process';
import { afterReset } from './api-budget.mjs';
import { countCall } from './api-count.mjs';

const API = 'https://api.github.com/';

export const hasToken = () => Boolean(process.env.GH_TOKEN || process.env.GITHUB_TOKEN);

export const githubToken = () => process.env.GH_TOKEN || process.env.GITHUB_TOKEN || undefined;

function tokenOf(headers = {}) {
  const auth = Object.entries(headers).find(([k]) => k.toLowerCase() === 'authorization')?.[1];
  const t = /^(?:Bearer|token)\s+(\S+)$/i.exec(String(auth ?? ''))?.[1];
  return t && t !== 'undefined' && t !== 'null' ? t : null;
}

export const SERVER_ERROR_WAITS_MS = [2_000, 6_000];

export async function githubFetch(
  url,
  init = {},
  { sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now, waits = SERVER_ERROR_WAITS_MS } = {},
) {
  const read = ['GET', 'HEAD'].includes((init.method ?? 'GET').toUpperCase());
  let res = await fetchOnce(url, init);
  for (let i = 0; read && res.status >= 500 && i < waits.length; i++) {
    await sleep(waits[i]);
    res = await fetchOnce(url, init);
  }
  return afterReset(res, () => fetchOnce(url, init), { sleep, now });
}

async function fetchOnce(url, init) {
  const res = await fetchVia(url, init);
  countCall(res);
  return res;
}

async function fetchVia(url, init) {
  if (hasToken() || tokenOf(init.headers)) return fetch(url, init);
  const href = String(url);
  if (!href.startsWith(API)) throw new Error(`githubFetch: ${href} is not a GitHub API address`);
  const method = (init.method ?? 'GET').toUpperCase();
  const args = ['api', '-i', '-X', method, href.slice(API.length)];
  for (const [k, v] of Object.entries(init.headers ?? {})) if (k.toLowerCase() !== 'authorization') args.push('-H', `${k}: ${v}`);
  if (init.body != null) args.push('--input', '-');
  const stdout = await new Promise((resolve, reject) => {
    const child = execFile('gh', args, { encoding: 'buffer', maxBuffer: 1 << 30 }, (err, out) => {
      if (err && !out?.length) reject(new Error(`githubFetch: could not run gh (${err.message.split('\n')[0]})`));
      else resolve(out);
    });
    if (init.body != null) child.stdin.end(String(init.body));
    else child.stdin.end();
  });
  return parseIncluded(stdout);
}

export function parseIncluded(buf) {
  const crlf = buf.indexOf('\r\n\r\n');
  const lf = buf.indexOf('\n\n');
  const [end, gap] = crlf >= 0 && (lf < 0 || crlf < lf) ? [crlf, 4] : [lf, 2];
  const head = (end >= 0 ? buf.subarray(0, end) : buf).toString('utf8').split(/\r?\n/);
  const status = Number(/^HTTP\/[\d.]+ (\d{3})/.exec(head[0] ?? '')?.[1]);
  if (!status) throw new Error(`githubFetch: gh printed no HTTP status (${(head[0] ?? '').slice(0, 80)})`);
  const headers = new Headers();
  for (const line of head.slice(1)) {
    const i = line.indexOf(':');
    if (i > 0) headers.append(line.slice(0, i).trim(), line.slice(i + 1).trim());
  }
  const body = end >= 0 ? buf.subarray(end + gap) : Buffer.alloc(0);
  return new Response([204, 304].includes(status) ? null : body, { status, headers });
}
