import { globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loggedRequest, quietFastifyLogController } from './fastify-log-controller.js';

type FakeReq = { readonly url: string };
type FakeReply = { readonly statusCode: number };

class FakeLogController {
  readonly disableRequestLogging: boolean;
  readonly events: string[] = [];

  constructor(options?: { readonly disableRequestLogging?: boolean }) {
    this.disableRequestLogging = options?.disableRequestLogging ?? false;
  }

  incomingRequest(request: FakeReq, _reply: FakeReply): void {
    if (this.disableRequestLogging) return;
    this.events.push(`incoming:${request.url}`);
  }

  requestCompleted(error: Error | null | undefined, request: FakeReq, reply: FakeReply): void {
    if (this.disableRequestLogging) return;
    this.events.push(error ? `completed:err:${request.url}:${reply.statusCode}` : `completed:${request.url}:${reply.statusCode}`);
  }

  defaultErrorLog(error: Error, request: FakeReq, reply: FakeReply): void {
    if (this.disableRequestLogging) return;
    this.events.push(`defaultError:${request.url}:${reply.statusCode}:${error.message}`);
  }

  routeNotFound(request: FakeReq, _reply: FakeReply): void {
    if (this.disableRequestLogging) return;
    this.events.push(`notFound:${request.url}`);
  }
}

describe('quietFastifyLogController', () => {
  it('returns an instance of the supplied LogController with disableRequestLogging kept false', () => {
    const controller = quietFastifyLogController(FakeLogController);
    expect(controller).toBeInstanceOf(FakeLogController);
    expect(controller.disableRequestLogging).toBe(false);
  });

  it('quiets incoming requests, 404s, and <500 completions while preserving 5xx and error logs', () => {
    const controller = quietFastifyLogController(FakeLogController);

    controller.incomingRequest({ url: '/health' }, { statusCode: 200 });
    controller.requestCompleted(null, { url: '/health' }, { statusCode: 200 });
    controller.requestCompleted(undefined, { url: '/trpc/foo' }, { statusCode: 400 });
    controller.routeNotFound({ url: '/missing' }, { statusCode: 404 });
    expect(controller.events).toEqual([]);

    controller.requestCompleted(null, { url: '/ready' }, { statusCode: 503 });
    controller.requestCompleted(new Error('reset'), { url: '/trpc/bar' }, { statusCode: 200 });
    controller.defaultErrorLog(new Error('boom'), { url: '/boom' }, { statusCode: 500 });

    expect(controller.events).toEqual(['completed:/ready:503', 'completed:err:/trpc/bar:200', 'defaultError:/boom:500:boom']);
  });
});

describe('loggedRequest', () => {
  // Keeps: a log line is about the call, never about the person.
  it('says which call it was and not what was asked for', () => {
    const line = (url: string, route?: string) => JSON.stringify(loggedRequest({ method: 'GET', url, routeOptions: { url: route } }));
    expect(line('/trpc/people.find?input=anna', '/trpc/:path')).toBe('{"method":"GET","route":"/trpc/people.find"}');
    expect(line('/v1/links/hY7kQ2mN?token=planted', '/v1/links/:code')).toBe('{"method":"GET","route":"/v1/links/:code"}');
    expect(line('/hY7kQ2mN')).toBe('{"method":"GET"}');
  });

  it('every service that writes a log has chosen what it keeps of a call', () => {
    const services = fileURLToPath(new URL('../../../services/', import.meta.url));
    const without = globSync('*/src/**/*.ts', { cwd: services })
      .filter((file) => !/test/.test(file))
      .filter((file) => /\blogger: [^;]*?level: /.test(readFileSync(services + file, 'utf8')))
      .filter(
        (file) => !/serializers: /.test(readFileSync(services + file, 'utf8')) && /\bFastify\(/.test(readFileSync(services + file, 'utf8')),
      );
    expect(without).toEqual([]);
  });
});
