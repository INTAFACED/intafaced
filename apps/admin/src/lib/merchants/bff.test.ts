import { afterEach, describe, expect, it, vi } from 'vitest';
import { payCall, type PayCallContext } from './pay-call';
import { fromFailure } from './bff';

// #8842: a merchant write whose answer never came may have been applied, so the operator is never told "Nothing was saved".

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

async function operatorMessage(method: 'GET' | 'POST', answer: () => Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn(answer));
  const result = await payCall(ctx, 'founderAdmin.changes.submit', method, { a: 1 }, identity);
  if (result.kind === 'ok') throw new Error('expected a failure');
  const response = fromFailure(result);
  return {
    status: response.status,
    body: (await response.json()) as { ok: false; refusal: { title: string; body: string; next: string } },
  };
}

const timeout = async (): Promise<Response> => {
  throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
};

describe('a merchant write whose answer never came (#8842)', () => {
  it('a timed-out POST tells the operator it may or may not have been saved', async () => {
    const { body } = await operatorMessage('POST', timeout);
    expect(body.refusal.body).toBe('This may or may not have been saved.');
    expect(body.refusal.next).toBe('Check before sending it again.');
    expect(JSON.stringify(body)).not.toContain('Nothing was saved');
  });

  it('a POST answered by an untyped 5xx is also outcome unknown', async () => {
    const { body } = await operatorMessage('POST', async () => new Response('bad gateway', { status: 502 }));
    expect(body.refusal.body).toBe('This may or may not have been saved.');
  });

  it('a timed-out read still says nothing was saved, since a read saves nothing', async () => {
    const { status, body } = await operatorMessage('GET', timeout);
    expect(status).toBe(503);
    expect(body.refusal.body).toBe('Nothing was saved.');
  });
});
