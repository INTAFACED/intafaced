export const FEATURES = ['spot', 'convert', 'futures', 'algo', 'copy'] as const;
export type Feature = (typeof FEATURES)[number];

/** Typed refusals the card words itself; any other code falls through to the shared failure view. */
export const FEATURE_REFUSAL_KEYS: Readonly<Record<string, string>> = {
  'identity.sub_account_features_unset': 'refusedUnset',
  'identity.sub_account_feature_not_offered': 'refusedNotOffered',
  'identity.sub_account_feature_unavailable': 'refusedUnavailable',
  'identity.sub_account_frozen': 'refusedFrozen',
  'identity.sub_account_revoked': 'refusedRevoked',
  'identity.sub_account_not_found': 'refusedNotFound',
  'identity.sub_account_features_delegated': 'refusedDelegated',
  'identity.sub_account_check_unavailable': 'assetsUnavailable',
};
