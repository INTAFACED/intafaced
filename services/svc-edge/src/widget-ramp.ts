import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

export const WIDGET_RAMP_PATH = '/api/widget/ramp' as const;
export const WIDGET_IFRAME_RETIRED = 'ops.widget_iframe_retired' as const;
const WIDGET_IFRAME_RETIRED_MESSAGE = 'The embeddable ramp widget is retired. The ramp is not offered inside third-party pages.' as const;

function refererOrigin(raw: string | string[] | undefined): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048) return 'none';
  try {
    const origin = new URL(value).origin;
    return origin === 'null' ? 'none' : origin;
  } catch {
    return 'none';
  }
}

function fetchDest(raw: string | string[] | undefined): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' && /^[a-z-]{1,24}$/.test(value) ? value : 'none';
}

export function registerWidgetRampRoute(app: FastifyInstance): void {
  app.get(WIDGET_RAMP_PATH, async (req: FastifyRequest, reply: FastifyReply) => {
    req.log.info(
      { secFetchDest: fetchDest(req.headers['sec-fetch-dest']), refererOrigin: refererOrigin(req.headers.referer) },
      'edge: retired ramp widget requested',
    );
    reply.header('x-frame-options', 'DENY');
    reply.header('content-security-policy', "frame-ancestors 'none'");
    reply.header('cache-control', 'no-store');
    return reply.code(410).send({ code: WIDGET_IFRAME_RETIRED, message: WIDGET_IFRAME_RETIRED_MESSAGE });
  });
}
