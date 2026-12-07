import { useMemo } from 'react';
import type { ApiClient } from '../../shared/api';
import { usePreferences } from '../../shared/preferences';
import { useResource } from '../../shared/resource';
import { businessProfiles, resolveProfile, type BusinessProfile, type ProfileNotice } from './profiles';
import { BANK_BUSINESS_LIST } from '@intafaced/contracts/bank-business-procedures';
import { IDENTITY_KYC_STATUS } from '@intafaced/contracts/identity-kyc-procedures';

/** Rows asked of the bank for the person's business accounts. */
const BUSINESS_PAGE = 50;

/** The bank answers only a person verified to this level (svc-bank's `min_tier: "full"`); below it, no business is theirs. */
const BANK_TIERS: ReadonlySet<string> = new Set(['full', 'institutional']);

/**
 * The person's business accounts. A person the identity service says is verified below the bank's level holds none, and
 * the bank is not asked (it would refuse with `denied.kyc_required` on every page, issue 14402). A level that cannot be
 * read asks the bank, which decides.
 */
async function businessesOf(api: ApiClient, signal: AbortSignal) {
  const level = await api.call(IDENTITY_KYC_STATUS, { limit: 1 }, { signal });
  if (level.ok && !BANK_TIERS.has(level.data.tier)) return { ok: true as const, data: [] };
  return api.call(BANK_BUSINESS_LIST, { limit: BUSINESS_PAGE }, { signal });
}

export interface Profiles {
  /** `ready`: the list was read. `unread`: it could not be, so only Personal is offered. */
  status: 'loading' | 'ready' | 'unread';
  businesses: BusinessProfile[];
  /** `personal`, or `business:<id>` of a business the person belongs to. */
  active: string;
  /**
   * True while a stored business choice waits on the list: `active` says Personal then only because the choice is not
   * proved yet, so a read that carries the profile holds until this is false, rather than asking for the wrong one
   * (J-bank-01 #7).
   */
  unproved: boolean;
  business: BusinessProfile | null;
  notice: ProfileNotice | null;
  reload: () => void;
}

/**
 * The person's profiles and the one in view. Signed out there are none and the answer is Personal. The mode the rest of the
 * app reads is derived from this, never set on its own.
 */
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
