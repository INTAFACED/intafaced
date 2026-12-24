import { keyRateLimitSchema, type KeyRateLimit } from '@intafaced/contracts/api-rate-limits';
import { z } from 'zod';
import { publicProcedure, router, TRPCError } from '@intafaced/contracts/trpc';
import { AuthError } from './auth/auth-service.js';
import { requestProductAls } from './auth/auth-service-product.js';
import { assertEdgeSignedRequest, requestSignAls, requestSignWireSchema } from './auth/api-key-request-sign.js';
import { userCopy } from './user-copy.js';

type ProductExchanger = {
  exchangeApiKey(
    key: string,
    requestOrigin?: string | null,
  ): Promise<{
    accessToken: string;
    expiresAt: Date;
    userId: string;
    keyId: string;
    scopes: string[];
    mode: 'live' | 'sandbox';
    requireSignature?: boolean;
    requireNonEmptyIpAllowlist?: boolean;
    ipAllowlist?: string[];
    rateLimit?: KeyRateLimit | null;
    apiVersionDefault?: string | null;
  }>;
};

function toProductTrpc(err: unknown): never {
  if (err instanceof TRPCError) throw err;
  if (err instanceof AuthError) {
    const message = userCopy(err.code);
    if (
      err.code === 'auth.invalid_credentials' ||
      err.code === 'auth.domain_not_allowed' ||
      err.code === 'auth.request_unsigned' ||
      err.code === 'auth.request_stale' ||
      err.code === 'auth.request_future' ||
      err.code === 'auth.request_tampered' ||
      err.code === 'auth.request_replay' ||
      err.code === 'auth.ip_allowlist_required' ||
      err.code === 'auth.api_key_expired' ||
      err.code === 'auth.edge_unauthenticated'
    ) {
      throw new TRPCError({ code: 'UNAUTHORIZED', message, cause: err });
    }
    if (err.code === 'auth.request_window_unset') {
      throw new TRPCError({ code: 'PRECONDITION_FAILED', message, cause: err });
    }
    if (err.code === 'auth.api_key_revoked') {
      throw new TRPCError({ code: 'FORBIDDEN', message, cause: err });
    }
    if (err.code === 'auth.account_frozen' || err.code === 'auth.sub_account_denied' || err.code === 'auth.delegate_cannot_grant') {
      throw new TRPCError({ code: 'FORBIDDEN', message: err.code === 'auth.delegate_cannot_grant' ? err.message : message, cause: err });
    }
    throw new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
  }
  throw new TRPCError({ code: 'BAD_REQUEST', message: (err as Error).message, cause: err });
}

const inlineSchema1 = z.object({
  key: z.string().min(8).max(200),
  product: z.string().min(1).max(64),
  request: requestSignWireSchema.optional(),
});
const inlineSchema2 = z.object({
  accessToken: z.string(),
  expiresAt: z.string(),
  userId: z.string().guid(),
  keyId: z.string().guid(),
  scopes: z.array(z.string()),
  mode: z.enum(['live', 'sandbox']),
  product: z.string(),
  requireSignature: z.boolean().optional(),
  requireNonEmptyIpAllowlist: z.boolean().optional(),
  ipAllowlist: z.array(z.string()).optional(),
  rateLimit: keyRateLimitSchema.nullable().optional(),
  apiVersionDefault: z.string().nullable().optional(),
});

export function createApiKeyProductRouter(exchanger: ProductExchanger) {
  return router({
    exchangeApiKeyForProduct: publicProcedure
      .input(inlineSchema1)
      .output(inlineSchema2)
      .mutation(async ({ input, ctx }) => {
        try {
          assertEdgeSignedRequest(ctx.service, input.request);
          const clientOrigin = (ctx as { clientOrigin?: string }).clientOrigin;
          const result = await requestProductAls.run(input.product, () =>
            requestSignAls.run(input.request, () => exchanger.exchangeApiKey(input.key, clientOrigin)),
          );
          return {
            accessToken: result.accessToken,
            expiresAt: result.expiresAt.toISOString(),
            userId: result.userId,
            keyId: result.keyId,
            scopes: result.scopes,
            mode: result.mode,
            product: input.product,
            ...(result.requireSignature === undefined ? {} : { requireSignature: result.requireSignature }),
            ...(result.requireNonEmptyIpAllowlist === undefined ? {} : { requireNonEmptyIpAllowlist: result.requireNonEmptyIpAllowlist }),
            ...(result.ipAllowlist === undefined ? {} : { ipAllowlist: result.ipAllowlist }),
            ...(result.rateLimit === undefined ? {} : { rateLimit: result.rateLimit }),
            ...(result.apiVersionDefault === undefined ? {} : { apiVersionDefault: result.apiVersionDefault }),
          };
        } catch (err) {
          toProductTrpc(err);
        }
      }),
  });
}
