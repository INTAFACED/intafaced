import { router, TRPCError } from '@intafaced/contracts/trpc';
import {
  PAY_HALTS_HISTORY,
  PAY_HALTS_OPERATOR_STATUS,
  PAY_HALTS_PENDING_CLEARS,
  PAY_HALTS_SET,
} from '@intafaced/contracts/pay-halt-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import type { FounderAuthority } from '../founder-authority.js';
import { PayHaltError, type PayHaltStore } from '../halts/store.js';
import { PayError } from '../payment-service.js';
import { allowMerchantRead } from '../merchant-read-access.js';
import type { MerchantTeamRead } from '../merchant-team-read.js';
import { assertMerchantOwnership, type MerchantOwnerLookup } from '../merchant-ownership.js';
import { founderProcedure } from './founder-procedure.js';
import { payRefusal } from '../record-refusal.js';
import { hasScope } from '@intafaced/auth';
import { PAY_PAY_HALTS_STATUS } from '@intafaced/contracts/pay-pay-halts-procedures';

export interface PayHaltsDeps {
  readonly store: PayHaltStore;
  readonly merchants: MerchantOwnerLookup;
  readonly team?: MerchantTeamRead | null;
}

class PayHaltsRouterError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

function unavailable(): never {
  const cause = new PayHaltError('pay.halt_store_unavailable');
  throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: cause.code, cause });
}

function mapError(error: unknown): never {
  if (error instanceof TRPCError) throw error;
  if (error instanceof PayHaltError) {
    switch (error.code) {
      case 'pay.halt_target_not_found':
      case 'pay.halt_target_unknown_rail':
        throw new TRPCError({ code: 'NOT_FOUND', message: error.code, cause: error });
      case 'pay.halt_target_unsupported':
        throw new TRPCError({ code: 'BAD_REQUEST', message: error.code, cause: error });
      case 'pay.halt_store_unavailable':
        break;
      default: {
        const unreachable: never = error.code;
        void unreachable;
      }
    }
  }
  const cause = new PayHaltError('pay.halt_store_unavailable');
  throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: cause.code, cause });
}

export function createPayHaltsRouter(founderAuthority: FounderAuthority, deps?: PayHaltsDeps) {
  const parts = { refusalOf: payRefusal, founder: founderProcedure(founderAuthority) };
  return router({
    payHalts: router({
      status: mountRecord(
        PAY_PAY_HALTS_STATUS,
        async ({ ctx, input }) => {
          if (!deps) return unavailable();
          if (!input.merchantId && !hasScope(ctx.principal.scopes, 'pay:read')) {
            throw new TRPCError({ code: 'FORBIDDEN', message: 'Scope "pay:read" is required' });
          }
          if (input.merchantId) {
            try {
              await allowMerchantRead({
                ownerCheck: () => assertMerchantOwnership(deps.merchants, ctx.principal?.userId, input.merchantId!),
                team: deps.team,
                userId: ctx.principal?.userId,
                merchantId: input.merchantId,
                permission: 'halts.read',
              });
            } catch (err) {
              if (err instanceof PayError && err.code !== 'pay.merchant_not_found') throw err;
              const cause = new PayHaltsRouterError('pay.merchant_forbidden');
              throw new TRPCError({ code: 'FORBIDDEN', message: cause.code, cause });
            }
          }
          return deps.store.status(input.merchantId);
        },
        payRefusal,
      ),
      operatorStatus: mountRecord(
        PAY_HALTS_OPERATOR_STATUS,
        async () => {
          if (!deps) return unavailable();
          return deps.store.operatorStatus();
        },
        parts,
      ),
      set: mountRecord(
        PAY_HALTS_SET,
        async ({ ctx, input }) => {
          if (!deps) return unavailable();
          try {
            return await deps.store.set(ctx.founderUserId, input);
          } catch (error) {
            return mapError(error);
          }
        },
        parts,
      ),
      history: mountRecord(
        PAY_HALTS_HISTORY,
        async ({ input }) => {
          if (!deps) return unavailable();
          try {
            return await deps.store.history(input);
          } catch (error) {
            return mapError(error);
          }
        },
        parts,
      ),
      pendingClears: mountRecord(
        PAY_HALTS_PENDING_CLEARS,
        async ({ input }) => {
          if (!deps) return unavailable();
          try {
            return await deps.store.pendingClears(input);
          } catch (error) {
            return mapError(error);
          }
        },
        parts,
      ),
    }),
  });
}
