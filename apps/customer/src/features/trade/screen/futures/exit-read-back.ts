import type { ApiResult } from '../../../../shared/api';
import type { VenueOrder } from '../../venue-api';

export type ExitReadBack = 'set' | 'gone' | 'none' | 'unread';

const READS = 5;
const READ_GAP_MS = 1_500;
const DEAD: ReadonlySet<string> = new Set(['canceled', 'rejected', 'expired']);

export const exitStands = (order: Pick<VenueOrder, 'status' | 'trigger'>): boolean =>
  !DEAD.has(order.status) && order.trigger?.state !== 'failed';

export async function readOrderBack(read: () => Promise<ApiResult<{ value: VenueOrder | null }>>): Promise<VenueOrder | 'none' | 'unread'> {
  let seen: 'none' | 'unread' = 'unread';
  for (let n = 0; n < READS; n++) {
    if (n > 0) await new Promise((resolve) => setTimeout(resolve, READ_GAP_MS));
    const back = await read().catch(() => null);
    if (back?.ok && back.data.value) return back.data.value;
    seen = back?.ok ? 'none' : 'unread';
  }
  return seen;
}

export async function readExitBack(read: () => Promise<ApiResult<{ value: VenueOrder | null }>>): Promise<ExitReadBack> {
  const back = await readOrderBack(read);
  if (typeof back === 'string') return back;
  return exitStands(back) ? 'set' : 'gone';
}
