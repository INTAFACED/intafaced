import 'server-only';
import { type FounderCallContext, partFrom, type Part, founderRecordRead } from '@/lib/desk';
import { parseDirectDebits, parseRampMetrics, type DirectDebitsReport, type RampMetrics } from './model';
import { BANK_OPS_RAMP_METRICS, BANK_OPS_DIRECT_DEBIT_MANDATES } from '@intafaced/contracts/bank-ops-procedures';

export interface ServiceDesk {
  readonly asOf: string;
  readonly ramps: Part<RampMetrics | null>;
  readonly directDebits: Part<DirectDebitsReport | null>;
}

const labels = {
  service: 'svc-bank',
  forbiddenMessage: 'svc-bank did not accept this founder session for bank service reads. It needs the operator permission admin:read.',
} as const;

export async function readServiceDesk(ctx: FounderCallContext): Promise<ServiceDesk> {
  const [ramps, directDebits] = await Promise.all([
    founderRecordRead(ctx, BANK_OPS_RAMP_METRICS, undefined, parseRampMetrics),
    founderRecordRead(ctx, BANK_OPS_DIRECT_DEBIT_MANDATES, undefined, parseDirectDebits),
  ]);
  return {
    asOf: new Date().toISOString(),
    ramps: partFrom(ramps, (d) => d.partner, labels),
    directDebits: partFrom(directDebits, (d) => d.partner, labels),
  };
}
