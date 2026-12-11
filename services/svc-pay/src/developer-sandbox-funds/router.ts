import { TRPCError, router, scopedProcedure } from '@intafaced/contracts/trpc';
import { type SandboxFundRefusal } from '@intafaced/contracts/developer-sandboxes';
import type { Sql } from 'postgres';
import type { SandboxFundSettings } from './settings.js';
import { SandboxFundError, SandboxStore } from './store.js';
import {
  PAY_SANDBOX_FUNDS_BALANCE,
  PAY_SANDBOX_FUNDS_FUND,
  PAY_SANDBOX_FUNDS_RESET,
} from '@intafaced/contracts/pay-sandbox-funds-procedures';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';

const STATUS: Record<SandboxFundRefusal, TRPCError['code']> = {
  'pay.sandbox_funds_unset': 'PRECONDITION_FAILED',
  'pay.sandbox_reset_cap_unset': 'PRECONDITION_FAILED',
  'pay.sandbox_reset_cap_reached': 'TOO_MANY_REQUESTS',
  'pay.sandbox_request_conflict': 'CONFLICT',
};

const sandboxRefusal: RefusalOf = (err) =>
  err instanceof TRPCError && err.cause instanceof SandboxFundError ? { code: err.cause.code, error: err } : undefined;

async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof SandboxFundError) {
      throw new TRPCError({ code: STATUS[error.code], message: `[${error.code}] ${error.message}`, cause: error });
    }
    throw error;
  }
}

export function createSandboxFundsRouter(deps: { readonly sql: Sql; readonly settings: SandboxFundSettings }) {
  const store = new SandboxStore(deps.sql, deps.settings);
  const read = scopedProcedure('trade:read', { person: true });
  const write = scopedProcedure('trade:write', { person: true });
  return router({
    sandboxFunds: router({
      balance: mountRecord(
        PAY_SANDBOX_FUNDS_BALANCE,
        ({ ctx, input }) => guarded(() => store.balance({ userId: ctx.principal.userId, sandboxId: input.sandboxId })),
        sandboxRefusal,
      ),
      fund: mountRecord(
        PAY_SANDBOX_FUNDS_FUND,
        ({ ctx, input }) => guarded(() => store.fund({ userId: ctx.principal.userId, sandboxId: input.sandboxId }, input.requestId)),
        sandboxRefusal,
      ),
      reset: mountRecord(
        PAY_SANDBOX_FUNDS_RESET,
        ({ ctx, input }) => guarded(() => store.reset({ userId: ctx.principal.userId, sandboxId: input.sandboxId }, input.requestId)),
        sandboxRefusal,
      ),
    }),
  });
}
