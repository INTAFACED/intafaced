import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMatchingClient, MatchingNoBookError } from './matching-client.js';

const SECRET = 'matching-client-test-secret-at-least-32-chars';
const MARKET = '00000000-0000-4000-8000-000000000001';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('MatchingClient depth limit refuse-closed', () => {
  it('explicit 1 hits matching as ?limit=1', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: Parameters<typeof fetch>[0]) => {
        calls.push(String(input));
        return new Response('not found', { status: 404 });
      }),
    );
    const client = createMatchingClient('http://matching:4005', SECRET, undefined);
    await expect(client.depth(MARKET, 1)).rejects.toBeInstanceOf(MatchingNoBookError);
    expect(calls[0]).toContain('limit=1');
  });
});
