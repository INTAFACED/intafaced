import type { z } from 'zod';
import { replyAccepted, type ProcedureRecord, type TrpcTransport } from './procedure.js';
import { unwrapTrpcData } from './action-approval-client.js';

type TrpcRecord = ProcedureRecord & TrpcTransport;

export function trpcRecordRequest<R extends TrpcRecord>(
  record: R,
  baseUrl: string,
  input: z.input<R['input']>,
): { readonly url: string; readonly method: 'GET' | 'POST'; readonly body?: string } {
  const target = `${baseUrl.replace(/\/$/, '')}/trpc/${record.path}`;
  const parsed: unknown = input === undefined ? undefined : record.input.parse(input);
  const payload = parsed === undefined ? undefined : JSON.stringify(parsed);
  if (record.kind === 'query')
    return { url: payload === undefined ? target : `${target}?input=${encodeURIComponent(payload)}`, method: 'GET' };
  return { url: target, method: 'POST', ...(payload === undefined ? {} : { body: payload }) };
}

export function trpcRecordReply<R extends TrpcRecord>(record: R, body: unknown): z.output<R['output']> | null {
  const parsed = record.output.safeParse(unwrapTrpcData(body));
  if (!parsed.success || !replyAccepted(record, parsed.data)) return null;
  return parsed.data as z.output<R['output']>;
}
