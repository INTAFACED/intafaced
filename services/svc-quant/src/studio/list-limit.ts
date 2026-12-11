import { QUANT_STUDIO_LIST_LIMIT_UNSET, QuantError } from '../errors.js';
import { STUDIO_LIST_LIMIT_CAP } from '@intafaced/contracts/quant-call-schemas';

export function assertStudioListLimit(limit: number | null | undefined): number {
  if (limit === undefined || limit === null || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new QuantError(QUANT_STUDIO_LIST_LIMIT_UNSET, 'pass limit (never invent 50)');
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new QuantError(QUANT_STUDIO_LIST_LIMIT_UNSET, 'pass limit (never invent 50)');
  }
  return Math.min(STUDIO_LIST_LIMIT_CAP, n);
}
