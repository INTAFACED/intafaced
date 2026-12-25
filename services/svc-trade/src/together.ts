import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Principal } from '@intafaced/auth';
import { isRecord } from '@intafaced/contracts/guards';
import { badRequest, permissionDenied } from './ccxt-errors.js';
import { privateRead } from './route-inventory.js';

/**
 * Many reads of one signed-in person in one question. A page that is open asks the same dozen things every two seconds, and it is
 * their number that costs, here and at the edge, not their size. Each part goes to its own route with the caller's own headers, so
 * who may read what is decided there, exactly as if it had come alone.
 */
export const TOGETHER_PATH = '/api/v1/together';
export const TOGETHER_MOST = 24;
const LATE_MS = 1_000;
const MAX_STAMP_BYTES = 64;
/** Only what a page reads: every step of the address starts with a letter or a digit, so no part climbs out of these two doors. */
const PART = /^\/api\/(v1\/venue|trade\/trpc)(\/[A-Za-z0-9][A-Za-z0-9._-]*)+(\?[^#\s]*)?$/;
/** These never end, or are files. */
const NOT_A_READ = /\/(stream|file)(\?|$)/;
const INM_ENTRY = /^(\d{1,2}):(W\/"[0-9a-f]{16}")$/;
const BARS_ENTRY = /^(\d{1,2}):(-|[\w-]{43})$/;

const partOf = (address: string): string | null =>
  PART.test(address) && !NOT_A_READ.test(address) ? address.replace(/^\/api\/trade\//, '/') : null;

interface EnvelopeSpan {
  readonly key: 'asOf' | 'reportedAt';
  readonly valStart: number;
  readonly valEnd: number;
}

function skipWs(text: string, pos: number): number {
  let i = pos;
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (c !== 32 && c !== 9 && c !== 10 && c !== 13) break;
    i++;
  }
  return i;
}

function scanStringEnd(text: string, start: number): number {
  for (let i = start + 1; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 34) return i + 1;
    if (c === 92) i++;
  }
  return -1;
}

function isPlainStampString(text: string, start: number, end: number): boolean {
  if (end - start > MAX_STAMP_BYTES) return false;
  for (let i = start + 1; i < end - 1; i++) if (text.charCodeAt(i) === 92) return false;
  return true;
}

function skipValue(text: string, start: number): number {
  const c = text.charCodeAt(start);
  if (c === 34) return scanStringEnd(text, start);
  if (c === 123 || c === 91) {
    let depth = 1;
    for (let i = start + 1; i < text.length; i++) {
      const ch = text.charCodeAt(i);
      if (ch === 34) {
        const end = scanStringEnd(text, i);
        if (end < 0) return -1;
        i = end - 1;
      } else if (ch === 123 || ch === 91) {
        depth++;
      } else if (ch === 125 || ch === 93) {
        depth--;
        if (depth === 0) return i + 1;
      }
    }
    return -1;
  }
  let i = start;
  while (i < text.length) {
    const ch = text.charCodeAt(i);
    if (ch === 44 || ch === 125 || ch === 93 || ch === 32 || ch === 9 || ch === 10 || ch === 13) break;
    i++;
  }
  return i > start ? i : -1;
}

function scanObjectStamps(text: string, objStart: number): { readonly spans: readonly EnvelopeSpan[]; readonly end: number } | null {
  let i = skipWs(text, objStart + 1);
  if (text.charCodeAt(i) === 125) return { spans: [], end: i + 1 };
  const spans: EnvelopeSpan[] = [];
  let seenAsOf = false;
  let seenReportedAt = false;
  while (i < text.length) {
    if (text.charCodeAt(i) !== 34) return null;
    const keyEnd = scanStringEnd(text, i);
    if (keyEnd < 0) return null;
    const keyRaw = text.slice(i, keyEnd);
    if (keyRaw.includes('\\')) return null;
    i = skipWs(text, keyEnd);
    if (text.charCodeAt(i) !== 58) return null;
    const valStart = skipWs(text, i + 1);
    if (keyRaw === '"asOf"' || keyRaw === '"reportedAt"') {
      const isAsOf = keyRaw === '"asOf"';
      if ((isAsOf && seenAsOf) || (!isAsOf && seenReportedAt)) return null;
      if (isAsOf) seenAsOf = true;
      else seenReportedAt = true;
      if (text.charCodeAt(valStart) === 34) {
        const valEnd = scanStringEnd(text, valStart);
        if (valEnd < 0) return null;
        if (isPlainStampString(text, valStart, valEnd)) spans.push({ key: isAsOf ? 'asOf' : 'reportedAt', valStart, valEnd });
        i = valEnd;
      } else {
        i = skipValue(text, valStart);
        if (i < 0) return null;
      }
    } else {
      i = skipValue(text, valStart);
      if (i < 0) return null;
    }
    i = skipWs(text, i);
    const sep = text.charCodeAt(i);
    if (sep === 44) {
      i = skipWs(text, i + 1);
      continue;
    }
    if (sep === 125) return { spans, end: i + 1 };
    return null;
  }
  return null;
}

function unwrapSingleObjectKey(text: string, objStart: number, keyToken: string): number {
  if (text.charCodeAt(objStart) !== 123) return -1;
  let i = skipWs(text, objStart + 1);
  if (!text.startsWith(keyToken, i)) return -1;
  i = skipWs(text, i + keyToken.length);
  if (text.charCodeAt(i) !== 58) return -1;
  return skipWs(text, i + 1);
}

/** Locates top-level `asOf` / `reportedAt` string literals (or `result.data.*` on tRPC) without parsing the payload. */
function findEnvelopeStamps(payload: string, isTrpc: boolean): readonly EnvelopeSpan[] {
  const root = skipWs(payload, 0);
  if (payload.charCodeAt(root) !== 123) return [];
  if (isTrpc) {
    const resultStart = unwrapSingleObjectKey(payload, root, '"result"');
    if (resultStart < 0) return [];
    const dataStart = unwrapSingleObjectKey(payload, resultStart, '"data"');
    if (dataStart < 0 || payload.charCodeAt(dataStart) !== 123) return [];
    const scanned = scanObjectStamps(payload, dataStart);
    if (!scanned) return [];
    const afterResult = skipWs(payload, scanned.end);
    if (payload.charCodeAt(afterResult) !== 125) return [];
    const afterRoot = skipWs(payload, afterResult + 1);
    if (payload.charCodeAt(afterRoot) !== 125) return [];
    return skipWs(payload, afterRoot + 1) === payload.length ? scanned.spans : [];
  }
  const scanned = scanObjectStamps(payload, root);
  if (!scanned) return [];
  return skipWs(payload, scanned.end) === payload.length ? scanned.spans : [];
}

function canonicalStamp(
  payload: string,
  isTrpc: boolean,
): { readonly etag: string; readonly asOfRaw?: string; readonly reportedAtRaw?: string } {
  const spans = findEnvelopeStamps(payload, isTrpc);
  const hash = createHash('sha256');
  let cursor = 0;
  let asOfRaw: string | undefined;
  let reportedAtRaw: string | undefined;
  for (const span of spans) {
    hash.update(payload.slice(cursor, span.valStart));
    // `<S>` is invalid JSON so it can never collide with null, numbers, booleans or missing keys.
    hash.update('<S>');
    cursor = span.valEnd;
    const raw = payload.slice(span.valStart, span.valEnd);
    if (span.key === 'asOf') asOfRaw = raw;
    else reportedAtRaw = raw;
  }
  hash.update(payload.slice(cursor));
  return {
    etag: `W/"${hash.digest('hex').slice(0, 16)}"`,
    ...(asOfRaw === undefined ? {} : { asOfRaw }),
    ...(reportedAtRaw === undefined ? {} : { reportedAtRaw }),
  };
}

/** A chart's last candle is still moving. Only omit the others if this read confirms each of them,
 * in order. Always send the new envelope, including the time of partial history. */
function chartAnswer(payload: string, prior: string, etag: string): string | null {
  const body: unknown = JSON.parse(payload);
  if (!isRecord(body) || !Array.isArray(body.value) || body.value.length < 32 || JSON.stringify(body) !== payload) return null;
  const rows: unknown[] = body.value;
  const barPrefix = createHash('sha256')
    .update(JSON.stringify(rows.slice(0, -1)))
    .digest('base64url');
  if (barPrefix !== prior) return `{"status":200,"etag":${JSON.stringify(etag)},"barPrefix":"${barPrefix}","body":${payload}}`;
  const candleEnd = { ...body, value: [rows.at(-1)] };
  return JSON.stringify({ status: 200, etag, barPrefix, rowCount: rows.length, candleEnd });
}

function parseTags(raw: string | string[] | undefined, count: number, pattern: RegExp): Map<number, string> {
  const tags = new Map<number, string>();
  if (raw === undefined) return tags;
  const list = Array.isArray(raw) ? raw : [raw];
  for (const entry of list.slice(0, TOGETHER_MOST)) {
    const match = pattern.exec(entry);
    if (!match) continue;
    const idx = Number(match[1]);
    const tag = match[2];
    if (idx >= 0 && idx < count && tag !== undefined) tags.set(idx, tag);
  }
  return tags;
}

export interface TogetherDeps {
  readonly requirePrincipal: (req: FastifyRequest, reply: FastifyReply) => Principal | null;
  readonly lateMs?: number;
}
type TogetherQuery = { ask?: string | string[]; inm?: string | string[]; bars?: string | string[] };
type Validators = { readonly inm: string | undefined; readonly bars: string | undefined };

export function attachTogether(app: FastifyInstance, { requirePrincipal, lateMs = LATE_MS }: TogetherDeps): void {
  /** What its own route says, word for word, or null: then the page asks for this part alone. */
  const answer = async (req: FastifyRequest, url: string, { inm, bars }: Validators): Promise<string> => {
    const { statusCode, headers, payload } = await app.inject({ method: 'GET', url, headers: req.headers });
    if (!/^application\/json\b/.test(String(headers['content-type'])) || payload === '') return 'null';
    if (statusCode !== 200) return `{"status":${statusCode},"body":${payload}}`;
    const { etag, asOfRaw, reportedAtRaw } = canonicalStamp(payload, url.startsWith('/trpc/'));
    const etagJson = JSON.stringify(etag);
    if (inm !== undefined && inm === etag) {
      const asOfPart = asOfRaw === undefined ? '' : `,"asOf":${asOfRaw}`;
      const reportedAtPart = reportedAtRaw === undefined ? '' : `,"reportedAt":${reportedAtRaw}`;
      return `{"status":304,"etag":${etagJson}${asOfPart}${reportedAtPart}}`;
    }
    if (bars && /^\/api\/v1\/venue\/candles(?:\?|$)/.test(url)) {
      const chart = chartAnswer(payload, bars, etag);
      if (chart) return chart;
    }
    return `{"status":200,"body":${payload},"etag":${etagJson}}`;
  };

  app.get<{ Querystring: TogetherQuery }>(TOGETHER_PATH, privateRead, async (req, reply) => {
    const principal = requirePrincipal(req, reply);
    if (!principal) return reply;
    if (principal.kid) {
      const refused = permissionDenied('An API key asks for one thing at a time', 'scope.denied');
      return reply.code(refused.status).send(refused.body);
    }
    const asked = [req.query.ask ?? []].flat();
    const parts = asked.map(partOf).filter((part) => part !== null);
    if (asked.length === 0 || asked.length > TOGETHER_MOST || parts.length < asked.length) {
      const refused = badRequest(`ask names 1 to ${TOGETHER_MOST} reads of this service`, 'trade.venue_request_invalid');
      return reply.code(refused.status).send(refused.body);
    }
    const inmByIndex = parseTags(req.query.inm, parts.length, INM_ENTRY);
    const barsByIndex = parseTags(req.query.bars, parts.length, BARS_ENTRY);
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** One slow part doesn't hold up the others. */
    const late = new Promise<string>((go) => (timer = setTimeout(go, lateMs, 'null')));
    const answers = await Promise.all(
      parts.map((url, idx) => {
        const validators = { inm: inmByIndex.get(idx), bars: barsByIndex.get(idx) };
        return Promise.race([answer(req, url, validators).catch(() => 'null'), late]);
      }),
    );
    clearTimeout(timer);
    return reply
      .code(200)
      .type('application/json; charset=utf-8')
      .send(`{"answers":[${answers.join(',')}]}`);
  });
}
