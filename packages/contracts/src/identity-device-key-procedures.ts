import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import {
  deviceKeyViewSchema,
  hybridPublicKeySchema,
  hybridSignatureSchema,
  HYBRID_ALG,
  MLDSA65_PUBLIC_KEY_B64URL_LENGTH,
  MLDSA65_SIGNATURE_B64URL_LENGTH,
} from './device-signature.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

const clientRequestId = z.string().min(1).max(128);
const stepUpApprovalId = z.string().min(1).max(128).nullish();

export const IDENTITY_DEVICE_KEY_VIEW = defineProcedure({
  ...base,
  name: 'identity.deviceKey.view',
  kind: 'query',
  path: 'deviceKey.view',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: z.object({}).strict().optional(),
  output: deviceKeyViewSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_DEVICE_KEY_CHALLENGE = defineProcedure({
  ...base,
  name: 'identity.deviceKey.challenge',
  kind: 'mutation',
  path: 'deviceKey.challenge',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: z.object({}).strict(),
  output: z.discriminatedUnion('required', [
    z.object({ required: z.literal(true), keyId: z.string().guid(), challengeId: z.string().guid() }).strict(),
    z.object({ required: z.literal(false) }).strict(),
  ]),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

const sampleKey = {
  alg: HYBRID_ALG,
  mldsa: 'A'.repeat(MLDSA65_PUBLIC_KEY_B64URL_LENGTH),
  p256: { kty: 'EC', crv: 'P-256', x: 'A'.repeat(43), y: 'A'.repeat(43) },
};
const sampleProof = { alg: HYBRID_ALG, mldsa: 'A'.repeat(MLDSA65_SIGNATURE_B64URL_LENGTH), p256: 'A'.repeat(86) };

export const IDENTITY_DEVICE_KEY_ADD = defineProcedure({
  ...base,
  name: 'identity.deviceKey.add',
  kind: 'mutation',
  path: 'deviceKey.add',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: z.object({ publicKey: hybridPublicKeySchema, proof: hybridSignatureSchema, clientRequestId, stepUpApprovalId }).strict(),
  output: deviceKeyViewSchema,
  samples: [
    { verdict: 'accept', input: { publicKey: sampleKey, proof: sampleProof, clientRequestId: 'device-key:1' } },
    { verdict: 'refuse', input: 42 },
    { verdict: 'refuse', input: { publicKey: { ...sampleKey, alg: 'p256.v1' }, proof: sampleProof, clientRequestId: 'device-key:1' } },
  ],
});
