import { useEffect, type RefObject } from 'react';

/**
 * A request in flight kept in step with the room that sent it (garden/no-effect-in-product): the controller in `request`
 * is aborted when the room goes, and when `owner` changes (a request made for one person never lands for the next).
 */
export function useAbortOnLeave(request: RefObject<AbortController | null>, owner?: unknown): void {
  useEffect(() => () => request.current?.abort(), [request, owner]);
}
