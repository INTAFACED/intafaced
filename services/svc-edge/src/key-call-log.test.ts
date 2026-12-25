import { Writable } from 'node:stream';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { ApiKeyCallRecordInput } from '@intafaced/contracts/api-keys';
import { MAX_IN_FLIGHT_KEY_CALL_REPORTS, presentedKeyHash, registerKeyCallLog, type reportKeyCall } from './key-call-log.js';

const KEY_BEARER = 'Bearer ifc_test_key_material_0000000000';
const OWNERSHIP_SECRET = 'test-secret-identity-ownership-32-chars';

interface DeferredReport {
  readonly report: ApiKeyCallRecordInput;
  readonly resolve: (recorded: boolean) => void;
  readonly reject: (err: Error) => void;
}

function flushTurn(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

async function makeApp(options: {
  readonly identityOwnershipSecret?: string | undefined;
  readonly maxInFlight?: number;
  readonly reportCall: typeof reportKeyCall;
}) {
  const lines: Record<string, unknown>[] = [];
  const stream = new Writable({
    write(chunk, _enc, done) {
      for (const raw of String(chunk).split('\n').filter(Boolean)) {
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed === 'object' && parsed !== null) {
          lines.push(Object.fromEntries(Object.entries(parsed)));
        }
      }
      done();
    },
  });
  const app = Fastify({ logger: { level: 'warn', stream } });
  await app.register(async (api) => {
    registerKeyCallLog(api, {
      identityUrl: 'http://identity.test',
      identityOwnershipSecret: options.identityOwnershipSecret,
      maxInFlight: options.maxInFlight,
      reportCall: options.reportCall,
    });
    api.get('/api/v1/ok', async () => ({ ok: true }));
    api.post('/api/v1/fail', async (_req, reply) => reply.code(422).send({ code: 'trade.bad_qty', error: 'bad qty' }));
    api.get('/api/v1/buffer-fail', async (_req, reply) =>
      reply.code(503).header('content-type', 'application/json').send(Buffer.from('{"code":"edge.upstream_unavailable"}')),
    );
  });
  return { app, lines };
}

describe('svc-edge async key call log', () => {
  it('defaults the in-flight cap to 64', () => {
    expect(MAX_IN_FLIGHT_KEY_CALL_REPORTS).toBe(64);
  });

  it('returns from onSend without waiting on reportKeyCall, captures errorCode from payload, and drains on close', async () => {
    const pending: DeferredReport[] = [];
    const { app } = await makeApp({
      identityOwnershipSecret: OWNERSHIP_SECRET,
      reportCall: ({ report }) =>
        new Promise<boolean>((resolve, reject) => {
          pending.push({ report, resolve, reject });
        }),
    });

    const first = await app.inject({
      method: 'POST',
      url: '/api/v1/fail?symbol=BTC-USDT',
      headers: { authorization: KEY_BEARER },
    });
    const second = await app.inject({
      method: 'GET',
      url: '/api/v1/buffer-fail',
      headers: { authorization: KEY_BEARER },
    });

    expect(first.statusCode).toBe(422);
    expect(second.statusCode).toBe(503);
    expect(pending).toHaveLength(2);
    expect(pending[0]?.report).toMatchObject({
      keyHash: presentedKeyHash(KEY_BEARER),
      method: 'POST',
      path: '/api/v1/fail',
      status: 422,
      errorCode: 'trade.bad_qty',
    });
    expect(pending[1]?.report).toMatchObject({
      keyHash: presentedKeyHash(KEY_BEARER),
      method: 'GET',
      path: '/api/v1/buffer-fail',
      status: 503,
      errorCode: 'edge.upstream_unavailable',
    });

    let closed = false;
    const closing = app.close().then(() => {
      closed = true;
    });
    await flushTurn();
    expect(closed).toBe(false);

    for (const item of pending) item.resolve(true);
    await closing;
    expect(closed).toBe(true);
  });

  it('caps in-flight reports, warns when dropped, and resumes after slots free up', async () => {
    const pending: DeferredReport[] = [];
    const { app, lines } = await makeApp({
      identityOwnershipSecret: OWNERSHIP_SECRET,
      maxInFlight: 2,
      reportCall: ({ report }) =>
        new Promise<boolean>((resolve, reject) => {
          pending.push({ report, resolve, reject });
        }),
    });

    await app.inject({ method: 'GET', url: '/api/v1/ok', headers: { authorization: KEY_BEARER } });
    await app.inject({ method: 'GET', url: '/api/v1/ok', headers: { authorization: KEY_BEARER } });
    await app.inject({ method: 'GET', url: '/api/v1/ok', headers: { authorization: KEY_BEARER } });

    expect(pending).toHaveLength(2);
    expect(lines.some((line) => line.msg === 'edge: key call report dropped' && line.maxInFlight === 2)).toBe(true);

    pending.shift()?.resolve(true);
    await flushTurn();

    await app.inject({ method: 'GET', url: '/api/v1/ok', headers: { authorization: KEY_BEARER } });
    expect(pending).toHaveLength(2);

    for (const item of pending) item.resolve(true);
    await app.close();
  });

  it('warns on unrecorded or rejected reports and skips non-api-key requests', async () => {
    let calls = 0;
    const { app, lines } = await makeApp({
      identityOwnershipSecret: OWNERSHIP_SECRET,
      reportCall: async () => {
        calls += 1;
        if (calls === 1) return false;
        throw new Error('identity unreachable');
      },
    });

    expect((await app.inject({ method: 'GET', url: '/api/v1/ok' })).statusCode).toBe(200);
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/ok', headers: { authorization: 'Bearer header.payload.sig' } })).statusCode,
    ).toBe(200);
    expect(calls).toBe(0);

    expect((await app.inject({ method: 'GET', url: '/api/v1/ok', headers: { authorization: KEY_BEARER } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/v1/ok', headers: { authorization: KEY_BEARER } })).statusCode).toBe(200);

    await app.close();

    expect(calls).toBe(2);
    expect(lines.filter((line) => line.msg === 'edge: key call not recorded')).toHaveLength(2);
  });

  it('registers no report hook when identityOwnershipSecret is unset', async () => {
    let calls = 0;
    const { app } = await makeApp({
      identityOwnershipSecret: undefined,
      reportCall: async () => {
        calls += 1;
        return true;
      },
    });

    expect((await app.inject({ method: 'GET', url: '/api/v1/ok', headers: { authorization: KEY_BEARER } })).statusCode).toBe(200);
    await app.close();
    expect(calls).toBe(0);
  });
});
