import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { registerCors, type OriginAllowlist } from './cors.js';
import { markProxied, registerReplyEnvelope, REQUEST_ID_OPTIONS } from './reply-envelope.js';
import { registerResponseCompression } from './response-compression.js';

const allowlist: OriginAllowlist = {
  origins: ['https://app.example.com'],
  configured: true,
  source: 'configured',
  summary: 'test',
};

const apps: FastifyInstance[] = [];
afterEach(async () => {
  while (apps.length) await apps.pop()!.close();
});

async function buildApp() {
  const app = Fastify({ logger: false, ...REQUEST_ID_OPTIONS });
  apps.push(app);
  registerReplyEnvelope(app);
  registerCors(app, allowlist);
  await app.register(async (api) => {
    registerResponseCompression(api);
    api.get('/api/large-json', async (_req, reply) => {
      const payload = Buffer.from(
        JSON.stringify({ markets: Array.from({ length: 60 }, (_, i) => ({ symbol: `COIN${i}-PERP`, mark: '61234.50' })) }),
        'utf8',
      );
      return reply.header('content-type', 'application/json; charset=utf-8').send(payload);
    });
    api.get('/api/small-json', async (_req, reply) =>
      reply.header('content-type', 'application/json; charset=utf-8').send(Buffer.from('{"ok":true}', 'utf8')),
    );
    api.get('/api/binary', async (_req, reply) => reply.header('content-type', 'application/gzip').send(Buffer.alloc(4096, 0x61)));
    api.get('/api/large-error', async (req, reply) => {
      markProxied(req);
      return reply
        .code(400)
        .header('content-type', 'application/json; charset=utf-8')
        .send(JSON.stringify({ error: 'Invalid input', detail: 'x'.repeat(2048) }));
    });
  });
  return app;
}

describe('registerResponseCompression', () => {
  it('compresses large JSON with brotli or gzip and preserves exact bytes and Vary: origin', async () => {
    const app = await buildApp();
    const raw = await app.inject({ method: 'GET', url: '/api/large-json' });
    expect(raw.headers['content-encoding']).toBeUndefined();
    expect(raw.headers.vary).toBe('origin');

    const br = await app.inject({ method: 'GET', url: '/api/large-json', headers: { 'accept-encoding': 'gzip, deflate, br' } });
    expect(br.headers['content-encoding']).toBe('br');
    expect(br.headers.vary).toBe('origin, accept-encoding');
    expect(br.rawPayload.byteLength).toBeLessThan(raw.rawPayload.byteLength / 3);
    expect(brotliDecompressSync(br.rawPayload).toString('utf8')).toBe(raw.body);

    const gz = await app.inject({ method: 'GET', url: '/api/large-json', headers: { 'accept-encoding': 'gzip, deflate' } });
    expect(gz.headers['content-encoding']).toBe('gzip');
    expect(gz.headers.vary).toBe('origin, accept-encoding');
    expect(gz.rawPayload.byteLength).toBeLessThan(raw.rawPayload.byteLength / 3);
    expect(gunzipSync(gz.rawPayload).toString('utf8')).toBe(raw.body);
  });
});
