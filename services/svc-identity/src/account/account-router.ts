import { z } from 'zod';
import { protectedProcedure, router, TRPCError } from '@intafaced/contracts/trpc';
import { factorGateTrpcError } from '../auth/factor-gate.js';
import { userCopy } from '../user-copy.js';
import { ContactError, type ContactDeps, type ContactLog } from './contact-common.js';
import { EmailChange } from './email-change.js';
import type { createCompromiseRouter } from './compromise-router.js';
import type { createSafetyRouter } from './safety-router.js';

const accepted = z.object({ accepted: z.literal(true) });
const ok = z.object({ ok: z.literal(true) });

export class AccountChange {
  readonly email: EmailChange;
  private readonly deps: ContactDeps;

  constructor(deps: ContactDeps) {
    this.deps = deps;
    this.email = new EmailChange(deps);
  }

  useLog(log: ContactLog): void {
    this.deps.log = log;
  }
}

function delegated(principal: { kid?: string | null; sub_account?: string | null }): boolean {
  return Boolean(principal.kid || principal.sub_account);
}

function toTrpc(err: unknown): never {
  if (err instanceof TRPCError) throw err;
  const refused = factorGateTrpcError(err);
  if (refused) throw refused;
  if (err instanceof ContactError) {
    const code =
      err.code === 'auth.session_invalid'
        ? 'UNAUTHORIZED'
        : err.code === 'auth.change_unwired' || err.code === 'identity.account_unwired' || err.code.startsWith('identity.step_up_')
          ? 'PRECONDITION_FAILED'
          : err.code === 'identity.delegated_refused' || err.code === 'identity.account_frozen_self'
            ? 'FORBIDDEN'
            : 'BAD_REQUEST';
    const message = err.code === 'auth.change_unwired' ? err.message : userCopy(err.code);
    throw new TRPCError({ code, message, cause: err });
  }
  throw err;
}

const inlineSchema1 = z.object({ newEmail: z.string().max(320), stepUpApprovalId: z.string().guid() }).strict();
const inlineSchema2 = z.object({ code: z.string().min(1).max(200) }).strict();

export function createAccountRouter(
  account: AccountChange | undefined,
  compromised: ReturnType<typeof createCompromiseRouter>,
  safety: ReturnType<typeof createSafetyRouter>,
) {
  const email = (): EmailChange => {
    if (!account) throw new ContactError('identity.account_unwired');
    return account.email;
  };

  return router({
    compromised,
    safety,
    email: router({
      begin: protectedProcedure
        .input(inlineSchema1)
        .output(accepted)
        .mutation(async ({ ctx, input }) => {
          try {
            if (delegated(ctx.principal)) throw new ContactError('identity.delegated_refused');
            return await email().begin({
              userId: ctx.principal.userId,
              sessionId: ctx.principal.sid,
              newEmail: input.newEmail,
              stepUpApprovalId: input.stepUpApprovalId,
            });
          } catch (err) {
            toTrpc(err);
          }
        }),
      confirm: protectedProcedure
        .input(inlineSchema2)
        .output(ok)
        .mutation(async ({ ctx, input }) => {
          try {
            if (delegated(ctx.principal)) throw new ContactError('identity.delegated_refused');
            return await email().confirm({ userId: ctx.principal.userId, sessionId: ctx.principal.sid, code: input.code });
          } catch (err) {
            toTrpc(err);
          }
        }),
    }),
  });
}
