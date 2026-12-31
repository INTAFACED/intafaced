import type { FastifyLoggerOptions } from 'fastify';

/** An address as our own logs may show it: which call it was. What somebody asked for stands behind the question mark and stays out. */
export const loggedPath = (url: string): string => url.split('?', 1)[0] ?? '';

/** For every line this service writes. `req` is Fastify's own, with the address as above. */
export const IDENTITY_LOG_SERIALIZERS: NonNullable<FastifyLoggerOptions['serializers']> = {
  req: (req) => ({
    method: req.method,
    url: loggedPath(req.url),
    version: String(req.headers?.['accept-version'] ?? '') || undefined,
    host: req.host,
    remoteAddress: req.ip,
    remotePort: req.socket?.remotePort,
  }),
};
