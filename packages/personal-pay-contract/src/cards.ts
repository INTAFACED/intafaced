import { SPEND_STATES } from '@intafaced/money-contract/ways';
import { defineProcedure } from '@intafaced/contracts/procedure';
import { z } from 'zod';
import { addressSchema, amountSchema, idSchema, instantSchema, signatureSchema, titleSchema } from './schemas.js';

/**
 * CARDS BESIDE THE EVERYDAY ONE, kept by `packages/personal-pay-vault/contracts/MoreCards.sol`. What a card may do and whether it is over is the contract's
 * to say. This service keeps its name, and brings what its owner has signed to the network.
 */
const numberSchema = z.string().regex(/^0x[0-9a-f]{64}$/, 'not a number in small letters');
const wholeSchema = z.string().regex(/^(0|[1-9]\d{0,18})$/);

/** What its owner calls it. It stands on a card, so it is short. */
export const cardNameSchema = titleSchema.max(40).regex(/^\S(?:.*\S)?$/, 'no space at its ends');

/**
 * - `making`: signed, and not on the network yet.
 * - `ready`: it pays.
 * - `used`: its one purchase is made, so it never pays again.
 * - `ending`: its owner has ended it, and it pays nothing here any more. The network hasn't said so yet.
 * - `ended`: for good.
 * - `missed`: it never came to the network, and can't any more.
 */
export const HELD_CARD_STATES = ['making', 'ready', 'used', 'ending', 'ended', 'missed'] as const;
export const heldCardSchema = z.object({
  id: numberSchema,
  /** With its owner's wallet it makes the number of the card. */
  slot: numberSchema,
  name: z.string(),
  state: z.enum(HELD_CARD_STATES),
  /** The most its one purchase may cost. */
  limit: amountSchema,
  purchases: z.array(
    z.object({ id: idSchema, payee: z.string(), title: z.string(), amount: amountSchema, state: z.enum(SPEND_STATES), at: instantSchema }),
  ),
  createdAt: instantSchema,
});
export type HeldCardView = z.infer<typeof heldCardSchema>;
export const heldCardsSchema = z.object({
  owner: addressSchema,
  chainId: z.number().int().positive(),
  token: addressSchema,
  guard: addressSchema,
  /** The network's clock, in seconds. */
  time: wholeSchema,
  cards: z.array(heldCardSchema),
});
export type HeldCards = z.infer<typeof heldCardsSchema>;

const base = { service: 'svc-personal-pay', transport: 'http', access: { caller: 'signedIn' } } as const;
const WHO = {
  'personal_pay.sign_in': 'UNAUTHORIZED',
  'personal_pay.names_unavailable': 'SERVICE_UNAVAILABLE',
  'personal_pay.no_wallet': 'PRECONDITION_FAILED',
  'personal_pay.network_unseen': 'SERVICE_UNAVAILABLE',
} as const;
const CHANGE = {
  ...WHO,
  'personal_pay.input_invalid': 'BAD_REQUEST',
  'personal_pay.signature_wrong': 'BAD_REQUEST',
} as const;

const NUMBER = `0x${'1a'.repeat(32)}`;
const SIGNED = `0x${'11'.repeat(65)}`;
const made = { slot: NUMBER, name: 'Concert tickets', limit: '120', deadline: '1800000000', signature: SIGNED } as const;

export const HELD_CARDS_LIST = defineProcedure({
  ...base,
  name: 'personal_pay.cards.list',
  method: 'GET',
  path: '/v1/cards',
  refusals: WHO,
  /** The newest first. */
  output: heldCardsSchema,
});
/** A card for one purchase. `slot` is made by the app, so the same press again finds the card that is there. */
export const HELD_CARD_MAKE = defineProcedure({
  ...base,
  name: 'personal_pay.cards.make',
  method: 'POST',
  path: '/v1/cards',
  refusals: {
    ...CHANGE,
    'personal_pay.frozen': 'CONFLICT',
    'personal_pay.freeze_unknown': 'SERVICE_UNAVAILABLE',
    /** The same slot with other terms. */
    'personal_pay.id_used': 'CONFLICT',
    /** Its time to get to the network is over, or too long. */
    'personal_pay.over': 'CONFLICT',
    'personal_pay.too_many_open': 'TOO_MANY_REQUESTS',
  },
  input: z
    .object({ slot: numberSchema, name: cardNameSchema, limit: amountSchema, deadline: wholeSchema, signature: signatureSchema })
    .strict(),
  output: heldCardsSchema,
  samples: [
    { verdict: 'accept', input: made },
    { verdict: 'refuse', input: { ...made, limit: 120 } },
    { verdict: 'refuse', input: { ...made, name: '' } },
    { verdict: 'refuse', input: { ...made, name: 'x'.repeat(41) } },
    { verdict: 'refuse', input: { ...made, name: ' Concert' } },
  ],
});
/** Over for good. Also for an account that is frozen. */
export const HELD_CARD_END = defineProcedure({
  ...base,
  name: 'personal_pay.cards.end',
  method: 'POST',
  path: '/v1/cards/:id/end',
  params: z.object({ id: z.string() }),
  refusals: { ...CHANGE, 'personal_pay.not_found': 'NOT_FOUND' },
  input: z.object({ signature: signatureSchema }).strict(),
  output: heldCardsSchema,
  samples: [
    { verdict: 'accept', input: { signature: SIGNED } },
    { verdict: 'refuse', input: {} },
  ],
});
