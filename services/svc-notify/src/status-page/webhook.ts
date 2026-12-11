import { lookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { addressAllowed } from '../alerts/webhook.js';

export type Resolver = (host: string) => Promise<readonly string[]>;

export const systemResolver: Resolver = async (host) => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);

export function privateAddress(ip: string): boolean {
  return !addressAllowed(ip.replace(/%.*$/, ''), false);
}

export type WebhookPost = (url: string, body: string, headers: Record<string, string>, timeoutMs: number) => Promise<{ ok: boolean }>;

export function pinnedPost(resolve: Resolver = systemResolver): WebhookPost {
  return (raw, body, headers, timeoutMs) =>
    new Promise((settle, fail) => {
      const url = new URL(raw);
      const req = httpsRequest(
        url,
        {
          method: 'POST',
          headers: { ...headers, 'content-length': Buffer.byteLength(body) },
          timeout: timeoutMs,
          lookup: (host, options, done) => {
            const answer = isIP(host) ? Promise.resolve([host]) : resolve(host);
            answer.then(
              (addresses) => {
                const address = addresses[0];
                if (!address || addresses.some(privateAddress)) {
                  done(Object.assign(new Error('status.webhook_target_refused'), { code: 'EREFUSED' }), '', 4);
                  return;
                }
                if ((options as { all?: boolean }).all) {
                  (done as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [
                    { address, family: isIP(address) },
                  ]);
                } else done(null, address, isIP(address));
              },
              (err: Error) => done(err as NodeJS.ErrnoException, '', 4),
            );
          },
        },
        (res) => {
          res.resume();
          res.on('end', () => settle({ ok: (res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300 }));
        },
      );
      req.on('timeout', () => req.destroy(new Error('webhook timeout')));
      req.on('error', fail);
      req.end(body);
    });
}

export async function webhookTargetProblem(raw: string, resolve: Resolver = systemResolver): Promise<string | null> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'not_a_url';
  }
  if (url.protocol !== 'https:') return 'not_https';
  if (url.username || url.password) return 'credentials_in_url';
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal'))
    return 'private_address';
  if (isIP(host)) return privateAddress(host) ? 'private_address' : null;
  let addresses: readonly string[];
  try {
    addresses = await resolve(host);
  } catch {
    return 'unresolved';
  }
  if (addresses.length === 0) return 'unresolved';
  return addresses.some(privateAddress) ? 'private_address' : null;
}
