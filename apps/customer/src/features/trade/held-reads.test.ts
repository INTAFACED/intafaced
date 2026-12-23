import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient, ApiResult } from '../../shared/api';
import { venueApi } from './venue-api';

const held = (seconds: number): Extract<ApiResult<never>, { ok: false }> => ({
  ok: false,
  reason: 'uncertain',
  status: 503,
  code: 'trade.venue.venue_down',
  message: `info clearinghouseState not sent: the venue's rate limit holds reads for ${seconds} s more`,
  retryAfterSeconds: seconds,
});

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
afterEach(() => vi.useRealTimers());

describe('the venue door', () => {
  it('a prepare the limit held is sent again, the same prepare, once the hold has passed; a submit never is', async () => {
    const rest = vi.fn(async (path: string, _schema: unknown, _opts?: { body?: unknown }): Promise<ApiResult<unknown>> => {
      if (path === '/venue/prepare') return rest.mock.calls.length === 1 ? held(2) : { ok: true, data: 'prepared' };
      return held(2);
    });
    const client: Partial<ApiClient> = { rest: rest as ApiClient['rest'] };
    const door = venueApi(client as ApiClient);
    const input = { owner: '0x1111111111111111111111111111111111111111', intent: { kind: 'cancel_all' } as never, actionKey: 'k' };
    const prepared = door.prepare(input);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await prepared).toEqual({ ok: true, data: 'prepared' });
    const bodies = rest.mock.calls.map(([, , opts]) => opts?.body);
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toEqual(bodies[0]);

    rest.mockClear();
    const submitted = door.submit('k', { digest: '0x', signature: '0x', signedBy: '0x' });
    await vi.advanceTimersByTimeAsync(10_000);
    await submitted;
    expect(rest.mock.calls.filter(([path]) => path === '/venue/submit')).toHaveLength(1);
  });
});
