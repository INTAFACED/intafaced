import { deskVsAgentSplit } from './desk-vs-agent-split.js';
import { identityGroundingHonesty } from './identity-grounding-honesty.js';
import { describeSupportSettlement } from './settlement-refuse.js';
import { queueTimingHonesty } from './sla-honesty.js';

export function describeSupportDeskPolicy(internalServiceSecret: string | undefined | null) {
  return {
    split: deskVsAgentSplit(),
    queue: queueTimingHonesty(),
    identityGrounding: identityGroundingHonesty(internalServiceSecret),
    settlement: describeSupportSettlement(),
  };
}
