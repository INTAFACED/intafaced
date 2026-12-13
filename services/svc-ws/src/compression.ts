import zlib from 'node:zlib';
import type { FastifyInstance } from 'fastify';
import type { PerMessageDeflateOptions } from 'ws';

const HTTP_COMPRESS_MIN_BYTES = 256;

export const PUBLIC_WS_DEFLATE_OPTIONS: PerMessageDeflateOptions = {
  zlibDeflateOptions: { level: 3, memLevel: 7, windowBits: 13 },
  zlibInflateOptions: { chunkSize: 10 * 1024 },
  clientNoContextTakeover: true,
  serverNoContextTakeover: false,
  serverMaxWindowBits: 13,
  concurrencyLimit: 10,
  threshold: 256,
};

function selectEncoding(acceptEncoding: string | string[] | undefined): 'br' | 'gzip' | null {
  const header = Array.isArray(acceptEncoding) ? acceptEncoding.join(',') : (acceptEncoding ?? '');
  if (!header) return null;
  const lower = header.toLowerCase();
  if (/\bbr\b/.test(lower) && !/\bbr\s*;\s*q\s*=\s*0(?:\.0+)?\b/.test(lower)) return 'br';
  if (/\bgzip\b/.test(lower) && !/\bgzip\s*;\s*q\s*=\s*0(?:\.0+)?\b/.test(lower)) return 'gzip';
  return null;
}

function isCompressibleJson(contentType: string | number | string[] | undefined): boolean {
  const value = Array.isArray(contentType) ? contentType.join(',') : String(contentType ?? '');
  return value.toLowerCase().includes('application/json');
}

export function registerHttpCompression(app: FastifyInstance, enabled: () => boolean): void {
  app.addHook('onSend', async (req, reply, payload) => {
    if (!enabled()) return payload;
    if (reply.getHeader('content-encoding') !== undefined) return payload;
    if (!isCompressibleJson(reply.getHeader('content-type'))) return payload;
    const encoding = selectEncoding(req.headers['accept-encoding']);
    if (!encoding) return payload;

    const raw =
      typeof payload === 'string'
        ? Buffer.from(payload, 'utf8')
        : Buffer.isBuffer(payload)
          ? payload
          : payload instanceof Uint8Array
            ? Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength)
            : null;
    if (raw === null || raw.byteLength < HTTP_COMPRESS_MIN_BYTES) return payload;

    const compressed =
      encoding === 'br'
        ? zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } })
        : zlib.gzipSync(raw, { level: 5 });
    if (compressed.byteLength >= raw.byteLength) return payload;

    reply.removeHeader('content-length');
    reply.header('content-encoding', encoding);
    const existingVary = reply.getHeader('vary');
    if (existingVary === undefined) {
      reply.header('vary', 'Accept-Encoding');
    } else if (!String(existingVary).toLowerCase().includes('accept-encoding')) {
      reply.header('vary', `${String(existingVary)}, Accept-Encoding`);
    }
    return compressed;
  });
}
