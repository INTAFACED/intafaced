import { z } from 'zod';
import { defineProcedure } from '@intafaced/contracts/procedure';
import { refusalsOf } from './refusals.js';
import { addressString, instantString, recipientSchema, unsignedDecimalString, uuidString } from './schemas.js';

const tenthsOfABasisPoint = z.number().int().min(1).max(100);

/** What an order of this account carries: the terms its owner said yes to last, never newer ones that still wait for a yes. */
export const deskTermsSchema = z.object({
  deskId: uuidString,
  version: z.number().int().positive(),
  builder: addressString,
  /** The most this member agreed to pay, in tenths of a basis point. An order never carries more. */
  agreedMaxTenthsBp: tenthsOfABasisPoint,
  recipients: z.array(recipientSchema).min(1).max(5),
});
export type DeskTerms = z.output<typeof deskTermsSchema>;

/** INTAFACED's own desk asks this for every order, so it reads two rows and never asks the exchange. */
export const PARTNER_DESK_TERMS_OF_ACCOUNT = defineProcedure({
  name: 'partnerDesk.service.termsOfAccount',
  service: 'svc-partner-desk',
  transport: 'http',
  method: 'POST',
  path: '/internal/desk-terms',
  access: { caller: 'service', callers: ['svc-trade'] },
  refusals: refusalsOf('request.invalid', 'service.required', 'service.not_allowed'),
  /** `at`: who was a member at that moment. Without it, who is one now. */
  input: z.object({ account: addressString, at: instantString.optional() }),
  output: z.object({ account: addressString, terms: deskTermsSchema.nullable() }),
  samples: [
    { verdict: 'accept', input: { account: '0x1111111111111111111111111111111111111111' } },
    { verdict: 'refuse', input: { account: '0x1' } },
  ],
});

export const orderPlacedElsewhereSchema = z.object({
  cloid: z.string().regex(/^0x[0-9a-f]{32}$/),
  /** The exchange's own number. Null: it said nothing yet, or named none. */
  venueOrderId: z
    .string()
    .regex(/^\d{1,20}$/)
    .nullable(),
  coin: z.string().min(1).max(64),
  side: z.enum(['buy', 'sell']),
  size: unsignedDecimalString,
  limitPrice: unsignedDecimalString,
  tif: z.enum(['Gtc', 'Ioc', 'Alo']),
  reduceOnly: z.boolean(),
  /** `unknown`: it was sent, and no clear answer came. Then this service asks the exchange itself. */
  outcome: z.enum(['accepted', 'unknown']),
});

/**
 * Orders that carried a desk's split and went out from somewhere else. This service never sends them: it only follows them at the exchange, so
 * that the money they pay has its trade in the statement. The same order can be told any number of times.
 */
export const PARTNER_DESK_PLACED_ELSEWHERE = defineProcedure({
  name: 'partnerDesk.service.placedElsewhere',
  service: 'svc-partner-desk',
  transport: 'http',
  method: 'POST',
  path: '/internal/orders-placed-elsewhere',
  access: { caller: 'service', callers: ['svc-trade'] },
  refusals: refusalsOf('request.invalid', 'service.required', 'service.not_allowed', 'order.terms_unknown'),
  input: z.object({
    /** This service reads that network and no other, so an order from anywhere else is not one of its orders. */
    network: z.literal('hyperliquid-testnet'),
    /** Who said yes to the terms, and the account that trades: the same one, or a sub-account of theirs. */
    member: addressString,
    account: addressString,
    deskId: uuidString,
    termsVersion: z.number().int().positive(),
    /** The fee that was signed. It can be lower than the desk's. */
    feeTenthsBp: tenthsOfABasisPoint,
    nonce: z.string().regex(/^\d{1,16}$/),
    /** Before the order can have reached the exchange, and when the exchange stops taking it. */
    preparedAt: instantString,
    expiresAt: instantString,
    orders: z.array(orderPlacedElsewhereSchema).min(1).max(20),
  }),
  output: z.object({ recorded: z.number().int(), known: z.number().int() }),
  samples: [
    {
      verdict: 'accept',
      input: {
        network: 'hyperliquid-testnet',
        member: '0x1111111111111111111111111111111111111111',
        account: '0x1111111111111111111111111111111111111111',
        deskId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        termsVersion: 1,
        feeTenthsBp: 25,
        nonce: '1766750000000',
        preparedAt: '2026-12-26T12:00:00.000Z',
        expiresAt: '2026-12-26T12:01:00.000Z',
        orders: [
          {
            cloid: '0x11111111111111111111111111111111',
            venueOrderId: '7',
            coin: 'BTC',
            side: 'buy',
            size: '0.01',
            limitPrice: '45000',
            tif: 'Ioc',
            reduceOnly: false,
            outcome: 'accepted',
          },
        ],
      },
    },
    { verdict: 'refuse', input: { network: 'hyperliquid' } },
  ],
});
export type OrdersPlacedElsewhere = z.output<typeof PARTNER_DESK_PLACED_ELSEWHERE.input>;
