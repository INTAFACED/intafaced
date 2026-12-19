import type { Sql } from 'postgres';
import { hasScope, requireScope, type Scope } from '@intafaced/auth';
import { type ServiceCheck, TRPCError } from '@intafaced/contracts/trpc';
import { wrapOps } from './merchant-ops/errors.js';
import { SHUT } from './owner-pay-grant-recheck.js';

export const PAY_OR_ONBOARD: readonly [Scope, Scope] = ['pay:write', 'pay:onboard'];

export function teamMemberCheck(sql: () => Sql): ServiceCheck {
  return async (ctx) => {
    const principal = ctx.principal;
    const db = await wrapOps(() => sql());
    const owned = await db<Array<{ id: string }>>`SELECT id FROM pay.merchants WHERE user_id = ${principal.userId} LIMIT 1`;
    if (owned[0] || hasScope(principal.scopes, 'pay:write')) {
      if (!hasScope(principal.scopes, 'pay:write')) refuse();
      requireScope(principal, 'pay:write');
      await ctx.ownerPayGrant?.assertStillGranted(principal, 'pay:write');
      return;
    }
    const member = await db<Array<{ merchant_id: string }>>`
      SELECT t.merchant_id
        FROM pay.merchant_team_members t
        JOIN pay.merchants m ON m.id = t.merchant_id
       WHERE t.user_id = ${principal.userId} AND t.status = 'active'
         AND m.kyb_status = 'approved' AND NOT (m.status::text = ANY(${[...SHUT]}))
       LIMIT 1`;
    if (!member[0]) refuse();
  };
}

export const membershipExit: ServiceCheck = (ctx) => {
  const held = PAY_OR_ONBOARD.find((scope) => hasScope(ctx.principal.scopes, scope));
  if (!held) refuse();
  try {
    requireScope(ctx.principal, held);
  } catch (err) {
    const mfa = (err as { code?: string }).code === 'mfa.required';
    throw new TRPCError({ code: mfa ? 'UNAUTHORIZED' : 'FORBIDDEN', message: (err as Error).message, cause: err });
  }
};

function refuse(): never {
  throw new TRPCError({ code: 'FORBIDDEN', message: 'Scope "pay:write" is required' });
}
