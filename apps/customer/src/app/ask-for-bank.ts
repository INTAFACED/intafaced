import { IDENTITY_KYC_PROFILE_READ, IDENTITY_KYC_PROFILE_START } from '@intafaced/contracts/identity-kyc-profile-procedures';
import type { ApiClient } from '../shared/api';

export async function askForBank(api: ApiClient): Promise<void> {
  const profile = await api.call(IDENTITY_KYC_PROFILE_READ, undefined);
  if (profile.ok && !profile.data.draft && !profile.data.unreadableDraft) await api.call(IDENTITY_KYC_PROFILE_START, { tier: 'full' });
}
