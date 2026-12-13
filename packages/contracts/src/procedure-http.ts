import { z } from 'zod';
import { replyAccepted, routePath, type HttpTransport, type ProcedureRecord } from './procedure.js';

type HttpRecord = ProcedureRecord & HttpTransport;

export async function callHttpRecord<R extends HttpRecord>(
  record: R,
  options: {
    baseUrl: string;
    input: z.input<R['input']>;
    params?: Readonly<Record<string, string>>;
    sign: (payload: string, request: { method: string; url: URL; contentType: string }) => Record<string, string>;
    errorOf: (path: string, status: number, detail: string) => Error;
    fetcher?: typeof fetch;
  },
): Promise<z.output<R['output']>> {
  const path = routePath(record, options.params ?? {});
  const target = `${options.baseUrl.replace(/\/$/, '')}${path}`;
  const parsed: unknown = record.input.parse(options.input);
  if (record.method === 'GET' && parsed !== undefined) throw new Error(`${record.name}: a GET record's input is not sent yet`);
  const payload = record.method === 'GET' ? '' : JSON.stringify(parsed);
  const contentType = record.method === 'GET' ? '' : 'application/json';
  const response = await (options.fetcher ?? fetch)(target, {
    method: record.method,
    headers: {
      ...(contentType ? { 'content-type': contentType } : {}),
      ...options.sign(payload, { method: record.method, url: new URL(target), contentType }),
    },
    ...(record.method === 'GET' ? {} : { body: payload }),
  });
  if (!response.ok) throw options.errorOf(path, response.status, await response.text().catch(() => ''));
  const reply = z.parse<R['output']>(record.output, await response.json());
  if (!replyAccepted(record, reply))
    throw options.errorOf(path, response.status, `${record.name}: the reply fails the record's accept checks`);
  return reply;
}

export function httpRecordHandler<R extends HttpRecord, S>(
  record: R,
  handle: (service: S, input: z.output<R['input']>) => Promise<z.input<R['output']>>,
): (service: S, body: unknown) => Promise<z.output<R['output']>> {
  return async (service, body) => {
    const reply = await handle(service, z.parse<R['input']>(record.input, body));
    const checked = z.safeParse<R['output']>(record.output, reply);
    if (!checked.success) throw new OutputBreaksRecordError(record.name, checked.error.message);
    return checked.data;
  };
}

export class OutputBreaksRecordError extends Error {
  constructor(record: string, detail: string) {
    super(`${record}: the reply does not match its record: ${detail}`);
    this.name = 'OutputBreaksRecordError';
  }
}
