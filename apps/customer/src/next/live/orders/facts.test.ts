import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { venueApi } from '../../../features/trade/venue-api';
import type { VenueUp } from '../../../features/trade/plain';
import { createApiClient } from '../../../shared/api';
import { inCompany } from '../../../shared/together';
import { readFacts } from './facts';

const OWNER = '0x00000000000000000000000000000000000000f1';
const status = { up: true, builder: { address: OWNER, feeBps: '1' } } as unknown as VenueUp;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const asked = async (signal?: AbortSignal) => {
  const urls: string[] = [];
  const fetch = vi.fn(async (url: string | URL | Request) => {
    const { pathname, searchParams } = new URL(String(url), 'https://here.test');
    // Which exchange this is: asked now and then for the whole page, before any of these.
    if (!pathname.endsWith('/venue/status')) urls.push(pathname);
    const answers = searchParams.getAll('ask').map(() => ({ status: 503, body: { code: 'x', message: 'away' } }));
    return new Response(JSON.stringify(pathname.endsWith('/together') ? { answers } : { code: 'x', message: 'away' }), {
      status: pathname.endsWith('/together') ? 200 : 503,
    });
  });
  const api = createApiClient({ token: () => 'token', fetch: fetch as typeof globalThis.fetch });
  const reading = readFacts(
    { venue: venueApi(api), api, status, owner: OWNER, rates: Promise.resolve(null) },
    'BTC-PERP',
    undefined,
    signal,
  );
  await vi.advanceTimersByTimeAsync(1_000);
  expect((await reading).ok).toBe(false);
  return urls;
};

// Catches: a ticket that is left open asking eleven things every four seconds beside everything else its page asks.
it('what the ticket reads again by itself is one question, and what a press waits for goes at once', async () => {
  expect(await asked(inCompany())).toEqual(['/api/v1/together']);
  const pressed = await asked();
  expect(pressed).not.toContain('/api/v1/together');
  expect(pressed.length).toBeGreaterThan(8);
});
