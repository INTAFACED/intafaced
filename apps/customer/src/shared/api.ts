import {
  replyAccepted,
  type ProcedureInput,
  type ProcedureOutput,
  type ProcedureRecord,
  type TrpcTransport,
} from '@intafaced/contracts/procedure';
import { takeAhead } from './ahead';
import { rememberStepUpBegin, signStepUpComplete } from './step-up-device';
import { canWaitForPolls, gatherer, readParsedBody, waitsLike } from './together';
import { isAside, joinLine, lineAnswered, untilLineAnswers } from './silent-line';
import { trpcBatcher } from './trpc-batch';
import {
  deviceAuthorisationSchema,
  errorEnvelopeSchema,
  p2pLimitSchema,
  resultEnvelopeSchema,
  secondStepSchema,
  type textOfferSchema,
  type textProblemSchema,
} from '@intafaced/contracts/wire-envelope';
import type { z, ZodType } from 'zod';
import { readFast } from './read-fast';
import { uiMessage, type UiMessage } from './ui-copy';
import { isGateSentence, verificationGap } from './verification-gap';

export type RefusalReason =
  'unauthorized' | 'forbidden' | 'not_mounted' | 'not_supported' | 'unreachable' | 'invalid_response' | 'aborted' | 'error' | 'uncertain';
export type ApiResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      reason: RefusalReason;
      message: string;
      messageCopy?: UiMessage;
      code?: string;
      status?: number;
      requestId?: string;
      retryAfterSeconds?: number;
      accountState?: 'frozen' | 'closed';
      p2pLimit?: P2pLimit;
      deviceAuthorisation?: DeviceAuthorisation;
      secondStep?: SecondStep;
      /** Place by place, what was wrong with a text somebody wrote. */
      problems?: TextProblem[];
      /** Whole texts near theirs that would do, the nearest first. */
      offers?: TextOffer[];
      /** Roughly how much longer what was asked for takes, when it is on its way. */
      waitSeconds?: number;
      /** What was read of a text that only lacks one thing. */
      understood?: string[];
      /** What of theirs would lose something by it. They have to say yes to each. */
      wouldLose?: { ideaId: string; name: string }[];
      /** The days, as "2026-10-29", on which the same can be had and nothing is lost. */
      costsNothing?: { from: string; to: string };
      /** The door in front of the services turned this try of a write away. That says nothing about an earlier one: `uncertain` beside it means that one is still without an answer. */
      sent?: false;
    };

export type DeviceAuthorisation = z.infer<typeof deviceAuthorisationSchema>;
export type SecondStep = z.infer<typeof secondStepSchema>;
export type P2pLimit = z.infer<typeof p2pLimitSchema>;
export type TextProblem = z.infer<typeof textProblemSchema>;
export type TextOffer = z.infer<typeof textOfferSchema>;
export type RequestOptions = {
  signal?: AbortSignal;
  bearer?: string;
  keepSessionFor?: readonly string[];
  keepalive?: boolean;
  /** How long this one is waited for, in ms. Without it, as long as every other. */
  timeoutMs?: number;
};
export type RestOptions = RequestOptions & {
  method?: 'GET' | 'POST' | 'DELETE' | 'PUT' | 'PATCH';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  idempotencyKey?: string;
};

/** The door in front of the app held this call while a new version started, and gave it up: it never reached a service. */
export const NOT_SENT = 'edge.not_sent';
/** This call went nowhere. It says nothing about an earlier one for the same thing. */
export const wentNowhere = (result: ApiResult<unknown>): boolean => !result.ok && result.code === NOT_SENT;
/** What the door says of a try that it never passed on. A service that says `sent: false` itself has looked at what it was asked, so that one is an answer. */
const turnedAway = (status: number, code: string | undefined, sent: false | undefined): boolean =>
  code === NOT_SENT || code === 'edge.rate_limited' || (status >= 500 && sent === false && !!code?.startsWith('edge.'));
/** The writes of this page that nobody answered, by their exact words. What signs somebody in isn't kept. */
const unanswered = new Set<string>();

const isServiceNotConnected = (code: string | undefined): boolean => code === 'edge.upstream_unwired';

