import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const orgRoleSchema = z.enum(['admin', 'trader', 'auditor', 'risk-manager']);

export const IDENTITY_LIST_ORGS = defineProcedure({
  ...base,
  name: 'identity.listOrgs',
  kind: 'query',
  path: 'listOrgs',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({ orgs: z.array(z.object({ id: z.string().guid(), name: z.string(), role: orgRoleSchema, createdAt: z.string() })) }),
  samples: [{ verdict: 'accept' }],
});
