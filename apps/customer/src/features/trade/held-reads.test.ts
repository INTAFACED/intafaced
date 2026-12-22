import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiClient, type ApiClient, type ApiResult } from '../../shared/api';
import { heldReadSeconds, PREVIEW_HOLD_WAIT_MAX_MS, throughHeldReads, venueApi } from './venue-api';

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

describe('heldReadSeconds', () => {
  it('is the hold’s seconds only on the door’s venue_down with a time', () => {
    expect(heldReadSeconds(held(9))).toBe(9);
    expect(heldReadSeconds({ ...held(9), retryAfterSeconds: undefined })).toBeNull();
    expect(heldReadSeconds({ ...held(9), code: 'auth.too_many_attempts' })).toBeNull();
    expect(heldReadSeconds({ ok: true, data: 1 })).toBeNull();
  });
});

describe('throughHeldReads', () => {
  it('waits each hold, tells it, and answers with the first answer that is not a hold', async () => {
    const call = vi.fn<() => Promise<ApiResult<string>>>();
    call.mockResolvedValueOnce(held(9)).mockResolvedValueOnce(held(3)).mockResolvedValueOnce({ ok: true, data: 'TEST' });
    const waits: Array<number | null> = [];
    const answer = throughHeldReads(call, { onWait: (s) => waits.push(s) });
    await vi.advanceTimersByTimeAsync(8_999);
    expect(call).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(call).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await answer).toEqual({ ok: true, data: 'TEST' });
    expect(waits).toEqual([9, 3, null]);
  });

  it('stops when told to, and after its longest wait in all, answering with the hold', async () => {
    const call = vi.fn<() => Promise<ApiResult<string>>>().mockResolvedValue(held(60));
    const stop = new AbortController();
    const stopped = throughHeldReads(call, { signal: stop.signal });
    await vi.advanceTimersByTimeAsync(1_000);
    stop.abort();
    expect(await stopped).toEqual(held(60));
    expect(call).toHaveBeenCalledTimes(1);

    call.mockClear();
    const capped = throughHeldReads(call);
    await vi.advanceTimersByTimeAsync(PREVIEW_HOLD_WAIT_MAX_MS + 60_000);
    expect(await capped).toEqual(held(60));
    expect(call).toHaveBeenCalledTimes(PREVIEW_HOLD_WAIT_MAX_MS / 60_000 + 1);
  });
});

describe('the venue door', () => {
  // Catches: a review whose read timed out told to "check the original request", as if an order had left; the type allows both words.
  it('a preview or a prepare that gets no answer is a failed read, and only a submit is unknown', async () => {
    const lost = venueApi(createApiClient({ fetch: () => Promise.reject(new Error('TEST the connection ended')) }));
    const owner = '0x1111111111111111111111111111111111111111';
    const read = { ok: false, reason: 'unreachable', messageCopy: { key: 'serviceNoAnswer' } };
    expect(await lost.preview(owner, { kind: 'place_order' } as never)).toMatchObject(read);
    expect(await lost.prepare({ owner, intent: { kind: 'cancel_all' } as never, actionKey: 'k' })).toMatchObject(read);
    expect(await lost.submit('k', { digest: '0x', signature: '0x', signedBy: '0x' })).toMatchObject({
      ok: false,
      reason: 'uncertain',
      messageCopy: { key: 'connectionUncertain' },
    });
  });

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
