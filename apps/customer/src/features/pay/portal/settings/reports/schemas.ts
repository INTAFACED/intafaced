import type { PayExportJob } from '@intafaced/contracts/pay-portal-reads';

export const exportKinds = ['payments', 'settlements', 'payouts', 'refunds', 'ledger_statement', 'disputes', 'fees'] as const;
export type ExportKind = (typeof exportKinds)[number];
export const exportStatuses = ['queued', 'running', 'ready', 'failed', 'expired'] as const;
export type ExportStatus = (typeof exportStatuses)[number];

export type ExportJob = PayExportJob;
