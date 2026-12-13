import {
  QUANT_OPS_RUNS_FROM_UNSET,
  QUANT_OPS_RUNS_LIMIT_UNSET,
  QUANT_OPS_RUNS_TO_UNSET,
  QUANT_RUN_RESULT_CAP_UNSET,
  QUANT_RUN_RESULT_TOO_LARGE,
  QuantError,
} from '../errors.js';

export const RUN_RESULT_MAX_BYTES = 262_144;

const OPS_RUNS_LIMIT_CAP = 50;

export function assertRunResultCap(cap: number | null | undefined): number {
  if (typeof cap !== 'number' || !Number.isInteger(cap) || cap < 1) {
    throw new QuantError(QUANT_RUN_RESULT_CAP_UNSET, 'run result cap is unset — a byte cap is not invented');
  }
  return cap;
}

export function assertResultFits(body: unknown, cap: number): void {
  const bytes = Buffer.byteLength(JSON.stringify(body), 'utf8');
  if (bytes > cap) {
    throw new QuantError(QUANT_RUN_RESULT_TOO_LARGE, `run result is ${bytes} bytes and the cap is ${cap}`);
  }
}

export function assertOpsRunsLimit(limit: number | null | undefined): number {
  if (limit === undefined || limit === null || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new QuantError(QUANT_OPS_RUNS_LIMIT_UNSET, 'ops.runs limit is unset');
  }
  const n = Math.floor(limit);
  if (n < 1) throw new QuantError(QUANT_OPS_RUNS_LIMIT_UNSET, 'ops.runs limit is unset');
  return Math.min(OPS_RUNS_LIMIT_CAP, n);
}

export function requireWindowBound(value: string | null | undefined, which: 'from' | 'to'): string {
  const text = value?.trim() ?? '';
  const code = which === 'from' ? QUANT_OPS_RUNS_FROM_UNSET : QUANT_OPS_RUNS_TO_UNSET;
  if (!text) throw new QuantError(code, `ops.runCounts ${which} is unset`);
  const parsed = Date.parse(text);
  if (Number.isNaN(parsed)) throw new QuantError('quant.params_invalid', `ops.runCounts ${which} is not a timestamp`);
  return new Date(parsed).toISOString();
}

export function optionalWindowBound(value: string | null | undefined, which: 'from' | 'to'): string | null {
  if (value == null || value.trim() === '') return null;
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) throw new QuantError('quant.params_invalid', `ops.runs ${which} is not a timestamp`);
  return new Date(parsed).toISOString();
}
