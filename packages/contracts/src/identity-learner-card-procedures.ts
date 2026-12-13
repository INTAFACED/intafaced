import { defineProcedure } from './procedure.js';
import { identityLearnerCardInputSchema, identityLearnerCardResultSchema } from './identity-learner-card.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_LEARNER_CARD_LOOKUP = defineProcedure({
  ...base,
  name: 'identity.learnerCard.lookup',
  kind: 'query',
  path: 'learnerCard.lookup',
  access: { caller: 'scope', scope: 'admin:read' },
  refusals: {},
  input: identityLearnerCardInputSchema,
  output: identityLearnerCardResultSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});
