import { TRPCError } from '@trpc/server';
import { setKbSegmentInputSchema, SUPPORT_KB_SEGMENT_CAP_UNSET, SUPPORT_KB_SEGMENT_MEMBERSHIP_UNWIRED } from '@intafaced/contracts/support';
import { scopedProcedure } from '@intafaced/contracts/trpc';
import { requireSupportOps } from './support-service.js';

function kbSegmentRefusal(cap: number | null): string {
  return cap === null ? SUPPORT_KB_SEGMENT_CAP_UNSET : SUPPORT_KB_SEGMENT_MEMBERSHIP_UNWIRED;
}

export function kbSegmentProcedures(segmentCap: number | null) {
  return {
    setKbSegment: scopedProcedure('support:ops')
      .input(setKbSegmentInputSchema)
      .mutation(({ ctx }): never => {
        requireSupportOps(ctx.principal!);
        throw new TRPCError({ code: 'PRECONDITION_FAILED', message: kbSegmentRefusal(segmentCap) });
      }),
  };
}
