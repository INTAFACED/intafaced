import { z } from 'zod';

const decimal = z.string().regex(/^-?[0-9]+(\.[0-9]+)?$/);
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const maybeKnown = z.union([z.object({ known: z.literal(true), value: decimal }), z.object({ known: z.literal(false) })]);
/** Which account was read, where another one can come to stand behind the same address. Answers about two of them are never added up. */
export const accountRead = z.string().min(1).optional();
/** What any answer that names its account has in common, whatever it is about. */
export const accountAnswerSchema = z.object({ venueId: z.string().optional(), account: accountRead.unwrap(), asOf: z.string() });
export type AccountAnswer = Omit<z.infer<typeof accountAnswerSchema>, 'account'> & { account?: string | undefined };

export const venueDepositRouteSchema = z.object({
  chainId: z.number().int().positive(),
  token: address,
  tokenDecimals: z.number().int().min(0).max(18),
  address,
  asset: z.string().min(1),
  minimum: decimal.nullable().optional(),
  confirmations: z.number().int().positive().nullable().optional(),
  network: z.string().min(1).nullable().optional(),
  warning: z.string().min(1).nullable().optional(),
  credits: z.enum(['sender', 'account']).optional(),
  arrivalSeconds: z.number().int().positive().nullable().optional(),
  /** The payment says which of the wallet's accounts it is for. Only practice on its TEST chain reads that. */
  namesAccount: z.literal(true).optional(),
});
export type VenueDepositRoute = z.infer<typeof venueDepositRouteSchema>;
/** Money that goes in over Circle. Never a plain transfer: what is sent to `address` that way is lost. What arrives is the amount less the fee. */
export const venueCircleRouteSchema = venueDepositRouteSchema.extend({
  minimum: decimal,
  circle: z.object({
    fee: decimal,
    domain: z.number().int().min(0),
    forwarder: address,
    tokenName: z.string().min(1),
    tokenVersion: z.string().min(1),
  }),
});
export type VenueCircleRoute = z.infer<typeof venueCircleRouteSchema>;

export const venueStatusSchema = z.union([
  z.object({ enabled: z.literal(false) }),
  z.object({
    enabled: z.literal(true),
    available: z.literal(false),
    refusal: z.object({ code: z.string(), detail: z.string().optional() }).passthrough(),
  }),
  z
    .object({
      enabled: z.literal(true),
      available: z.literal(true),
      test: z.boolean(),
      label: z.literal('TEST').optional(),
      chainId: z.number().int().nullable(),
      deposit: venueDepositRouteSchema.nullable().optional(),
      circleDeposit: venueCircleRouteSchema.nullable().optional(),
    })
    .passthrough(),
]);
export type VenueStatus = z.infer<typeof venueStatusSchema>;

export const venueBalancesSchema = z.object({
  venueId: z.string(),
  account: accountRead,
  asOf: z.string(),
  value: z.array(z.object({ asset: z.string(), free: decimal, locked: decimal, total: decimal })),
});

/** The network a withdrawal arrives on, and the token it arrives as. */
export const venueWithdrawalNetworkSchema = z.object({
  chainId: z.number().int().positive(),
  network: z.string().min(1),
  token: address,
  tokenDecimals: z.number().int().min(0).max(18),
});
export type VenueWithdrawalNetwork = z.infer<typeof venueWithdrawalNetworkSchema>;

const arrivalSeconds = z.number().int().positive().nullable();

export const venueWithdrawalSchema = z.object({
  nonce: z.string(),
  asset: z.string(),
  amount: decimal,
  destination: z.string().nullable(),
  status: z.enum(['pending', 'done', 'failed']),
  fee: maybeKnown,
  networkFee: maybeKnown,
  txHash: z.string().optional(),
  requestedAt: z.string().optional(),
  leftAt: z.string().optional(),
  arrivedAt: z.string().optional(),
  arrivesOn: venueWithdrawalNetworkSchema.optional(),
  arrivalSeconds: arrivalSeconds.optional(),
  unanswered: z.literal(true).optional(),
});
export type VenueWithdrawal = z.infer<typeof venueWithdrawalSchema>;

const LATE_AFTER_SECONDS = 180;
const USUAL_SECONDS_UNKNOWN = 300;

/** A withdrawal is late once it has taken three times what its way usually takes, and never before three minutes. */
export function withdrawalLate(usualSeconds: number | null | undefined, sentAt: string, now: number): boolean {
  const waited = (now - Date.parse(sentAt)) / 1000;
  return waited > Math.max(LATE_AFTER_SECONDS, 3 * (usualSeconds ?? USUAL_SECONDS_UNKNOWN));
}

export const venueFastWithdrawalSchema = venueWithdrawalNetworkSchema.extend({
  networkFee: decimal,
  openingFee: decimal,
  sendFee: decimal,
  arrivalSeconds,
});
export type VenueFastWithdrawal = z.infer<typeof venueFastWithdrawalSchema>;
export const venueWithdrawalTermsSchema = z.object({
  venueId: z.string(),
  asOf: z.string(),
  value: z.object({
    asset: z.string(),
    fee: maybeKnown,
    networkFee: maybeKnown,
    arrivalSeconds,
    arrivesOn: venueWithdrawalNetworkSchema.optional(),
    fast: z.array(venueFastWithdrawalSchema).nullable().optional(),
  }),
});
export type VenueWithdrawalTerms = z.infer<typeof venueWithdrawalTermsSchema>['value'];
export const venueDepositRoutesSchema = z.object({
  venueId: z.string(),
  asOf: z.string(),
  value: z.array(z.object({ asset: z.string().min(1), network: z.string().min(1).nullable(), how: z.string().min(1).nullable() })),
});
export type VenueAssetRoute = z.infer<typeof venueDepositRoutesSchema>['value'][number];
export const venueWithdrawalReadSchema = z.object({
  venueId: z.string(),
  account: accountRead,
  asOf: z.string(),
  value: venueWithdrawalSchema.nullable(),
});
export const venueWithdrawalsSchema = z.object({
  venueId: z.string(),
  account: accountRead,
  asOf: z.string(),
  value: z.array(venueWithdrawalSchema.extend({ askedAt: z.string() })),
});
export type VenueListedWithdrawal = z.infer<typeof venueWithdrawalsSchema>['value'][number];

