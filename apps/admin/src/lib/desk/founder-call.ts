import 'server-only';
import {
  replyAccepted,
  type ProcedureInput,
  type ProcedureOutput,
  type ProcedureRecord,
  type TrpcTransport,
} from '@intafaced/contracts/procedure';
import type { AdminSessionConfig, FounderSession } from '@/lib/founder-session';

export interface FounderCallContext {
  readonly session: FounderSession;
  readonly config: AdminSessionConfig;
}

export type DeskModule =
  | 'identity'
  | 'trade'
  | 'pay'
  | 'support'
  | 'notify'
  | 'bank'
  | 'p2p'
  | 'academy'
  | 'market'
  | 'agents'
  | 'quant'
  | 'mining'
  | 'token'
  | 'protocol'
  | 'indexer'
  | 'dex'
  | 'campaigns';

export type CallModule = DeskModule | 'ops';

export interface ServiceRefusal {
  readonly code: string | null;
  readonly message: string;
  readonly status: number;
}

export type FounderCallResult<T> =
  | { readonly kind: 'ok'; readonly data: T; readonly requestId: string | null }
  | { readonly kind: 'forbidden'; readonly refusal: ServiceRefusal; readonly requestId: string | null }
  | { readonly kind: 'refused'; readonly refusal: ServiceRefusal; readonly requestId: string | null }
  | { readonly kind: 'not_built'; readonly procedure: string; readonly requestId: string | null }
  | { readonly kind: 'unavailable'; readonly uncertain: boolean; readonly requestId: string | null }
  | { readonly kind: 'invalid'; readonly requestId: string | null };

export type FounderCallFailure<T> = Exclude<FounderCallResult<T>, { kind: 'ok' }>;

