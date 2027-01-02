import { SPEND_STATES, WAY_IDS } from '@intafaced/money-contract/ways';
import { defineProcedure } from '@intafaced/contracts/procedure';
import { z } from 'zod';
import {
  addressSchema,
  amountSchema,
  idSchema,
  instantSchema,
  noteSchema,
  signatureSchema,
  titleSchema,
  toSignSchema,
  typedDataSchema,
} from './schemas.js';

/**
 * A PAYMENT OUT OF SOMEBODY'S OWN WALLET TO A PARTNER WHO MAKES IT: a shop in rupiah, a bill, a card. A service of ours offers it, the person signs once, and
 * the dollars wait in our contract (`packages/personal-pay-vault/contracts/PayOnce.sol`) until the partner says, signed, that it is made. Not made, or nobody
 * says anything until its time is over: they come back to the same wallet by themselves. What a way to pay is stands in `packages/money-contract/src/ways.ts`.
 */
const numberSchema = z.string().regex(/^0x[0-9a-f]{64}$/, 'not a payment number in small letters');
const proofSchema = z.string().regex(/^0x([0-9a-fA-F]{2}){0,4096}$/, 'not bytes');
const userSchema = idSchema;
const waySchema = z.enum(WAY_IDS);
const serviceOnly = { caller: 'service', callers: ['svc-bank', 'svc-get-paid', 'svc-pay', 'svc-savings'] } as const;

export const spendRefundSchema = z.object({
  id: idSchema,
  amount: amountSchema,
  /** `sending`: the partner has signed it. `arrived`: in the wallet again. `missed`: its time ran out, so another one can be made. */
  state: z.enum(['to_sign', 'sending', 'arrived', 'missed']),
  final: z.boolean(),
});
export const spendSchema = z.object({
  id: idSchema,
  way: waySchema,
  state: z.enum(SPEND_STATES),
  /** Nothing can change it any more. */
  final: z.boolean(),
  amount: amountSchema,
  /** So much of `amount` comes out of their savings in the same step. What comes back goes to the wallet. Left out: the wallet pays all of it. */
  fromSavings: amountSchema.optional(),
  payee: titleSchema,
  title: noteSchema,
  /** All that the person said yes to, as the service wrote it. Its hash is inside what they signed. */
  agreed: z.string(),
  /** Why nothing of it left, where it was refused after they had signed. */
  no: z.object({ code: z.string(), words: z.string() }).nullable(),
  /** Until then it can be signed, and from then on the dollars come back. Null: nobody has looked at it yet. */
  signBefore: instantSchema.nullable(),
  until: instantSchema.nullable(),
  /** So much of it came back after it was paid. */
  refunded: amountSchema,
  refunds: z.array(spendRefundSchema),
  transaction: z.object({ hash: z.string(), url: z.string().nullable() }).nullable(),
  /** The transactions in which its dollars left the wallet and came back, so that a list of what moved there can say what it was. Left out: the service doesn't say it yet. */
  moved: z.array(z.object({ hash: z.string(), way: z.enum(['out', 'back']) })).optional(),
  /** Paid with a card that somebody shared with them, by that one's name: none of it left their own wallet. Left out: it did. */
  sharedBy: z.string().optional(),
  /**
   * Its dollars go straight to an address of the partner's, for this payment alone, and no contract of ours keeps them. At `held` they are there: `there` and
   * nobody has said more, `returning` and it isn't paid, or `kept` and it isn't paid either, but what whoever is paid should have had lies there in the payer's
   * name. `backBy`: until when the partner says that they are back. They are back only at `returned`. Left out: they wait in our contract.
   */
  straight: z.object({ dollars: z.enum(['there', 'returning', 'kept']), backBy: instantSchema.nullable() }).optional(),
  /** That person was asked for this one, because the card doesn't pay it by itself. */
  asked: z.literal(true).optional(),
  createdAt: instantSchema,
});
export type Spend = z.infer<typeof spendSchema>;
/** What the number that is signed stands for, beside the amount, the payer and `agreed`, so that whoever signs can work it out. */
export const spendTermsSchema = z.object({
  chainId: z.number().int(),
  token: addressSchema,
  partner: addressSchema,
  guard: addressSchema,
  ours: amountSchema,
  /** In unix seconds, as it is signed. `0`: nothing waits. */
  until: z.string().regex(/^\d{1,12}$/),
  /** `partner` is an address for this payment alone, and this is the partner's signature under it (`packages/personal-pay-vault/src/straight.ts`). */
  straight: signatureSchema.optional(),
});
export type SpendTermsSaid = z.infer<typeof spendTermsSchema>;
/** The same for the service that offered it, with what its partner needs. */
export const offeredSchema = z.object({
  spend: spendSchema,
  /** Its number in the contract, which the partner signs for. Null: the person hasn't looked at it yet. */
  payment: numberSchema.nullable(),
  contract: addressSchema,
  chainId: z.number().int(),
  payer: addressSchema.nullable(),
  partner: addressSchema,
  ours: amountSchema,
  /** After this don't ask the partner to pay any more: their word could reach the network too late, and the dollars would be back with the payer. */
  askBefore: instantSchema.nullable(),
  /** When the partner said it is made or won't be. */
  said: z.enum(['made', 'not_made']).nullable(),
});
export type Offered = z.infer<typeof offeredSchema>;

