import { afterEach, expect, it, vi } from 'vitest';
import { VenueClient } from '../../src/venue/client.js';

const at = 'http://venue.test';
const places = { venueUrl: at, explorerUrl: at, appFilesUrl: at, arbitrumUrl: at };
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("13: the venue's clock goes on right, whatever is done to ours", async () => {
  vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'] });
  const begin = Date.UTC(2026, 11, 20, 0, 30);
  const passed = (): number => performance.now();
  const first = passed();
  let behind = 0;
  vi.stubGlobal('fetch', async () => Response.json({ time: Math.floor(begin + passed() - first - behind) }));
  const client = new VenueClient(places, 1_000);
  const off = async (): Promise<number> => Math.abs((await client.now('somebody')) - (begin + passed() - first));
  vi.setSystemTime(begin - 3_600_000);
  expect(await off()).toBeLessThan(5);
  for (const ours of [begin, begin - 7_200_000, begin + 90_000_000]) {
    vi.advanceTimersByTime(120_000);
    vi.setSystemTime(ours);
    expect(await off()).toBeLessThan(5);
  }
  // A server that is behind does not set it back.
  behind = 1_800_000;
  vi.advanceTimersByTime(120_000);
  expect(await off()).toBeLessThan(5);
});
