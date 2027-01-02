import { z } from 'zod';
import { defineProcedure } from '@intafaced/contracts/procedure';
import {
  addressSchema,
  amountSchema,
  billSchema,
  everySchema,
  handleSchema,
  idSchema,
  linkOpenedSchema,
  linkSchema,
  linkToSignSchema,
  lookupSchema,
  peopleWalletSchema,
  MOST_SHARES,
  MOST_TIMES,
  noteSchema,
  outcomeSchema,
  overviewSchema,
  paymentSchema,
  paymentToSignSchema,
  repeatSchema,
  repeatToSignSchema,
  signatureSchema,
  signedSchema,
  titleSchema,
  toSignSchema,
  walletCardChangeSchema,
  walletCardSchema,
} from './schemas.js';

/** Behind the front door's `/api/people-pay`. Every call is one signed-in person's; what isn't theirs answers `not_found`. */
const base = { service: 'svc-personal-pay', transport: 'http' } as const;
const access = { caller: 'signedIn' } as const;
const byId = z.object({ id: z.string() });
const byCode = z.object({ code: z.string() });

const WHO = { 'personal_pay.sign_in': 'UNAUTHORIZED', 'personal_pay.names_unavailable': 'SERVICE_UNAVAILABLE' } as const;
const CALL = { ...WHO, 'personal_pay.input_invalid': 'BAD_REQUEST' } as const;
const NOT_FOUND = { 'personal_pay.not_found': 'NOT_FOUND' } as const;
const NO_WALLET = { 'personal_pay.no_wallet': 'PRECONDITION_FAILED' } as const;
const NETWORK = { 'personal_pay.network_unseen': 'SERVICE_UNAVAILABLE' } as const;
const MAKE = {
  ...NO_WALLET,
  /** The same id with other terms. */
  'personal_pay.id_used': 'CONFLICT',
  'personal_pay.amount_zero': 'BAD_REQUEST',
  'personal_pay.too_many_open': 'TOO_MANY_REQUESTS',
} as const;
const PEOPLE = {
  'personal_pay.nobody': 'NOT_FOUND',
  'personal_pay.yourself': 'BAD_REQUEST',
  'personal_pay.they_have_no_wallet': 'CONFLICT',
  'personal_pay.lookups_used_up': 'TOO_MANY_REQUESTS',
} as const;
const CHANGED = { 'personal_pay.name_changed': 'CONFLICT' } as const;
const ASKING = { 'personal_pay.not_wanted': 'CONFLICT', 'personal_pay.asked_often': 'TOO_MANY_REQUESTS' } as const;
const SIGNATURE = { 'personal_pay.signature_wrong': 'BAD_REQUEST', 'personal_pay.signatures_missing': 'BAD_REQUEST' } as const;
/** They froze their account, nobody can say right now whether they did, or payments are paused for everybody. Nothing goes out on any of them. */
const FREEZE = {
  'personal_pay.frozen': 'CONFLICT',
  'personal_pay.freeze_unknown': 'SERVICE_UNAVAILABLE',
  'personal_pay.stopped': 'SERVICE_UNAVAILABLE',
} as const;
const SEND = {
  ...NETWORK,
  ...FREEZE,
  ...SIGNATURE,
  'personal_pay.not_enough': 'CONFLICT',
  'personal_pay.over': 'CONFLICT',
  /** They turned payments from their wallet off, or want no more to leave in a day. */
  'personal_pay.wallet_off': 'CONFLICT',
  'personal_pay.over_day': 'CONFLICT',
} as const;
/** It was due while they had frozen their account, and goes only with a new yes. */
const HELD = { 'personal_pay.held_back': 'CONFLICT' } as const;
const STOP = { ...NETWORK, 'personal_pay.nothing_to_stop': 'CONFLICT' } as const;
/**
 * `from` names a wallet that they brought. It pays only while it is connected here, and never one that is a contract on this network: what a contract signs
 * can't be told from here.
 */
