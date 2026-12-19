import { QUANT_SANDBOX_SOURCE_ENVELOPE } from '@intafaced/contracts/quant-sandbox-procedures';
import { QUANT_SANDBOX_MAX_OPS_UNSET, QUANT_SANDBOX_MAX_SOURCE_UNSET, QuantError } from '../errors.js';

const SANDBOX_MAX_OPS_MIN = 100;
const SANDBOX_MAX_OPS_MAX = 1_000_000;
const SANDBOX_MAX_SOURCE_MIN = 32;
const SANDBOX_MAX_SOURCE_ENVELOPE = QUANT_SANDBOX_SOURCE_ENVELOPE;

export function assertPublishedSandboxMaxOps(max: number | undefined): number {
  if (max === undefined || typeof max !== 'number' || !Number.isInteger(max) || max < SANDBOX_MAX_OPS_MIN || max > SANDBOX_MAX_OPS_MAX) {
    throw new QuantError(QUANT_SANDBOX_MAX_OPS_UNSET, 'set SANDBOX_MAX_OPS (never invent 50000)');
  }
  return max;
}

export function assertPublishedSandboxMaxSource(max: number | undefined): number {
  if (
    max === undefined ||
    typeof max !== 'number' ||
    !Number.isInteger(max) ||
    max < SANDBOX_MAX_SOURCE_MIN ||
    max > SANDBOX_MAX_SOURCE_ENVELOPE
  ) {
    throw new QuantError(QUANT_SANDBOX_MAX_SOURCE_UNSET, 'set SANDBOX_MAX_SOURCE (never invent 8000)');
  }
  return max;
}

export function sandboxSourceInputMax(maxSource: number | undefined): number {
  if (
    typeof maxSource === 'number' &&
    Number.isInteger(maxSource) &&
    maxSource >= SANDBOX_MAX_SOURCE_MIN &&
    maxSource <= SANDBOX_MAX_SOURCE_ENVELOPE
  ) {
    return maxSource;
  }
  return SANDBOX_MAX_SOURCE_ENVELOPE;
}
