// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Feed } from '../ui/desk/chart/feed';
import { CANDLES_LATE, candles } from './market';

const reply = (status: number, body: object) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const HOUR = 3_600_000;
const drawn = (now: number) =>
  reply(200, {
    venueId: 'TEST',
    asOf: new Date(now).toISOString(),
    test: true,
    depth: 2,
    value: [2, 1].map((ago) => ({
      openAt: new Date((Math.floor(now / HOUR) - ago) * HOUR).toISOString(),
      openPrice: '100',
      highPrice: '101',
      lowPrice: '99',
      closePrice: '100',
      baseVolume: '1',
    })),
  });

describe('a chart whose candles did not come', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  // Catches: "Something went wrong. Try again." on three charts of the desk while a service behind the front door started again, with no button to try.
  it('says quietly that they are late, asks again by itself and draws them when they come', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-25T00:30:00Z') });
    let away = true;
    const asked = vi.fn((_url: unknown) =>
      Promise.resolve(
        away ? reply(503, { code: 'edge.authority_unavailable', message: 'Something went wrong. Try again.' }) : drawn(Date.now()),
      ),
    );
    vi.stubGlobal('fetch', asked);
    const feed = new Feed({ candles } as never, 'AAA-PERP', '1h', () => undefined);
    await vi.advanceTimersByTimeAsync(1_000);
    expect({ is: feed.state, why: feed.why }).toEqual({ is: 'unknown', why: CANDLES_LATE });
    expect(CANDLES_LATE).not.toMatch(/try again|went wrong/i);

    away = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(feed.state).toBe('known');
    expect(feed.list.length).toBeGreaterThanOrEqual(2);
    feed.end();
  });
});
