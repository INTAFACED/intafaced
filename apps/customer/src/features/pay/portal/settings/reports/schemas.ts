import type { PayExportJob } from '@intafaced/contracts/pay-portal-reads';

// mirrors services/svc-pay/src/merchant-ops/exports.ts on main (#4826): seven kinds, columns, generatedAt, expired.
export const exportKinds = ['payments', 'settlements', 'payouts', 'refunds', 'ledger_statement', 'disputes', 'fees'] as const;
export type ExportKind = (typeof exportKinds)[number];
export const exportStatuses = ['queued', 'running', 'ready', 'failed', 'expired'] as const;
export type ExportStatus = (typeof exportStatuses)[number];

/** One export job, as every `merchantOps.exports.*` call answers it. */
export type ExportJob = PayExportJob;
