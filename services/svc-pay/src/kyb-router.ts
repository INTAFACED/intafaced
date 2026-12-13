import { z } from 'zod';
import { AuthError, requireMfa } from '@intafaced/auth';
import { kybRequirementsReadInputSchema, kybRequirementsViewSchema } from '@intafaced/contracts/kyb-entity-types';
import { kybDecisionBindingSchema } from '@intafaced/contracts/merchant-portal';
import { router, scopedProcedure, TRPCError } from '@intafaced/contracts/trpc';
import { DualControlError } from './dual-control.js';
import {
  ActionApprovalConsumeError,
  consumePayApproval,
  readApprovalIds,
  type ActionApprovalConsumer,
  unwiredApprovalConsumer,
} from './action-approval-consume.js';
import { pspEnableModeFields, pspSetPricingFields } from './approval-bindings.js';
import { PAY_KYB_DECIDE, kybApprovalFields, kybDecisionBindingView } from './kyb-decision-binding.js';
import { KybError, KYB_STATUSES, type KybService } from './kyb-service.js';
import { KybEntityTypeService } from './kyb-entity-types.js';
import type { KybApplicationService } from './kyb-application.js';
import type { KybInformationRequestService } from './kyb-information-requests.js';
import type { KybDocumentService } from './kyb-documents.js';
import { assertMerchantOwnership, type MerchantOwnerLookup } from './merchant-ownership.js';
import { PayError } from './payment-service.js';
import { PspModeError, type PspModeService } from './psp-mode.js';
import { MAX_FEE_BPS } from './fee-bps-bound.js';
import {
  PAY_KYB_DOCUMENTS_FILE,
  PAY_KYB_REQUESTS_FILE,
  PAY_KYB_REQUESTS_REVIEW_LIST,
  PAY_KYB_DOCUMENTS_REVIEW_VIEW,
  PAY_KYB_ENTITY_TYPES_READ,
  PAY_KYB_APPLICATION_CURRENT,
  PAY_KYB_APPLICATION_RESTART,
  PAY_KYB_APPLICATION_SUBMIT,
  PAY_KYB_DOCUMENTS_CHECKLIST,
  PAY_KYB_DOCUMENTS_UPLOAD,
  PAY_KYB_REQUESTS_LIST,
  PAY_KYB_DOCUMENTS_REVIEW,
  PAY_KYB_REQUESTS_CREATE,
  PAY_KYB_REQUESTS_CLOSE,
  PAY_KYB_APPLICATION_START,
  PAY_KYB_APPLICATION_CHANGE_TYPE,
  PAY_KYB_REQUESTS_ANSWER,
  PAY_KYB_APPLICATION_SAVE_SECTION,
} from '@intafaced/contracts/pay-kyb-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { payRefusal } from './record-refusal.js';

const kybStatusSchema = z.enum(KYB_STATUSES as unknown as [string, ...string[]]);

const kybEventView = z.object({
  id: z.string().guid(),
  seq: z.string(),
  merchantId: z.string().guid(),
  fromStatus: kybStatusSchema,
  toStatus: kybStatusSchema,
  kybRef: z.string().nullable(),
  reason: z.string(),
  actorId: z.string(),
  actorScope: z.string(),
  createdAt: z.string(),
});

const pricingEventView = z.object({
  id: z.string().guid(),
  seq: z.string(),
  merchantId: z.string().guid(),
  fromFeeBps: z.number().int(),
  toFeeBps: z.number().int(),
  reason: z.string(),
  actorId: z.string(),
  actorScope: z.string(),
  createdAt: z.string(),
});

