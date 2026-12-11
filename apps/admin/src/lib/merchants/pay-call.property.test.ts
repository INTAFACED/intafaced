import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { payCall, type PayCallContext } from './pay-call';

// A read whose answer is cut off mid-body is a failed read, not an answer: whatever status line and bytes arrived before
// the cut, the panel says the service is unavailable (and, for a write, that it may have been applied), never that the
// service sent something unreadable, refused, or forbade it.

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

/** Bytes that arrive before the connection drops: nothing, junk, a cut tRPC answer, or a whole one with the end lost. */
const arrived = fc.oneof(
  fc.array(fc.string(), { maxLength: 4 }),
  fc
    .tuple(
      fc.oneof(
        fc.jsonValue().map((data) => JSON.stringify({ result: { data } })),
        fc
          .constantFrom('pay.not_built', 'pay.merchant_not_found', 'operator.denied', 'registries.version_conflict')
          .map((code) => JSON.stringify({ error: { message: code, code: -32603, data: { code: 'FORBIDDEN', cause: { code } } } })),
      ),
      fc.nat(),
    )
    .map(([text, cut]) => [text.slice(0, cut % (text.length + 1))]),
);

const cutOff = fc.record({
  method: fc.constantFrom('GET' as const, 'POST' as const),
  status: fc.integer({ min: 200, max: 599 }).filter((s) => s !== 204 && s !== 205 && s !== 304),
  requestId: fc.option(fc.stringMatching(/^[a-z0-9-]{1,24}$/), { nil: null }),
  chunks: arrived,
  error: fc.constantFrom(
    () => new DOMException('The response was aborted', 'AbortError'),
    () => new DOMException('The operation timed out', 'TimeoutError'),
    () => new TypeError('terminated'),
  ),
});

afterEach(() => vi.unstubAllGlobals());

describe('payCall: a read cut off mid-body', () => {
  it('is unavailable, uncertain only for a write, and keeps its request id', async () => {
    await fc.assert(
      fc.asyncProperty(cutOff, async ({ method, status, requestId, chunks, error }) => {
        const bytes = chunks.map((c) => new TextEncoder().encode(c));
        let sent = 0;
        const body = new ReadableStream<Uint8Array>({
          pull(controller) {
            const next = bytes[sent++];
            if (next) controller.enqueue(next);
            else controller.error(error());
          },
        });
        const headers: Record<string, string> = requestId === null ? {} : { 'x-request-id': requestId };
        vi.stubGlobal('fetch', async () => new Response(body, { status, headers }));
        const result = await payCall(ctx, 'founderAdmin.metrics.global', method, {}, (raw) => raw);
        expect(result).toEqual({ kind: 'unavailable', uncertain: method === 'POST', requestId });
      }),
      { includeErrorInReport: true },
    );
  });
});
