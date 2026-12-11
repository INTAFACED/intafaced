import { UPSTREAMS } from './routes.js';

const PAY_PREFIX = UPSTREAMS.find((u) => u.module === 'pay')?.prefix ?? '/api/pay';
const CHECKOUT_PREFIX = `${PAY_PREFIX}/checkout`;
const LINK_PREFIX = `${PAY_PREFIX}/pay/link/`;
const SESSION_PREFIX = `${CHECKOUT_PREFIX}/session/`;
const SESSION_TOKEN = /^[A-Za-z0-9_-]{1,256}$/;

const CHECKOUT_HEADERS = [
  'cache-control',
  'pragma',
  'referrer-policy',
  'x-content-type-options',
  'x-frame-options',
  'content-security-policy',
] as const;

export function isHostedCheckoutPath(pathname: string): boolean {
  return pathname === CHECKOUT_PREFIX || pathname.startsWith(`${CHECKOUT_PREFIX}/`) || pathname.startsWith(LINK_PREFIX);
}

export function upstreamRedirectMode(pathname: string): 'manual' | 'error' {
  return isHostedCheckoutPath(pathname) ? 'manual' : 'error';
}

export function hostedCheckoutHeaders(pathname: string, upstream: { get(name: string): string | null }): Record<string, string> {
  if (!isHostedCheckoutPath(pathname)) return {};
  const out: Record<string, string> = {};
  for (const name of CHECKOUT_HEADERS) {
    const value = upstream.get(name);
    if (value !== null) out[name] = value;
  }
  return out;
}

export function hostedCheckoutLocation(status: number, upstream: { get(name: string): string | null }): string | null {
  if (status !== 303) return null;
  const location = upstream.get('location')?.trim() ?? '';
  if (!location.startsWith(SESSION_PREFIX)) return null;
  return SESSION_TOKEN.test(location.slice(SESSION_PREFIX.length)) ? location : null;
}
