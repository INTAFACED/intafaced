import { SPEND_STATES } from '@intafaced/money-contract/ways';
import { defineProcedure } from '@intafaced/contracts/procedure';
import { z } from 'zod';
import { addressSchema, amountSchema, handleSchema, idSchema, instantSchema, signatureSchema, titleSchema } from './schemas.js';

/**
 * CARDS BESIDE THE EVERYDAY ONE: for one purchase, or shared with somebody else. They are kept by `packages/personal-pay-vault/contracts/MoreCards.sol`. What a card may do and whether it is over is the contract's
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
const cardSchema = z.object({
  id: numberSchema,
  name: z.string(),
  state: z.enum(HELD_CARD_STATES),
  /** The most its one purchase may cost. Of a shared one: the most that it pays in any 24 hours without asking its owner. */
  limit: amountSchema,
  /** Of a shared one: so much of that is left now, by the clock of the network. Null: it is for one purchase. */
  left: amountSchema.nullable(),
  /** From when on more of it is left, if nothing else is paid. Left out: nothing counts now, or the service doesn't say it yet. */
  frees: instantSchema.optional(),
  /** Of a shared one: the most its next payment may cost without its holder confirming it once more. Left out: the service doesn't say it yet. */
  quick: amountSchema.optional(),
  purchases: z.array(
    z.object({
      id: idSchema,
      payee: z.string(),
      title: z.string(),
      amount: amountSchema,
      state: z.enum(SPEND_STATES),
      at: instantSchema,
      /** Its owner said yes to this very one, so it took nothing off what the card pays by itself. */
      approved: z.boolean(),
    }),
  ),
  createdAt: instantSchema,
});
export const heldCardSchema = cardSchema.extend({
  /** With its owner's wallet it makes the number of the card. */
  slot: numberSchema,
  /** Who else pays with it, by the name that its owner chose them by. */
  sharedWith: z.string().nullable(),
});
/** Somebody shared it with them. Nothing of its owner's stands here but their name. */
export const lentCardSchema = cardSchema.extend({ of: z.string() });
export type LentCardView = z.infer<typeof lentCardSchema>;
/** Somebody wants to pay more with a shared card than it pays by itself. Without a yes until `deadline` nothing is paid. */
export const cardAskSchema = z.object({
  /** The payment. */
  id: idSchema,
  card: numberSchema,
  name: z.string(),
  who: z.string(),
  payee: z.string(),
  title: z.string(),
  amount: amountSchema,
  /** What its owner signs beside the card and the amount. `deadline` is the network's time in seconds. */
  payment: numberSchema,
  to: addressSchema,
  deadline: wholeSchema,
  until: instantSchema,
  askedAt: instantSchema,
});
export type CardAsk = z.infer<typeof cardAskSchema>;
export type HeldCardView = z.infer<typeof heldCardSchema>;
/** How the dollars call themselves where something is signed in them, and the number that the wallet's next word there has. */
const leaveSchema = z.object({ name: z.string(), version: z.string(), number: z.string().regex(/^\d{1,78}$/) });
export const heldCardsSchema = z.object({
  owner: addressSchema,
  chainId: z.number().int().positive(),
  token: addressSchema,
  guard: addressSchema,
  /** The network's clock, in seconds. */
  time: wholeSchema,
  cards: z.array(heldCardSchema),
  /** Of others, shared with them. */
  lent: z.array(lentCardSchema),
  /** What waits for their yes, the newest first. */
  asks: z.array(cardAskSchema),
  /** What they have to sign in the dollars themselves before they share a card. Null: it stands already. */
  leave: leaveSchema.nullable(),
  /**
   * The dollars still let these cards take them, though no shared card is left that could. What was signed to take that back can't go: the wallet has used its
   * number for something else, or the word before it never went. So they sign it once more: `SHARED_CARDS_LEAVE_END`. Left out: nothing is left to do.
   */
  stays: leaveSchema.optional(),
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
const shared = {
  ...made,
  with: 'rio',
  wallet: `0x${'a1'.repeat(20)}`,
  end: SIGNED,
  leave: { signature: SIGNED, off: SIGNED, deadline: '1800000000' },
} as const;
/**
 * A card that somebody else pays with, out of its owner's wallet. `wallet` is the other one's, as it was signed. `end` is the owner's own word that ends this
 * card: it is kept, so that one press is enough later, also in a frozen account. `leave.off` takes back what `leave` allows, once no shared card is left.
 */
export const HELD_CARD_SHARE = defineProcedure({
  ...base,
  name: 'personal_pay.cards.share',
  method: 'POST',
  path: '/v1/cards/shared',
  refusals: {
    ...CHANGE,
    'personal_pay.frozen': 'CONFLICT',
    'personal_pay.freeze_unknown': 'SERVICE_UNAVAILABLE',
    'personal_pay.id_used': 'CONFLICT',
    'personal_pay.over': 'CONFLICT',
    'personal_pay.too_many_open': 'TOO_MANY_REQUESTS',
    'personal_pay.nobody': 'NOT_FOUND',
    'personal_pay.yourself': 'BAD_REQUEST',
    'personal_pay.they_have_no_wallet': 'CONFLICT',
    'personal_pay.lookups_used_up': 'TOO_MANY_REQUESTS',
    /** The name means somebody else by now, or they have another wallet. */
    'personal_pay.name_changed': 'CONFLICT',
    /** `leave` has to be signed first, or anew. */
    'personal_pay.leave_needed': 'CONFLICT',
  },
  input: z
    .object({
      slot: numberSchema,
      name: cardNameSchema,
      limit: amountSchema,
      deadline: wholeSchema,
      signature: signatureSchema,
      with: handleSchema,
      wallet: addressSchema,
      /** What they were shown about a name that means something else now. */
      sawChange: z.string().max(200).optional(),
      end: signatureSchema,
      leave: z.object({ signature: signatureSchema, off: signatureSchema, deadline: wholeSchema }).strict().optional(),
    })
    .strict(),
  output: heldCardsSchema,
  samples: [
    { verdict: 'accept', input: shared },
    { verdict: 'refuse', input: made },
    { verdict: 'refuse', input: { ...shared, limit: 120 } },
  ],
});
/** Their answer to one payment above the limit. The first answer counts, and after its time there is none. */
export const CARD_ASK_ANSWER = defineProcedure({
  ...base,
  name: 'personal_pay.cards.answer',
  method: 'POST',
  path: '/v1/cards/asks/:id',
  params: z.object({ id: z.string() }),
  refusals: {
    ...CHANGE,
    'personal_pay.not_found': 'NOT_FOUND',
    'personal_pay.frozen': 'CONFLICT',
    'personal_pay.freeze_unknown': 'SERVICE_UNAVAILABLE',
    'personal_pay.stopped': 'SERVICE_UNAVAILABLE',
    'personal_pay.not_enough': 'CONFLICT',
    'personal_pay.wallet_off': 'CONFLICT',
    'personal_pay.over_day': 'CONFLICT',
    /** Its time is over, or it has an answer. */
    'personal_pay.over': 'CONFLICT',
    'personal_pay.card_over': 'CONFLICT',
  },
  input: z.union([z.object({ yes: z.literal(true), signature: signatureSchema }).strict(), z.object({ yes: z.literal(false) }).strict()]),
  output: heldCardsSchema,
  samples: [
    { verdict: 'accept', input: { yes: false } },
    { verdict: 'accept', input: { yes: true, signature: SIGNED } },
    { verdict: 'refuse', input: { yes: true } },
  ],
});
/** Every card that they shared, at once and without signing anything. Also in a frozen account, and for one that the network hasn't heard of yet. */
export const SHARED_CARDS_END = defineProcedure({
  ...base,
  name: 'personal_pay.cards.end_shared',
  method: 'POST',
  path: '/v1/cards/end-shared',
  refusals: { 'personal_pay.sign_in': 'UNAUTHORIZED', 'personal_pay.input_invalid': 'BAD_REQUEST' },
  /** How many were still open. */
  output: z.object({ ended: z.number().int().nonnegative() }),
});
/** Takes back what `leave` allowed, where the word kept for it can't go any more. Also for an account that is frozen. Nothing happens while a shared card is open. */
export const SHARED_CARDS_LEAVE_END = defineProcedure({
  ...base,
  name: 'personal_pay.cards.end_leave',
  method: 'POST',
  path: '/v1/cards/end-leave',
  refusals: CHANGE,
  /** Signed with the number in `stays`, for an amount of nothing. */
  input: z.object({ signature: signatureSchema }).strict(),
  output: heldCardsSchema,
  samples: [
    { verdict: 'accept', input: { signature: SIGNED } },
    { verdict: 'refuse', input: {} },
  ],
});
/** Over for good. Also for an account that is frozen. A shared one needs no signature: its owner's word is kept since it was made. */
export const HELD_CARD_END = defineProcedure({
  ...base,
  name: 'personal_pay.cards.end',
  method: 'POST',
  path: '/v1/cards/:id/end',
  params: z.object({ id: z.string() }),
  refusals: { ...CHANGE, 'personal_pay.not_found': 'NOT_FOUND' },
  input: z.object({ signature: signatureSchema.optional() }).strict(),
  output: heldCardsSchema,
  samples: [
    { verdict: 'accept', input: { signature: SIGNED } },
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: { signature: '0x' } },
  ],
});
