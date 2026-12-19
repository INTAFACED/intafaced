import { z } from 'zod';
import type { Context } from '@intafaced/contracts';
import { router, scopedProcedure, TRPCError } from '@intafaced/contracts/trpc';
import { accountStatusSchema } from '@intafaced/contracts/identity-account-status';
import type { AccountStatusDesk } from './account-status.js';
import { IDENTITY_ACCOUNT_STATUS_MINE } from '@intafaced/contracts/identity-account-status-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { codedRefusal } from '../record-refusal.js';

function refuseNonOperator(ctx: Context): void {
  const p = ctx.principal;
  if (!p || p.kid || p.sub_account)
    throw new TRPCError({ code: 'FORBIDDEN', message: 'Staff reads need a person signed in', cause: { code: 'operator.denied' } });
}

function refuseSubAccount(ctx: Context): void {
  if (ctx.principal?.sub_account)
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'Sign in to the main account to read its status',
      cause: { code: 'identity.delegated_refused' },
    });
}

const inlineSchema1 = z.object({ userId: z.string().guid() }).strict();

export function createAccountStatusRouter(desk: AccountStatusDesk) {
  const read = async (userId: string, view: 'owner' | 'staff') => {
    const status = await desk.read(userId, view);
    if (!status) throw new TRPCError({ code: 'NOT_FOUND', message: 'Account not found', cause: { code: 'auth.not_found' } });
    return status;
  };
  return router({
    accountStatus: router({
      mine: mountRecord(
        IDENTITY_ACCOUNT_STATUS_MINE,
        ({ ctx }) => {
          refuseSubAccount(ctx);
          return read(ctx.principal.userId, 'owner');
        },
        codedRefusal,
      ),
      of: scopedProcedure('admin:read', { person: true })
        .input(inlineSchema1)
        .output(accountStatusSchema)
        .query(({ ctx, input }) => {
          refuseNonOperator(ctx);
          return read(input.userId, 'staff');
        }),
    }),
  });
}
