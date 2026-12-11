import { TRPCError } from '@trpc/server';
import type { SupportVerificationErrorCode } from '@intafaced/contracts';
import { SUPPORT_VERIFICATION_ERROR_CODES, supportTicketOnlyInputSchema } from '@intafaced/contracts/support-verification-checks';
import { scopedProcedure } from '@intafaced/contracts/trpc';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import {
  SUPPORT_DESK_READ_DISCLOSURE,
  SUPPORT_DESK_RECORD_VERIFICATION_CHECK,
  SUPPORT_DESK_VERIFICATION_CHECKS,
} from '@intafaced/contracts/support-desk-settings-procedures';
import { SUPPORT_GRANT_READ, SUPPORT_READ_ACCESS, supportDisclosureSchema } from '@intafaced/contracts/support-read-grants';
import type { ReadGrants } from './read-grants.js';
import type { VerificationChecks } from './verification-checks.js';
import { requireSupportOps, SupportError } from './support-service.js';
import { supportRefusal } from './record-refusal.js';
import { mapError } from './router.js';
import { userCopy } from './user-copy.js';

export function verificationCheckProcedures(checks: VerificationChecks, reads: ReadGrants) {
  return {
    grantRead: mountRecord(SUPPORT_GRANT_READ, ({ ctx, input }) => reads.grant(ctx.principal.userId, input), supportRefusal),

    readAccess: mountRecord(SUPPORT_READ_ACCESS, ({ ctx, input }) => reads.access(ctx.principal.userId, input.ticketId), supportRefusal),

    recordVerificationCheck: mountRecord(
      SUPPORT_DESK_RECORD_VERIFICATION_CHECK,
      async ({ ctx, input }) => {
        try {
          requireSupportOps(ctx.principal);
          return await checks.record(ctx.principal.userId, input);
        } catch (err) {
          throw asGate(err);
        }
      },
      supportRefusal,
    ),

    verificationChecks: mountRecord(
      SUPPORT_DESK_VERIFICATION_CHECKS,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return checks.list(ctx.principal.userId, input.ticketId);
      },
      supportRefusal,
    ),

    readDisclosure: mountRecord(
      SUPPORT_DESK_READ_DISCLOSURE,
      async ({ ctx, input }) => {
        try {
          requireSupportOps(ctx.principal);
          return await reads.read(ctx.principal.userId, input.ticketId, input.kind);
        } catch (err) {
          throw asGate(err);
        }
      },
      supportRefusal,
    ),

    customerBalance: scopedProcedure('support:ops')
      .input(supportTicketOnlyInputSchema)
      .output(supportDisclosureSchema)
      .query(async ({ ctx, input }) => {
        try {
          requireSupportOps(ctx.principal);
          return await reads.read(ctx.principal.userId, input.ticketId, 'balance');
        } catch (err) {
          mapCheck(err);
        }
      }),
  };
}

const HTTP: Record<SupportVerificationErrorCode, TRPCError['code']> = {
  'support.verification_checks_required': 'PRECONDITION_FAILED',
  'support.verification_mismatch': 'BAD_REQUEST',
  'support.disclosure_unwired': 'PRECONDITION_FAILED',
  'support.verification_attempts_unset': 'PRECONDITION_FAILED',
  'support.verification_attempts_exhausted': 'TOO_MANY_REQUESTS',
  'support.read_grant_required': 'PRECONDITION_FAILED',
  'support.read_withdrawal_unlinked': 'PRECONDITION_FAILED',
};

const isGateCode = (code: string): code is SupportVerificationErrorCode =>
  (SUPPORT_VERIFICATION_ERROR_CODES as readonly string[]).includes(code);

function asGate(err: unknown): unknown {
  if (err instanceof SupportError && isGateCode(err.code)) {
    const message = err.missingKey ? `${userCopy(err.code)} ${err.missingKey}` : userCopy(err.code);
    return new TRPCError({ code: HTTP[err.code], message, cause: err });
  }
  return err;
}

function mapCheck(err: unknown): never {
  const gate = asGate(err);
  if (gate !== err) throw gate;
  return mapError(err);
}