export const venueDepositSchema = z.object({
  depositRef: z.string(),
  txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  asset: z.string(),
  amount: decimal,
  status: z.enum(['confirming', 'credited', 'not_credited']),
  confirmations: z.number().int().min(0),
  required: z.number().int().positive(),
  reason: z.enum(['below_minimum']).nullable(),
  seenAt: z.string(),
  /** When it is credited, from an exchange that knows. */
  arrivesAt: z.string().optional(),
  explorerUrl: z
    .string()
    .regex(/^(https:\/\/|\/(?:[^/]|$))/)
    .nullable(),
});
export type VenueDeposit = z.infer<typeof venueDepositSchema>;
export const venueDepositsSchema = z.object({
  venueId: z.string(),
  account: accountRead,
  asOf: z.string(),
  value: z.array(venueDepositSchema),
});

const typedDataSchema = z.object({
  domain: z.record(z.string(), z.unknown()),
  types: z.record(z.string(), z.array(z.object({ name: z.string(), type: z.string() }))),
  primaryType: z.string(),
  message: z.record(z.string(), z.unknown()),
});

export const venuePreparedSchema = z.object({
  actionKey: z.string(),
  reused: z.boolean(),
  signed: z.boolean(),
  prepared: z
    .object({
      nonce: z.string(),
      digest: z.string(),
      signer: z.object({ role: z.enum(['owner', 'agent']), address: z.string() }),
      typedData: typedDataSchema,
    })
    .passthrough(),
});
export type VenuePrepared = z.infer<typeof venuePreparedSchema>;

const refusalSchema = z.object({ code: z.string(), detail: z.string() }).passthrough();
export const venueArrivalsSchema = z.object({
  venueId: z.string(),
  account: accountRead,
  asOf: z.string(),
  value: z.array(
    z.object({
      arrivalId: z.string(),
      kind: z.enum(['deposit', 'transfer_in']),
      asset: z.string(),
      amount: decimal,
      arrivedAt: z.string(),
      accountFee: decimal.optional(),
    }),
  ),
});
export type VenueArrivals = z.infer<typeof venueArrivalsSchema>;

export const venueDeparturesSchema = z.object({
  venueId: z.string(),
  account: accountRead,
  asOf: z.string(),
  value: z.array(
    z.object({
      departureId: z.string(),
      kind: z.enum(['withdrawal', 'transfer_out']),
      asset: z.string(),
      amount: decimal,
      destination: z.string().nullable(),
      leftAt: z.string(),
      accountFee: decimal.optional(),
      accountFeeAsset: z.string().optional(),
      nonce: z.string().optional(),
    }),
  ),
});
export type VenueDepartures = z.infer<typeof venueDeparturesSchema>;

/**
 * Between the account and the person's sub-accounts, a vault, their stake or what they lend and borrow, and between the account and the exchange:
 * neither an arrival nor a departure.
 */
export const VENUE_OWN_MOVE_WITH = [
  'sub_account',
  'vault',
  'staking',
  'lending',
  'loan',
  'interest',
  'reward',
  'airdrop',
  'opening',
  'auction',
] as const;
export const venueOwnMovesSchema = z.object({
  venueId: z.string(),
  account: accountRead,
  asOf: z.string(),
  value: z.array(
    z.object({
      moveId: z.string(),
      with: z.enum(VENUE_OWN_MOVE_WITH),
      direction: z.enum(['in', 'out']),
      asset: z.string(),
      amount: decimal,
      place: z.string(),
      movedAt: z.string(),
      accountFee: decimal.optional(),
      debt: decimal.optional(),
      interest: decimal.optional(),
    }),
  ),
});
export type VenueOwnMoves = z.infer<typeof venueOwnMovesSchema>;

export const venueSubmittedSchema = z.object({
  actionKey: z.string(),
  outcome: z.union([
    z.object({ definite: z.literal(true), accepted: z.literal(true), venueRef: z.string().nullable(), asOf: z.string() }).passthrough(),
    z.object({ definite: z.literal(true), accepted: z.literal(false), refusal: refusalSchema, asOf: z.string() }).passthrough(),
    z.object({ definite: z.literal(false), reason: z.string() }),
  ]),
  readBack: z.union([z.object({ nonce: z.string() }), z.object({ venueClientOrderId: z.string() }), z.null()]),
});
export type VenueSubmitted = z.infer<typeof venueSubmittedSchema>;

export const venueAgentsSchema = z.object({
  venueId: z.string(),
  account: accountRead,
  asOf: z.string(),
  value: z.array(z.object({ address: z.string(), name: z.string(), validUntil: z.string().nullable() })),
});
export type VenueAgents = z.infer<typeof venueAgentsSchema>;
