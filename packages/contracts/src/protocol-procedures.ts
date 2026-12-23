import { z } from 'zod';
import { defineProcedure, NO_INPUT, type InputCheck, type RefusalStatus, type Refusals } from './procedure.js';
import { protocolHealthHonestySchema, protocolPredictedAccountSchema } from './protocol-blockers.js';
import { protocolDeploymentsInputSchema, protocolDeploymentsOutputSchema } from './protocol-networks.js';
import {
  PROTOCOL_REPRESENTATION_REFUSALS,
  protocolRepresentationAcceptInputSchema,
  protocolRepresentationAcceptOutputSchema,
  protocolRepresentationStatusInputSchema,
  protocolRepresentationStatusOutputSchema,
} from './protocol-representation.js';
import { protocolSessionsListInputSchema, protocolSessionsListSchema } from './protocol-sessions.js';

const base = { service: 'svc-protocol', module: 'protocol', transport: 'trpc' } as const;

const JURISDICTION = { caller: 'jurisdiction', module: 'protocol', plane: 'protocol' } as const;
const PUBLIC = { caller: 'public' } as const;

const refuse = (status: RefusalStatus, ...codes: readonly string[]): Refusals =>
  Object.fromEntries(codes.map((code) => [code, status] as const));
const refusals = (...parts: readonly Refusals[]): Refusals => Object.freeze(Object.assign({}, ...parts) as Refusals);

const CHAIN_DOWN = refuse(
  'SERVICE_UNAVAILABLE',
  'protocol.chain_not_configured',
  'protocol.chain_unreachable',
  'protocol.contract_not_deployed',
  'protocol.chain_id_mismatch',
);

const SESSION_SCOPE = refuse(
  'BAD_REQUEST',
  'session.key_required',
  'session.expiry_required',
  'session.expiry_in_past',
  'session.duration_exceeded',
  'session.targets_required',
  'session.targets_too_many',
  'session.zero_target_forbidden',
  'session.self_target_forbidden',
  'session.duplicate_target',
  'session.selectors_required',
  'session.selectors_too_many',
  'session.fallback_selector_forbidden',
  'session.duplicate_selector',
  'session.outbound_transfer_forbidden',
  'session.spend_limit_overflow',
);

const evmAddress = z.string().refine((v) => /^0x[a-fA-F0-9]{40}$/.test(v), { message: 'not an EVM address' });
const EVM_ADDRESS_SAYS = 'an EVM address: 0x and 40 hex digits, in any letter case (the checksum is not read)';
const evmAddressCheck = (first: string, ...rest: readonly string[]): InputCheck => ({
  at: rest.length === 0 ? first : [first, ...rest],
  says: EVM_ADDRESS_SAYS,
});

export const PROTOCOL_DEFAULT_USER_SALT = `0x${'00'.repeat(32)}` as const;

export const protocolPredictAddressInputSchema = z.object({
  owner: evmAddress,
  userSalt: z
    .string()
    .regex(/^0x[0-9a-fA-F]{64}$/, 'must be 32 bytes of hex')
    .default(PROTOCOL_DEFAULT_USER_SALT),
});

const uint48 = z
  .number()
  .int()
  .min(0)
  .max(2 ** 48 - 1);

export const protocolSessionSpecInputSchema = z.object({
  key: evmAddress,
  validAfter: uint48.default(0),
  validUntil: uint48,
  spendLimitWei: z.string().regex(/^\d+$/, 'wei must be a non-negative integer string'),
  targets: z.array(evmAddress),
  selectors: z.array(z.string().regex(/^0x[0-9a-fA-F]{8}$/, 'a selector is 4 bytes')),
});
export type ProtocolSessionSpecInput = z.infer<typeof protocolSessionSpecInputSchema>;

export const protocolBuildSessionGrantInputSchema = z.object({ account: evmAddress, spec: protocolSessionSpecInputSchema });
export const protocolBuildSessionRevokeInputSchema = z.object({ account: evmAddress, sessionKey: evmAddress });

