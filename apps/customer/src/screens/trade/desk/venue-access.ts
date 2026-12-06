import { useResource } from '../../../shared/resource';
import { useSession } from '../../../features/session/session';
import { verificationStatus } from '../../../features/account/verification-guards';
import { tradeAccess } from '../markets/TradeAccess';
import { callAs } from '../../../shared/api';
import { IDENTITY_KYC_STATUS } from '@intafaced/contracts/identity-kyc-procedures';

/** The trade jurisdiction's refusal for a person below the tier trading needs (svc-trade, packages/config). */
export const KYC_REQUIRED = 'denied.kyc_required';

/**
 * The lowest level the desk takes orders from, read as the Trade door reads it (identity's own kyc.status). `review`: a
 * check holds the account (a pending record, such as a trading-checks hit), so there is nothing to verify, only to wait
 * (J-cex-spot-01 #2 and #3).
 */
export type Access = 'loading' | 'unread' | 'verified' | 'verify' | 'review';
export function useTradeAccess(): Access {
  const { api, userId } = useSession();
  const { resource } = useResource(
    (signal) =>
      userId
        ? callAs(api, IDENTITY_KYC_STATUS, { limit: 1 }, verificationStatus(userId, 1), { signal })
        : Promise.resolve({ ok: true as const, data: null }),
    `venue-desk-access:${userId ?? 'guest'}`,
  );
  if (resource.status === 'loading') return 'loading';
  if (resource.status !== 'ready' || resource.data === null) return 'unread';
  const state = tradeAccess(resource.data);
  if (state.kind === 'verified') return 'verified';
  if (state.kind === 'pending') return 'review';
  return state.kind === 'unread' ? 'unread' : 'verify';
}
