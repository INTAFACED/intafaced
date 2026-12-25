import { Writable } from 'node:stream';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { registerAccountCallLog, rememberCaller } from './account-call-log.js';

function makeApp(options: { readonly dedupeGetMs?: number; readonly clock?: () => number } = {}) {
  const lines: Record<string, unknown>[] = [];
  const stream = new Writable({
    write(chunk, _enc, done) {
      for (const raw of String(chunk).split('\n').filter(Boolean)) {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        if (parsed.msg === 'edge.account_call') lines.push(parsed);
      }
      done();
    },
  });
  const app = Fastify({ logger: { level: 'info', stream } });
  registerAccountCallLog(app, options);
  return { app, lines };
}

describe('svc-edge account-call-log tRPC batch unpacking', () => {
  // Catches: a failing procedure inside a 207 Multi-Status tRPC batch hiding behind a 207 status and comma-joined path in beta-testers reports.
  it('unpacks a mixed 207 tRPC batch into one log line per procedure with its own status and error code', async () => {
    let now = 1_000;
    const { app, lines } = makeApp({ dedupeGetMs: 60_000, clock: () => now });
    app.get('/api/*', async (req, reply) => {
      rememberCaller(req, { userId: 'user-1', kid: null });
      return reply
        .code(207)
        .type('application/json')
        .send(
          JSON.stringify([
            { result: { data: { handle: 'alice' } } },
            { error: { message: 'denied', code: -32003, data: { code: 'FORBIDDEN', httpStatus: 403, intafacedCode: 'scope.denied' } } },
            {
              error: {
                message: 'boom',
                code: -32603,
                data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500, appCode: 'identity.devices_failed' },
              },
            },
          ]),
        );
    });

    await app.inject({ method: 'GET', url: '/api/identity/trpc/identity.me,devices.list,passkeys.list?batch=1' });
    expect(lines).toMatchObject([
      { accountId: 'user-1', method: 'GET', path: '/api/identity/trpc/identity.me', status: 200, code: null },
      { accountId: 'user-1', method: 'GET', path: '/api/identity/trpc/devices.list', status: 403, code: 'scope.denied' },
      { accountId: 'user-1', method: 'GET', path: '/api/identity/trpc/passkeys.list', status: 500, code: 'identity.devices_failed' },
    ]);

    // A repeated batch within dedupeGetMs suppresses the 200 item but never suppresses the failing items.
    now += 5_000;
    await app.inject({ method: 'GET', url: '/api/identity/trpc/identity.me,devices.list,passkeys.list?batch=1' });
    expect(lines).toHaveLength(5);
    expect(lines.slice(3)).toMatchObject([
      { path: '/api/identity/trpc/devices.list', status: 403, code: 'scope.denied' },
      { path: '/api/identity/trpc/passkeys.list', status: 500, code: 'identity.devices_failed' },
    ]);
    await app.close();
  });

  // Catches: an all-error tRPC batch (e.g. 401 or 500 JSON array) losing per-procedure attribution or dropping error codes because replyErrorCode only reads JSON objects.
  it('unpacks a batch where every item fails and falls back to one line on non-array edge refusals', async () => {
    const { app, lines } = makeApp();
    app.get('/api/identity/trpc/*', async (req, reply) => {
      rememberCaller(req, { userId: 'user-2', kid: null });
      if (req.url.includes('edge_down')) {
        return reply.code(503).send({ code: 'edge.authority_unavailable', message: 'away' });
      }
      return reply
        .code(401)
        .type('application/json')
        .send(
          JSON.stringify([
            {
              error: { message: 'expired', code: -32001, data: { code: 'UNAUTHORIZED', httpStatus: 401, intafacedCode: 'token.expired' } },
            },
            {
              error: { message: 'expired', code: -32001, data: { code: 'UNAUTHORIZED', httpStatus: 401, intafacedCode: 'token.expired' } },
            },
          ]),
        );
    });

    await app.inject({ method: 'GET', url: '/api/identity/trpc/identity.me,sessions.list?batch=1' });
    expect(lines).toMatchObject([
      { accountId: 'user-2', method: 'GET', path: '/api/identity/trpc/identity.me', status: 401, code: 'token.expired' },
      { accountId: 'user-2', method: 'GET', path: '/api/identity/trpc/sessions.list', status: 401, code: 'token.expired' },
    ]);

    await app.inject({ method: 'GET', url: '/api/identity/trpc/identity.me,edge_down?batch=1' });
    expect(lines[2]).toMatchObject({
      accountId: 'user-2',
      method: 'GET',
      path: '/api/identity/trpc/identity.me,edge_down',
      status: 503,
      code: 'edge.authority_unavailable',
    });
    await app.close();
  });
});