const BROUGHT = {
  'personal_pay.not_your_wallet': 'NOT_FOUND',
  'personal_pay.wallet_is_contract': 'CONFLICT',
  /** It is theirs, and another account here has paid from it: a wallet pays for one account. */
  'personal_pay.other_account': 'CONFLICT',
} as const;
const LINKS_OFF = { 'personal_pay.links_unset': 'SERVICE_UNAVAILABLE' } as const;
const LEAVES = { ...NETWORK, 'personal_pay.link_not_open': 'CONFLICT' } as const;

const ID = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11';
const KEY = '0x68219a50A2Afac8384FA746D9Cc8baE08E25eADD';
const SIGNED = `0x${'11'.repeat(65)}`;
/** `sawChange` of the lookup or the payment, when the name had changed: the person saw it and goes on. */
const sawChange = z.string().max(200).optional();
/**
 * What the wallet lacks comes back from the person's own savings before they sign, so it needn't lie there when the words are made. Nothing else changes:
 * the signature is only taken when the money is there.
 */
const savingsFirst = z.boolean().optional();
const payWithinDays = z.number().int().min(1).max(30);
const signatures = z.array(signedSchema).min(1).max(MOST_TIMES);
const signaturesSamples = [
  { verdict: 'accept', input: { signatures: [{ id: ID, signature: SIGNED }] } },
  { verdict: 'refuse', input: { signatures: [] } },
] as const;

export const PEOPLE_LOOKUP = defineProcedure({
  ...base,
  name: 'personal_pay.people.lookup',
  method: 'GET',
  path: '/v1/people/:handle',
  params: z.object({ handle: z.string() }),
  access,
  refusals: { ...WHO, 'personal_pay.lookups_used_up': 'TOO_MANY_REQUESTS' },
  output: lookupSchema,
});

/** The address of the wallet that a payment to this person would go to, for what a wallet signs elsewhere. It counts as a lookup of the name. */
export const PEOPLE_WALLET = defineProcedure({
  ...base,
  name: 'personal_pay.people.wallet',
  method: 'GET',
  path: '/v1/people/:handle/wallet',
  params: z.object({ handle: z.string() }),
  access,
  refusals: { ...WHO, ...PEOPLE },
  output: peopleWalletSchema,
});

/**
 * Makes a payment to a person, or to a wallet by its address. Nothing leaves before it is signed. The same call again gives the same answer. One to an address
 * can't go any more ten minutes after it was made, and the network's fee is ours in both cases.
 */
export const SENDS_CREATE = defineProcedure({
  ...base,
  name: 'personal_pay.sends.create',
  method: 'POST',
  path: '/v1/sends',
  access,
  /** `over`: made under this id before, and its time is up. */
  refusals: {
    ...CALL,
    ...MAKE,
    ...PEOPLE,
    ...CHANGED,
    ...NETWORK,
    ...FREEZE,
    'personal_pay.address_wrong': 'BAD_REQUEST',
    'personal_pay.addresses_off': 'CONFLICT',
    ...BROUGHT,
    ...HELD,
    'personal_pay.other_wallet': 'CONFLICT',
    'personal_pay.not_enough': 'CONFLICT',
    'personal_pay.over': 'CONFLICT',
  },
  input: z
    .object({
      id: idSchema,
      /** Another wallet of theirs that they connected for trading. Left out: the one the app made for them. */
      from: addressSchema.optional(),
      to: handleSchema.or(addressSchema),
      amount: amountSchema,
      note: noteSchema,
      /** A shop pays a supplier: its till lists these, and nothing else that its owner paid. */
      supplier: z.literal(true).optional(),
      sawChange,
      savingsFirst,
    })
    .strict(),
  output: paymentToSignSchema,
  samples: [
    { verdict: 'accept', input: { id: ID, to: '@nina', amount: '4.5', note: 'Pizza' } },
    { verdict: 'accept', input: { id: ID, to: '@nina', amount: '4.5', note: 'Pizza', savingsFirst: true } },
    { verdict: 'accept', input: { id: ID, to: '@nina', amount: '120', note: 'INV-204', supplier: true } },
    { verdict: 'refuse', input: { id: ID, to: '@nina', amount: '120', note: 'INV-204', supplier: false } },
    { verdict: 'accept', input: { id: ID, to: `0x${'a1'.repeat(20)}`, amount: '4.5', note: '' } },
    { verdict: 'refuse', input: { id: ID, to: '@nina', amount: 4.5, note: 'Pizza' } },
    { verdict: 'refuse', input: { id: ID, to: 'n!', amount: '4.5', note: '' } },
    { verdict: 'refuse', input: { id: ID, to: `0x${'a1'.repeat(19)}`, amount: '4.5', note: '' } },
  ],
});

