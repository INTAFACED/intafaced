import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { destinationViewOutput, rampProgrammeOutput, amountString, onrampOutput, offrampOutput } from './bank-call-schemas.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const BANK_RAMPS_PROGRAMME = defineProcedure({
  ...base,
  name: 'bank.ramps.programme',
  kind: 'query',
  path: 'ramps.programme',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: NO_INPUT,
  output: rampProgrammeOutput,
  samples: [{ verdict: 'accept' }],
});

export const BANK_RAMPS_FIAT_SETTLE = defineProcedure({
  ...base,
  name: 'bank.ramps.fiatSettle',
  kind: 'query',
  path: 'ramps.fiatSettle',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({
    canSettle: z.literal(true),
    onrampRailId: z.string(),
    offrampRailId: z.string(),
  }),
  samples: [{ verdict: 'accept' }],
});

export const BANK_RAMPS_DESTINATIONS_APPROVAL_CONFIRM_LINK = defineProcedure({
  ...base,
  name: 'bank.ramps.destinations.approval.confirmLink',
  kind: 'mutation',
  path: 'ramps.destinations.approval.confirmLink',
  access: { caller: 'scope', scope: 'trade:withdraw', module: 'bank' },
  refusals: {},
  input: z.object({ token: z.string().min(1).max(256) }).strict(),
  output: destinationViewOutput,
  samples: [
    { verdict: 'accept', input: { token: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_RAMPS_DESTINATIONS_NETWORKS = defineProcedure({
  ...base,
  name: 'bank.ramps.destinations.networks',
  kind: 'query',
  path: 'ramps.destinations.networks',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: NO_INPUT,
  output: z.array(
    z
      .object({
        assetId: assetIdSchema,
        precision: z.number().int(),
        networks: z.array(z.object({ networkId: z.string(), label: z.string() }).strict()),
        defaultNetworkId: z.string().nullable(),
      })
      .strict(),
  ),
  samples: [{ verdict: 'accept' }],
});

export const BANK_RAMPS_DESTINATIONS_LIST = defineProcedure({
  ...base,
  name: 'bank.ramps.destinations.list',
  kind: 'query',
  path: 'ramps.destinations.list',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: NO_INPUT,
  output: z.array(destinationViewOutput),
  samples: [{ verdict: 'accept' }],
});

export const BANK_RAMPS_DESTINATIONS_READINESS = defineProcedure({
  ...base,
  name: 'bank.ramps.destinations.readiness',
  kind: 'query',
  path: 'ramps.destinations.readiness',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({ destinationId: z.string().guid() }).strict(),
  output: z
    .object({
      destinationId: z.string().guid(),
      state: z.enum(['ready', 'locked', 'blocked', 'approval_pending', 'cooling_unset', 'cooling']),
      coolingOffEndsAt: z.string().nullable(),
      lockUnlocksAt: z.string().nullable(),
      approvalLinkExpiresAt: z.string().nullable(),
    })
    .strict(),
  samples: [
    { verdict: 'accept', input: { destinationId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_RAMPS_DESTINATIONS_APPROVAL_ON_DEVICE = defineProcedure({
  ...base,
  name: 'bank.ramps.destinations.approval.onDevice',
  kind: 'mutation',
  path: 'ramps.destinations.approval.onDevice',
  access: { caller: 'scope', scope: 'trade:withdraw', module: 'bank' },
  refusals: {},
  input: z.object({ destinationId: z.string().guid() }).strict(),
  output: destinationViewOutput,
  samples: [
    { verdict: 'accept', input: { destinationId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_RAMPS_DESTINATIONS_APPROVAL_REQUEST_MAIL = defineProcedure({
  ...base,
  name: 'bank.ramps.destinations.approval.requestMail',
  kind: 'mutation',
  path: 'ramps.destinations.approval.requestMail',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ destinationId: z.string().guid() }).strict(),
  output: z.object({ destinationId: z.string(), expiresAt: z.string() }).strict(),
  samples: [
    { verdict: 'accept', input: { destinationId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_RAMPS_DESTINATIONS_OWNERSHIP_START = defineProcedure({
  ...base,
  name: 'bank.ramps.destinations.ownership.start',
  kind: 'mutation',
  path: 'ramps.destinations.ownership.start',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ destinationId: z.string().guid() }).strict(),
  output: z.object({ proofId: z.string().guid(), destinationId: z.string().guid(), message: z.string(), expiresAt: z.string() }).strict(),
  samples: [
    { verdict: 'accept', input: { destinationId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_RAMPS_DESTINATIONS_OWNERSHIP_VERIFY = defineProcedure({
  ...base,
  name: 'bank.ramps.destinations.ownership.verify',
  kind: 'mutation',
  path: 'ramps.destinations.ownership.verify',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ proofId: z.string().guid(), signature: z.string().min(1).max(200) }).strict(),
  output: z
    .object({
      proofId: z.string().guid(),
      destinationId: z.string().guid(),
      state: z.enum(['none', 'pending', 'verified', 'expired']),
      verifiedAt: z.string().nullable(),
      validUntil: z.string().nullable(),
      offerExpiresAt: z.string().nullable(),
    })
    .strict(),
  samples: [
    { verdict: 'accept', input: { proofId: '11111111-1111-4111-8111-111111111111', signature: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_RAMPS_DESTINATIONS_CHECK = defineProcedure({
  ...base,
  name: 'bank.ramps.destinations.check',
  kind: 'query',
  path: 'ramps.destinations.check',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({ ref: z.string().min(1).max(256), network: z.string().min(2).max(32).optional() }).strict(),
  output: z
    .object({
      address: z.enum(['ok', 'invalid', 'checksum_mismatch']),
      lookalike: z.object({ destinationId: z.string().guid(), label: z.string().nullable(), refMasked: z.string() }).strict().nullable(),
      fraudListed: z.boolean(),
    })
    .strict(),
  samples: [
    { verdict: 'accept', input: { ref: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_RAMPS_DESTINATIONS_SAVE = defineProcedure({
  ...base,
  name: 'bank.ramps.destinations.save',
  kind: 'mutation',
  path: 'ramps.destinations.save',
  access: { caller: 'scope', scope: 'trade:withdraw', module: 'bank' },
  refusals: {},
  input: z
    .object({
      assetId: assetIdSchema.min(1).max(16),
      network: z.string().min(2).max(32),
      ref: z.string().min(1).max(256),
      tag: z.string().min(1).max(64).optional(),
      label: z.string().min(1).max(64),
      confirmLookalike: z.boolean().optional(),
    })
    .strict(),
  output: destinationViewOutput,
  samples: [
    { verdict: 'accept', input: { assetId: 'USDC', network: 'USDC', ref: 'USDC', label: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_RAMPS_DESTINATIONS_REMOVE = defineProcedure({
  ...base,
  name: 'bank.ramps.destinations.remove',
  kind: 'mutation',
  path: 'ramps.destinations.remove',
  access: { caller: 'scope', scope: 'trade:withdraw', module: 'bank' },
  refusals: {},
  input: z.object({ destinationId: z.string().guid(), idempotencyKey: z.string().min(1).max(128) }),
  output: z.object({ destinationId: z.string(), removed: z.literal(true) }),
  samples: [
    { verdict: 'accept', input: { destinationId: '11111111-1111-4111-8111-111111111111', idempotencyKey: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_RAMPS_OFFRAMP = defineProcedure({
  ...base,
  name: 'bank.ramps.offramp',
  kind: 'mutation',
  path: 'ramps.offramp',
  access: { caller: 'scope', scope: 'trade:withdraw', module: 'bank' },
  refusals: {},
  input: z.object({
    offrampId: z.string().guid(),
    assetId: assetIdSchema.min(1).max(16),
    amount: amountString,
    kind: z.enum(['crypto', 'fiat']).default('crypto'),
    destinationRef: z.string().min(1).max(256).optional(),
    clientRef: z.string().min(1).max(128),
  }),
  output: offrampOutput,
  samples: [
    { verdict: 'accept', input: { offrampId: '11111111-1111-4111-8111-111111111111', assetId: 'USDC', amount: '1', clientRef: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_RAMPS_ONRAMPS = defineProcedure({
  ...base,
  name: 'bank.ramps.onramps',
  kind: 'query',
  path: 'ramps.onramps',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z
    .object({
      limit: z.number().int().min(1).max(200).optional(),
    })
    .optional(),
  output: z.array(onrampOutput),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_RAMPS_OFFRAMPS = defineProcedure({
  ...base,
  name: 'bank.ramps.offramps',
  kind: 'query',
  path: 'ramps.offramps',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z
    .object({
      limit: z.number().int().min(1).max(200).optional(),
    })
    .optional(),
  output: z.array(offrampOutput),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

const partnerSendAsk = {
  assetId: assetIdSchema.trim().min(1).max(16),
  networkId: z.string().trim().min(1).max(32),
  address: z.string().trim().min(1).max(128),
  amount: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,18})?$/),
};
const SEND_SAMPLE = { assetId: 'USDT', networkId: 'base', address: '0x00000000000000000000000000000000000000aa', amount: '25' };

export const BANK_RAMPS_PARTNER_SEND_QUOTE = defineProcedure({
  ...base,
  name: 'bank.ramps.partnerSend.quote',
  kind: 'query',
  path: 'ramps.partnerSend.quote',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object(partnerSendAsk).strict(),
  output: z.object({
    assetId: assetIdSchema,
    networkId: z.string(),
    networkLabel: z.string(),
    address: z.string(),
    amount: amountString,
    fee: amountString.nullable(),
    total: amountString.nullable(),
    arrives: amountString,
    withdrawable: amountString,
    heldAt: z.string(),
  }),
  samples: [
    { verdict: 'accept', input: SEND_SAMPLE },
    { verdict: 'refuse', input: { ...SEND_SAMPLE, amount: '-1' } },
  ],
});

export const BANK_RAMPS_PARTNER_SEND_START = defineProcedure({
  ...base,
  name: 'bank.ramps.partnerSend.start',
  kind: 'mutation',
  path: 'ramps.partnerSend.start',
  access: { caller: 'scope', scope: 'trade:withdraw', module: 'bank' },
  refusals: {},
  input: z
    .object({
      requestId: z.guid(),
      ...partnerSendAsk,
      fee: z
        .string()
        .trim()
        .regex(/^\d+(\.\d{1,18})?$/),
    })
    .strict(),
  output: z.object({
    requestId: z.string(),
    moveId: z.string(),
    status: z.literal('sent'),
    assetId: assetIdSchema,
    networkId: z.string(),
    address: z.string(),
    amount: amountString,
    fee: amountString,
    heldAt: z.string(),
    sentAt: z.string(),
  }),
  samples: [
    { verdict: 'accept', input: { requestId: '11111111-1111-4111-8111-111111111111', ...SEND_SAMPLE, fee: '1' } },
    { verdict: 'refuse', input: 42 },
  ],
});
