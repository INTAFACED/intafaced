import type { IncomingHttpHeaders } from 'node:http';

/**
 * A person's key of a feature's own: in `x-<name>-key`, or as "Bearer ..." in `Authorization`. The front door takes `Authorization` away
 * before it hands a request on, so behind it only the first one arrives. Two different keys in one request are none.
 */
export function personKey(headers: IncomingHttpHeaders, name: string): string | undefined {
  const own = headers[`x-${name}-key`];
  const bearer = /^Bearer +(\S+)$/i.exec(headers.authorization ?? '')?.[1];
  const key = typeof own === 'string' && own.trim() !== '' ? own.trim() : undefined;
  if (key !== undefined && bearer !== undefined && key !== bearer) return undefined;
  return key ?? bearer;
}