/** Asks a person for money. They can pay it, say no, or say no for good. */
export const ASKS_CREATE = defineProcedure({
  ...base,
  name: 'personal_pay.asks.create',
  method: 'POST',
  path: '/v1/asks',
  access,
  refusals: { ...CALL, ...MAKE, ...PEOPLE, ...CHANGED, ...ASKING },
  input: z.object({ id: idSchema, of: handleSchema, amount: amountSchema, note: noteSchema, payWithinDays, sawChange }).strict(),
  output: paymentSchema,
  samples: [
    { verdict: 'accept', input: { id: ID, of: 'nina', amount: '12', note: 'Tickets', payWithinDays: 7 } },
    { verdict: 'accept', input: { id: ID, of: 'nina', amount: '12', note: '', payWithinDays: 7, sawChange: 'as the lookup gave it' } },
    { verdict: 'refuse', input: { id: ID, of: 'nina', amount: '-12', note: 'Tickets', payWithinDays: 7 } },
  ],
});

/**
 * Without amounts the total is split equally, with one part for the person who asks when `includeMe`. With amounts every share has one, and what is
 * missing to the total is their own part. `splitBill` in this package shows the very same split before it is made.
 */
export const BILLS_CREATE = defineProcedure({
  ...base,
  name: 'personal_pay.bills.create',
  method: 'POST',
  path: '/v1/bills',
  access,
  refusals: {
    ...CALL,
    ...MAKE,
    ...PEOPLE,
    ...CHANGED,
    ...ASKING,
    'personal_pay.shares_do_not_add_up': 'BAD_REQUEST',
    'personal_pay.person_twice': 'BAD_REQUEST',
  },
  input: z
    .object({
      id: idSchema,
      title: titleSchema,
      total: amountSchema,
      includeMe: z.boolean(),
      shares: z
        .array(z.object({ of: handleSchema, amount: amountSchema.optional(), sawChange }).strict())
        .min(1)
        .max(MOST_SHARES),
      payWithinDays,
    })
    .strict(),
  output: billSchema,
  samples: [
    {
      verdict: 'accept',
      input: { id: ID, title: 'Dinner', total: '100', includeMe: true, shares: [{ of: 'sam' }, { of: 'kim' }], payWithinDays: 7 },
    },
    { verdict: 'refuse', input: { id: ID, title: 'Dinner', total: '100', includeMe: true, shares: [], payWithinDays: 7 } },
  ],
});
export const BILL_READ = defineProcedure({
  ...base,
  name: 'personal_pay.bills.read',
  method: 'GET',
  path: '/v1/bills/:id',
  params: byId,
  access,
  refusals: { ...WHO, ...NOT_FOUND },
  output: billSchema,
});

