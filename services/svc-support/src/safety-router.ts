import { TRPCError } from '@trpc/server';
import {
  SUPPORT_BEREAVEMENT_DATE_INVALID,
  SUPPORT_SAFETY_KEY_REUSED,
  SUPPORT_SCAM_TRANSFER_NOT_YOURS,
  SUPPORT_SCAM_TRANSFER_UNCHECKED,
} from '@intafaced/contracts/support-safety';
import { router } from '@intafaced/contracts/trpc';
import type { SafetyCases } from './safety-cases.js';
import { SupportError } from './support-service.js';
import { mapError } from './router.js';
import { userCopy } from './user-copy.js';
import {
  SUPPORT_SAFETY_MINE,
  SUPPORT_SAFETY_MULE_POLICY,
  SUPPORT_SAFETY_COMPLAIN,
  SUPPORT_SAFETY_REPORT_BEREAVEMENT,
  SUPPORT_SAFETY_REPORT_SCAM,
} from '@intafaced/contracts/support-safety-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { supportRefusal } from './record-refusal.js';

export function safetyRouter(safety: SafetyCases) {
  return router({
    complain: mountRecord(
      SUPPORT_SAFETY_COMPLAIN,
      async ({ ctx, input }) => {
        try {
          return await safety.complain(ctx.principal!.userId, input);
        } catch (err) {
          mapSafety(err);
        }
      },
      supportRefusal,
    ),

    reportBereavement: mountRecord(
      SUPPORT_SAFETY_REPORT_BEREAVEMENT,
      async ({ ctx, input }) => {
        try {
          return await safety.reportBereavement(ctx.principal!.userId, input);
        } catch (err) {
          mapSafety(err);
        }
      },
      supportRefusal,
    ),

    reportScam: mountRecord(
      SUPPORT_SAFETY_REPORT_SCAM,
      async ({ ctx, input }) => {
        try {
          return await safety.reportScam(ctx.principal!.userId, input);
        } catch (err) {
          mapSafety(err);
        }
      },
      supportRefusal,
    ),

    mulePolicy: mountRecord(SUPPORT_SAFETY_MULE_POLICY, () => safety.mulePolicy(), supportRefusal),

    mine: mountRecord(
      SUPPORT_SAFETY_MINE,
      async ({ ctx }) => {
        try {
          return { acknowledgements: await safety.mine(ctx.principal!.userId) };
        } catch (err) {
          mapSafety(err);
        }
      },
      supportRefusal,
    ),
  });
}

const HTTP: Record<string, TRPCError['code']> = {
  [SUPPORT_SAFETY_KEY_REUSED]: 'CONFLICT',
  [SUPPORT_BEREAVEMENT_DATE_INVALID]: 'BAD_REQUEST',
  [SUPPORT_SCAM_TRANSFER_NOT_YOURS]: 'FORBIDDEN',
  [SUPPORT_SCAM_TRANSFER_UNCHECKED]: 'PRECONDITION_FAILED',
};

function mapSafety(err: unknown): never {
  if (err instanceof SupportError && HTTP[err.code]) {
    throw new TRPCError({ code: HTTP[err.code]!, message: userCopy(err.code), cause: err });
  }
  return mapError(err);
}
