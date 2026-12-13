import type { HaltState, SyncFailure } from './indexer.js';
import { userCopy } from './user-copy.js';

const SERVING_REFUSE_CODES = new Set([
  'indexer.chain_not_configured',
  'indexer.venue_unset',
  'indexer.chain_unreachable',
  'indexer.chain_id_mismatch',
  'indexer.venue_not_deployed',
  'indexer.malformed_block',
  'indexer.start_height_above_tip',
  'indexer.start_height_unavailable',
]);

export function lastErrorRefusesServing(failure: SyncFailure | null | undefined): failure is SyncFailure & { code: string } {
  return Boolean(failure?.code && SERVING_REFUSE_CODES.has(failure.code));
}

export function lastErrorServingReason(failure: SyncFailure & { code: string }): string {
  return userCopy(failure.code);
}

export function haltServingReason(_halt: HaltState): string {
  return userCopy('indexer.halted');
}

export function chainSourceRefusesServing(chainSource: string): boolean {
  return chainSource === 'null';
}

export function nullChainServingReason(): string {
  return userCopy('indexer.chain_not_configured');
}
