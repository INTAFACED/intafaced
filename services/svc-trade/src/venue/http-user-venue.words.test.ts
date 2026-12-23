import { describe, expect, it } from 'vitest';
import { VenueRefusalError } from '@intafaced/venue-contracts';
import { HttpUserVenue } from './http-user-venue.js';

const descriptor = { venue: { id: 'test-venue', displayName: 'TEST venue', proofLevel: 'simulator' }, chainId: 1 };

async function refusedPreview(answer: () => Promise<Response>): Promise<VenueRefusalError> {
  const venue = await HttpUserVenue.connect({
    baseUrl: 'http://venue.test',
    timeoutMs: 1_000,
    fetch: (async (url: URL) => (url.pathname === '/venue' ? Response.json(descriptor) : answer())) as typeof fetch,
  });
  const err = await venue.preview({} as never, {} as never).then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(VenueRefusalError);
  return err as VenueRefusalError;
}

describe('a read the venue did not answer: a person reads plain words, the log keeps the address (#16843)', () => {
  it.each([
    ['no answer in time', () => Promise.reject(new DOMException('late', 'TimeoutError')), 'TEST venue did not answer in time'],
    [
      'no connection',
      () => Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })),
      'TEST venue could not be reached',
    ],
    ['a page that is no answer', () => Promise.resolve(new Response('<html>')), 'TEST venue gave no usable answer'],
    ['HTTP 502', () => Promise.resolve(Response.json({}, { status: 502 })), 'TEST venue gave no usable answer'],
  ])('%s', async (_name, answer, words) => {
    const err = await refusedPreview(answer);
    expect(err.refusal).toMatchObject({ code: 'venue_down', detail: words });
    expect((err.cause as Error).message).toMatch(/^\/preview: /);
  });
});
