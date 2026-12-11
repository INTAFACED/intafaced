import { replyAccepted, type ProcedureOutput, type ProcedureRecord } from '@intafaced/contracts/procedure';

export function recordReads<R extends ProcedureRecord>(record: R, raw: unknown): ProcedureOutput<R> | null {
  const parsed = record.output.safeParse(raw);
  return parsed.success && replyAccepted(record, parsed.data) ? (parsed.data as ProcedureOutput<R>) : null;
}
