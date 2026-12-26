import { Resolver } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { sure } from '@intafaced/feature-kit';

const V4_REFUSED: ReadonlyArray<readonly [string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];
/** Inside the public IPv6 range, but tunnels to an IPv4 address or documentation only. */
const V6_REFUSED: ReadonlyArray<readonly [string, number]> = [
  ['2001::', 32],
  ['2001:db8::', 32],
  ['2002::', 16],
];
const refused = new BlockList();
for (const [net, prefix] of V4_REFUSED) refused.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of V6_REFUSED) refused.addSubnet(net, prefix, 'ipv6');
const publicV6 = new BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');

export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return !refused.check(ip, 'ipv4');
  return family === 6 && publicV6.check(ip, 'ipv6') && !refused.check(ip, 'ipv6');
}

/** How long finding the address of a firm's server may take. */
export const LOOKUP_MS = 3_000;

/**
 * All addresses of a name. Not `dns.lookup`: that has no time limit and holds one of the few threads the whole process shares, so a
 * few names that never answer would stop everybody's deliveries.
 */
async function addressesOf(host: string): Promise<string[]> {
  const resolver = new Resolver({ timeout: LOOKUP_MS, tries: 1 });
  const timer = setTimeout(() => resolver.cancel(), LOOKUP_MS);
  try {
    const found = await Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)]);
    return found.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  } finally {
    clearTimeout(timer);
  }
}

export interface Target {
  readonly url: URL;
  /** The address to connect to: the one that was checked, so a name cannot change its answer in between. */
  readonly ip: string;
}

/** Where a webhook may go: https on a public address. Null refuses. `testHosts` opens exact `host:port` pairs on test set-ups. */
export async function webhookTarget(raw: string, testHosts: readonly string[]): Promise<Target | null> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username !== '' || url.password !== '') return null;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const forTest = testHosts.includes(url.host);
  if (url.protocol !== 'https:' && !(forTest && url.protocol === 'http:')) return null;
  try {
    const found = isIP(host) ? [host] : await addressesOf(host);
    if (found.length === 0 || !(forTest || found.every(isPublicAddress))) return null;
    return { url, ip: sure(found[0]) };
  } catch {
    return null;
  }
}
