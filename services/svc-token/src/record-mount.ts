import { TRPCError } from '@intafaced/contracts/trpc';
import type { ProcedureRecord, TrpcTransport } from '@intafaced/contracts/procedure';
import { mountRecord, type RecordHandler, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import { TokenError } from './token-service.js';

const tokenRefusal: RefusalOf = (err) =>
  err instanceof TRPCError && err.cause instanceof TokenError ? { code: err.cause.code, error: err } : undefined;

export function mountTokenRecord<const R extends ProcedureRecord & TrpcTransport>(record: R, handler: RecordHandler<R>) {
  return mountRecord(record, handler, tokenRefusal);
}
