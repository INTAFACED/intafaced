import { AuthError, requireMfa, type Principal } from '@intafaced/auth';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { publicProcedure, scopedProcedure } from '@intafaced/contracts/trpc';
import type { RefusalOf } from '@intafaced/contracts/procedure-mount';
import { CAMPAIGNS_REFUSAL_STATUS } from '@intafaced/contracts/campaigns-procedures';
import { CampaignsError } from '../codes.js';

export const guard = { module: 'campaigns', plane: 'fiat' } as const;

export const sourceOf = (ctx: object): string | null => (ctx as { sourceAddress?: string | null }).sourceAddress ?? null;

export const refusalOf: RefusalOf = (err) =>
  err instanceof CampaignsError
    ? {
        code: err.code,
        error: new TRPCError({ code: CAMPAIGNS_REFUSAL_STATUS[err.code], message: `${err.message} [${err.code}]`, cause: err }),
      }
    : undefined;

export function mapError(err: unknown): never {
  const refusal = refusalOf(err);
  if (refusal) throw refusal.error;
  if (err instanceof AuthError) throw new TRPCError({ code: 'FORBIDDEN', message: err.message, cause: err });
  throw err;
}

export function requireOpsMfa(ctx: { principal: Principal }): void {
  try {
    requireMfa(ctx.principal);
  } catch (err) {
    mapError(err);
  }
}

export const opsProcedure = scopedProcedure('campaigns:ops', guard).use(({ ctx, next }) => {
  requireOpsMfa(ctx);
  return next();
});

export const health = publicProcedure
  .output(z.object({ ok: z.literal(true), service: z.literal('svc-campaigns') }))
  .query(() => ({ ok: true as const, service: 'svc-campaigns' as const }));