/** The card was for one purchase and has made it, or its owner ended it. One that isn't theirs is `not_found`. */
const CARD = { 'personal_pay.card_over': 'CONFLICT', 'personal_pay.not_found': 'NOT_FOUND' } as const;
/** Of a card that somebody shared with them. */
const LENT = {
  /** More than it pays now without its owner's yes. */
  'personal_pay.card_asks': 'CONFLICT',
  /** So much was paid without it that its holder has to confirm this one once more. */
  'personal_pay.card_confirm': 'CONFLICT',
  /** Something at its owner's stands against it. What, is theirs alone. */
  'personal_pay.card_cant': 'CONFLICT',
} as const;
const base = { service: 'svc-personal-pay', transport: 'http' } as const;
const byId = z.object({ id: z.string() });
/** As in a payment: a wallet that they brought pays only while it is connected here, and never one that is a contract. */
const BROUGHT = {
  'personal_pay.not_your_wallet': 'NOT_FOUND',
  'personal_pay.wallet_is_contract': 'CONFLICT',
  /** It is theirs, and another account here has paid from it: a wallet pays for one account. */
  'personal_pay.other_account': 'CONFLICT',
} as const;
const INVALID = { 'personal_pay.input_invalid': 'BAD_REQUEST' } as const;
const SERVICE = { ...INVALID, 'personal_pay.service_only': 'UNAUTHORIZED' } as const;
const NOT_FOUND = { 'personal_pay.not_found': 'NOT_FOUND' } as const;
const WHO = { 'personal_pay.sign_in': 'UNAUTHORIZED', 'personal_pay.names_unavailable': 'SERVICE_UNAVAILABLE' } as const;
const SIGNATURE = { 'personal_pay.signature_wrong': 'BAD_REQUEST' } as const;
const NETWORK = { 'personal_pay.network_unseen': 'SERVICE_UNAVAILABLE' } as const;

const ID = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11';
const OTHER = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a12';
const PARTNER = `0x${'a1'.repeat(20)}`;
const SIGNED = `0x${'11'.repeat(65)}`;
const offer = {
  id: ID,
  userId: ID,
  way: 'shop',
  payee: 'Warung Ibu Sari',
  title: 'Rp 45.000',
  partner: PARTNER,
  amount: '2.47',
  ours: '0.04',
  agreed: '{"rupiah":"45000"}',
} as const;

