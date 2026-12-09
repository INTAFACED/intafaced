import { afterEach, describe, expect, it, vi } from 'vitest';
import { payCall, type PayCallContext } from './pay-call';

const ctx: PayCallContext = {
  session: {
    userId: '11111111-1111-4111-8111-111111111111',
    accessToken: 'founder-access-token',
    refreshToken: 'r',
    expiresAt: '2030-01-01T00:00:00.000Z',
    issuedAt: '2026-01-01T00:00:00.000Z',
    csrf: 'c'.repeat(43),
  },
  config: { origin: 'https://admin.example', edgeUrl: 'http://edge:4000', key: Buffer.alloc(32, 1) },
};
const identity = (x: unknown) => x as { n: number } | null;

afterEach(() => vi.unstubAllGlobals());
const stub = (res: Response | Error) => {
  const fn = vi.fn(async () => {
    if (res instanceof Error) throw res;
    return res;
  });
  vi.stubGlobal('fetch', fn);
  return fn;
};

describe('payCall', () => {
  // A connection that fails while the body is still arriving is a transport failure, not an unknown shape.
  const interrupted = () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new DOMException('The response was aborted', 'AbortError'));
        },
      }),
      { status: 200, headers: { 'x-request-id': 'req-1' } },
    );

  it('reads an interrupted merchant metrics response as unavailable', async () => {
    stub(interrupted());
    const result = await payCall(ctx, 'founderAdmin.metrics.global', 'GET', { window: { kind: 'preset', preset: 'today' } }, identity);
    expect(result).toEqual({ kind: 'unavailable', uncertain: false, requestId: 'req-1' });
  });

  it('a write whose answer is cut off mid-body is unavailable and uncertain: it may have been applied', async () => {
    stub(interrupted());
    expect(await payCall(ctx, 'x', 'POST', {}, identity)).toEqual({ kind: 'unavailable', uncertain: true, requestId: 'req-1' });
  });

  it('a body that arrives whole but is not JSON stays invalid', async () => {
    stub(new Response('<html>not json</html>', { status: 200, headers: { 'x-request-id': 'req-1' } }));
    expect(await payCall(ctx, 'x', 'GET', {}, identity)).toEqual({ kind: 'invalid', requestId: 'req-1' });
  });
});
