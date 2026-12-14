import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';

export const OPS_CAPITAL_THRESHOLD_UNSET = 'ops.capital.threshold_unset' as const;
export const OPS_CAPITAL_SOURCE_UNAVAILABLE = 'ops.capital.source_unavailable' as const;
export const OPS_CAPITAL_SCENARIO_INPUT_MISSING = 'ops.capital.scenario_input_missing' as const;
export const OPS_CAPITAL_VENUE_NOT_CONNECTED = 'ops.capital.venue_not_connected' as const;
export const OPS_CAPITAL_THRESHOLD_INVALID = 'ops.capital.threshold_invalid' as const;
export const OPS_CAPITAL_STORAGE_UNCONFIGURED = 'ops.capital.storage_unconfigured' as const;

export const OPS_CAPITAL_THRESHOLD_ACTION = 'ops.capital.threshold.set' as const;
export const OPS_CAPITAL_TARGET_SERVICE = 'svc-ops' as const;

const decimal = /^\d+(\.\d{1,18})?$/;
const signedDecimal = /^-?\d+(\.\d{1,18})?$/;
export const OPS_CAPITAL_ASSET = /^[A-Z0-9]{2,16}$/;
export const OPS_CAPITAL_MINIMUM = /^(0|[1-9]\d{0,19})(\.\d{1,18})?$/;
export const OPS_CAPITAL_CONTACT_MAX = 200;

export const ledgerOwnFundsAccountSchema = z.object({
  ownerType: z.enum(['house', 'module']),
  ownerId: z.string().min(1),
  assetId: assetIdSchema.min(1),
  kind: z.string().min(1),
  purpose: z.string(),
  balance: z.string().regex(decimal),
});
export type LedgerOwnFundsAccount = z.infer<typeof ledgerOwnFundsAccountSchema>;

export const OWN_FUNDS_PLACE_KINDS = ['venue_builder_account', 'partner_reserve', 'treasury_wallet'] as const;
export type OwnFundsPlaceKind = (typeof OWN_FUNDS_PLACE_KINDS)[number];

export const ledgerOwnFundsPlaceSchema = z.object({
  kind: z.enum(OWN_FUNDS_PLACE_KINDS),
  placeId: z.string().min(1),
  assetId: assetIdSchema.min(1),
  held: z.string().regex(decimal),
});
export type LedgerOwnFundsPlace = z.infer<typeof ledgerOwnFundsPlaceSchema>;

export const ledgerOwnFundsSchema = z.object({
  asOf: z.string().datetime({ offset: true }),
  accounts: z.array(ledgerOwnFundsAccountSchema),
  places: z.array(ledgerOwnFundsPlaceSchema),
});
export type LedgerOwnFunds = z.infer<typeof ledgerOwnFundsSchema>;

const unknownPart = z.object({ status: z.literal('unknown'), code: z.string().min(1), message: z.string().min(1) });

export const opsCapitalOwnFundsSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('read'),
    asOf: z.string(),
    assets: z.array(z.object({ assetId: assetIdSchema, amount: z.string().regex(decimal), accounts: z.number().int().positive() })),
    accounts: z.array(ledgerOwnFundsAccountSchema),
  }),
  unknownPart,
]);
export type OpsCapitalOwnFunds = z.infer<typeof opsCapitalOwnFundsSchema>;

export const opsCapitalVenueSchema = z.object({
  venueId: z.string().min(1),
  displayName: z.string().min(1),
  test: z.boolean(),
  builderAccount: z.string().min(1),
  balance: z.discriminatedUnion('status', [
    z.object({
      status: z.literal('read'),
      assetId: assetIdSchema.regex(OPS_CAPITAL_ASSET),
      amount: z.string().regex(decimal),
      asOf: z.string().datetime({ offset: true }),
    }),
    unknownPart,
  ]),
  minimum: z.discriminatedUnion('status', [
    z.object({ status: z.literal('published'), assetId: assetIdSchema.regex(OPS_CAPITAL_ASSET), amount: z.string().regex(decimal) }),
    z.object({ status: z.literal('not_published') }),
    unknownPart,
  ]),
});
export type OpsCapitalVenue = z.infer<typeof opsCapitalVenueSchema>;

export const opsCapitalVenuesSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('read'), venues: z.array(opsCapitalVenueSchema) }),
  z.object({ status: z.literal('not_connected'), code: z.literal(OPS_CAPITAL_VENUE_NOT_CONNECTED), message: z.string().min(1) }),
]);
export type OpsCapitalVenues = z.infer<typeof opsCapitalVenuesSchema>;

export const OPS_CAPITAL_PARTNERS = ['bank', 'card'] as const;

export const opsCapitalReserveSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('none') }),
  z.object({ status: z.literal('not_known') }),
  z.object({
    status: z.literal('reported'),
    assetId: assetIdSchema.regex(OPS_CAPITAL_ASSET),
    amount: z.string().regex(decimal),
    asOf: z.string().datetime({ offset: true }),
  }),
]);
export type OpsCapitalReserve = z.infer<typeof opsCapitalReserveSchema>;

export const bankPartnerReservesSchema = z.object({
  asOf: z.string().datetime({ offset: true }),
  partners: z.array(
    z.object({
      partner: z.enum(OPS_CAPITAL_PARTNERS),
      label: z.string().min(1),
      test: z.boolean(),
      reserve: opsCapitalReserveSchema,
    }),
  ),
});
export type BankPartnerReserves = z.infer<typeof bankPartnerReservesSchema>;

export const opsCapitalReservesSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('read'), asOf: z.string(), partners: bankPartnerReservesSchema.shape.partners }),
  unknownPart,
]);
export type OpsCapitalReserves = z.infer<typeof opsCapitalReservesSchema>;

export const opsCapitalPlaceOutsideSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('read'),
    source: z.string().min(1),
    amount: z.string().regex(decimal),
    asOf: z.string().datetime({ offset: true }),
  }),
  z.object({ status: z.literal('none'), source: z.string().min(1) }),
  unknownPart,
  z.object({ status: z.literal('not_connected'), message: z.string().min(1) }),
]);
export type OpsCapitalPlaceOutside = z.infer<typeof opsCapitalPlaceOutsideSchema>;

export const opsCapitalPlaceSchema = ledgerOwnFundsPlaceSchema.extend({ outside: opsCapitalPlaceOutsideSchema });
export type OpsCapitalPlace = z.infer<typeof opsCapitalPlaceSchema>;

export const opsCapitalPlacesSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('read'), asOf: z.string(), places: z.array(opsCapitalPlaceSchema) }),
  unknownPart,
]);
export type OpsCapitalPlaces = z.infer<typeof opsCapitalPlacesSchema>;

export const opsCapitalThresholdSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('unset'), code: z.literal(OPS_CAPITAL_THRESHOLD_UNSET) }),
  z.object({
    status: z.literal('set'),
    minimum: z.string().regex(decimal),
    contact: z.string().min(1),
    version: z.number().int().positive(),
    reason: z.string(),
    setAt: z.string(),
    setBy: z.string(),
    approvedBy: z.string(),
  }),
]);
export type OpsCapitalThreshold = z.infer<typeof opsCapitalThresholdSchema>;

export const OPS_CAPITAL_BUFFER_STATES = ['not_monitored', 'ok', 'below_minimum', 'unknown'] as const;
export type OpsCapitalBufferState = (typeof OPS_CAPITAL_BUFFER_STATES)[number];

export const opsCapitalBufferSchema = z.object({
  assetId: assetIdSchema,
  buffer: z.string().regex(decimal).nullable(),
  threshold: opsCapitalThresholdSchema,
  state: z.enum(OPS_CAPITAL_BUFFER_STATES),
});
export type OpsCapitalBuffer = z.infer<typeof opsCapitalBufferSchema>;

export const opsCapitalAlertSchema = z.object({
  key: z.string(),
  assetId: assetIdSchema,
  period: z.string(),
  buffer: z.string().regex(decimal),
  minimum: z.string().regex(decimal),
  escalatedTo: z.string(),
  openedAt: z.string(),
});
export type OpsCapitalAlert = z.infer<typeof opsCapitalAlertSchema>;

export const opsCapitalSnapshotSchema = z.object({
  asOf: z.string(),
  period: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  ownFunds: opsCapitalOwnFundsSchema,
  places: opsCapitalPlacesSchema,
  venues: opsCapitalVenuesSchema,
  reserves: opsCapitalReservesSchema,
  buffers: z.array(opsCapitalBufferSchema),
  alerts: z.array(opsCapitalAlertSchema),
});
export type OpsCapitalSnapshot = z.infer<typeof opsCapitalSnapshotSchema>;

export const opsCapitalThresholdSetInputSchema = z.object({
  assetId: assetIdSchema,
  minimum: z.string(),
  contact: z.string(),
  reason: z.string(),
  approvalId: z.string(),
  operationId: z.string(),
  idempotencyKey: z.string(),
});
export type OpsCapitalThresholdSetInput = z.infer<typeof opsCapitalThresholdSetInputSchema>;

export const opsCapitalThresholdSetOutputSchema = z.object({
  assetId: assetIdSchema,
  minimum: z.string(),
  contact: z.string(),
  version: z.number().int().positive(),
  outcome: z.enum(['set', 'cleared', 'replayed']),
});
export type OpsCapitalThresholdSetOutput = z.infer<typeof opsCapitalThresholdSetOutputSchema>;

export function opsCapitalThresholdTargetId(assetId: string): string {
  return `capital-threshold:${assetId}`;
}

export function opsCapitalThresholdFields(assetId: string, minimum: string, contact: string, reason: string): Record<string, string> {
  return { targetId: opsCapitalThresholdTargetId(assetId), assetId, minimum, contact, reason };
}

export const OPS_CAPITAL_REASON_MIN = 12;
export const OPS_CAPITAL_REASON_MAX = 500;

export function opsCapitalBreachKey(assetId: string, day: string): string {
  return `capital-breach:${assetId}:${day}`;
}

export const OPS_CAPITAL_SCENARIO_KINDS = ['counterparty_default'] as const;

export const opsCapitalScenarioInputSchema = z.object({
  kind: z.enum(OPS_CAPITAL_SCENARIO_KINDS),
  counterparty: z.string().optional(),
  assetId: assetIdSchema.optional(),
  exposure: z.string().optional(),
  lossShare: z.string().optional(),
});
export type OpsCapitalScenarioInput = z.infer<typeof opsCapitalScenarioInputSchema>;

export const opsCapitalScenarioSchema = z.object({
  asOf: z.string(),
  kind: z.enum(OPS_CAPITAL_SCENARIO_KINDS),
  counterparty: z.string(),
  assetId: assetIdSchema,
  exposure: z.string().regex(decimal),
  lossShare: z.string().regex(decimal),
  loss: z.string().regex(decimal),
  ownFundsBefore: z.string().regex(decimal),
  ownFundsAfter: z.string().regex(signedDecimal),
  threshold: opsCapitalThresholdSchema,
  stateAfter: z.enum(['not_monitored', 'ok', 'below_minimum']),
});
export type OpsCapitalScenario = z.infer<typeof opsCapitalScenarioSchema>;
