import { OpsError, type OpsRefuseCode } from './codes.js';

export const OPS_LIST_LIMIT_CAP = 200;

export function assertOpsListLimit(limit: number | null | undefined, code: OpsRefuseCode): number {
  if (limit === undefined || limit === null || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new OpsError(code, 'pass limit (never invent 50)');
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new OpsError(code, 'pass limit (never invent 50)');
  }
  return Math.min(OPS_LIST_LIMIT_CAP, n);
}
