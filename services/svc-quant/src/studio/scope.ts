import type { Context } from '@intafaced/contracts';
import { TRPCError } from '@intafaced/contracts/trpc';

export const STUDIO_SERVICE_ALLOWLIST: readonly string[] = [];

const ADMIN_SCOPES: ReadonlySet<string> = new Set(['admin:read', 'admin:write', 'admin:treasury', 'admin:compliance']);

function sessionAccountId(principal: NonNullable<Context['principal']>): string {
  return principal.sub_account ?? principal.userId;
}

export function resolveStudioAccount(ctx: Context, bodyAccountId: string | undefined, allowlist: ReadonlySet<string>): string {
  if (ctx.principal) return sessionAccountId(ctx.principal);
  if (ctx.service) {
    if (!allowlist.has(ctx.service)) {
      throw new TRPCError({
        code: 'FORBIDDEN',
        message: 'quant.studio_service_denied — this service is not allow-listed for saved strategies',
      });
    }
    if (!bodyAccountId) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: 'quant.studio_account_required — a service caller must pass accountId',
      });
    }
    return bodyAccountId;
  }
  throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Authentication required' });
}

export function requireStudioOperator(ctx: Context): void {
  if (!ctx.principal) {
    throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Authentication required' });
  }
  if (!ctx.principal.scopes.some((scope) => ADMIN_SCOPES.has(scope))) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'quant.studio_operator_forbidden — admin scope required',
    });
  }
}