const TIMEOUT_MS = 8_000;
const CODE_IN_MESSAGE = /\[([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)\]\s*$/;

interface TrpcErrorBody {
  error?: {
    message?: unknown;
    json?: { message?: unknown; data?: { cause?: { code?: unknown }; code?: unknown } };
    data?: { cause?: { code?: unknown }; code?: unknown };
  };
}

function unwrapError(body: unknown): { code: string | null; message: string; trpcCode: string | null } {
  const err = (body as TrpcErrorBody | null)?.error;
  const inner = err?.json ?? err;
  const data = (err?.json?.data ?? err?.data) as { cause?: { code?: unknown }; code?: unknown } | undefined;
  const message = typeof inner?.message === 'string' ? inner.message : typeof err?.message === 'string' ? err.message : '';
  const cause = data?.cause?.code;
  const suffix = CODE_IN_MESSAGE.exec(message)?.[1] ?? null;
  return {
    code: typeof cause === 'string' ? cause : suffix,
    message,
    trpcCode: typeof data?.code === 'string' ? data.code : null,
  };
}

function unwrapData(body: unknown): { found: boolean; data: unknown } {
  if (!body || typeof body !== 'object' || !('result' in body)) return { found: false, data: null };
  const result = (body as { result?: unknown }).result;
  if (!result || typeof result !== 'object' || !('data' in result)) return { found: false, data: null };
  const data = (result as { data: unknown }).data;
  return { found: true, data: data && typeof data === 'object' && 'json' in data ? (data as { json: unknown }).json : data };
}

const EDGE_AUTHORITY_UNAVAILABLE = 'edge.authority_unavailable';
const AUTHORITY_RETRY_MAX_MS = 2_000;

function edgeAuthorityUnavailable(response: Response, body: unknown): boolean {
  return response.status === 503 && (body as { code?: unknown } | null)?.code === EDGE_AUTHORITY_UNAVAILABLE;
}

function retryAfterMs(response: Response): number {
  const seconds = Number(response.headers.get('retry-after'));
  return Number.isFinite(seconds) && seconds >= 0 ? Math.min(seconds * 1000, AUTHORITY_RETRY_MAX_MS) : 1_000;
}

export interface FounderCallOptions {
  readonly sendEmptyInput?: boolean;
  readonly timeoutMs?: number;
}

export async function founderCall<T>(
  ctx: FounderCallContext,
  module: CallModule,
  procedure: string,
  method: 'GET' | 'POST',
  input: unknown,
  parse: (raw: unknown) => T | null,
  options: FounderCallOptions = {},
): Promise<FounderCallResult<T>> {
  return edgeCall({ edgeUrl: ctx.config.edgeUrl, token: ctx.session.accessToken }, module, procedure, method, input, parse, options);
}

export async function edgeCall<T>(
  target: { readonly edgeUrl: string; readonly token: string },
  module: CallModule,
  procedure: string,
  method: 'GET' | 'POST',
  input: unknown,
  parse: (raw: unknown) => T | null,
  options: FounderCallOptions = {},
): Promise<FounderCallResult<T>> {
  const empty = typeof input === 'object' && input !== null && Object.keys(input as object).length === 0;
  const hasInput = input !== undefined && input !== null && (!empty || options.sendEmptyInput === true);
  const query = method === 'GET' && hasInput ? `?input=${encodeURIComponent(JSON.stringify(input))}` : '';
  const send = () =>
    fetch(`${target.edgeUrl}/api/${module}/trpc/${procedure}${query}`, {
      method,
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${target.token}`,
        ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
      },
      ...(method === 'POST' ? { body: JSON.stringify(input ?? {}) } : {}),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
    });
  let response: Response;
  let body: unknown;
  try {
    response = await send();
    body = await response.json().catch(() => null);
    if (edgeAuthorityUnavailable(response, body)) {
      await new Promise((resolve) => setTimeout(resolve, retryAfterMs(response)));
      response = await send();
      body = await response.json().catch(() => null);
    }
  } catch {
    return { kind: 'unavailable', uncertain: method === 'POST', requestId: null };
  }
  const requestId = response.headers.get('x-request-id');

  if (edgeAuthorityUnavailable(response, body)) {
    return { kind: 'refused', refusal: { code: EDGE_AUTHORITY_UNAVAILABLE, message: '', status: response.status }, requestId };
  }
  if (!response.ok) {
    const { code, message, trpcCode } = unwrapError(body);
    const refusal: ServiceRefusal = { code, message, status: response.status };
    if (response.status === 501 || trpcCode === 'NOT_IMPLEMENTED' || (response.status === 404 && /no procedure/i.test(message))) {
      return { kind: 'not_built', procedure, requestId };
    }
    if (response.status === 401 || response.status === 403) return { kind: 'forbidden', refusal, requestId };
    if (response.status >= 500 && code === null) return { kind: 'unavailable', uncertain: method === 'POST', requestId };
    return { kind: 'refused', refusal, requestId };
  }

  const unwrapped = unwrapData(body);
  if (!unwrapped.found) return { kind: 'invalid', requestId };
  const parsed = parse(unwrapped.data);
  return parsed === null ? { kind: 'invalid', requestId } : { kind: 'ok', data: parsed, requestId };
}

export function parseWith<T>(schema: {
  safeParse: (value: unknown) => { success: true; data: T } | { success: false };
}): (raw: unknown) => T | null {
  return (raw) => {
    const result = schema.safeParse(raw);
    return result.success ? result.data : null;
  };
}

type TrpcCallRecord = ProcedureRecord & TrpcTransport & { readonly module: CallModule };

export async function founderRecordCall<R extends TrpcCallRecord>(
  ctx: FounderCallContext,
  record: R,
  input: ProcedureInput<R>,
  options: FounderCallOptions = {},
): Promise<FounderCallResult<ProcedureOutput<R>>> {
  return founderAskedCall(ctx, record, input, options);
}

export async function founderAskedCall<R extends TrpcCallRecord>(
  ctx: FounderCallContext,
  record: R,
  input: unknown,
  options: FounderCallOptions = {},
): Promise<FounderCallResult<ProcedureOutput<R>>> {
  let checked: unknown;
  if (input !== undefined) {
    const parsed = record.input.safeParse(input);
    if (!parsed.success) return { kind: 'refused', refusal: { code: null, message: parsed.error.message, status: 400 }, requestId: null };
    checked = parsed.data;
  }
  const result = await founderCall(
    ctx,
    record.module,
    record.path,
    record.kind === 'query' ? 'GET' : 'POST',
    checked,
    (raw) => {
      const parsed = record.output.safeParse(raw);
      return parsed.success && replyAccepted(record, parsed.data) ? { reply: parsed.data as ProcedureOutput<R> } : null;
    },
    options,
  );
  return result.kind === 'ok' ? { ...result, data: result.data.reply } : result;
}

export async function founderRecordRead<R extends TrpcCallRecord, T>(
  ctx: FounderCallContext,
  record: R,
  input: ProcedureInput<R>,
  read: (reply: ProcedureOutput<R>) => T | null,
  options: FounderCallOptions = {},
): Promise<FounderCallResult<T>> {
  const result = await founderRecordCall(ctx, record, input, options);
  if (result.kind !== 'ok') return result;
  const view = read(result.data);
  return view === null ? { kind: 'invalid', requestId: result.requestId } : { ...result, data: view };
}