export function needsVerification(code: string | undefined, message: string | undefined): boolean {
  return code === 'denied.kyc_required' || code === 'tier.insufficient' || isGateSentence(message);
}
export function isVerifyFirst(result: { messageCopy?: UiMessage; code?: string | null }): boolean {
  return result.messageCopy?.key === 'verifyFirst' || needsVerification(result.code ?? undefined, undefined);
}

export function authoredRefusal(reason: RefusalReason, messageCopy: UiMessage, status?: number): Extract<ApiResult<never>, { ok: false }> {
  return { ok: false, reason, message: uiMessage(messageCopy), messageCopy, ...(status === undefined ? {} : { status }) };
}

const PRIMED_MS = 10_000;
type Primed = { at: number; response: Promise<Response | null>; state: 'on its way' | 'shared on its way' | 'here' };
const primed = new Map<string, Primed>();
const primedKey = (url: string, token: string | undefined, credentials: string) => `${credentials} ${token ?? ''} ${url}`;
function takePrimed(key: string): Promise<Response | null> | undefined {
  const kept = primed.get(key);
  if (!kept) return undefined;
  if (kept.state === 'here') primed.delete(key);
  else kept.state = 'shared on its way';
  return performance.now() - kept.at < PRIMED_MS ? kept.response.then((answer) => answer?.clone() ?? null) : undefined;
}
function untilAborted<T>(answer: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    answer.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}
const callUrl = (record: Pick<AppProcedure, 'module' | 'path'>, input: unknown) =>
  `/api/${encodeURIComponent(record.module)}/trpc/${encodeURIComponent(record.path)}${input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`}`;
const restUrl = (path: string, query: RestOptions['query'] = {}) => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, String(value));
  // These fixed reads belong to the bank. The versioned REST prefix belongs to trading.
  const prefix = ['/bank/card-art/dragon', '/bank/card-art/tiger', '/bank/card-art/wolf'].includes(path) ? '/api' : '/api/v1';
  return `${prefix}${path}${params.size ? `?${params}` : ''}`;
};

export function createApiClient(
  options: {
    token?: () => string | undefined;
    canWrite?: () => boolean;
    fetch?: typeof fetch;
    credentials?: 'same-origin' | 'include' | 'omit';
    timeoutMs?: number;
    onUnauthorized?: (requestToken: string | undefined) => unknown;
  } = {},
) {
  const ownFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const fetcher: typeof fetch = (...asked) => {
    const answer = ownFetch(...asked);
    void answer.then(lineAnswered, () => undefined);
    return answer;
  };
  const credentials = options.credentials ?? 'same-origin';
  const together = gatherer((url, token, signal) => {
    const timeout = AbortSignal.timeout(options.timeoutMs ?? 15_000);
    return fetcher(url, {
      headers: { authorization: `Bearer ${token}` },
      credentials,
      signal: signal && typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeout]) : timeout,
    });
  });
  const batcher = trpcBatcher((url, token, signal) =>
    fetcher(url, {
      method: 'GET',
      headers: token ? { authorization: `Bearer ${token}` } : {},
      credentials,
      signal,
    }),
  );
  /** A second try that went nowhere leaves the first one as it was: without an answer. */
  const request: typeof ask = async (url, method, schema, input, ...rest) => {
    const result = await ask(url, method, schema, input, ...rest);
    if (method === 'GET' || url.startsWith('/api/identity/')) return result;
    const words = `${method} ${url} ${JSON.stringify(input)}`;
    if (!result.ok && result.sent === false)
      return unanswered.has(words) ? { ...authoredRefusal('uncertain', { key: 'gatewayUncertain' }), sent: false } : result;
    if (!result.ok && result.reason === 'uncertain') unanswered.add(words);
    else if (result.ok || (result.reason !== 'aborted' && result.reason !== 'unauthorized')) unanswered.delete(words);
    return result;
  };
  async function ask<T>(
    url: string,
    method: string,
    schema: ZodType<T>,
    input: unknown,
    raw: boolean,
    requestOptions: RequestOptions & { idempotencyKey?: string },
    successor?: string,
  ): Promise<ApiResult<T>> {
    if (requestOptions.signal?.aborted) return authoredRefusal('aborted', { key: 'beforeDispatch' });
    if (method !== 'GET' && options.canWrite && !options.canWrite()) return authoredRefusal('aborted', { key: 'accountChanged' });
    const headers: Record<string, string> = input === undefined ? {} : { 'content-type': 'application/json' };
    const overridden = requestOptions.bearer !== undefined;
    const token = requestOptions.bearer ?? successor ?? options.token?.();
    const readAgain = async (): Promise<ApiResult<T> | undefined> => {
      const answer = options.onUnauthorized?.(token);
      if (method !== 'GET' || successor !== undefined) return undefined;
      const next = await answer;
      return typeof next === 'string' && next !== token ? ask(url, method, schema, input, raw, requestOptions, next) : undefined;
    };
    const sessionEnds = (code?: string) => !overridden && !(code !== undefined && requestOptions.keepSessionFor?.includes(code));
    if (token) headers.authorization = `Bearer ${token}`;
    if (requestOptions.idempotencyKey) headers['Idempotency-Key'] = requestOptions.idempotencyKey;
    const controller = new AbortController();
    const cancel = () => controller.abort(requestOptions.signal?.reason);
    if (requestOptions.signal?.aborted) cancel();
    else requestOptions.signal?.addEventListener('abort', cancel, { once: true });
    const startClock = () =>
      setTimeout(() => controller.abort(new Error('Request timed out')), requestOptions.timeoutMs ?? options.timeoutMs ?? 15_000);
    let timeout = startClock();
    const isLineRead = method === 'GET' && isAside(requestOptions.signal);
    const line = isLineRead ? joinLine(() => controller.abort(new Error('The line is silent'))) : undefined;
    // The signal that the shared question hears: it has to end with this read, or the question would stay behind in the silence.
    const sharedSignal = isLineRead ? waitsLike(controller.signal, requestOptions.signal) : requestOptions.signal;
    try {
      const held = line && untilLineAnswers(controller.signal);
      if (held) {
        await held;
        clearTimeout(timeout);
        timeout = startClock();
      }
      const gathered = () =>
        (!requestOptions.keepalive && !requestOptions.idempotencyKey ? together(url, token, sharedSignal) : undefined) ??
        (!raw && !requestOptions.keepalive && !requestOptions.idempotencyKey
          ? batcher(url, token, credentials, controller.signal, canWaitForPolls(requestOptions.signal))
          : undefined);
      const kept =
        method === 'GET'
          ? (takePrimed(primedKey(url, token, credentials)) ??
            takeAhead(url, token)?.then((said) => said ?? gathered() ?? null) ??
            gathered())
          : undefined;
      const response =
        (kept && (await untilAborted(kept, controller.signal))) ??
        (await fetcher(url, {
          method,
          headers,
          credentials: options.credentials ?? 'same-origin',
          signal: controller.signal,
          ...(requestOptions.keepalive ? { keepalive: true } : {}),
          ...(input === undefined ? {} : { body: JSON.stringify(input) }),
        }));
      let body: unknown;
      try {
        const parsed = readParsedBody(response);
        body = parsed.ok ? parsed.body : JSON.parse(await response.text());
      } catch (error) {
        if (!response.ok) {
          const reason: RefusalReason =
            response.status === 401
              ? 'unauthorized'
              : response.status === 403
                ? 'forbidden'
                : response.status === 404
                  ? 'not_mounted'
                  : response.status === 501
                    ? 'not_supported'
                    : response.status >= 500
                      ? method === 'GET'
                        ? 'unreachable'
                        : 'uncertain'
                      : 'error';
          const again = reason === 'unauthorized' && sessionEnds() ? await readAgain() : undefined;
          if (again) return again;
          return authoredRefusal(
            reason,
            reason === 'unreachable'
              ? { key: 'gatewayUnreachable' }
              : reason === 'uncertain'
                ? { key: 'gatewayUncertain' }
                : { key: 'unreadableRefusal' },
            response.status,
          );
        }
        // It stopped halfway, because the time ran out or the connection broke: that is no answer, not an unreadable one.
        if (!(error instanceof SyntaxError)) throw error;
        return authoredRefusal(
          method === 'GET' ? 'invalid_response' : 'uncertain',
          { key: method === 'GET' ? 'unreadableRead' : 'unreadableWrite' },
          response.status,
        );
      }
      if (!response.ok) {
        const parsed = errorEnvelopeSchema.safeParse(body);
        const data = parsed.success ? parsed.data : undefined;
        const error = typeof data?.error === 'object' ? data.error : undefined;
        const code =
          error?.data?.intafacedCode ??
          data?.intafacedCode ??
          error?.data?.cause?.code ??
          error?.data?.code ??
          data?.code ??
          data?.name ??
          (typeof data?.error === 'string' ? data.error : undefined);
        const message = error?.message ?? data?.message;
        const requestId = error?.data?.requestId ?? response.headers.get('x-request-id') ?? undefined;
        const retryAfterSeconds = error?.data?.retryAfterSeconds ?? data?.retryAfterSeconds;
        const gap = needsVerification(code, message)
          ? verificationGap({ requiredTier: error?.data?.requiredTier ?? data?.requiredTier, message }, token)
          : undefined;
        let reason: RefusalReason = 'error';
        if (response.status === 401) {
          reason = 'unauthorized';
          const again = sessionEnds(code) ? await readAgain() : undefined;
          if (again) return again;
        } else if (response.status === 403) reason = 'forbidden';
        else if (response.status === 404) reason = 'not_mounted';
        else if (response.status === 501) reason = 'not_supported';
        else if (response.status >= 500) reason = method === 'GET' ? 'unreachable' : data?.sent === false ? 'error' : 'uncertain';
        return {
          ...(needsVerification(code, message)
            ? authoredRefusal(reason, { key: 'verifyFirst', ...(gap ? { gap } : {}) }, response.status)
            : message === undefined || code === NOT_SENT
              ? authoredRefusal(
                  reason,
                  {
                    key: isServiceNotConnected(code)
                      ? 'serviceNotConnected'
                      : code === NOT_SENT && method !== 'GET'
                        ? 'notSent'
                        : reason === 'uncertain'
                          ? 'gatewayUncertain'
                          : reason === 'unreachable'
                            ? 'serviceNoAnswer'
                            : 'serviceRefusal',
                  },
                  response.status,
                )
              : { ok: false as const, reason, message, status: response.status }),
          ...(code ? { code } : {}),
          ...(method !== 'GET' && turnedAway(response.status, code, data?.sent) ? { sent: false as const } : {}),
          ...(requestId ? { requestId } : {}),
          ...(retryAfterSeconds ? { retryAfterSeconds } : {}),
          ...(code === 'auth.account_frozen' && error?.data?.accountState ? { accountState: error.data.accountState } : {}),
          ...(data?.problems?.length ? { problems: data.problems } : {}),
          ...(data?.offers?.length ? { offers: data.offers } : {}),
          ...(data?.waitSeconds === undefined ? {} : { waitSeconds: data.waitSeconds }),
          ...(data?.understood?.length ? { understood: data.understood } : {}),
          ...(data?.wouldLose?.length ? { wouldLose: data.wouldLose } : {}),
          ...(data?.costsNothing ? { costsNothing: data.costsNothing } : {}),
          ...(error?.data?.p2pLimit ? { p2pLimit: error.data.p2pLimit } : {}),
          ...(code === 'auth.device_authorisation_required' && error?.data?.deviceAuthorisation
            ? { deviceAuthorisation: error.data.deviceAuthorisation }
            : {}),
          ...(code === 'auth.mfa_required' && error?.data?.secondStep ? { secondStep: error.data.secondStep } : {}),
        };
      }
      const envelope = resultEnvelopeSchema.safeParse(body);
      if (!raw && !envelope.success)
        return authoredRefusal(
          method === 'GET' ? 'invalid_response' : 'uncertain',
          { key: method === 'GET' ? 'unverifiedRead' : 'unverifiedWrite' },
          response.status,
        );
      const data = readFast(schema, raw ? body : envelope.success ? envelope.data.result.data : undefined);
      if (!data.success)
        return authoredRefusal(
          method === 'GET' ? 'invalid_response' : 'uncertain',
          { key: method === 'GET' ? 'unverifiedRead' : 'unverifiedWrite' },
          response.status,
        );
      return { ok: true, data: data.data };
    } catch {
      if (method === 'GET' && requestOptions.signal?.aborted) return authoredRefusal('aborted', { key: 'stopped' });
      return authoredRefusal(method === 'GET' ? 'unreachable' : 'uncertain', {
        key: method === 'GET' ? 'serviceUnreachable' : 'connectionUncertain',
      });
    } finally {
      clearTimeout(timeout);
      line?.left();
      requestOptions.signal?.removeEventListener('abort', cancel);
    }
  }
  return {
    canWrite() {
      return options.canWrite?.() ?? true;
    },
    call<R extends AppProcedure>(
      record: R,
      input: ProcedureInput<R>,
      opts: RequestOptions & {
        accept?: (data: ProcedureOutput<R>) => boolean;
      } = {},
    ): Promise<ApiResult<ProcedureOutput<R>>> {
      const { accept, ...rest } = opts;
      const output = record.output as ZodType<ProcedureOutput<R>>;
      const schema = output.refine((data) => replyAccepted(record, data) && (accept === undefined || accept(data)));
      const base = `/api/${encodeURIComponent(record.module)}/trpc/${encodeURIComponent(record.path)}`;
      if (record.kind === 'query') return request(callUrl(record, input), 'GET', schema, undefined, false, rest);
      const send = (body: unknown) => request(base, 'POST', schema, body, false, rest);
      if (record.module === 'identity' && record.path === 'stepUp.begin')
        return send(input ?? {}).then((result) => {
          if (result.ok) rememberStepUpBegin(result.data);
          return result;
        });
      if (record.module === 'identity' && record.path === 'stepUp.complete') return signStepUpComplete(input ?? {}).then(send);
      return send(input ?? {});
    },
    rest<T>(path: string, schema: ZodType<T>, opts: RestOptions = {}) {
      return request(restUrl(path, opts.query), opts.method ?? 'GET', schema, opts.body, true, opts);
    },
    prime(
      read: { record: Pick<AppProcedure, 'module' | 'path'>; input?: unknown } | { path: string; query?: RestOptions['query'] },
    ): Promise<Response | null> {
      const url = 'record' in read ? callUrl(read.record, read.input) : restUrl(read.path, read.query);
      const token = options.token?.();
      const credentials = options.credentials ?? 'same-origin';
      const key = primedKey(url, token, credentials);
      const kept = primed.get(key);
      if (kept && performance.now() - kept.at < PRIMED_MS) return kept.response;
      const controller = new AbortController();
      setTimeout(() => controller.abort(new Error('Request timed out')), options.timeoutMs ?? 15_000);
      const response = fetcher(url, {
        method: 'GET',
        headers: token ? { authorization: `Bearer ${token}` } : {},
        credentials,
        signal: controller.signal,
      }).then(
        (answer) => answer,
        () => null,
      );
      const early: Primed = { at: performance.now(), response, state: 'on its way' };
      primed.set(key, early);
      void response.then(() => {
        if (early.state === 'shared on its way' && primed.get(key) === early) primed.delete(key);
        early.state = 'here';
      });
      return response;
    },
    scopedRest<T>(module: string, path: string, schema: ZodType<T>, opts: RestOptions = {}) {
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(opts.query ?? {})) if (value !== undefined) query.set(key, String(value));
      return request(
        `/api/${encodeURIComponent(module)}${path}${query.size ? `?${query}` : ''}`,
        opts.method ?? 'GET',
        schema,
        opts.body,
        true,
        opts,
      );
    },
    plain<T>(module: string, path: string, schema: ZodType<T>, opts: RequestOptions = {}) {
      return request(`/api/${encodeURIComponent(module)}${path}`, 'GET', schema, undefined, true, opts);
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
export type AppProcedure = ProcedureRecord & TrpcTransport & { readonly module: string };
export const parsesAs =
  (schema: ZodType) =>
  (data: unknown): boolean =>
    readFast(schema, data).success;

export async function callAs<R extends AppProcedure, T>(
  api: Pick<ApiClient, 'call'>,
  record: R,
  input: ProcedureInput<R>,
  schema: ZodType<T>,
  opts: RequestOptions = {},
): Promise<ApiResult<T>> {
  const result = await api.call(record, input, { ...opts, accept: parsesAs(schema) });
  if (!result.ok) return result;
  return { ok: true, data: schema.parse(result.data) };
}
