import { promisify } from 'node:util';
import { brotliCompress, constants as zlibConstants, gzip } from 'node:zlib';
import type { FastifyInstance } from 'fastify';

const brotliAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

export type ResponseEncoding = 'br' | 'gzip';

export const DEFAULT_COMPRESS_MIN_BYTES = 1024;

const BROTLI_QUALITY = 4;
const GZIP_LEVEL = 5;

const COMPRESSIBLE_EXACT: ReadonlySet<string> = new Set(['application/json', 'application/javascript', 'application/xml', 'image/svg+xml']);

export function isCompressibleContentType(contentType: unknown): boolean {
  const raw = Array.isArray(contentType) ? contentType[0] : contentType;
  if (typeof raw !== 'string') return false;
  const mime = (raw.split(';')[0] ?? '').trim().toLowerCase();
  if (mime === '') return false;
  if (mime.startsWith('text/')) return true;
  if (COMPRESSIBLE_EXACT.has(mime)) return true;
  return mime.endsWith('+json') || mime.endsWith('+xml');
}

function qualityOf(params: readonly string[]): number {
  for (const part of params) {
    const trimmed = part.trim();
    if (!trimmed.toLowerCase().startsWith('q=')) continue;
    const parsed = Number(trimmed.slice(2).trim());
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) return 0;
    return parsed;
  }
  return 1;
}

export function selectResponseEncoding(acceptEncoding: string | string[] | undefined): ResponseEncoding | null {
  const raw = Array.isArray(acceptEncoding) ? acceptEncoding.join(',') : acceptEncoding;
  if (typeof raw !== 'string' || raw.trim() === '') return null;

  let brQ: number | null = null;
  let gzipQ: number | null = null;
  let starQ: number | null = null;

  for (const item of raw.split(',')) {
    const [rawToken, ...params] = item.split(';');
    const token = (rawToken ?? '').trim().toLowerCase();
    if (token === '') continue;
    const q = qualityOf(params);
    if (token === 'br') brQ = q;
    else if (token === 'gzip') gzipQ = q;
    else if (token === '*') starQ = q;
  }

  const effectiveBr = brQ ?? starQ ?? 0;
  const effectiveGzip = gzipQ ?? starQ ?? 0;
  if (effectiveBr <= 0 && effectiveGzip <= 0) return null;
  return effectiveBr >= effectiveGzip ? 'br' : 'gzip';
}

export function appendVary(existing: unknown, token: string): string {
  const lower = token.toLowerCase();
  const list = (Array.isArray(existing) ? existing.join(',') : typeof existing === 'string' ? existing : '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (list.some((part) => part.toLowerCase() === lower || part === '*')) return list.join(', ');
  list.push(token);
  return list.join(', ');
}

export async function compressBuffer(raw: Buffer, encoding: ResponseEncoding): Promise<Buffer> {
  if (encoding === 'br') {
    return brotliAsync(raw, {
      params: {
        [zlibConstants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY,
        [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_TEXT,
        [zlibConstants.BROTLI_PARAM_SIZE_HINT]: raw.byteLength,
      },
    });
  }
  return gzipAsync(raw, { level: GZIP_LEVEL });
}

export function registerResponseCompression(app: FastifyInstance, options: { readonly minBytes?: number } = {}): void {
  const minBytes = options.minBytes ?? DEFAULT_COMPRESS_MIN_BYTES;

  app.addHook('onSend', async (req, reply, payload) => {
    if (req.method === 'HEAD' || reply.statusCode === 204 || reply.statusCode === 304) return payload;
    if (reply.getHeader('content-encoding') !== undefined) return payload;
    if (!isCompressibleContentType(reply.getHeader('content-type'))) return payload;

    let raw: Buffer;
    if (Buffer.isBuffer(payload)) {
      if (payload.byteLength < minBytes) return payload;
      raw = payload;
    } else if (typeof payload === 'string') {
      const byteLength = Buffer.byteLength(payload, 'utf8');
      if (byteLength < minBytes) return payload;
      raw = Buffer.from(payload, 'utf8');
    } else {
      return payload;
    }

    const encoding = selectResponseEncoding(req.headers['accept-encoding']);
    if (encoding === null) return payload;

    const compressed = await compressBuffer(raw, encoding);
    if (compressed.byteLength >= raw.byteLength) return payload;

    reply.header('content-encoding', encoding);
    reply.header('vary', appendVary(reply.getHeader('vary'), 'accept-encoding'));
    reply.removeHeader('content-length');
    return compressed;
  });
}
