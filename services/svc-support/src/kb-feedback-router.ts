import type { Principal } from '@intafaced/auth';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { SUPPORT_KB_SEARCH_CLICK } from '@intafaced/contracts/support-customer-procedures';
import { supportRefusal } from './record-refusal.js';
import { kbViewerOf, type SupportService } from './support-service.js';

export function kbFeedbackProcedures(
  support: SupportService,
  helpCentreOpen: (principal: Pick<Principal, 'scopes'> | null | undefined) => Promise<void> = async () => {},
) {
  return {
    kbSearchClick: mountRecord(
      SUPPORT_KB_SEARCH_CLICK,
      async ({ ctx, input }) => {
        await helpCentreOpen(ctx.principal);
        return support.kbSearchClick({ ...input, viewer: kbViewerOf(ctx.principal), userId: ctx.principal?.userId ?? null });
      },
      supportRefusal,
    ),
  };
}
