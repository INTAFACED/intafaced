import { isRecord } from '@intafaced/contracts/guards';

/**
 * Coalesces concurrent tRPC GET queries to the same service and credential scope into a single
 * `?batch=1` HTTP request. Only scheduled notification reads can wait for other timers due now.
 */
export const TRPC_BATCH_MODULES: ReadonlySet<string> = new Set(['identity', 'notify']);

export const TRPC_BATCH_MAX_SIZE = 16;
export const TRPC_BATCH_MAX_URL_LENGTH = 6_000;

const TRPC_PATH = /^\/api\/([a-z0-9-]+)\/trpc\/([A-Za-z0-9_.-]+)$/;

export interface ParsedTrpcGet {
  readonly module: string;
  readonly procedure: string;
  readonly rawInput: string | undefined;
}

export function parseTrpcGet(url: string): ParsedTrpcGet | null {
  const q = url.indexOf('?');
  const pathname = q < 0 ? url : url.slice(0, q);
  const match = TRPC_PATH.exec(pathname);
  if (!match) return null;
  const module = match[1]!;
  const procedure = match[2]!;
  if (!TRPC_BATCH_MODULES.has(module)) return null;
  // svc-edge forwards cookies on /api/identity/trpc/auth.* and webauthn.authVerify by exact path prefix.
  if (module === 'identity' && (procedure.startsWith('auth.') || procedure.startsWith('webauthn.'))) return null;
  if (q < 0) return { module, procedure, rawInput: undefined };
  const params = new URLSearchParams(url.slice(q + 1));
  let rawInput: string | undefined;
  let seen = 0;
  for (const [k, v] of params) {
    if (k !== 'input' || seen > 0) return null;
    rawInput = v;
    seen += 1;
  }
  return { module, procedure, rawInput };
}

function buildBatchUrl(module: string, items: readonly ParsedTrpcGet[]): string {
  const path = items.map((item) => item.procedure).join(',');
  const inputs: string[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const raw = items[i]!.rawInput;
    if (raw !== undefined) inputs.push(`"${i}":${raw}`);
  }
  const query = inputs.length === 0 ? 'batch=1' : `batch=1&input=${encodeURIComponent(`{${inputs.join(',')}}`)}`;
  return `/api/${module}/trpc/${path}?${query}`;
}

function itemErrorStatus(item: Record<string, unknown>, fallbackStatus: number): number {
  if (isRecord(item.error) && isRecord(item.error.data)) {
    const httpStatus = item.error.data.httpStatus;
    if (typeof httpStatus === 'number' && httpStatus >= 400 && httpStatus <= 599) return httpStatus;
  }
  return fallbackStatus >= 400 && fallbackStatus <= 599 ? fallbackStatus : 500;
}

function textResponse(text: string, status: number, headers: Record<string, string>): Response {
  const body = status === 204 || status === 205 || status === 304 ? null : text;
  return new Response(body, { status, headers });
}

function invalidBatchResponse(status: number, headers: Record<string, string>): Response {
  // Never pass a non-array 2xx body to callers; `null` fails resultEnvelopeSchema and yields `invalid_response`.
  return new Response('null', { status: status >= 200 && status <= 299 ? status : 200, headers });
}

interface Queued {
  readonly parsed: ParsedTrpcGet;
  readonly signal: AbortSignal;
  readonly resolve: (answer: Response | null) => void;
  readonly reject: (error: Error) => void;
}

