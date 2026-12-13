import type { Sql } from 'postgres';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import { PERMISSION_AREAS, SubMerchantError, refuseSubMerchantWithoutConsent, type SubMerchantService } from './submerchants.js';
import { readSubMerchantSummary } from './merchant-portal/summary.js';
import {
  PAY_SUBMERCHANT_LIST,
  PAY_SUBMERCHANT_GET,
  PAY_SUBMERCHANT_CREATE,
  PAY_SUBMERCHANT_SUMMARY,
} from '@intafaced/contracts/pay-submerchant-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { payRefusal } from './record-refusal.js';
import {
  PAY_SUBMERCHANT_PERMISSION_AREAS,
  PAY_SUBMERCHANT_PERMISSION_LIST,
  PAY_SUBMERCHANT_PERMISSION_HISTORY,
  PAY_SUBMERCHANT_PERMISSION_GRANT,
  PAY_SUBMERCHANT_PERMISSION_REVOKE,
} from '@intafaced/contracts/pay-submerchant-permission-procedures';

export interface ActorMerchantLookup {
  getMerchantByUserId(userId: string): Promise<{ id: string } | null>;
}

const CALLER_FAULT: Readonly<Record<string, 'FORBIDDEN' | 'BAD_REQUEST' | 'NOT_FOUND' | 'CONFLICT' | 'PRECONDITION_FAILED'>> = {
  'pay.merchant_not_found': 'NOT_FOUND',
  'pay.submerchant_not_onboarded': 'FORBIDDEN',
  'pay.submerchant_out_of_scope': 'FORBIDDEN',
  'pay.submerchant_permission_denied': 'FORBIDDEN',
  'pay.submerchant_consent_required': 'FORBIDDEN',
  'pay.submerchant_grant_lateral': 'FORBIDDEN',
  'pay.submerchant_grant_self': 'BAD_REQUEST',
  'pay.submerchant_grant_redundant': 'BAD_REQUEST',
  'pay.submerchant_revoke_redundant': 'BAD_REQUEST',
  'pay.submerchant_area_unknown': 'BAD_REQUEST',
  'pay.submerchant_too_deep': 'BAD_REQUEST',
  'pay.submerchant_reason_required': 'BAD_REQUEST',
  'pay.submerchant_pricing_invalid': 'BAD_REQUEST',
  'pay.submerchant_settling_party_unsupported': 'BAD_REQUEST',
  'pay.submerchant_user_already_merchant': 'CONFLICT',
  'pay.submerchant_cycle': 'CONFLICT',
  'pay.submerchant_list_limit_unset': 'PRECONDITION_FAILED',
  'pay.submerchant_permission_list_limit_unset': 'PRECONDITION_FAILED',
  'pay.submerchant_permission_history_limit_unset': 'PRECONDITION_FAILED',
  'pay.identity_admission_unavailable': 'PRECONDITION_FAILED',
  'pay.submerchant_summary_limit_unset': 'PRECONDITION_FAILED',
  'pay.submerchant_summary_grants_limit_unset': 'PRECONDITION_FAILED',
  'pay.list_cursor_invalid': 'BAD_REQUEST',
  'pay.submerchant_summary_unavailable': 'PRECONDITION_FAILED',
};

function toTrpcError(err: unknown): unknown {
  if (err instanceof SubMerchantError) {
    const code = CALLER_FAULT[err.code];
    if (code) return new TRPCError({ code, message: `${err.code}: ${err.message}`, cause: err });
  }
  return err;
}

