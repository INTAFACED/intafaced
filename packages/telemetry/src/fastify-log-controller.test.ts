import { describe, expect, it } from 'vitest';
import { quietFastifyLogController } from './fastify-log-controller.js';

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