function splitChunks(items: readonly Queued[]): Queued[][] {
  const chunks: Queued[][] = [];
  let current: Queued[] = [];
  for (const item of items) {
    const next = [...current, item];
    const candidateUrl = buildBatchUrl(
      item.parsed.module,
      next.map((entry) => entry.parsed),
    );
    if (current.length > 0 && (next.length > TRPC_BATCH_MAX_SIZE || candidateUrl.length > TRPC_BATCH_MAX_URL_LENGTH)) {
      chunks.push(current);
      current = [item];
    } else {
      current = next;
    }
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

export function trpcBatcher(send: (url: string, token: string | undefined, signal: AbortSignal) => Promise<Response>) {
  const groups = new Map<string, { readonly module: string; readonly token: string | undefined; readonly items: Queued[] }>();

  function flush(key: string): void {
    const group = groups.get(key);
    if (!group) return;
    groups.delete(key);
    const live: Queued[] = [];
    for (const entry of group.items) {
      if (entry.signal.aborted) entry.resolve(null);
      else live.push(entry);
    }
    if (live.length === 0) return;
    for (const chunk of splitChunks(live)) {
      if (chunk.length === 1) chunk[0]!.resolve(null);
      else void dispatch(chunk, group.module, group.token);
    }
  }

  async function dispatch(chunk: readonly Queued[], module: string, token: string | undefined): Promise<void> {
    const batchUrl = buildBatchUrl(
      module,
      chunk.map((entry) => entry.parsed),
    );
    const batchController = new AbortController();
    let remaining = chunk.length;
    const cleanups: Array<() => void> = [];
    for (const entry of chunk) {
      const onAbort = () => {
        remaining -= 1;
        if (remaining === 0) batchController.abort(entry.signal.reason);
      };
      if (entry.signal.aborted) {
        onAbort();
      } else {
        entry.signal.addEventListener('abort', onAbort, { once: true });
        cleanups.push(() => entry.signal.removeEventListener('abort', onAbort));
      }
    }
    try {
      const response = await send(batchUrl, token, batchController.signal);
      const text = await response.text();
      const requestId = response.headers.get('x-request-id');
      const headers: Record<string, string> = {
        'content-type': 'application/json',
        ...(requestId ? { 'x-request-id': requestId } : {}),
      };
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        for (const entry of chunk) {
          entry.resolve(response.ok ? invalidBatchResponse(response.status, headers) : textResponse(text, response.status, headers));
        }
        return;
      }
      if (response.ok) {
        if (!Array.isArray(parsed) || parsed.length !== chunk.length) {
          for (const entry of chunk) entry.resolve(invalidBatchResponse(response.status, headers));
          return;
        }
        for (let i = 0; i < chunk.length; i += 1) {
          const item = parsed[i];
          const status = isRecord(item) && 'error' in item ? itemErrorStatus(item, response.status) : 200;
          chunk[i]!.resolve(new Response(JSON.stringify(item), { status, headers }));
        }
        return;
      }
      if (Array.isArray(parsed) && parsed.length === chunk.length) {
        for (let i = 0; i < chunk.length; i += 1) {
          const item = parsed[i];
          const status = isRecord(item) && 'error' in item ? itemErrorStatus(item, response.status) : 200;
          chunk[i]!.resolve(new Response(JSON.stringify(item), { status, headers }));
        }
        return;
      }
      if (!Array.isArray(parsed) && (response.status === 400 || response.status === 404)) {
        for (const entry of chunk) entry.resolve(null);
        return;
      }
      for (const entry of chunk) entry.resolve(textResponse(text, response.status, headers));
    } catch (error) {
      const failure = error instanceof Error ? error : new Error('no answer');
      for (const entry of chunk) entry.reject(failure);
    } finally {
      for (const cleanup of cleanups) cleanup();
    }
  }

  return (
    url: string,
    token: string | undefined,
    credentials: string,
    signal: AbortSignal,
    mayWait = false,
  ): Promise<Response | null> | undefined => {
    const parsed = parseTrpcGet(url);
    if (!parsed) return undefined;
    const poll = parsed.module === 'notify' && mayWait;
    const key = `${parsed.module}\0${credentials}\0${poll}\0${token ?? ''}`;
    let group = groups.get(key);
    if (!group) {
      group = { module: parsed.module, token, items: [] };
      groups.set(key, group);
      // The browser drains microtasks between the inbox and alert timers, even on the same beat.
      if (poll) setTimeout(() => flush(key), 0);
      else queueMicrotask(() => flush(key));
    }
    return new Promise<Response | null>((resolve, reject) => {
      group.items.push({ parsed, signal, resolve, reject });
    });
  };
}