export const PAYMENT_READ = defineProcedure({
  ...base,
  name: 'personal_pay.payments.read',
  method: 'GET',
  path: '/v1/payments/:id',
  params: byId,
  access,
  refusals: { ...WHO, ...NOT_FOUND },
  output: paymentSchema,
});
/** What to sign for a payment that is made, or that somebody asked for. Asking again gives the same number, which the token takes once. */
export const PAYMENT_WORDS = defineProcedure({
  ...base,
  name: 'personal_pay.payments.words',
  method: 'POST',
  path: '/v1/payments/:id/words',
  params: byId,
  access,
  refusals: {
    ...CALL,
    ...NOT_FOUND,
    ...NO_WALLET,
    ...NETWORK,
    ...FREEZE,
    ...CHANGED,
    ...BROUGHT,
    ...HELD,
    /** It stays with the wallet that signed it, or that it was made for. */
    'personal_pay.other_wallet': 'CONFLICT',
    'personal_pay.yourself': 'BAD_REQUEST',
    'personal_pay.over': 'CONFLICT',
    'personal_pay.not_enough': 'CONFLICT',
  },
  /**
   * `sawChange` of the payment, when its name had changed: the person saw it and goes on. `from`: the wallet they brought that answers a request. Left out:
   * the one the app made for them. Once anything of it was signed it stays with the wallet that signed.
   */
  input: z.object({ sawChange, savingsFirst, from: addressSchema.optional() }).strict().optional(),
  output: paymentToSignSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'accept', input: { sawChange: 'as the payment gave it' } },
    { verdict: 'accept', input: { from: `0x${'a1'.repeat(20)}` } },
    { verdict: 'refuse', input: { from: 'mine' } },
    { verdict: 'refuse', input: { amount: '1' } },
  ],
});
/** Sends it. The same signature again changes nothing and gives the payment as it is. */
export const PAYMENT_SIGN = defineProcedure({
  ...base,
  name: 'personal_pay.payments.sign',
  method: 'POST',
  path: '/v1/payments/:id/sign',
  params: byId,
  access,
  refusals: { ...CALL, ...NOT_FOUND, ...NO_WALLET, ...SEND, ...HELD, ...CHANGED, ...BROUGHT },
  /** `payNow`: the person saw that it was kept back in a freeze, and wants it now. A first signature that comes late doesn't say so. */
  input: z.object({ signatures, payNow: z.literal(true).optional() }).strict(),
  output: paymentSchema,
  samples: signaturesSamples,
});
export const PAYMENT_DECLINE = defineProcedure({
  ...base,
  name: 'personal_pay.payments.decline',
  method: 'POST',
  path: '/v1/payments/:id/decline',
  params: byId,
  access,
  refusals: { ...CALL, ...NOT_FOUND, 'personal_pay.signed_already': 'CONFLICT', 'personal_pay.over': 'CONFLICT' },
  /** `forGood`: whoever asked can't ask this person again. */
  input: z.object({ forGood: z.boolean() }).strict(),
  output: paymentSchema,
  samples: [
    { verdict: 'accept', input: { forGood: false } },
    { verdict: 'refuse', input: {} },
  ],
});
/** The one who asked takes it back. Not once the other has signed: then it is on its way. */
export const PAYMENT_WITHDRAW = defineProcedure({
  ...base,
  name: 'personal_pay.payments.withdraw',
  method: 'POST',
  path: '/v1/payments/:id/withdraw',
  params: byId,
  access,
  refusals: { ...CALL, ...NOT_FOUND, 'personal_pay.signed_already': 'CONFLICT', 'personal_pay.over': 'CONFLICT' },
  output: paymentSchema,
});
/** At most three times, a day apart, and never after a no. */
export const PAYMENT_REMIND = defineProcedure({
  ...base,
  name: 'personal_pay.payments.remind',
  method: 'POST',
  path: '/v1/payments/:id/remind',
  params: byId,
  access,
  refusals: { ...CALL, ...NOT_FOUND, 'personal_pay.cannot_remind': 'CONFLICT' },
  output: paymentSchema,
});
/**
 * Sends the very same payment again with a higher fee, in the place of the one that waits (`hurry`), so only one of the two can ever arrive. Nothing is
 * signed for it and the fee is ours. Where nothing waits for a fee it changes nothing, and the answer is always the payment as it is.
 */
