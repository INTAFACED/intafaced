/**
 * A subscriber's own webhook endpoint (SP-status-04). Only https to a public address: a loopback, private, link-local,
 * shared, multicast or reserved address is refused, both for an address written in the URL and for every address its
 * name resolves to. A name that does not resolve is refused too: nothing is stored that cannot be checked.
 */
import { lookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { addressAllowed } from '../alerts/webhook.js';

export type Resolver = (host: string) => Promise<readonly string[]>;

export const systemResolver: Resolver = async (host) => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);

/**
 * True for any address that is not a public unicast address: the alerts webhook guard's one list of refused blocks, with
 * no TEST loopback. An IPv6 address that carries an IPv4 one (mapped, compatible, translated) is judged by the IPv4
 * address it carries; NAT64 (64:ff9b::/96, 64:ff9b:1::/48) and 6to4 (2002::/16) are refused whole.
 */
export function privateAddress(ip: string): boolean {
  return !addressAllowed(ip.replace(/%.*$/, ''), false);
}

/**
 * POSTs to a webhook with the address pinned: the name is resolved once, every address it gives is checked, and the
 * connection goes to a checked address. A name that resolves to a private address at send time is refused, so a
 * second lookup cannot slip in another answer. Redirects are not followed.
 */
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

/** Null when the URL may be stored and called; otherwise why not. */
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
