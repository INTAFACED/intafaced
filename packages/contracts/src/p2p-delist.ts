export const P2P_DELIST_REASONS = ['regulation', 'provider_withdrawn', 'fraud_risk', 'low_demand'] as const;
export type P2pDelistReason = (typeof P2P_DELIST_REASONS)[number];
