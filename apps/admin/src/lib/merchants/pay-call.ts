import 'server-only';
import {
  NO_INPUT,
  replyAccepted,
  type ProcedureInput,
  type ProcedureOutput,
  type ProcedureRecord,
  type TrpcTransport,
} from '@intafaced/contracts/procedure';
import type { AdminSessionConfig, FounderSession } from '@/lib/founder-session';

export interface PayCallContext {
  readonly session: FounderSession;
  readonly config: AdminSessionConfig;
}

interface PayRefusal {
  readonly code: string | null;
  readonly message: string;
  readonly status: number;
}

export type PayFailure =
  | { readonly kind: 'not_built'; readonly procedure: string; readonly requestId: string | null }
  | { readonly kind: 'forbidden'; readonly requestId: string | null }
  | { readonly kind: 'not_found'; readonly requestId: string | null }
  | { readonly kind: 'refused'; readonly refusal: PayRefusal; readonly requestId: string | null }
  | { readonly kind: 'unavailable'; readonly uncertain: boolean; readonly requestId: string | null }
  | { readonly kind: 'invalid'; readonly requestId: string | null };

export type PayCallResult<T> = { readonly kind: 'ok'; readonly data: T } | PayFailure;

const TIMEOUT_MS = 8_000;

interface TrpcErrorBody {
  error?: {
    message?: unknown;
    code?: unknown;
    json?: { message?: unknown; data?: { cause?: { code?: unknown }; httpStatus?: unknown; code?: unknown } };
    data?: { cause?: { code?: unknown }; httpStatus?: unknown; code?: unknown };
  };
}

function unwrapError(body: unknown): { code: string | null; message: string; trpcCode: string | null } {
  const err = (body as TrpcErrorBody | null)?.error;
  const inner = err?.json ?? err;
  const data = (err?.json?.data ?? err?.data) as { cause?: { code?: unknown }; code?: unknown } | undefined;
  const cause = data?.cause?.code;
  const message = typeof inner?.message === 'string' ? inner.message : typeof err?.message === 'string' ? err.message : '';
  return {
    code: typeof cause === 'string' ? cause : null,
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

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export async function payCall<T>(
  ctx: PayCallContext,
  procedure: string,
  method: 'GET' | 'POST',
  input: unknown,
  parse: (raw: unknown) => T | null,
  module: 'pay' | 'identity' = 'pay',
): Promise<PayCallResult<T>> {
  const query = method === 'GET' ? `?input=${encodeURIComponent(JSON.stringify(input ?? {}))}` : '';
  let response: Response;
  try {
    response = await fetch(`${ctx.config.edgeUrl}/api/${module}/trpc/${procedure}${query}`, {
      method,
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${ctx.session.accessToken}`,
        ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
      },
      ...(method === 'POST' ? { body: JSON.stringify(input ?? {}) } : {}),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { kind: 'unavailable', uncertain: method === 'POST', requestId: null };
  }
  const requestId = response.headers.get('x-request-id');
  let text: string;
  try {
    text = await response.text();
  } catch {
    return { kind: 'unavailable', uncertain: method === 'POST', requestId };
  }
  const body = parseJson(text);

  if (!response.ok) {
    const { code, message, trpcCode } = unwrapError(body);
    const notBuilt =
      response.status === 501 ||
      trpcCode === 'NOT_IMPLEMENTED' ||
      code === 'pay.not_built' ||
      message.startsWith('pay.not_built') ||
      (response.status === 404 && /no procedure/i.test(message));
    if (notBuilt) return { kind: 'not_built', procedure, requestId };
    if (code === 'pay.merchant_not_found') return { kind: 'not_found', requestId };
    if (response.status === 401 || response.status === 403) {
      return code !== null && !code.startsWith('operator.') && code !== 'mfa.required'
        ? { kind: 'refused', refusal: { code, message, status: response.status }, requestId }
        : { kind: 'forbidden', requestId };
    }
    if (response.status >= 500 && code === null) return { kind: 'unavailable', uncertain: method === 'POST', requestId };
    return { kind: 'refused', refusal: { code, message, status: response.status }, requestId };
  }

  const unwrapped = unwrapData(body);
  if (!unwrapped.found) return { kind: 'invalid', requestId };
  const parsed = parse(unwrapped.data);
  return parsed === null ? { kind: 'invalid', requestId } : { kind: 'ok', data: parsed };
}

type PayRecord = ProcedureRecord & TrpcTransport & { readonly module: 'pay' | 'identity' };

export async function payRecordCall<R extends PayRecord>(
  ctx: PayCallContext,
  record: R,
  input: ProcedureInput<R>,
): Promise<PayCallResult<ProcedureOutput<R>>> {
  let checked: unknown;
  if (record.input !== NO_INPUT) {
    const parsed = record.input.safeParse(input);
    if (!parsed.success) return { kind: 'refused', refusal: { code: null, message: parsed.error.message, status: 400 }, requestId: null };
    checked = parsed.data;
  }
  return payCall(
    ctx,
    record.path,
    record.kind === 'query' ? 'GET' : 'POST',
    checked,
    (raw) => {
      const parsed = record.output.safeParse(raw);
      return parsed.success && replyAccepted(record, parsed.data) ? (parsed.data as ProcedureOutput<R>) : null;
    },
    record.module,
  );
}

export async function payRecordRead<R extends PayRecord, T>(
  ctx: PayCallContext,
  record: R,
  input: ProcedureInput<R>,
  read: (reply: ProcedureOutput<R>) => T | null,
): Promise<PayCallResult<T>> {
  const result = await payRecordCall(ctx, record, input);
  if (result.kind !== 'ok') return result;
  const view = read(result.data);
  return view === null ? { kind: 'invalid', requestId: null } : { kind: 'ok', data: view };
}
