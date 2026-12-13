export type OnboardingUser = {
  readonly accountStatus: string;
  readonly emailVerified: boolean;
  readonly secondFactorEnrolled: boolean;
};

export function onboardingEligible(user: OnboardingUser): boolean {
  return user.accountStatus === 'active' && user.emailVerified === true && user.secondFactorEnrolled === true;
}

export type OnboardingMerchant = {
  readonly parentMerchantId: string | null;
  readonly status: 'pending' | 'active' | 'suspended' | 'closed';
} | null;

export function issueMerchantOnboardingScope(input: {
  user: OnboardingUser;
  merchant: OnboardingMerchant;
}): readonly ['pay:onboard'] | readonly [] {
  if (!onboardingEligible(input.user)) return [];
  if (input.merchant === null) return ['pay:onboard'];
  if (input.merchant.parentMerchantId !== null) return [];
  if (input.merchant.status !== 'pending' && input.merchant.status !== 'active') return [];
  return ['pay:onboard'];
}