export const PAYMENT_HURRY = defineProcedure({
  ...base,
  name: 'personal_pay.payments.hurry',
  method: 'POST',
  path: '/v1/payments/:id/hurry',
  params: byId,
  access,
  refusals: { ...CALL, ...NOT_FOUND },
  output: paymentSchema,
});
/** What to sign so that a payment which is signed and isn't final can't be taken any more. */
export const PAYMENT_STOP_WORDS = defineProcedure({
  ...base,
  name: 'personal_pay.payments.stop_words',
  method: 'POST',
  path: '/v1/payments/:id/stop-words',
  params: byId,
  access,
  refusals: { ...CALL, ...NOT_FOUND, ...NO_WALLET, ...STOP },
  output: z.object({ toSign: z.array(toSignSchema) }),
});
/** The answer is `stopping`, never `stopped`: only the network can say that, minutes later. */
export const PAYMENT_STOP = defineProcedure({
  ...base,
  name: 'personal_pay.payments.stop',
  method: 'POST',
  path: '/v1/payments/:id/stop',
  params: byId,
  access,
  refusals: { ...CALL, ...NOT_FOUND, ...NO_WALLET, ...STOP, ...SIGNATURE },
  input: z.object({ signatures }).strict(),
  output: paymentSchema,
  samples: signaturesSamples,
});

/** The first payment goes out at once, each later one when its time begins, without the person being there. */
export const REPEATS_CREATE = defineProcedure({
  ...base,
  name: 'personal_pay.repeats.create',
  method: 'POST',
  path: '/v1/repeats',
  access,
  refusals: { ...CALL, ...MAKE, ...PEOPLE, ...CHANGED, ...NETWORK, ...FREEZE, 'personal_pay.not_enough': 'CONFLICT' },
  input: z
    .object({
      id: idSchema,
      to: handleSchema,
      amount: amountSchema,
      note: noteSchema,
      every: everySchema,
      times: z.number().int().min(2).max(MOST_TIMES),
      sawChange,
      savingsFirst,
    })
    .strict(),
  output: repeatToSignSchema,
  samples: [
    { verdict: 'accept', input: { id: ID, to: 'nina', amount: '10', note: 'Rent', every: 'week', times: 12 } },
    { verdict: 'refuse', input: { id: ID, to: 'nina', amount: '10', note: 'Rent', every: 'week', times: 13 } },
  ],
});
export const REPEAT_READ = defineProcedure({
  ...base,
  name: 'personal_pay.repeats.read',
  method: 'GET',
  path: '/v1/repeats/:id',
  params: byId,
  access,
  refusals: { ...WHO, ...NOT_FOUND },
  output: repeatSchema,
});
/** One signature for each time, all together. */
export const REPEAT_SIGN = defineProcedure({
  ...base,
  name: 'personal_pay.repeats.sign',
  method: 'POST',
  path: '/v1/repeats/:id/sign',
  params: byId,
  access,
  refusals: { ...CALL, ...NOT_FOUND, ...NO_WALLET, ...SEND, ...CHANGED },
  input: z.object({ signatures }).strict(),
  output: repeatSchema,
  samples: signaturesSamples,
});
/**
 * What to sign to stop it: one for every payment that isn't final, also one that has arrived a moment ago. Should the network take back the block it is
 * in, this is what keeps that payment from being taken after all.
 */
