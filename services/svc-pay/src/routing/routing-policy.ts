import { FORBIDDEN_ROUTING_SCORE_FIELDS } from '../routing-inputs.js';

export const ROUTING_REQUIRED_DIMENSIONS = ['geo', 'method', 'risk'] as const;

export type RoutingPolicySummary = ReturnType<typeof describeRoutingPolicy>;

export function describeRoutingPolicy() {
  return {
    requiredDimensions: ROUTING_REQUIRED_DIMENSIONS,
    forbiddenInventedScoreFields: [...FORBIDDEN_ROUTING_SCORE_FIELDS],
    optimizesSuccessThenCost: true as const,
    blankDimensionRefuseClosed: true as const,
    approvalRateMustBeOperatorDeclared: true as const,
    inventsApprovalRates: false as const,
    inventsCostWeights: false as const,
    movesMoney: false as const,
  };
}
