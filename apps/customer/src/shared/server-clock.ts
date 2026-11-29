// hand-declared-ok: svc-trade's `GET /api/v1/time` answer has no browser-safe schema in packages/contracts.
import type { ApiClient, ApiResult } from './api';
import { serverTimeSchema } from '@intafaced/contracts/customer-shared-server-clock';

export type ServerClockReading = {
  /** Server clock minus client clock, in whole ms. */
  offsetMs: number;
  /** How long the read took, in whole ms. */
  roundTripMs: number;
};

export async function readServerClock(
  api: Pick<ApiClient, 'rest'>,
  options: { signal?: AbortSignal; now?: () => number } = {},
): Promise<ApiResult<ServerClockReading>> {
  const now = options.now ?? Date.now;
  const sent = now();
  const result = await api.rest('/time', serverTimeSchema, options.signal ? { signal: options.signal } : {});
  const received = now();
  if (!result.ok) return result;
  return {
    ok: true,
    data: { offsetMs: result.data.serverTime - Math.round((sent + received) / 2), roundTripMs: Math.max(0, received - sent) },
  };
}
