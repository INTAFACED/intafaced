import type { FastifyInstance } from 'fastify';
import { MatchingUnavailableError } from './spot/matching-client.js';
import { safeErrorFields } from './trpc-error-log.js';

export const INTERNAL_ERROR_BODY = {
  code: 'ExchangeError',
  message: 'Internal server error',
  intafacedCode: 'trade.internal_error',
} as const;

const CLIENT_ERROR_BODIES: Readonly<
  Record<number, { readonly code: 'BadRequest'; readonly message: string; readonly intafacedCode: string }>
> = {
  413: { code: 'BadRequest', message: 'Request body is too large', intafacedCode: 'trade.body_too_large' },
  415: { code: 'BadRequest', message: 'Unsupported media type', intafacedCode: 'trade.unsupported_media_type' },
};

const DEFAULT_CLIENT_ERROR_BODY = {
  code: 'BadRequest',
  message: 'Invalid request',
  intafacedCode: 'trade.invalid_request',
} as const;

export function installTradeErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((err, request, reply) => {
    const statusCode =
      typeof err === 'object' && err !== null && 'statusCode' in err && typeof err.statusCode === 'number' ? err.statusCode : 500;
    const isFastifyClientError =
      statusCode >= 400 &&
      statusCode < 500 &&
      typeof err === 'object' &&
      err !== null &&
      (('code' in err && typeof err.code === 'string' && err.code.startsWith('FST_ERR_')) ||
        ('validation' in err && Array.isArray(err.validation)));

    if (isFastifyClientError) {
      if (reply.sent) return;
      return reply.code(statusCode).send(CLIENT_ERROR_BODIES[statusCode] ?? DEFAULT_CLIENT_ERROR_BODY);
    }

    const upstreamDetail = err instanceof MatchingUnavailableError && err.upstreamDetail ? err.upstreamDetail : undefined;
    request.log.error(
      {
        err: safeErrorFields(err),
        ...(upstreamDetail ? { upstreamDetail } : {}),
      },
      'unhandled request error',
    );
    if (reply.sent) return;
    return reply.code(500).send(INTERNAL_ERROR_BODY);
  });
}
