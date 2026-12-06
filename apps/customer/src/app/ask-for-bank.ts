import { IDENTITY_KYC_PROFILE_READ, IDENTITY_KYC_PROFILE_START } from '@intafaced/contracts/identity-kyc-profile-procedures';
import type { ApiClient } from '../shared/api';

/**
 * An unverified person pressed "Verify now" in a bank or card room: they asked for the bank account or a card, which need
 * the full level. Their verification draft is opened, so Home's "Needs you" asks for it until they are approved
 * (J-home-ia-01 #4). A draft they already have is left as it is.
 */
export async function askForBank(api: ApiClient): Promise<void> {
  const profile = await api.call(IDENTITY_KYC_PROFILE_READ, undefined);
  if (profile.ok && !profile.data.draft && !profile.data.unreadableDraft) await api.call(IDENTITY_KYC_PROFILE_START, { tier: 'full' });
}
