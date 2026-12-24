import { defineProcedure, NO_INPUT } from './procedure.js';
import { supportMulePolicySchema } from './support-safety.js';

const base = { service: 'svc-support', module: 'support', transport: 'trpc' } as const;

export const SUPPORT_SAFETY_MULE_POLICY = defineProcedure({
  ...base,
  name: 'support.safety.mulePolicy',
  kind: 'query',
  path: 'safety.mulePolicy',
  access: { caller: 'public' },
  refusals: {},
  input: NO_INPUT,
  output: supportMulePolicySchema,
  samples: [{ verdict: 'accept' }],
});
