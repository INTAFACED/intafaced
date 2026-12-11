import type { RailAdapter, SettlementInstruction } from './rails/rail-adapter.js';

export function dispatchedMarker(
  idempotencyKey: string,
  holdIdempotencyKey: string,
): { state: 'dispatched'; idempotencyKey: string; holdIdempotencyKey: string } {
  return { state: 'dispatched', idempotencyKey, holdIdempotencyKey };
}

export function readDispatchedKey(payload: unknown): string | null {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const key = (payload as { idempotencyKey?: unknown }).idempotencyKey;
  return typeof key === 'string' && key.trim() !== '' ? key : null;
}

export function payoutRailKey(adapter: RailAdapter, instruction: SettlementInstruction): string | null {
  if (typeof adapter.payoutIdempotencyKey !== 'function') return null;
  const key = adapter.payoutIdempotencyKey(instruction);
  return typeof key === 'string' && key.trim() !== '' ? key : null;
}