/** Offers a payment to one person. Nothing leaves before they sign. The same call again gives the same answer, and other terms under the same id are refused. */
export const SPEND_OFFER = defineProcedure({
  ...base,
  name: 'personal_pay.spends.offer',
  method: 'POST',
  path: '/s2s/v1/spends',
  access: serviceOnly,
  refusals: {
    ...SERVICE,
    'personal_pay.id_used': 'CONFLICT',
    /** Nothing, more than this way allows, or not more than our part of it. */
    'personal_pay.amount_wrong': 'BAD_REQUEST',
    /** Only where it names the payer. Nothing is fixed then, and the same call again does it. */
    'personal_pay.yourself': 'BAD_REQUEST',
    'personal_pay.spends_unset': 'SERVICE_UNAVAILABLE',
    /** Its `signBefore` is over, so it can never go. */
    'personal_pay.over': 'CONFLICT',
    /** The address isn't signed by a partner that we know, for this payment, wallet, amount and end. */
    'personal_pay.address_unknown': 'BAD_REQUEST',
    ...CARD,
    ...NETWORK,
  },
  input: z
    .object({
      /** From the business itself, so that a lost answer is asked about and never repeated. */
      id: idSchema,
      userId: userSchema,
      way: waySchema,
      payee: titleSchema,
      title: noteSchema,
      /** The wallet of whoever makes it. They get `amount` less `ours`. */
      partner: addressSchema,
      /** The wallet that has to sign, where the service knows it. Its number and `signBefore` then stand at once and stay, so that it ends even if nobody looks. */
      payer: addressSchema.optional(),
      /** After this nothing of it can go any more, whatever `signWithin` says. By the network's clock. */
      signBefore: instantSchema.optional(),
      /** A contract that has to agree in the same step, as a card's. */
      guard: addressSchema.optional(),
      /** One of their cards beside the everyday one. `guard` is then the contract of those. */
      card: numberSchema.optional(),
      amount: amountSchema,
      ours: amountSchema,
      agreed: z.string().min(1).max(8_000),
      /** How long they can sign it after they first looked at it, and how long the dollars then may wait, in seconds. Left out: as the way says. `0`: nothing waits. */
      signWithin: z.number().int().min(10).max(3_600).optional(),
      openFor: z.number().int().min(0).max(2_678_400).optional(),
      /** The dollars go straight to `partner`, an address that was given for this payment alone. It needs the `payer`, and nothing of it can be ours. */
      straight: z.object({ until: z.number().int().positive(), signature: signatureSchema }).strict().optional(),
    })
    .strict()
    .refine(
      (it) => !it.straight || (it.payer !== undefined && it.openFor === undefined && it.guard === undefined && it.card === undefined),
      {
        message: 'an address for one payment goes with its payer, and with no contract of ours',
      },
    ),
  checks: { straight_goes_alone: { at: 'input', says: 'an address for one payment goes with its payer, and with no contract of ours' } },
  output: offeredSchema,
  samples: [
    { verdict: 'accept', input: offer },
    { verdict: 'accept', input: { ...offer, way: 'card', payer: PARTNER, guard: PARTNER, openFor: 0 } },
    { verdict: 'accept', input: { ...offer, ours: '0', payer: PARTNER, straight: { until: 1_800_000_000, signature: SIGNED } } },
    { verdict: 'refuse', by: 'straight_goes_alone', input: { ...offer, ours: '0', straight: { until: 1_800_000_000, signature: SIGNED } } },
    { verdict: 'refuse', input: { ...offer, amount: 2.47 } },
    { verdict: 'refuse', input: { ...offer, way: 'somewhere' } },
    { verdict: 'refuse', input: { ...offer, agreed: '' } },
  ],
});
/** What became of it. This is the truth: ask the partner to pay only at `held`. */
export const SPEND_SEEN = defineProcedure({
  ...base,
  name: 'personal_pay.spends.seen',
  method: 'POST',
  path: '/s2s/v1/spends/seen',
  access: serviceOnly,
  refusals: { ...SERVICE, ...NOT_FOUND },
  /** `not`: it answers as soon as the state is another one, and after ten seconds in any case. */
  input: z.object({ id: idSchema, not: z.enum(SPEND_STATES).optional() }).strict(),
  output: offeredSchema,
  samples: [
    { verdict: 'accept', input: { id: ID } },
    { verdict: 'accept', input: { id: ID, not: 'sending' } },
    { verdict: 'refuse', input: {} },
  ],
});
/** From here on nobody can sign it any more, and it ends as `missed`. One that is signed already goes on, and the answer says so. */
export const SPEND_OFF = defineProcedure({
  ...base,
  name: 'personal_pay.spends.off',
  method: 'POST',
  path: '/s2s/v1/spends/off',
  access: serviceOnly,
  refusals: { ...SERVICE, ...NOT_FOUND },
  input: z.object({ id: idSchema }).strict(),
  output: offeredSchema,
  samples: [
    { verdict: 'accept', input: { id: ID } },
    { verdict: 'refuse', input: {} },
  ],
});
/** The partner's own signed word (`paidTypedData`, `notPaidTypedData`). The first one counts. After the dollars went back it changes nothing. */
export const SPEND_SAID = defineProcedure({
  ...base,
  name: 'personal_pay.spends.said',
  method: 'POST',
  path: '/s2s/v1/spends/said',
  access: serviceOnly,
  refusals: {
    ...SERVICE,
    ...NOT_FOUND,
    ...SIGNATURE,
    /** It isn't waiting for the partner: not yet, or not any more. */
    'personal_pay.not_waiting': 'CONFLICT',
  },
  input: z.object({ id: idSchema, said: z.enum(['made', 'not_made']), signature: signatureSchema }).strict(),
  output: offeredSchema,
  samples: [
    { verdict: 'accept', input: { id: ID, said: 'made', signature: SIGNED } },
    { verdict: 'refuse', input: { id: ID, said: 'perhaps', signature: SIGNED } },
  ],
});
/**
 * What a partner says of dollars that went straight to it. `paid` needs its proof, which is with whoever asks. `returned` names the transaction, and counts only
 * once the network shows there that exactly this much came back to the same wallet. After `paid` it can still come back. Said again, it is the same.
 */
