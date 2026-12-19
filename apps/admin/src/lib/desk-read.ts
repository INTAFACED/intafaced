import type { ProcedureRecord, TrpcTransport } from '@intafaced/contracts/procedure';
import type { DeskModule } from '@/lib/desk';

export type DeskReadRecord = ProcedureRecord & TrpcTransport & { readonly kind: 'query'; readonly module: DeskModule };

export const readOf = (record: DeskReadRecord) => ({ recordName: record.name, module: record.module, procedure: record.path });
