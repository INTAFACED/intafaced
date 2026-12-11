import 'server-only';
import { kybRequestsViewSchema, type KybRequestsView } from '@intafaced/contracts/kyb-information-requests';
import { type PayCallContext, type PayCallResult, payRecordRead } from './pay-call';
import { PAY_KYB_REQUESTS_REVIEW_LIST } from '@intafaced/contracts/pay-kyb-procedures';

export function loadKybRequests(ctx: PayCallContext, merchantId: string): Promise<PayCallResult<KybRequestsView>> {
  return payRecordRead(ctx, PAY_KYB_REQUESTS_REVIEW_LIST, { merchantId }, (raw) => {
    const parsed = kybRequestsViewSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  });
}