function toTrpcError(err: unknown): unknown {
  if (err instanceof TRPCError) return err;
  if (err instanceof AuthError) {
    return new TRPCError({
      code: err.code === 'mfa.required' ? 'UNAUTHORIZED' : 'FORBIDDEN',
      message: err.message,
      cause: err,
    });
  }
  if (err instanceof DualControlError || err instanceof ActionApprovalConsumeError) {
    return new TRPCError({ code: 'PRECONDITION_FAILED', message: err.message, cause: err });
  }
  if (err instanceof PayError) {
    const code = err.code === 'pay.merchant_not_found' ? 'NOT_FOUND' : err.code === 'pay.merchant_forbidden' ? 'FORBIDDEN' : 'BAD_REQUEST';
    return new TRPCError({ code, message: `${err.code}: ${err.message}`, cause: err });
  }
  if (err instanceof KybError || err instanceof PspModeError) {
    if (err.code === 'pay.merchant_not_found') {
      return new TRPCError({ code: 'NOT_FOUND', message: err.message, cause: err });
    }
    if (
      err.code === 'pay.kyb_history_limit_unset' ||
      err.code === 'pay.psp_pricing_history_limit_unset' ||
      err.code === 'pay.kyb_requirements_unset' ||
      err.code === 'pay.kyb_upload_rules_unset' ||
      err.code === 'pay.kyb_doc_key_unset' ||
      err.code === 'pay.kyb_document_unreadable' ||
      err.code === 'pay.kyb_scan_unconfigured' ||
      err.code === 'pay.kyb_scan_failed' ||
      err.code === 'pay.category_not_chosen' ||
      err.code === 'pay.category_prohibited'
    ) {
      return new TRPCError({ code: 'PRECONDITION_FAILED', message: err.message, cause: err });
    }
    if (
      err.code === 'pay.kyb_identity_changed' ||
      err.code === 'pay.kyb_section_version_conflict' ||
      err.code === 'pay.kyb_application_exists' ||
      err.code === 'pay.kyb_application_changed'
    ) {
      return new TRPCError({ code: 'CONFLICT', message: err.message, cause: err });
    }
    if (
      err.code === 'pay.kyb_document_already_reviewed' ||
      err.code === 'pay.kyb_document_not_current' ||
      err.code === 'pay.kyb_application_decided' ||
      err.code === 'pay.kyb_request_already_answered' ||
      err.code === 'pay.kyb_request_closed' ||
      err.code === 'pay.kyb_request_key_conflict' ||
      err.code === 'pay.kyb_request_asked_before'
    ) {
      return new TRPCError({ code: 'CONFLICT', message: err.message, cause: err });
    }
    if (
      err.code === 'pay.kyb_application_not_found' ||
      err.code === 'pay.kyb_document_not_found' ||
      err.code === 'pay.kyb_request_not_found' ||
      err.code === 'pay.kyb_request_file_not_found'
    ) {
      return new TRPCError({ code: 'NOT_FOUND', message: err.message, cause: err });
    }
    if (
      err.code === 'pay.kyb_incomplete' ||
      err.code === 'pay.kyb_documents_missing' ||
      err.code === 'pay.kyb_application_submitted' ||
      err.code === 'pay.kyb_application_unwired'
    ) {
      return new TRPCError({ code: 'PRECONDITION_FAILED', message: err.message, cause: err });
    }
    return new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
  }
  return err;
}

