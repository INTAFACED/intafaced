import { IDENTITY_ACCOUNT_STATUS_MINE } from '@intafaced/contracts/identity-account-status-procedures';
import { accountStatusSchema } from '@intafaced/contracts/identity-account-status';
import { IDENTITY_FACTOR_STATUS } from '@intafaced/contracts/identity-factor-status-procedures';
import { IDENTITY_KYC_STATUS } from '@intafaced/contracts/identity-kyc-procedures';
import { IDENTITY_LIST_SESSIONS } from '@intafaced/contracts/identity-list-sessions-procedures';
import { IDENTITY_PROFILE_GET } from '@intafaced/contracts/identity-profile-procedures';
import { IDENTITY_SECURITY_LOG, SECURITY_LOG_MAX } from '@intafaced/contracts/identity-security-log-procedures';
import { IDENTITY_SIGNIN_METHODS } from '@intafaced/contracts/identity-signin-methods-procedures';
import { NOTIFY_STATUS_PAGE_READ } from '@intafaced/contracts/notify-status-page-procedures';
import { PAY_WITHDRAWAL_TIER_LIMITS } from '@intafaced/contracts/pay-withdrawal-procedures';
import { PROTOCOL_PQ_ACCOUNT_STATUS } from '@intafaced/contracts/protocol-pq-account-procedures';
import { SUPPORT_LIST_MINE } from '@intafaced/contracts/support-customer-procedures';
import type { VenuePublicFees } from '@intafaced/contracts/trade-venue-door';
import { callAs, type ApiClient, type ApiResult } from '../../../shared/api';
import { useResource, type Resource } from '../../../shared/resource';
import { fetchMe, type MeOutcome } from '../../../data/identity';
import { readFleet } from '../../more';
import { useTradingWallet, useVenueApi, useVenueMode } from '../../trade';
import { useSession } from '../../session';
import { readDeveloperKeys } from '../developer-keys-api';
import { verificationStatus } from '../verification-guards';

const REQUESTS = 50;
const SESSIONS = 100;
const LOG_EVENTS = SECURITY_LOG_MAX;

const nothing = <T>(): Promise<ApiResult<T | null>> => Promise.resolve({ ok: true, data: null });

export type Read<T> = { resource: Resource<T | null>; reload: () => void };
export const dataOf = <T>(read: Read<T>): T | null => (read.resource.status === 'ready' ? read.resource.data : null);

function useMine<T>(name: string, load: (api: ApiClient, signal: AbortSignal, userId: string) => Promise<ApiResult<T>>): Read<T> {
  const { api, userId } = useSession();
  return useResource<T | null>((signal) => (userId ? load(api, signal, userId) : nothing<T>()), `account-hub-${name}:${userId}`);
}

type Me = Extract<MeOutcome, { kind: 'ok' }>;
export const useMe = () =>
  useMine<Me | null>('me', async (api, signal) => {
    const me = await fetchMe(api, signal);
    return { ok: true, data: me.kind === 'ok' ? me : null };
  });
export const useProfile = () => useMine('profile', (api, signal) => api.call(IDENTITY_PROFILE_GET, undefined, { signal }));
export const useMethods = () => useMine('methods', (api, signal) => api.call(IDENTITY_SIGNIN_METHODS, {}, { signal }));
export const useLevel = () =>
  useMine('level', (api, signal, userId) => callAs(api, IDENTITY_KYC_STATUS, { limit: 1 }, verificationStatus(userId, 1), { signal }));
export const useAccountState = () =>
  useMine('state', (api, signal) => callAs(api, IDENTITY_ACCOUNT_STATUS_MINE, undefined, accountStatusSchema, { signal }));
export const useFactors = () => useMine('factors', (api, signal) => api.call(IDENTITY_FACTOR_STATUS, undefined, { signal }));
export const useSessions = () =>
  useMine('sessions', (api, signal, userId) => api.call(IDENTITY_LIST_SESSIONS, { userId, limit: SESSIONS }, { signal }));
export const usePostQuantum = () => useMine('post-quantum', (api, signal) => api.call(PROTOCOL_PQ_ACCOUNT_STATUS, undefined, { signal }));
export const useLog = () => useMine('log', (api, signal) => api.call(IDENTITY_SECURITY_LOG, { limit: LOG_EVENTS }, { signal }));
export const useKeys = () => useMine('keys', (api, signal) => readDeveloperKeys(api, signal));
export const useFleet = () => useMine('fleet', (api, signal) => readFleet(api, signal));
export const useWithdrawLimits = () => useMine('limits', (api, signal) => api.call(PAY_WITHDRAWAL_TIER_LIMITS, {}, { signal }));
export const useRequests = () => useMine('requests', (api, signal) => api.call(SUPPORT_LIST_MINE, { limit: REQUESTS }, { signal }));
export const useServices = () => useMine('services', (api, signal) => api.call(NOTIFY_STATUS_PAGE_READ, undefined, { signal }));

export function useVenueFigures() {
  const api = useVenueApi();
  const mode = useVenueMode();
  const wallet = useTradingWallet();
  const on = mode.mode === 'on';
  const owner = on ? wallet.address : null;
  const tier = useResource((signal) => (owner ? api.feeTier(owner, signal) : nothing<never>()), `account-hub-tier:${owner}`);
  const month = useResource(
    (signal) => (owner ? api.accountHistory(owner, 'month', signal) : nothing<never>()),
    `account-hub-month:${owner}`,
  );
  const fees = useResource<VenuePublicFees | null>(async (signal) => {
    const read = await api.publicFees(signal);
    return !read.ok && read.code === 'trade.user_venue_off' ? { ok: true, data: null } : read;
  }, 'account-hub-fees');
  const markets = useResource((signal) => (on ? api.markets(signal) : nothing<never>()), `account-hub-markets:${on}`);
  return { mode: mode.mode, owner, tier, month, fees, markets };
}
