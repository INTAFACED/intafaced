import { TRPCError } from '@trpc/server';
import { supportMacroSaveInputSchema, supportMacroSchema } from '@intafaced/contracts/support-macros';
import { SUPPORT_MACRO_SAVE_ACTION, supportMacroSavePayloadHash } from '@intafaced/contracts/support-settings-approval';
import { scopedProcedure } from '@intafaced/contracts/trpc';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import {
  SUPPORT_DESK_MACRO_APPLY,
  SUPPORT_DESK_MACROS,
  SUPPORT_DESK_SIGNATURE,
  SUPPORT_DESK_SIGNATURE_SET,
} from '@intafaced/contracts/support-desk-procedures';
import { consumeSupportApproval, unwiredApprovalConsumer, type ActionApprovalConsumer } from './action-approval-consume.js';
import { MACRO_NOT_LEAD, MacroError, type DeskMacros } from './desk-macros.js';
import { requireSupportOps, type SupportService } from './support-service.js';
import { mapError } from './router.js';
import { supportRefusal } from './record-refusal.js';
import { userCopy } from './user-copy.js';

/**
 * Macros and signatures (SP-desk-02). Every procedure is the desk's (`support:ops`). `macros` and `macroApply` are any
 * agent's; `macroSave` is a lead's and consumes a second-person identity action approval (until `support:admin` exists).
 * `signature` and `signatureSet` read and write the caller's own signature only.
 */
export function macroProcedures(
  macros: DeskMacros,
  support: Pick<SupportService, 'listStaff'>,
  approvals: ActionApprovalConsumer = unwiredApprovalConsumer(),
) {
  return {
    macros: mountRecord(
      SUPPORT_DESK_MACROS,
      async ({ ctx }) => {
        requireSupportOps(ctx.principal);
        return { macros: await macros.list() };
      },
      supportRefusal,
    ),

    macroSave: scopedProcedure('support:ops')
      .input(supportMacroSaveInputSchema)
      .output(supportMacroSchema)
      .mutation(async ({ ctx, input }) => {
        requireSupportOps(ctx.principal!);
        const actorId = ctx.principal!.userId;
        const actor = (await support.listStaff()).find((member) => member.userId === actorId);
        if (actor?.role !== 'lead') mapMacro(new MacroError(MACRO_NOT_LEAD));
        const approval = await consumeSupportApproval(approvals, {
          input,
          actionType: SUPPORT_MACRO_SAVE_ACTION,
          payloadHash: supportMacroSavePayloadHash(input),
          requestId: `support.macro:${input.macroId ?? input.shortcode}:r${input.expectedRevision + 1}`,
          actorId,
        });
        try {
          return await macros.save(actorId, input, approval);
        } catch (err) {
          mapMacro(err);
        }
      }),

    /** The macro filled from this request. Writes nothing; the agent sends the reply themselves. */
    macroApply: mountRecord(
      SUPPORT_DESK_MACRO_APPLY,
      async ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        try {
          return await macros.apply(ctx.principal.userId, input);
        } catch (err) {
          throw macroRefusal(err);
        }
      },
      supportRefusal,
    ),

    signature: mountRecord(
      SUPPORT_DESK_SIGNATURE,
      ({ ctx }) => {
        requireSupportOps(ctx.principal);
        return macros.signature(ctx.principal.userId);
      },
      supportRefusal,
    ),

    signatureSet: mountRecord(
      SUPPORT_DESK_SIGNATURE_SET,
      async ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        try {
          return await macros.setSignature(ctx.principal.userId, input);
        } catch (err) {
          throw macroRefusal(err);
        }
      },
      supportRefusal,
    ),
  };
}

const HTTP: Record<string, TRPCError['code']> = {
  'support.not_lead': 'FORBIDDEN',
  'support.macro_not_found': 'NOT_FOUND',
  'support.macro_revision_stale': 'CONFLICT',
  'support.shortcode_taken': 'CONFLICT',
  'support.shortcode_rule_unset': 'PRECONDITION_FAILED',
  'support.shortcode_too_short': 'BAD_REQUEST',
  'support.macro_placeholder_unknown': 'BAD_REQUEST',
  'support.macro_placeholder_blank': 'BAD_REQUEST',
};

/** A macro refusal in its wire form: its own code in the message and the cause, as the desk's other refusals are. Anything else is left as it is. */
function macroRefusal(err: unknown): unknown {
  return err instanceof MacroError
    ? new TRPCError({ code: HTTP[err.code] ?? 'BAD_REQUEST', message: userCopy(err.code), cause: err })
    : err;
}

/** For a door not mounted from a record: a macro refusal as above, every other refusal as the desk's are. */
function mapMacro(err: unknown): never {
  const refusal = macroRefusal(err);
  if (refusal !== err) throw refusal;
  return mapError(err);
}
