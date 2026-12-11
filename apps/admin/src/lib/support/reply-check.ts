import type { FounderCallResult } from '@/lib/desk';

export function heldTo<T>(result: FounderCallResult<T>, holds: (data: T) => boolean): FounderCallResult<T> {
  return result.kind === 'ok' && !holds(result.data) ? { kind: 'invalid', requestId: result.requestId } : result;
}