export const protocolUnsignedOwnerCallSchema = z.object({
  to: z.string(),
  data: z.string(),
  value: z.string(),
  summary: z.string(),
});
export const protocolSessionGrantOutputSchema = protocolUnsignedOwnerCallSchema.extend({
  specHash: z.string(),
  validUntil: z.number(),
});

export const protocolChainStatusOutputSchema = z.object({
  reachable: z.boolean(),
  configuredChainId: z.number(),
  observedChainId: z.number().nullable(),
  blockNumber: z.string().nullable(),
  suiteConfigured: z.boolean(),
  suiteDeployed: z.boolean(),
  tokenFactoryConfigured: z.boolean(),
  tokenFactoryDeployed: z.boolean(),
  refusalCode: z.string().nullable(),
  reason: z.string().nullable(),
  expectedChainId: z.number().int().nonnegative().nullable(),
  actualChainId: z.number().int().nonnegative().nullable(),
  usable: z.boolean(),
  launchUsable: z.boolean(),
});

const ADDRESS = '0x00000000000000000000000000000000000000aa';
const ADDRESS_MIXED = '0x00000000000000000000000000000000000000Aa';

export const PROTOCOL_HEALTH = defineProcedure({
  ...base,
  name: 'protocol.health',
  kind: 'query',
  path: 'health',
  access: PUBLIC,
  refusals: refusals(),
  input: NO_INPUT,
  output: protocolHealthHonestySchema,
  samples: [{ verdict: 'accept' }],
});

export const PROTOCOL_CHAIN_STATUS = defineProcedure({
  ...base,
  name: 'protocol.chainStatus',
  kind: 'query',
  path: 'chainStatus',
  access: JURISDICTION,
  refusals: refusals(),
  input: NO_INPUT,
  output: protocolChainStatusOutputSchema,
  samples: [{ verdict: 'accept' }],
});

export const PROTOCOL_DEPLOYMENTS_LIST = defineProcedure({
  ...base,
  name: 'protocol.deployments.list',
  kind: 'query',
  path: 'deployments.list',
  access: PUBLIC,
  refusals: refusals(),
  input: protocolDeploymentsInputSchema,
  output: protocolDeploymentsOutputSchema,
  samples: [
    { verdict: 'accept', input: { chainId: 84532 } },
    { verdict: 'refuse', input: { chainId: 0 } },
    { verdict: 'refuse', input: { chainId: '84532' } },
  ],
});

export const PROTOCOL_PREDICT_ADDRESS = defineProcedure({
  ...base,
  name: 'protocol.predictAddress',
  kind: 'query',
  path: 'predictAddress',
  access: JURISDICTION,
  refusals: refusals(refuse('BAD_REQUEST', 'protocol.invalid_address', 'protocol.invalid_salt'), CHAIN_DOWN),
  input: protocolPredictAddressInputSchema,
  output: protocolPredictedAccountSchema,
  checks: { evmAddress: evmAddressCheck('input.owner') },
  samples: [
    { verdict: 'accept', input: { owner: ADDRESS } },
    { verdict: 'accept', input: { owner: ADDRESS_MIXED, userSalt: `0x${'11'.repeat(32)}` } },
    { verdict: 'refuse', input: { owner: ADDRESS, userSalt: '0x11' } },
    { verdict: 'refuse', input: {} },
    { verdict: 'refuse', input: { owner: '0x1234' }, by: 'evmAddress' },
  ],
});

const SPEC = {
  key: '0x00000000000000000000000000000000000000bb',
  validUntil: 1_800_003_600,
  spendLimitWei: '1000000000000000000',
  targets: ['0x00000000000000000000000000000000000000cc'],
  selectors: ['0x38ed1739'],
};

