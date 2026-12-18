import { useMemo } from 'react';
import type { ApiClient } from '../../shared/api';
import { usePreferences } from '../../shared/preferences';
import { useResource } from '../../shared/resource';
import { businessProfiles, resolveProfile, type BusinessProfile, type ProfileNotice } from './profiles';
import { BANK_BUSINESS_LIST } from '@intafaced/contracts/bank-business-procedures';
import { IDENTITY_KYC_STATUS } from '@intafaced/contracts/identity-kyc-procedures';

const BUSINESS_PAGE = 50;

const BANK_TIERS: ReadonlySet<string> = new Set(['full', 'institutional']);

async function businessesOf(api: ApiClient, signal: AbortSignal) {
  const level = await api.call(IDENTITY_KYC_STATUS, { limit: 1 }, { signal });
  if (level.ok && !BANK_TIERS.has(level.data.tier)) return { ok: true as const, data: [] };
  return api.call(BANK_BUSINESS_LIST, { limit: BUSINESS_PAGE }, { signal });
}

export interface Profiles {
  status: 'loading' | 'ready' | 'unread';
  businesses: BusinessProfile[];
  active: string;
  unproved: boolean;
  business: BusinessProfile | null;
  notice: ProfileNotice | null;
  reload: () => void;
}

export function useProfiles(api: ApiClient, userId: string | null): Profiles {
  const { activeProfile } = usePreferences();
  const { resource, reload } = useResource(
    (signal) => (userId ? businessesOf(api, signal) : Promise.resolve({ ok: true as const, data: [] })),
    `profiles:${userId ?? 'anon'}`,
  );
  return useMemo(() => {
    const businesses = resource.status === 'ready' ? businessProfiles(resource.data) : [];
    const read = resource.status === 'ready' ? businesses : null;
    const resolved = resolveProfile(activeProfile, read);
    return {
      status: resource.status === 'ready' ? 'ready' : resource.status === 'loading' ? 'loading' : 'unread',
      businesses,
      ...resolved,
      unproved: activeProfile.startsWith('business:') && resource.status === 'loading',
      reload,
    };
  }, [resource, activeProfile, reload]);
}