export function createSubMerchantRouter(subMerchants: SubMerchantService, merchants: ActorMerchantLookup, sql?: Sql) {
  const wrap = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      throw toTrpcError(err);
    }
  };

  const actor = async (userId: string | undefined): Promise<string> => {
    if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });
    const merchant = await merchants.getMerchantByUserId(userId);
    if (!merchant) {
      throw new SubMerchantError(
        'This account is not a merchant, so it holds no position in any sub-merchant tree.',
        'pay.submerchant_not_onboarded',
      );
    }
    return merchant.id;
  };

  return router({
    submerchant: router({
      create: mountRecord(
        PAY_SUBMERCHANT_CREATE,
        ({ ctx, input }) =>
          wrap(async () => {
            refuseSubMerchantWithoutConsent();
            const actorMerchantId = await actor(ctx.principal?.userId);
            const record = await subMerchants.createSubMerchant({
              actorMerchantId,
              parentMerchantId: input.parentMerchantId,
              userId: input.userId,
              pricing: input.pricing,
              settlingParty: input.settlingParty,
              settlementPrefs: input.settlementPrefs,
              actorId: ctx.principal?.userId ?? '',
              actorScope: 'pay:write',
            });
            return { ...record, createdAt: record.createdAt.toISOString() };
          }),
        payRefusal,
      ),

      list: mountRecord(
        PAY_SUBMERCHANT_LIST,
        ({ ctx, input }) =>
          wrap(async () => {
            const actorMerchantId = await actor(ctx.principal?.userId);
            const rows = await subMerchants.listSubMerchants(actorMerchantId, input.merchantId, input.limit);
            return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
          }),
        payRefusal,
      ),

      get: mountRecord(
        PAY_SUBMERCHANT_GET,
        ({ ctx, input }) =>
          wrap(async () => {
            const actorMerchantId = await actor(ctx.principal?.userId);
            const record = await subMerchants.getSubMerchant(actorMerchantId, input.merchantId);
            return { ...record, createdAt: record.createdAt.toISOString() };
          }),
        payRefusal,
      ),

      summary: mountRecord(
        PAY_SUBMERCHANT_SUMMARY,
        ({ ctx, input }) =>
          wrap(async () => {
            if (!sql) {
              throw new SubMerchantError('Sub-merchant summary has no database', 'pay.submerchant_summary_unavailable');
            }
            const actorMerchantId = await actor(ctx.principal?.userId);
            return readSubMerchantSummary(sql, subMerchants, actorMerchantId, input);
          }),
        payRefusal,
      ),
    }),

    submerchantPermission: router({
      grant: mountRecord(
        PAY_SUBMERCHANT_PERMISSION_GRANT,
        ({ ctx, input }) =>
          wrap(async () => {
            refuseSubMerchantWithoutConsent();
            const actorMerchantId = await actor(ctx.principal?.userId);
            const event = await subMerchants.grantPermission({
              actorMerchantId,
              granteeMerchantId: input.granteeMerchantId,
              subjectMerchantId: input.subjectMerchantId,
              area: input.area,
              reason: input.reason,
              actorId: ctx.principal?.userId ?? '',
              actorScope: 'pay:write',
            });
            return { ...event, createdAt: event.createdAt.toISOString() };
          }),
        payRefusal,
      ),

      revoke: mountRecord(
        PAY_SUBMERCHANT_PERMISSION_REVOKE,
        ({ ctx, input }) =>
          wrap(async () => {
            refuseSubMerchantWithoutConsent();
            const actorMerchantId = await actor(ctx.principal?.userId);
            const event = await subMerchants.revokePermission({
              actorMerchantId,
              granteeMerchantId: input.granteeMerchantId,
              subjectMerchantId: input.subjectMerchantId,
              area: input.area,
              reason: input.reason,
              actorId: ctx.principal?.userId ?? '',
              actorScope: 'pay:write',
            });
            return { ...event, createdAt: event.createdAt.toISOString() };
          }),
        payRefusal,
      ),

      list: mountRecord(
        PAY_SUBMERCHANT_PERMISSION_LIST,
        ({ ctx, input }) =>
          wrap(async () => {
            const actorMerchantId = await actor(ctx.principal?.userId);
            const rows = await subMerchants.listPermissions(actorMerchantId, input.subjectMerchantId, input.limit);
            return rows.map((r) => ({ ...r, grantedAt: r.grantedAt.toISOString() }));
          }),
        payRefusal,
      ),

      history: mountRecord(
        PAY_SUBMERCHANT_PERMISSION_HISTORY,
        ({ ctx, input }) =>
          wrap(async () => {
            const actorMerchantId = await actor(ctx.principal?.userId);
            const rows = await subMerchants.permissionHistory(actorMerchantId, input.subjectMerchantId, input.limit);
            return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
          }),
        payRefusal,
      ),

      areas: mountRecord(PAY_SUBMERCHANT_PERMISSION_AREAS, () => [...PERMISSION_AREAS], payRefusal),
    }),
  });
}

export type SubMerchantRouter = ReturnType<typeof createSubMerchantRouter>;