export const SPEND_TOLD = defineProcedure({
  ...base,
  name: 'personal_pay.spends.told',
  method: 'POST',
  path: '/s2s/v1/spends/told',
  access: { caller: 'service', callers: ['svc-bank'] },
  refusals: {
    ...SERVICE,
    ...NOT_FOUND,
    /** Its dollars aren't there, or something else was said before that this can't follow. */
    'personal_pay.not_waiting': 'CONFLICT',
    /** That transaction brought the dollars of another payment back. */
    'personal_pay.id_used': 'CONFLICT',
  },
  input: z.union([
    z.object({ id: idSchema, told: z.enum(['paid', 'kept']) }).strict(),
    z.object({ id: idSchema, told: z.literal('returning'), backBy: instantSchema.optional() }).strict(),
    z.object({ id: idSchema, told: z.literal('returned'), transaction: numberSchema }).strict(),
  ]),
  output: offeredSchema,
  samples: [
    { verdict: 'accept', input: { id: ID, told: 'paid' } },
    { verdict: 'accept', input: { id: ID, told: 'returning', backBy: '2027-01-04T09:00:00.000Z' } },
    { verdict: 'accept', input: { id: ID, told: 'returned', transaction: `0x${'ab'.repeat(32)}` } },
    { verdict: 'refuse', input: { id: ID, told: 'returned' } },
  ],
});
/** Whether what came to this wallet is what a partner gives back of a payment out of it. A partner gives each payment an address of its own, so that alone says it. */
export const SPEND_RETURNS = defineProcedure({
  ...base,
  name: 'personal_pay.spends.returns',
  method: 'POST',
  path: '/s2s/v1/spends/returns',
  access: { caller: 'service', callers: ['svc-get-paid'] },
  refusals: SERVICE,
  input: z.object({ wallet: addressSchema, from: addressSchema, transaction: numberSchema }).strict(),
  output: z.object({ theirs: z.boolean() }).strict(),
  samples: [
    { verdict: 'accept', input: { wallet: PARTNER, from: PARTNER, transaction: `0x${'ab'.repeat(32)}` } },
    { verdict: 'refuse', input: { wallet: PARTNER, from: PARTNER } },
  ],
});
/**
 * Makes a refund of a payment that was made, whole or a part, and gives what the partner has to sign. One at a time.
 *
 * `reason`: what it is given back for, by a number that never changes, whatever `refund` it is tried under. For one reason something comes back once: another
 * `refund` is made only when all before it have missed. That is why one with a reason goes as soon as the one before it is seen in a block. Without a reason
 * it waits until nothing can change any more, because nobody knows then whether two of them mean the same dollars.
 *
 * `transaction`: of a payment that went straight to a partner, and only of one. The partner sent this much back itself, and that is where. There is nothing to
 * sign then, and it has arrived once the network shows exactly that, to the wallet that paid.
 */