export const REPEAT_STOP_WORDS = defineProcedure({
  ...base,
  name: 'personal_pay.repeats.stop_words',
  method: 'POST',
  path: '/v1/repeats/:id/stop-words',
  params: byId,
  access,
  refusals: { ...CALL, ...NOT_FOUND, ...NO_WALLET, ...STOP },
  output: z.object({ toSign: z.array(toSignSchema) }),
});
/** From this moment we send none of it. It is `stopping` until nobody else can take any of it either. */
export const REPEAT_STOP = defineProcedure({
  ...base,
  name: 'personal_pay.repeats.stop',
  method: 'POST',
  path: '/v1/repeats/:id/stop',
  params: byId,
  access,
  refusals: { ...CALL, ...NOT_FOUND, ...NO_WALLET, ...STOP, ...SIGNATURE },
  input: z.object({ signatures }).strict(),
  output: repeatSchema,
  samples: signaturesSamples,
});

/** `claimKey` is the address of a key that the sender's browser makes. The key itself goes into the link and never to us. */
export const LINKS_CREATE = defineProcedure({
  ...base,
  name: 'personal_pay.links.create',
  method: 'POST',
  path: '/v1/links',
  access,
  refusals: {
    ...CALL,
    ...MAKE,
    ...NETWORK,
    ...FREEZE,
    ...LINKS_OFF,
    'personal_pay.not_enough': 'CONFLICT',
    'personal_pay.claim_key_used': 'CONFLICT',
  },
  input: z
    .object({
      id: idSchema,
      claimKey: addressSchema,
      amount: amountSchema,
      note: noteSchema,
      openForDays: z.number().int().min(1).max(30),
      savingsFirst,
    })
    .strict(),
  output: linkToSignSchema,
  samples: [
    { verdict: 'accept', input: { id: ID, claimKey: KEY, amount: '20', note: 'For you', openForDays: 7 } },
    { verdict: 'refuse', input: { id: ID, claimKey: KEY, amount: '20', note: 'For you', openForDays: 0 } },
  ],
});
export const LINK_SIGN = defineProcedure({
  ...base,
  name: 'personal_pay.links.sign',
  method: 'POST',
  path: '/v1/links/:code/sign',
  params: byCode,
  access,
  refusals: { ...CALL, ...NOT_FOUND, ...NO_WALLET, ...SEND, ...HELD },
  input: z.object({ signatures }).strict(),
  output: linkSchema,
  samples: signaturesSamples,
});
/** For whoever has the link, and for its sender. */
export const LINK_READ = defineProcedure({
  ...base,
  name: 'personal_pay.links.read',
  method: 'GET',
  path: '/v1/links/:code',
  params: byCode,
  access,
  refusals: { ...WHO, ...NOT_FOUND },
  output: linkOpenedSchema,
});
/** Signed with the link's key over `claim` of the reading. The money goes to the wallet of the person who is signed in. A link pays once. */
export const LINK_COLLECT = defineProcedure({
  ...base,
  name: 'personal_pay.links.collect',
  method: 'POST',
  path: '/v1/links/:code/collect',
  params: byCode,
  access,
  refusals: {
    ...CALL,
    ...NOT_FOUND,
    ...NO_WALLET,
    ...LEAVES,
    ...SIGNATURE,
    /** Its sender paused it, or nobody can say right now whether they did. Nothing was collected, and the link stays as it is. */
    'personal_pay.link_paused': 'CONFLICT',
    'personal_pay.freeze_unknown': 'SERVICE_UNAVAILABLE',
    'personal_pay.stopped': 'SERVICE_UNAVAILABLE',
  },
  input: z.object({ signature: signatureSchema }).strict(),
  output: linkSchema,
  samples: [
    { verdict: 'accept', input: { signature: SIGNED } },
    { verdict: 'refuse', input: { signature: '0x' } },
  ],
});
/** Two things to sign: one brings the money back, the other makes sure that nobody can put it in again. Also while it is still on its way in. */
export const LINK_BACK_WORDS = defineProcedure({
  ...base,
  name: 'personal_pay.links.back_words',
  method: 'POST',
  path: '/v1/links/:code/back-words',
  params: byCode,
  access,
  refusals: { ...CALL, ...NOT_FOUND, ...NO_WALLET, ...LEAVES },
  output: z.object({ toSign: z.array(toSignSchema) }),
});
/** The money can only go back to the wallet it came from. */
export const LINK_TAKE_BACK = defineProcedure({
  ...base,
  name: 'personal_pay.links.take_back',
  method: 'POST',
  path: '/v1/links/:code/take-back',
  params: byCode,
  access,
  refusals: { ...CALL, ...NOT_FOUND, ...NO_WALLET, ...LEAVES, ...SIGNATURE },
  input: z.object({ signatures }).strict(),
  output: linkSchema,
  samples: signaturesSamples,
});

