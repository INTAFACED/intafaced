import type { ProcedureRecord, TrpcTransport } from '@intafaced/contracts/procedure';
import { mountRecord, type RecordHandler } from '@intafaced/contracts/procedure-mount';
import { protocolRefusal } from './refusal.js';

export function mountProtocolRecord<const R extends ProcedureRecord & TrpcTransport>(record: R, handler: RecordHandler<R>) {
  return mountRecord(record, handler, protocolRefusal);
}
