import { Writable } from 'node:stream';
import Fastify, { LogController } from 'fastify';
import { quietFastifyLogController } from '@intafaced/telemetry';
import { describe, expect, it } from 'vitest';

describe('quietFastifyLogController with Fastify 5.12', () => {
  it('quiets <500 access logs while keeping 5xx responses and uncaught defaultErrorLog intact', async () => {
    const lines: Record<string, unknown>[] = [];
    const stream = new Writable({
      write(chunk, _enc, done) {
        for (const raw of String(chunk).split('\n').filter(Boolean)) {
          lines.push(JSON.parse(raw) as Record<string, unknown>);
        }
        done();
      },
    });

    const app = Fastify({
      logger: { level: 'info', stream },
      logController: quietFastifyLogController(LogController),
    });

    app.get('/health', async () => ({ ok: true }));
    app.get('/bad-request', async (_req, reply) => reply.code(400).send({ code: 'bad' }));
    app.get('/unavailable', async (_req, reply) => reply.code(503).send({ ready: false }));
    app.get('/boom', async () => {
      throw new Error('boom');
    });

    expect((await app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/bad-request' })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/not-a-route' })).statusCode).toBe(404);
    expect(lines).toEqual([]);

    expect((await app.inject({ method: 'GET', url: '/unavailable' })).statusCode).toBe(503);
    expect(lines.filter((l) => l.msg === 'request completed')).toHaveLength(1);

    expect((await app.inject({ method: 'GET', url: '/boom' })).statusCode).toBe(500);
    expect(lines.some((l) => l.level === 50 && l.msg === 'boom')).toBe(true);
    expect(lines.filter((l) => l.msg === 'request completed')).toHaveLength(2);

    await app.close();
  });
});