export const PROTOCOL_BUILD_SESSION_GRANT = defineProcedure({
  ...base,
  name: 'protocol.buildSessionGrant',
  kind: 'query',
  path: 'buildSessionGrant',
  access: JURISDICTION,
  refusals: refusals(SESSION_SCOPE),
  input: protocolBuildSessionGrantInputSchema,
  output: protocolSessionGrantOutputSchema,
  checks: { evmAddress: evmAddressCheck('input.account', 'input.spec.key', 'input.spec.targets[]') },
  samples: [
    { verdict: 'accept', input: { account: ADDRESS, spec: SPEC } },
    { verdict: 'accept', input: { account: ADDRESS, spec: { ...SPEC, validAfter: 1_800_000_000 } } },
    { verdict: 'refuse', input: { account: ADDRESS, spec: { ...SPEC, spendLimitWei: '-1' } } },
    { verdict: 'refuse', input: { account: ADDRESS, spec: { ...SPEC, selectors: ['0x38ed'] } } },
    { verdict: 'refuse', input: { account: ADDRESS } },
    { verdict: 'refuse', input: { account: ADDRESS, spec: { ...SPEC, targets: ['venue'] } }, by: 'evmAddress' },
  ],
});

export const PROTOCOL_BUILD_SESSION_REVOKE = defineProcedure({
  ...base,
  name: 'protocol.buildSessionRevoke',
  kind: 'query',
  path: 'buildSessionRevoke',
  access: JURISDICTION,
  refusals: refusals(),
  input: protocolBuildSessionRevokeInputSchema,
  output: protocolUnsignedOwnerCallSchema,
  checks: { evmAddress: evmAddressCheck('input.account', 'input.sessionKey') },
  samples: [
    { verdict: 'accept', input: { account: ADDRESS, sessionKey: SPEC.key } },
    { verdict: 'refuse', input: { account: ADDRESS } },
    { verdict: 'refuse', input: { account: ADDRESS, sessionKey: 'key' }, by: 'evmAddress' },
  ],
});

const [REPRESENTATION_UNSET, REPRESENTATION_VERSION_STALE, REPRESENTATION_SIGNATURE_NOT_OWNER] = PROTOCOL_REPRESENTATION_REFUSALS;

export const PROTOCOL_REPRESENTATION_STATUS = defineProcedure({
  ...base,
  name: 'protocol.representation.status',
  kind: 'query',
  path: 'representation.status',
  access: JURISDICTION,
  refusals: refusals(refuse('PRECONDITION_FAILED', REPRESENTATION_UNSET)),
  input: protocolRepresentationStatusInputSchema,
  output: protocolRepresentationStatusOutputSchema,
  samples: [
    { verdict: 'accept', input: { address: ADDRESS } },
    { verdict: 'refuse', input: { address: 'me' } },
  ],
});

export const PROTOCOL_REPRESENTATION_ACCEPT = defineProcedure({
  ...base,
  name: 'protocol.representation.accept',
  kind: 'mutation',
  path: 'representation.accept',
  access: JURISDICTION,
  refusals: refusals(
    refuse('PRECONDITION_FAILED', REPRESENTATION_UNSET),
    refuse('CONFLICT', REPRESENTATION_VERSION_STALE),
    refuse('FORBIDDEN', REPRESENTATION_SIGNATURE_NOT_OWNER),
  ),
  input: protocolRepresentationAcceptInputSchema,
  output: protocolRepresentationAcceptOutputSchema,
  samples: [
    { verdict: 'accept', input: { address: ADDRESS, version: 'v1', signature: `0x${'ab'.repeat(65)}` } },
    { verdict: 'accept', input: { address: ADDRESS, version: 'v1', signature: `0x${'ab'.repeat(64)}` } },
    { verdict: 'refuse', input: { address: ADDRESS, version: '', signature: `0x${'ab'.repeat(65)}` } },
    { verdict: 'refuse', input: { address: ADDRESS, version: 'v1', signature: '0xab' } },
  ],
});

export const PROTOCOL_SESSIONS_LIST = defineProcedure({
  ...base,
  name: 'protocol.sessions.list',
  kind: 'query',
  path: 'sessions.list',
  access: JURISDICTION,
  refusals: refusals(CHAIN_DOWN),
  input: protocolSessionsListInputSchema,
  output: protocolSessionsListSchema,
  samples: [
    { verdict: 'accept', input: { account: ADDRESS } },
    { verdict: 'refuse', input: { account: '0x12' } },
    { verdict: 'refuse', input: {} },
  ],
});