export function createKybPspRouter(
  kyb: KybService,
  psp: PspModeService,
  approvals: ActionApprovalConsumer = unwiredApprovalConsumer(),
  merchants: MerchantOwnerLookup = {
    async getMerchant() {
      throw new PayError('Merchant ownership lookup is unavailable', 'pay.merchant_forbidden');
    },
  },
  entityTypes: Pick<KybEntityTypeService, 'list' | 'requirements'> = {
    list: async () => [],
    requirements: async (entityType) => {
      throw new KybError(`Requirements for ${entityType} are not published.`, 'pay.kyb_requirements_unset', { entityType });
    },
  },
  applications?: Pick<KybApplicationService, 'merchantOf' | 'start' | 'current' | 'saveSection' | 'restart' | 'changeType' | 'submit'>,
  documents?: Pick<KybDocumentService, 'checklist' | 'upload' | 'reviewView' | 'review' | 'file'>,
  requests?: Pick<KybInformationRequestService, 'merchantOf' | 'list' | 'create' | 'answer' | 'close' | 'file'>,
) {
  const applicationService = () => {
    if (!applications) throw new KybError('Business applications are not wired in this build', 'pay.kyb_application_unwired');
    return applications;
  };
  const documentService = () => {
    if (!documents) throw new KybError('Business documents are not wired in this build', 'pay.kyb_application_unwired');
    return documents;
  };
  const requestService = () => {
    if (!requests) throw new KybError('Information requests are not wired in this build', 'pay.kyb_application_unwired');
    return requests;
  };
  const ownedRequest = async (userId: string, requestId: string): Promise<void> => {
    const merchantId = await requestService().merchantOf(requestId);
    if (merchantId === null) throw new PayError('Merchant not found', 'pay.merchant_not_found');
    await assertMerchantOwnership(merchants, userId, merchantId);
  };
  const ownedApplication = async (userId: string, applicationId: string): Promise<{ merchantId: string }> => {
    const merchantId = await applicationService().merchantOf(applicationId);
    if (merchantId === null) throw new PayError('Merchant not found', 'pay.merchant_not_found');
    await assertMerchantOwnership(merchants, userId, merchantId);
    return { merchantId };
  };

  const wrap = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      throw toTrpcError(err);
    }
  };

  return router({
    kyb: router({
      entityTypes: router({
        read: mountRecord(PAY_KYB_ENTITY_TYPES_READ, () => wrap(async () => ({ entityTypes: await entityTypes.list() })), payRefusal),
      }),

      application: router({
        start: mountRecord(
          PAY_KYB_APPLICATION_START,
          ({ ctx, input }) =>
            wrap(async () => {
              await assertMerchantOwnership(merchants, ctx.principal.userId, input.merchantId);
              return applicationService().start({ ...input, actorId: ctx.principal.userId });
            }),
          payRefusal,
        ),

        current: mountRecord(
          PAY_KYB_APPLICATION_CURRENT,
          ({ ctx, input }) =>
            wrap(async () => {
              await assertMerchantOwnership(merchants, ctx.principal.userId, input.merchantId);
              return applicationService().current(input.merchantId);
            }),
          payRefusal,
        ),

        saveSection: mountRecord(
          PAY_KYB_APPLICATION_SAVE_SECTION,
          ({ ctx, input }) =>
            wrap(async () => {
              await ownedApplication(ctx.principal.userId, input.applicationId);
              return applicationService().saveSection({ ...input, actorId: ctx.principal.userId });
            }),
          payRefusal,
        ),

        restart: mountRecord(
          PAY_KYB_APPLICATION_RESTART,
          ({ ctx, input }) =>
            wrap(async () => {
              await ownedApplication(ctx.principal.userId, input.applicationId);
              return applicationService().restart({ applicationId: input.applicationId, actorId: ctx.principal.userId });
            }),
          payRefusal,
        ),

        changeType: mountRecord(
          PAY_KYB_APPLICATION_CHANGE_TYPE,
          ({ ctx, input }) =>
            wrap(async () => {
              await ownedApplication(ctx.principal.userId, input.applicationId);
              return applicationService().changeType({ ...input, actorId: ctx.principal.userId });
            }),
          payRefusal,
        ),

        submit: mountRecord(
          PAY_KYB_APPLICATION_SUBMIT,
          ({ ctx, input }) =>
            wrap(async () => {
              const { merchantId } = await ownedApplication(ctx.principal.userId, input.applicationId);
              return applicationService().submit({ applicationId: input.applicationId, merchantId, actorId: ctx.principal.userId });
            }),
          payRefusal,
        ),
      }),

      documents: router({
        checklist: mountRecord(
          PAY_KYB_DOCUMENTS_CHECKLIST,
          ({ ctx, input }) =>
            wrap(async () => {
              await ownedApplication(ctx.principal.userId, input.applicationId);
              return documentService().checklist(input.applicationId);
            }),
          payRefusal,
        ),

        upload: mountRecord(
          PAY_KYB_DOCUMENTS_UPLOAD,
          ({ ctx, input }) =>
            wrap(async () => {
              await ownedApplication(ctx.principal.userId, input.applicationId);
              return { row: await documentService().upload({ ...input, actorId: ctx.principal.userId }) };
            }),
          payRefusal,
        ),

        reviewView: mountRecord(
          PAY_KYB_DOCUMENTS_REVIEW_VIEW,
          ({ ctx, input }) =>
            wrap(async () => {
              requireMfa(ctx.principal);
              return documentService().reviewView(input.merchantId);
            }),
          payRefusal,
        ),

        review: mountRecord(
          PAY_KYB_DOCUMENTS_REVIEW,
          ({ ctx, input }) =>
            wrap(async () => {
              requireMfa(ctx.principal);
              return {
                row: await documentService().review({
                  applicationId: input.applicationId,
                  documentId: input.documentId,
                  verdict: input.verdict,
                  reason: input.reason ?? null,
                  actorId: ctx.principal.userId,
                }),
              };
            }),
          payRefusal,
        ),

        file: mountRecord(
          PAY_KYB_DOCUMENTS_FILE,
          ({ ctx, input }) =>
            wrap(async () => {
              requireMfa(ctx.principal);
              return documentService().file({ ...input, actorId: ctx.principal.userId });
            }),
          payRefusal,
        ),
      }),

      requests: router({
        list: mountRecord(
          PAY_KYB_REQUESTS_LIST,
          ({ ctx, input }) =>
            wrap(async () => {
              await assertMerchantOwnership(merchants, ctx.principal.userId, input.merchantId);
              return requestService().list(input.merchantId);
            }),
          payRefusal,
        ),

        answer: mountRecord(
          PAY_KYB_REQUESTS_ANSWER,
          ({ ctx, input }) =>
            wrap(async () => {
              await ownedRequest(ctx.principal.userId, input.requestId);
              const request = await requestService().answer({
                requestId: input.requestId,
                note: input.note ?? null,
                file: input.file ?? null,
                actorId: ctx.principal.userId,
              });
              return { request };
            }),
          payRefusal,
        ),

        reviewList: mountRecord(
          PAY_KYB_REQUESTS_REVIEW_LIST,
          ({ ctx, input }) =>
            wrap(async () => {
              requireMfa(ctx.principal);
              return requestService().list(input.merchantId);
            }),
          payRefusal,
        ),

        create: mountRecord(
          PAY_KYB_REQUESTS_CREATE,
          ({ ctx, input }) =>
            wrap(async () => {
              requireMfa(ctx.principal);
              return { request: await requestService().create({ ...input, actorId: ctx.principal.userId }) };
            }),
          payRefusal,
        ),

        close: mountRecord(
          PAY_KYB_REQUESTS_CLOSE,
          ({ ctx, input }) =>
            wrap(async () => {
              requireMfa(ctx.principal);
              return { request: await requestService().close({ ...input, actorId: ctx.principal.userId }) };
            }),
          payRefusal,
        ),

        file: mountRecord(
          PAY_KYB_REQUESTS_FILE,
          ({ ctx, input }) =>
            wrap(async () => {
              requireMfa(ctx.principal);
              return requestService().file({ requestId: input.requestId, actorId: ctx.principal.userId });
            }),
          payRefusal,
        ),
      }),

      requirements: router({
        read: scopedProcedure('pay:onboard', { module: 'pay' })
          .input(kybRequirementsReadInputSchema)
          .output(kybRequirementsViewSchema)
          .query(({ input }) => wrap(() => entityTypes.requirements(input.entityType, input.country))),
      }),

      submit: scopedProcedure('pay:onboard', { module: 'pay' })
        .input(
          z.object({
            merchantId: z.string().guid(),
            kybRef: z.string().trim().min(1).max(128),
            reason: z.string().trim().min(3).max(500).optional(),
          }),
        )
        .output(
          z.object({
            changed: z.boolean(),
            kybStatus: kybStatusSchema,
            kybRef: z.string(),
            event: kybEventView.nullable(),
          }),
        )
        .mutation(({ ctx, input }) =>
          wrap(async () => {
            await assertMerchantOwnership(merchants, ctx.principal.userId, input.merchantId);
            const result = await kyb.submit({
              merchantId: input.merchantId,
              kybRef: input.kybRef,
              actorId: ctx.principal.userId,
              actorScope: 'pay:write',
              reason: input.reason,
            });
            return {
              ...result,
              event: result.event === null ? null : { ...result.event, createdAt: result.event.createdAt.toISOString() },
            };
          }),
        ),

      decisionBinding: scopedProcedure('admin:compliance', { module: 'pay' })
        .input(z.object({ merchantId: z.string().guid() }))
        .output(kybDecisionBindingSchema)
        .query(({ ctx, input }) =>
          wrap(async () => {
            requireMfa(ctx.principal);
            const binding = await kyb.decisionBinding(input.merchantId);
            if (!binding) throw new KybError(`No merchant ${input.merchantId}`, 'pay.merchant_not_found');
            return kybDecisionBindingView(binding);
          }),
        ),

      decide: scopedProcedure('admin:compliance', { module: 'pay' })
        .input(
          z.object({
            merchantId: z.string().guid(),
            decision: z.enum(['approved', 'rejected']),
            reason: z.string().trim().min(3).max(500),
            confirmOperatorId: z.string().max(128).nullish(),
            approvalId: z.string().max(128).nullish(),
            operationId: z.string().max(128).nullish(),
          }),
        )
        .output(
          z.object({
            changed: z.boolean(),
            kybStatus: kybStatusSchema,
            event: kybEventView.nullable(),
            confirmOperatorId: z.string(),
          }),
        )
        .mutation(({ ctx, input }) =>
          wrap(async () => {
            requireMfa(ctx.principal);
            readApprovalIds(input);
            const binding = await kyb.decisionBinding(input.merchantId);
            if (!binding) throw new KybError(`No merchant ${input.merchantId}`, 'pay.merchant_not_found');
            let confirmOperatorId = '';
            const result = await kyb.decide({
              merchantId: input.merchantId,
              decision: input.decision,
              reason: input.reason,
              actorId: ctx.principal.userId,
              actorScope: 'admin:compliance',
              identityHash: binding.identityHash,
              beforeWrite: async () => {
                confirmOperatorId = await consumePayApproval(
                  approvals,
                  input,
                  PAY_KYB_DECIDE,
                  kybApprovalFields({
                    merchantId: binding.merchantId,
                    decision: input.decision,
                    identityHash: binding.identityHash,
                    reason: input.reason,
                  }),
                );
              },
            });
            return {
              ...result,
              event: result.event === null ? null : { ...result.event, createdAt: result.event.createdAt.toISOString() },
              confirmOperatorId,
            };
          }),
        ),

      history: scopedProcedure('admin:read', { module: 'pay' })
        .input(
          z.object({
            merchantId: z.string().guid(),
            limit: z.number().int().min(1).max(200).optional(),
          }),
        )
        .output(z.array(kybEventView))
        .query(({ input }) =>
          wrap(async () =>
            (await kyb.history(input.merchantId, input.limit)).map((e) => ({
              ...e,
              createdAt: e.createdAt.toISOString(),
            })),
          ),
        ),

      current: scopedProcedure('admin:read', { module: 'pay' })
        .input(z.object({ merchantId: z.string().guid() }))
        .output(
          z.object({
            kybStatus: kybStatusSchema,
            kybRef: z.string().nullable(),
            mode: z.enum(['gateway', 'psp', 'payfac']),
          }),
        )
        .query(({ input }) => wrap(() => kyb.currentStatus(input.merchantId))),
    }),

    psp: router({
      setPricing: scopedProcedure('admin:write', { module: 'pay' })
        .input(
          z.object({
            merchantId: z.string().guid(),
            feeBps: z.number().int().min(0).max(MAX_FEE_BPS),
            reason: z.string().trim().min(3).max(500),
            confirmOperatorId: z.string().max(128).nullish(),
            approvalId: z.string().max(128).nullish(),
            operationId: z.string().max(128).nullish(),
          }),
        )
        .output(
          z.object({
            changed: z.boolean(),
            feeBps: z.number().int(),
            event: pricingEventView.nullable(),
            confirmOperatorId: z.string(),
          }),
        )
        .mutation(({ ctx, input }) =>
          wrap(async () => {
            requireMfa(ctx.principal);
            const confirmOperatorId = await consumePayApproval(
              approvals,
              input,
              'pay.psp_set_pricing',
              pspSetPricingFields({ merchantId: input.merchantId, feeBps: input.feeBps, reason: input.reason }),
            );
            const result = await psp.setPricing({
              merchantId: input.merchantId,
              feeBps: input.feeBps,
              reason: input.reason,
              actorId: ctx.principal.userId,
              actorScope: 'admin:write',
            });
            return {
              ...result,
              event: result.event === null ? null : { ...result.event, createdAt: result.event.createdAt.toISOString() },
              confirmOperatorId,
            };
          }),
        ),

      pricingHistory: scopedProcedure('admin:read', { module: 'pay' })
        .input(
          z.object({
            merchantId: z.string().guid(),
            limit: z.number().int().min(1).max(200).optional(),
          }),
        )
        .output(z.array(pricingEventView))
        .query(({ input }) =>
          wrap(async () =>
            (await psp.pricingHistory(input.merchantId, input.limit)).map((e) => ({
              ...e,
              createdAt: e.createdAt.toISOString(),
            })),
          ),
        ),

      enableMode: scopedProcedure('admin:write', { module: 'pay' })
        .input(
          z.object({
            merchantId: z.string().guid(),
            reason: z.string().trim().min(3).max(500),
            confirmOperatorId: z.string().max(128).nullish(),
            approvalId: z.string().max(128).nullish(),
            operationId: z.string().max(128).nullish(),
          }),
        )
        .output(
          z.object({
            mode: z.literal('psp'),
            feeBps: z.number().int(),
            changed: z.boolean(),
            reason: z.string(),
            actorId: z.string(),
            confirmOperatorId: z.string(),
          }),
        )
        .mutation(({ ctx, input }) =>
          wrap(async () => {
            requireMfa(ctx.principal);
            const confirmOperatorId = await consumePayApproval(
              approvals,
              input,
              'pay.psp_enable_mode',
              pspEnableModeFields({ merchantId: input.merchantId, reason: input.reason }),
            );
            const result = await psp.enablePspMode({
              merchantId: input.merchantId,
              reason: input.reason,
              actorId: ctx.principal.userId,
              actorScope: 'admin:write',
            });
            return { ...result, confirmOperatorId };
          }),
        ),
    }),
  });
}

export type KybPspRouter = ReturnType<typeof createKybPspRouter>;
