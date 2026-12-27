import { isUtf8 } from 'node:buffer';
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
const MAX_STAMP_LETTERS = 64;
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

/**
 * The two times are looked for in the answer's bytes, which its tag is made from anyway. A byte is read several times faster than a
 * letter of a string, and no byte of a longer letter (all of them 128 and up) can be taken for a sign of JSON.
 */
type Bytes = Uint8Array;
const AS_OF = Buffer.from('"asOf"');
const REPORTED_AT = Buffer.from('"reportedAt"');
const RESULT = Buffer.from('"result"');
const DATA = Buffer.from('"data"');

function skipWs(text: Bytes, pos: number): number {
  let i = pos;
  while (i < text.length) {
    const c = text[i];
    if (c !== 32 && c !== 9 && c !== 10 && c !== 13) break;
    i++;
  }
  return i;
}

function scanStringEnd(text: Bytes, start: number): number {
  for (let i = start + 1; i < text.length; i++) {
    const c = text[i];
    if (c === 34) return i + 1;
    if (c === 92) i++;
  }
  return -1;
}

function standsAt(text: Bytes, start: number, token: Bytes): boolean {
  for (let i = 0; i < token.length; i++) if (text[start + i] !== token[i]) return false;
  return true;
}

/** Counted in letters, as a string counts them. */
function isPlainStampString(text: Bytes, start: number, end: number): boolean {
  let letters = 0;
  for (let i = start; i < end; i++) {
    const c = text[i] ?? 0;
    if (c === 92) return false;
    // The first byte of a letter counts it, and one of four bytes is two in a string.
    if (c < 128 || c >= 192) letters += c >= 240 ? 2 : 1;
  }
  return letters <= MAX_STAMP_LETTERS;
}

function skipValue(text: Bytes, start: number): number {
  const length = text.length;
  const c = text[start];
  if (c === 34) return scanStringEnd(text, start);
  if (c === 123 || c === 91) {
    let depth = 1;
    let i = start + 1;
    while (i < length) {
      const ch = text[i++] ?? 0;
      if (ch === 34) {
        for (;;) {
          if (i >= length) return -1;
          const inner = text[i++];
          if (inner === 34) break;
          if (inner === 92) i++;
        }
      } else if (ch > 90) {
        // `[` and `{` differ in this one bit, and so do `]` and `}`; no other sign becomes one of them.
        const bracket = ch | 32;
        if (bracket === 123) depth++;
        else if (bracket === 125 && --depth === 0) return i;
      }
    }
    return -1;
  }
  let i = start;
  while (i < length) {
    const ch = text[i];
    if (ch === 44 || ch === 125 || ch === 93 || ch === 32 || ch === 9 || ch === 10 || ch === 13) break;
    i++;
  }
  return i > start ? i : -1;
}

function scanObjectStamps(text: Bytes, objStart: number): { readonly spans: readonly EnvelopeSpan[]; readonly end: number } | null {
  let i = skipWs(text, objStart + 1);
  if (text[i] === 125) return { spans: [], end: i + 1 };
  const spans: EnvelopeSpan[] = [];
  let seenAsOf = false;
  let seenReportedAt = false;
  while (i < text.length) {
    if (text[i] !== 34) return null;
    const keyStart = i;
    const keyEnd = scanStringEnd(text, i);
    if (keyEnd < 0) return null;
    for (let k = keyStart; k < keyEnd; k++) if (text[k] === 92) return null;
    i = skipWs(text, keyEnd);
    if (text[i] !== 58) return null;
    const valStart = skipWs(text, i + 1);
    const isAsOf = keyEnd - keyStart === AS_OF.length && standsAt(text, keyStart, AS_OF);
    if (isAsOf || (keyEnd - keyStart === REPORTED_AT.length && standsAt(text, keyStart, REPORTED_AT))) {
      if (isAsOf ? seenAsOf : seenReportedAt) return null;
      if (isAsOf) seenAsOf = true;
      else seenReportedAt = true;
      i = skipValue(text, valStart);
      if (i < 0) return null;
      if (text[valStart] === 34 && isPlainStampString(text, valStart, i))
        spans.push({ key: isAsOf ? 'asOf' : 'reportedAt', valStart, valEnd: i });
    } else {
      i = skipValue(text, valStart);
      if (i < 0) return null;
    }
    i = skipWs(text, i);
    const sep = text[i];
    if (sep === 44) {
      i = skipWs(text, i + 1);
      continue;
    }
    if (sep === 125) return { spans, end: i + 1 };
    return null;
  }
  return null;
}

function unwrapSingleObjectKey(text: Bytes, objStart: number, keyToken: Bytes): number {
  if (text[objStart] !== 123) return -1;
  let i = skipWs(text, objStart + 1);
  if (!standsAt(text, i, keyToken)) return -1;
  i = skipWs(text, i + keyToken.length);
  if (text[i] !== 58) return -1;
  return skipWs(text, i + 1);
}

/** Locates top-level `asOf` / `reportedAt` string literals (or `result.data.*` on tRPC) without parsing the payload. */
function findEnvelopeStamps(payload: Bytes, isTrpc: boolean): readonly EnvelopeSpan[] {
  const root = skipWs(payload, 0);
  if (payload[root] !== 123) return [];
  if (isTrpc) {
    const resultStart = unwrapSingleObjectKey(payload, root, RESULT);
    if (resultStart < 0) return [];
    const dataStart = unwrapSingleObjectKey(payload, resultStart, DATA);
    if (dataStart < 0 || payload[dataStart] !== 123) return [];
    const scanned = scanObjectStamps(payload, dataStart);
    if (!scanned) return [];
    const afterResult = skipWs(payload, scanned.end);
    if (payload[afterResult] !== 125) return [];
    const afterRoot = skipWs(payload, afterResult + 1);
    if (payload[afterRoot] !== 125) return [];
    return skipWs(payload, afterRoot + 1) === payload.length ? scanned.spans : [];
  }
  const scanned = scanObjectStamps(payload, root);
  if (!scanned) return [];
  return skipWs(payload, scanned.end) === payload.length ? scanned.spans : [];
}

/** The tag of an answer, and its two times word for word. `raw` is the answer as it was sent. */
function canonicalStamp(
  payload: string,
  raw: Buffer,
  isTrpc: boolean,
): { readonly etag: string; readonly asOfRaw?: string; readonly reportedAtRaw?: string } {
  // Bytes that are no text read differently as a string, and that string is what is passed on.
  const bytes = isUtf8(raw) ? raw : Buffer.from(payload);
  const spans = findEnvelopeStamps(bytes, isTrpc);
  const hash = createHash('sha256');
  let cursor = 0;
  let asOfRaw: string | undefined;
  let reportedAtRaw: string | undefined;
  for (const span of spans) {
    hash.update(bytes.subarray(cursor, span.valStart));
    // `<S>` is invalid JSON so it can never collide with null, numbers, booleans or missing keys.
    hash.update('<S>');
    cursor = span.valEnd;
    const time = bytes.toString('utf8', span.valStart, span.valEnd);
    if (span.key === 'asOf') asOfRaw = time;
    else reportedAtRaw = time;
  }
  hash.update(bytes.subarray(cursor));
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
    const { statusCode, headers, payload, rawPayload } = await app.inject({ method: 'GET', url, headers: req.headers });
    if (!/^application\/json\b/.test(String(headers['content-type'])) || payload === '') return 'null';
    if (statusCode !== 200) return `{"status":${statusCode},"body":${payload}}`;
    const { etag, asOfRaw, reportedAtRaw } = canonicalStamp(payload, rawPayload, url.startsWith('/trpc/'));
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
