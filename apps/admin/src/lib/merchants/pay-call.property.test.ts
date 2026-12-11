import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fromFailure } from './bff';
import { reviewKybDocument, sendKybRequest } from './kyb-review-client';
import { payCall, type PayCallContext } from './pay-call';

// A merchant write whose answer never came may have been applied, so the console never tells the operator
// "Nothing was saved" (they would send it again); a read saves nothing, so its lost answer still says so; and a
// definite, typed refusal stays that refusal, never an unknown.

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

/** An answer that never came, or came as nothing the console can read as a definite outcome. */
type Lost =
  | { readonly kind: 'thrown'; readonly error: () => Error }
  | { readonly kind: 'untyped'; readonly status: number; readonly body: string }
  | { readonly kind: 'cut'; readonly status: number };

const thrown = fc.constantFrom<() => Error>(
  () => new DOMException('The operation was aborted due to timeout', 'TimeoutError'),
  () => new DOMException('This operation was aborted', 'AbortError'),
  () => new TypeError('fetch failed'),
  () => new Error('read ECONNRESET'),
);
const untypedBody = fc.oneof(
  fc.constantFrom('', 'bad gateway', '<html><body>502 Bad Gateway</body></html>', '{"error":'),
  fc
    .constantFrom('INTERNAL_SERVER_ERROR', 'TIMEOUT', 'BAD_GATEWAY')
    .map((code) => JSON.stringify({ error: { message: 'upstream failed', code: -32603, data: { code } } })),
);
const lost: fc.Arbitrary<Lost> = fc.oneof(
  thrown.map((error) => ({ kind: 'thrown' as const, error })),
  fc.record({
    kind: fc.constant('untyped' as const),
    status: fc.integer({ min: 500, max: 599 }).filter((s) => s !== 501),
    body: untypedBody,
  }),
  fc.record({ kind: fc.constant('cut' as const), status: fc.integer({ min: 200, max: 599 }) }),
);

function answer(l: Lost): Response {
  if (l.kind === 'thrown') throw l.error();
  const headers = { 'x-request-id': 'req-1' };
  if (l.kind === 'untyped') return new Response(l.body, { status: l.status, headers });
  const body = new ReadableStream({
    start(controller) {
      controller.error(new DOMException('The response was aborted', 'AbortError'));
    },
  });
  return new Response(body, { status: l.status, headers });
}

const NOTHING_HAPPENED = /nothing was (saved|changed)/i;

async function operatorSees(method: 'GET' | 'POST', reply: () => Response) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => reply()),
  );
  const result = await payCall(ctx, 'founderAdmin.changes.submit', method, { a: 1 }, identity);
  if (result.kind === 'ok') throw new Error('expected a failure');
  const response = fromFailure(result);
  const body = (await response.json()) as { refusal: { title: string; body: string; next: string; code: string | null } };
  return { result, status: response.status, refusal: body.refusal };
}

const typedCode = fc.stringMatching(/^[a-z]{2,8}\.[a-z_]{2,16}$/).filter((c) => c !== 'pay.not_built' && c !== 'pay.merchant_not_found');

describe('a merchant write whose answer never came is never reported as not saved', () => {
  // Catches: a lost or unreadable answer to a write (timeout, abort, network error, untyped 5xx, a body cut off) being
  // shown as "Nothing was saved", on the server hop or in the browser client, so the operator sends it again and the
  // change lands twice; and a typed refusal being blurred into an unknown. Example tests pin one transport failure on
  // one hop each, so a failure shape or a hop they do not name slips past them.
  it('the BFF and the browser hops keep a lost write unknown, a lost read unsaved and a typed refusal definite', async () => {
    const lostOnTheBff = fc.asyncProperty(fc.constantFrom<'GET' | 'POST'>('POST', 'GET'), lost, async (method, l) => {
      const { result, status, refusal } = await operatorSees(method, () => answer(l));
      expect(result.kind).toBe('unavailable');
      expect(status).toBe(503);
      if (method === 'POST') {
        expect(`${refusal.title} ${refusal.body} ${refusal.next}`).not.toMatch(NOTHING_HAPPENED);
        expect(refusal.body).toBe('This may or may not have been saved.');
        expect(refusal.next).toBe('Check before sending it again.');
        expect(result).toMatchObject({ uncertain: true });
      } else {
        expect(refusal.body).toBe('Nothing was saved.');
        expect(result).not.toMatchObject({ uncertain: true });
      }
    });

    const typedRefusal = fc.asyncProperty(
      fc.constantFrom<'GET' | 'POST'>('GET', 'POST'),
      fc.constantFrom(400, 409, 412, 422, 429),
      typedCode,
      async (method, status, code) => {
        const reply = () =>
          Response.json(
            { error: { message: `${code}: refused`, code: -32603, data: { code: 'BAD_REQUEST', httpStatus: status, cause: { code } } } },
            { status, headers: { 'x-request-id': 'req-1' } },
          );
        const seen = await operatorSees(method, reply);
        expect(seen.result).toMatchObject({ kind: 'refused', refusal: { code, status }, requestId: 'req-1' });
        expect(seen.status).toBe(status);
        expect(seen.refusal.code).toBe(code);
      },
    );

    const session = () => Response.json({ csrf: 'c'.repeat(43) });
    const browserWrite = fc.constantFrom<() => Promise<{ ok: boolean; body?: string; next?: string }>>(
      () => reviewKybDocument({ applicationId: 'a-1', documentId: 'd-1', verdict: 'accepted' }),
      () => sendKybRequest({ action: 'create', merchantId: 'm-1', text: 'Send the lease', dueAt: '2027-01-01T00:00:00.000Z' }),
      () => sendKybRequest({ action: 'close', requestId: 'r-1', note: 'received' }),
    );
    const lostInTheBrowser = fc.asyncProperty(browserWrite, lost, async (write, l) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => (url === '/api/session' ? session() : answer(l))),
      );
      const reply = await write();
      expect(reply.ok).toBe(false);
      expect(`${reply.body} ${reply.next}`).not.toMatch(NOTHING_HAPPENED);
    });

    await fc.assert(lostOnTheBff, { includeErrorInReport: true });
    await fc.assert(typedRefusal, { includeErrorInReport: true });
    await fc.assert(lostInTheBrowser, { includeErrorInReport: true });
  });
});