export const SPEND_REFUND = defineProcedure({
  ...base,
  name: 'personal_pay.spends.refund',
  method: 'POST',
  path: '/s2s/v1/spends/refund',
  access: serviceOnly,
  refusals: {
    ...SERVICE,
    ...NOT_FOUND,
    ...NETWORK,
    'personal_pay.id_used': 'CONFLICT',
    /** Nothing, or more than is left of it. */
    'personal_pay.amount_wrong': 'BAD_REQUEST',
    /** It isn't paid, or another refund of it is on its way. */
    'personal_pay.not_refundable': 'CONFLICT',
  },
  input: z
    .object({ id: idSchema, refund: idSchema, amount: amountSchema, reason: idSchema.optional(), transaction: numberSchema.optional() })
    .strict(),
  output: z.object({ offered: offeredSchema, refund: spendRefundSchema, toSign: toSignSchema.nullable() }),
  samples: [
    { verdict: 'accept', input: { id: ID, refund: OTHER, amount: '1' } },
    { verdict: 'accept', input: { id: ID, refund: OTHER, amount: '1', reason: OTHER } },
    { verdict: 'accept', input: { id: ID, refund: OTHER, amount: '1', reason: OTHER, transaction: `0x${'ab'.repeat(32)}` } },
    { verdict: 'refuse', input: { id: ID, amount: '1' } },
  ],
});
/** The partner's signature for that refund. From here on it goes by itself. */
export const SPEND_REFUND_SIGNED = defineProcedure({
  ...base,
  name: 'personal_pay.spends.refund_signed',
  method: 'POST',
  path: '/s2s/v1/spends/refund-signed',
  access: serviceOnly,
  refusals: { ...SERVICE, ...NOT_FOUND, ...SIGNATURE, 'personal_pay.over': 'CONFLICT' },
  input: z.object({ refund: idSchema, signature: signatureSchema }).strict(),
  output: spendRefundSchema,
  samples: [
    { verdict: 'accept', input: { refund: ID, signature: SIGNED } },
    { verdict: 'refuse', input: { refund: ID } },
  ],
});

