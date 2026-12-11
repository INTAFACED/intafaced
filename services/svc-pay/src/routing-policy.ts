import { FORBIDDEN_ROUTING_SCORE_FIELDS } from './routing-inputs.js';

export const ROUTING_REQUIRED_DIMENSIONS = ['geo', 'method', 'risk'] as const;

export const ROUTING_INPUT_MISSING = 'pay.routing_input_missing' as const;
export const ROUTING_NO_RAIL = 'pay.routing_no_rail' as const;
const ROUTING_APPROVAL_RATE_UNSET = 'pay.routing_approval_rate_unset' as const;

export const ROUTING_DECISION_KIND = 'pay.routing.decision' as const;

export const REFERENCE_PROFILE_RAIL_IDS = ['crypto-native', 'card-sandbox', 'bank-transfer-sandbox'] as const;

export function describeRoutingPolicy() {
  return {
    requiredDimensions: [...ROUTING_REQUIRED_DIMENSIONS],
    refuseCodes: [ROUTING_INPUT_MISSING, ROUTING_NO_RAIL, ROUTING_APPROVAL_RATE_UNSET] as const,
    decisionKind: ROUTING_DECISION_KIND,
    forbiddenScoreFields: [...FORBIDDEN_ROUTING_SCORE_FIELDS],
    referenceProfileRailIds: [...REFERENCE_PROFILE_RAIL_IDS],
    inventsApprovalRates: false as const,
    inventsCostWeights: false as const,
    payerMayNameRail: false as const,
    preferenceOperatorSupplied: true as const,
    referenceProfilesNotSilentDefault: true as const,
    skipCannotHonestlyAccept: true as const,
    idempotencyPerPaymentNotAttempt: true as const,
    optimiseSuccessThenCost: true as const,
    undisclosedRailIncentivesForbidden: true as const,
    explainableDecisions: true as const,
    movesValue: false as const,
  };
}
