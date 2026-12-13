import { createHash } from 'node:crypto';
import type { MatchingActionSpec } from './matching-controls';

export function matchingPayloadHash(a: MatchingActionSpec, marketId: string | null): string {
  const payload = JSON.stringify(a.perMarket ? { actionType: a.actionType, marketId } : { actionType: a.actionType });
  return `sha256:${createHash('sha256').update(payload).digest('hex')}`;
}