/** After a lost answer: what happened with this id? It never refuses one it doesn't know, or that is somebody else's: both are `what: null`. */
export const OUTCOME_READ = defineProcedure({
  ...base,
  name: 'personal_pay.outcomes.read',
  method: 'GET',
  path: '/v1/outcomes/:id',
  params: byId,
  access,
  refusals: { ...WHO, 'personal_pay.input_invalid': 'BAD_REQUEST' },
  output: outcomeSchema,
});

/**
 * They went back from a review without confirming it, so what was made for it is dropped. Only while nobody has signed it: what is signed, or was asked for
 * by somebody else, stays as it is. The answer says what stands under this id now, as `OUTCOME_READ` does.
 */
export const REVIEW_LEAVE = defineProcedure({
  ...base,
  name: 'personal_pay.reviews.leave',
  method: 'POST',
  path: '/v1/reviews/:id/leave',
  params: byId,
  access,
  refusals: CALL,
  output: outcomeSchema,
});

/**
 * They pressed, and their wallet is asked for its signature next. Until this is noted nobody asks it, so whatever was made and has no such note can't come in
 * any more by itself, and stands in no overview. The answer is the overview after the note, so that whoever pays sees what another device of theirs is at.
 */
export const REVIEW_PRESSED = defineProcedure({
  ...base,
  name: 'personal_pay.reviews.pressed',
  method: 'POST',
  path: '/v1/reviews/:id/pressed',
  params: byId,
  access,
  refusals: CALL,
  /** As in `OVERVIEW_READ`. */
  input: z.object({ from: addressSchema.optional() }).strict().optional(),
  output: overviewSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'accept', input: { from: `0x${'a1'.repeat(20)}` } },
    { verdict: 'refuse', input: { from: 'mine' } },
  ],
});

/** `?from=<address>`: `free` is about that wallet of theirs, and `wallet` names it. Everything else is the person's, whichever wallet is open. */
export const OVERVIEW_READ = defineProcedure({
  ...base,
  name: 'personal_pay.overview.read',
  method: 'GET',
  path: '/v1/overview',
  access,
  refusals: WHO,
  output: overviewSchema,
});

export const WALLET_CARD_READ = defineProcedure({
  ...base,
  name: 'personal_pay.card.read',
  method: 'GET',
  path: '/v1/card',
  access,
  refusals: { ...WHO, ...NO_WALLET, ...NETWORK },
  output: walletCardSchema,
});

export const WALLET_CARD_CHANGE = defineProcedure({
  ...base,
  name: 'personal_pay.card.change',
  method: 'POST',
  path: '/v1/card',
  access,
  refusals: {
    ...CALL,
    ...NO_WALLET,
    ...NETWORK,
    ...FREEZE,
    'personal_pay.signature_wrong': 'BAD_REQUEST',
    'personal_pay.card_changed': 'CONFLICT',
  },
  input: walletCardChangeSchema,
  output: walletCardSchema,
  samples: [
    { verdict: 'accept', input: { perPayment: '5', perDay: '10', frozen: false, version: '0', deadline: '1800000000', signature: SIGNED } },
    { verdict: 'refuse', input: { perPayment: '5', perDay: '10', frozen: false, version: '0', deadline: '1800000000' } },
  ],
});
