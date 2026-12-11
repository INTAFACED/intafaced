export const FRAUD_RULE_IDS = ['velocity_count', 'velocity_volume', 'amount_anomaly', 'blocklist_ip', 'blocklist_device'] as const;

export type FraudPolicySummary = ReturnType<typeof describeFraudPolicy>;

export function describeFraudPolicy() {
  return {
    ruleIds: FRAUD_RULE_IDS,
    inventsRiskScores: false as const,
    inventsBlocklistContent: false as const,
    chargebackLedgerRefuseClosed: true as const,
    sanctionsSeparateFromFraud: true as const,
    silentAllowForbidden: true as const,
    explainableDecisions: true as const,
  };
}
