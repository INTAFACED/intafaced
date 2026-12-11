import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { optionalFactorProof } from './identity-call-schemas.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_BIND_API_KEY_IP_ALLOWLIST = defineProcedure({
  ...base,
  name: 'identity.bindApiKeyIpAllowlist',
  kind: 'mutation',
  path: 'bindApiKeyIpAllowlist',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: z.object({ keyId: z.string().guid(), ips: z.array(z.string()), factorProof: optionalFactorProof }),
  output: z.object({
    id: z.string().guid(),
    ipAllowlist: z.array(z.string()),
    requireSignature: z.boolean(),
    requireNonEmptyIpAllowlist: z.boolean(),
  }),
  samples: [
    { verdict: 'accept', input: { keyId: '11111111-1111-4111-8111-111111111111', ips: [] } },
    { verdict: 'refuse', input: 42 },
  ],
});
