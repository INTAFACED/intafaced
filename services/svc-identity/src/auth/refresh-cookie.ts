/**
 * External: `__Host-` and `__Secure-` cookie prefixes require `Secure`, which localhost dev omits, so the cookie is named `ifc_rt`.
 */
import { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { DEVICE_COOKIE_MAX_AGE_SECONDS, DEVICE_COOKIE_NAME, DEVICE_COOKIE_PATH } from './trusted-devices.js';

export const REFRESH_COOKIE_NAME = 'ifc_rt';
export const REFRESH_COOKIE_PATHS = ['/trpc/auth.refresh', '/trpc/auth.logout'] as const;

export const DEFAULT_REFRESH_REUSE_GRACE_SECONDS = 10;
export const REFRESH_RECOVERY_SECONDS_CEILING = 600;
/**
 * So long the sign-in whose answer got lost is handed out again, to the same browser and only while nobody has used it. Without it a gap in the
 * network signs a person out on every device. It holds wherever nobody sets another number; 0 switches it off.
 */
export const DEFAULT_REFRESH_RECOVERY_SECONDS = 600;

export function parseRefreshRecoverySeconds(raw: unknown): number {
  if (raw === undefined || raw === null) return DEFAULT_REFRESH_RECOVERY_SECONDS;
  if (typeof raw === 'boolean') throw new Error('REFRESH_RECOVERY_SECONDS must be an integer');
  let text: string;
  if (typeof raw === 'number') {
    if (!Number.isSafeInteger(raw)) throw new Error('REFRESH_RECOVERY_SECONDS must be an integer');
    text = String(raw);
  } else if (typeof raw === 'string') {
    text = raw.trim();
    if (text === '') return DEFAULT_REFRESH_RECOVERY_SECONDS;
  } else {
    throw new Error('REFRESH_RECOVERY_SECONDS must be an integer');
  }
  if (!/^(0|[1-9]\d*)$/.test(text)) throw new Error('REFRESH_RECOVERY_SECONDS must be an integer');
  const n = Number(text);
  if (!Number.isSafeInteger(n) || n > REFRESH_RECOVERY_SECONDS_CEILING) {
    throw new Error('REFRESH_RECOVERY_SECONDS ceiling is 600');
  }
  return n;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export interface RefreshCookieBag {
  readonly presented: string | null;
  readonly browser: boolean;
  readonly secure: boolean;
  setCookie: string[] | null;
  issue(token: string, maxAgeSeconds: number): void;
  clear(): void;
  readonly presentedDevice: string | null;
  issueDevice(key: string): void;
}

/**
 * Every cookie that keeps a person signed in goes over an encrypted line only. The one exception is a developer's own machine: a proxy on the same
 * machine also asks for `localhost`, so the address alone never decides.
 */
function refreshCookieSecure(host: string | undefined, localStack: boolean): boolean {
  if (!localStack) return true;
  const bare = (host ?? '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  const hostname = bare.split(':')[0] ?? '';
  return !LOCAL_HOSTS.has(hostname);
}

function serializeRefreshCookie(token: string, options: { maxAgeSeconds: number; secure: boolean; path: string }): string {
  const parts = [`${REFRESH_COOKIE_NAME}=${token}`, 'HttpOnly'];
  if (options.secure) parts.push('Secure');
  parts.push('SameSite=Strict', `Path=${options.path}`, `Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`);
  return parts.join('; ');
}

function refreshCookieLines(token: string, options: { maxAgeSeconds: number; secure: boolean }): string[] {
  return REFRESH_COOKIE_PATHS.map((path) => serializeRefreshCookie(token, { ...options, path }));
}

/** External: RFC 6265 path-match: the cookie is sent only on an identical path or a directory-prefix path. */
export function cookiePathMatches(cookiePath: string, requestPath: string): boolean {
  const req = requestPath.split('?')[0] ?? '';
  if (cookiePath === req) return true;
  if (cookiePath.endsWith('/') && req.startsWith(cookiePath)) return true;
  return req.startsWith(cookiePath) && req[cookiePath.length] === '/';
}

function readRefreshCookie(header: string | undefined, name: string = REFRESH_COOKIE_NAME): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    if (trimmed.slice(0, eq) !== name) continue;
    const value = trimmed.slice(eq + 1).trim();
    return value.length > 0 ? value : null;
  }
  return null;
}

function serializeDeviceCookie(key: string, secure: boolean): string {
  const parts = [`${DEVICE_COOKIE_NAME}=${key}`, 'HttpOnly'];
  if (secure) parts.push('Secure');
  parts.push('SameSite=Strict', `Path=${DEVICE_COOKIE_PATH}`, `Max-Age=${DEVICE_COOKIE_MAX_AGE_SECONDS}`);
  return parts.join('; ');
}

function headerOne(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function openRefreshCookieBag(
  headers: {
    host?: string | string[] | undefined;
    origin?: string | string[] | undefined;
    cookie?: string | string[] | undefined;
  },
  localStack: boolean,
): RefreshCookieBag {
  const host = headerOne(headers.host);
  const origin = headerOne(headers.origin);
  const secure = refreshCookieSecure(host, localStack);
  let refreshLines: string[] = [];
  let deviceLines: string[] = [];
  const bag: RefreshCookieBag = {
    presented: readRefreshCookie(headerOne(headers.cookie)),
    presentedDevice: readRefreshCookie(headerOne(headers.cookie), DEVICE_COOKIE_NAME),
    browser: origin !== undefined,
    secure,
    setCookie: null,
    issue(token, maxAgeSeconds) {
      refreshLines = refreshCookieLines(token, { maxAgeSeconds, secure });
      bag.setCookie = [...refreshLines, ...deviceLines];
    },
    clear() {
      refreshLines = refreshCookieLines('', { maxAgeSeconds: 0, secure });
      bag.setCookie = [...refreshLines, ...deviceLines];
    },
    issueDevice(key) {
      deviceLines = [serializeDeviceCookie(key, secure)];
      bag.setCookie = [...refreshLines, ...deviceLines];
    },
  };
  return bag;
}

function isRefreshCookieCandidate(url: string): boolean {
  return url.startsWith('/trpc/') && (url.includes('auth.') || url.includes('webauthn.'));
}

export function installRefreshCookieHooks(
  app: FastifyInstance,
  options: { readonly localStack: boolean },
): (req: object) => RefreshCookieBag | undefined {
  const bags = new WeakMap<object, RefreshCookieBag>();
  app.addHook('onRequest', (req, _reply, done) => {
    const url = req.url;
    if (!isRefreshCookieCandidate(url)) {
      done();
      return;
    }
    if (req.method === 'POST' && req.headers['content-type'] === undefined) {
      const path = url.split('?')[0] ?? '';
      if (path.endsWith('/auth.refresh')) {
        req.headers['content-type'] = 'application/json';
      }
    }
    bags.set(req, openRefreshCookieBag(req.headers, options.localStack));
    done();
  });
  app.addHook('preParsing', (req, _reply, payload, done) => {
    if (req.method === 'POST' && req.headers['content-length'] === '0' && req.url.includes('/auth.refresh')) {
      const path = req.url.split('?')[0] ?? '';
      if (path.endsWith('/auth.refresh')) {
        req.headers['content-length'] = String(Buffer.byteLength('{}'));
        done(null, Readable.from(['{}']));
        return;
      }
    }
    done(null, payload);
  });
  app.addHook('onSend', async (req, reply, payload) => {
    const lines = bags.get(req)?.setCookie;
    if (lines) {
      for (const line of lines) reply.header('set-cookie', line);
    }
    return payload;
  });
  return (req) => bags.get(req);
}
