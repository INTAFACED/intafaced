import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import type { ResolvedAddress } from './webhook-url-guard.js';

export interface PinnedPostRequest {
  readonly url: URL;
  readonly addresses: readonly ResolvedAddress[];
  readonly headers: Record<string, string>;
  readonly body: string;
  readonly timeoutMs: number;
}

export interface PinnedPostResult {
  readonly status: number;
}

export type WebhookTransport = (req: PinnedPostRequest) => Promise<PinnedPostResult>;

const CONNECT_ERRORS: ReadonlySet<string> = new Set([
  'ECONNREFUSED',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'ETIMEDOUT',
  'EADDRNOTAVAIL',
  'EAFNOSUPPORT',
]);

class ConnectFailure extends Error {
  constructor(override readonly cause: Error) {
    super(cause.message);
  }
}

function postOnce(req: PinnedPostRequest, address: ResolvedAddress, signal: AbortSignal): Promise<PinnedPostResult> {
  return new Promise<PinnedPostResult>((resolve, reject) => {
    const { url } = req;
    const secure = url.protocol === 'https:';
    const hostname = url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname;
    const send = secure ? httpsRequest : httpRequest;
    let connected = false;
    const out = send(
      {
        host: address.address,
        family: address.family,
        port: url.port === '' ? (secure ? 443 : 80) : Number(url.port),
        method: 'POST',
        path: `${url.pathname}${url.search}`,
        headers: { ...req.headers, host: url.host, 'content-length': String(Buffer.byteLength(req.body)) },
        ...(secure && isIP(hostname) === 0 ? { servername: hostname } : {}),
        agent: false,
        signal,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        res.destroy();
        resolve({ status });
      },
    );
    out.on('socket', (socket) => {
      if (socket.connecting) socket.once('connect', () => (connected = true));
      else connected = true;
    });
    out.on('error', (err: NodeJS.ErrnoException) => {
      const code = err.code;
      if (!connected && !signal.aborted && code && CONNECT_ERRORS.has(code)) reject(new ConnectFailure(err));
      else reject(err);
    });
    out.end(req.body);
  });
}

export const pinnedPost: WebhookTransport = async (req) => {
  const signal = AbortSignal.timeout(req.timeoutMs);
  let last: Error | undefined;
  for (const address of req.addresses) {
    try {
      return await postOnce(req, address, signal);
    } catch (err) {
      if (!(err instanceof ConnectFailure)) throw err;
      last = err.cause;
    }
  }
  throw last ?? new Error('webhook_no_address');
};