/** Behind the front door's `/api/people-pay`: one person's own. */
const mine = { ...base, access: { caller: 'signedIn' } } as const;
export const SPENDS_LIST = defineProcedure({
  ...mine,
  name: 'personal_pay.spends.list',
  method: 'GET',
  path: '/v1/spends',
  refusals: WHO,
  /**
   * Everything of theirs that they signed, the newest first. `lent`: what others paid with a card that this person shared, by the transaction in which
   * the dollars left this person's wallet, so that a list of what moved there can say what it was. Left out: nobody did.
   */
  output: z.object({
    spends: z.array(spendSchema),
    lent: z.array(z.object({ hash: z.string(), payee: titleSchema, title: noteSchema, by: z.string() })).optional(),
  }),
});
export const SPEND_READ = defineProcedure({
  ...mine,
  name: 'personal_pay.spends.read',
  method: 'GET',
  path: '/v1/spends/:id',
  params: byId,
  refusals: { ...WHO, ...NOT_FOUND },
  output: spendSchema,
});
/** What to sign. Nothing when it is signed already, or over. */
export const SPEND_WORDS = defineProcedure({
  ...mine,
  name: 'personal_pay.spends.words',
  method: 'POST',
  path: '/v1/spends/:id/words',
  params: byId,
  refusals: {
    ...WHO,
    ...INVALID,
    ...NOT_FOUND,
    ...NETWORK,
    'personal_pay.no_wallet': 'PRECONDITION_FAILED',
    'personal_pay.yourself': 'BAD_REQUEST',
    ...BROUGHT,
    'personal_pay.spends_unset': 'SERVICE_UNAVAILABLE',
    /** The service made it for a wallet that they don't have any more. */
    'personal_pay.over': 'CONFLICT',
    /** Savings can't pay this part now, or the wallet hasn't the rest. Nothing was sent. */
    'personal_pay.parts_changed': 'CONFLICT',
  },
  /**
   * `fromSavings`: the part that they read comes out of their savings. The wallet pays the rest. Left out: the wallet pays all of it. `from`: a wallet they
   * brought pays, and then all of it. Left out: the one the app made for them. What comes back goes to the wallet that paid.
   */
  input: z.object({ fromSavings: amountSchema.optional(), from: addressSchema.optional() }).strict().optional(),
  output: z.object({
    spend: spendSchema,
    toSign: z.array(toSignSchema),
    terms: spendTermsSchema.nullable(),
    /** What they sign beside it. `part`: so much out of savings, for this payment alone. `shares`: that our contract may take it. Null: it may already. */
    savings: z.object({ part: typedDataSchema, shares: typedDataSchema.nullable() }).optional(),
  }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'accept', input: { fromSavings: '25' } },
    { verdict: 'accept', input: { from: `0x${'a1'.repeat(20)}` } },
    { verdict: 'refuse', input: { fromSavings: 25 } },
  ],
});
/** The person's yes. svc-money promises the dollars first, and then they go. */
export const SPEND_SIGN = defineProcedure({
  ...mine,
  name: 'personal_pay.spends.sign',
  method: 'POST',
  path: '/v1/spends/:id/signature',
  params: byId,
  refusals: {
    ...WHO,
    ...INVALID,
    ...NOT_FOUND,
    ...NETWORK,
    ...SIGNATURE,
    'personal_pay.frozen': 'CONFLICT',
    'personal_pay.freeze_unknown': 'SERVICE_UNAVAILABLE',
    'personal_pay.stopped': 'SERVICE_UNAVAILABLE',
    'personal_pay.not_enough': 'CONFLICT',
    'personal_pay.over': 'CONFLICT',
    'personal_pay.wallet_off': 'CONFLICT',
    'personal_pay.over_day': 'CONFLICT',
    'personal_pay.parts_changed': 'CONFLICT',
    ...BROUGHT,
    ...CARD,
    ...LENT,
  },
  /**
   * `proof`: what its guard wants to see. `savings`: both of what they signed beside it. `ask`: with somebody else's card, and more than it pays by itself.
   * Then it waits for the owner and stays `to_sign` until they say yes, and a no or the end of its time makes it `missed`.
   */
  input: z
    .object({
      signature: signatureSchema,
      proof: proofSchema.optional(),
      savings: z.object({ part: signatureSchema, shares: signatureSchema.optional() }).strict().optional(),
      ask: z.literal(true).optional(),
    })
    .strict(),
  output: spendSchema,
  samples: [
    { verdict: 'accept', input: { signature: SIGNED } },
    { verdict: 'accept', input: { signature: SIGNED, proof: '0x01' } },
    { verdict: 'accept', input: { signature: SIGNED, savings: { part: SIGNED } } },
    { verdict: 'refuse', input: { signature: SIGNED, savings: {} } },
    { verdict: 'refuse', input: { signature: '0x' } },
  ],
});
