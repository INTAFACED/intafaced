import { z } from 'zod';

/** Dollars: a decimal string with at most the token's 6 decimals. Never a JavaScript number. */
export const amountSchema = z.string().regex(/^(0|[1-9]\d{0,11})(\.\d{1,6})?$/, 'an amount is a decimal string with at most 6 decimals');
/** A sum we report. Wider than what may be asked for, so nothing that is stored can make an answer fail. */
const sumSchema = z.string().regex(/^(0|[1-9]\d{0,19})(\.\d{1,6})?$/);
export const addressSchema = z.string().regex(/^0x[0-9a-fA-F]{40}$/, 'not an address');
export const signatureSchema = z.string().regex(/^0x[0-9a-fA-F]{130}$/, 'not a signature');
/** The names svc-identity gives. A person may type an @ in front of it. */
export const handleSchema = z.string().regex(/^@?[a-zA-Z0-9_]{3,32}$/, 'a name has 3 to 32 letters, digits and underscores');
/** Made by the app before anything is sent, so a lost answer is asked about under the same id and never repeated. */
export const idSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'not an id');
const hashSchema = z.string().regex(/^0x[0-9a-f]{64}$/);
export const instantSchema = z.string().datetime();
/** One line of plain text. Characters nobody can see are refused: those that turn a line around can make it read as something else. */
const ONE_LINE = new RegExp(String.raw`^[^\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069]*$`);
const typed = (min: number) => z.string().min(min).max(200).regex(ONE_LINE, 'one line of plain text');
export const noteSchema = typed(0);
export const titleSchema = typed(1);

export const EVERY = ['day', 'week', 'month'] as const;
export const everySchema = z.enum(EVERY);
export type Every = z.infer<typeof everySchema>;
/** Each payment of a repeat is signed at its start, so a repeat has an end that the person sees before they sign. */
export const MOST_TIMES = 12;
export const MOST_SHARES = 20;

/** Dollars there are worth nothing. The service starts on no other network, and the app signs for no other. */
export const TEST_NETWORKS: Readonly<Record<number, string>> = { 84532: 'Base Sepolia', 31337: 'Local network' };

/** What the wallet signs (EIP-712), as `eth_signTypedData_v4` takes it. */
export const typedDataSchema = z.object({
  domain: z.object({ name: z.string(), version: z.string(), chainId: z.number().int(), verifyingContract: addressSchema }),
  types: z.record(z.string(), z.array(z.object({ name: z.string(), type: z.string() }))),
  primaryType: z.string(),
  message: z.record(z.string(), z.string()),
});
/** One thing to sign. `id` goes back with the signature. */
export const toSignSchema = z.object({ id: idSchema, typedData: typedDataSchema });
export type ToSign = z.infer<typeof toSignSchema>;
export const signedSchema = z.object({ id: idSchema, signature: signatureSchema });
export type Signed = z.infer<typeof signedSchema>;

/**
 * Somebody with an account here. A payment is made out to this person and never to a name: `handle` is what they are called now, and
 * `handleThen` what they were called when it was made, when that differs. Neither can turn it into a payment to somebody else.
 */
export const personSchema = z.object({ handle: z.string().nullable(), handleThen: z.string().nullable(), me: z.boolean() });
export type Person = z.infer<typeof personSchema>;

const changeSchema = z.object({ what: z.enum(['renamed', 'other_person']), typed: z.string(), sawChange: z.string() });
export const transactionSchema = z.object({ hash: hashSchema, url: z.string().nullable() });

/**
 * Who a typed name is, before anything is made. `found: false` says the same for a name nobody has, one that is hidden and one that is closed.
 *
 * `changed`: this person had to do with somebody under the typed name before, and it is not what it was. `renamed`: the same person is called
 * `person.handle` now. `other_person`: it belongs to somebody else today. A payment, a request or a share then needs `sawChange`, exactly as given
 * here, so that nobody pays, asks or writes to somebody they don't mean.
 */
export const lookupSchema = z.discriminatedUnion('found', [
  z.object({ found: z.literal(false) }),
  z.object({
    found: z.literal(true),
    person: personSchema,
    /** False: they have no wallet yet, so nothing can arrive. A link reaches them all the same. */
    canBePaid: z.boolean(),
    paidBefore: z.boolean(),
    changed: changeSchema.nullable(),
  }),
]);
export type Lookup = z.infer<typeof lookupSchema>;
/** Where somebody's wallet is. Whatever is built on it goes by `address`, because a name can become another person's. */
export const peopleWalletSchema = z.object({ handle: z.string(), address: addressSchema, changed: changeSchema.nullable() });
export type PeopleWallet = z.infer<typeof peopleWalletSchema>;

/**
 * What has become of one payment. Everything about money comes from the network itself, read at its newest block.
 *
 * - `to_sign`: made, and nobody signed it. Nothing can leave.
 * - `asked`: somebody asked for it, and it isn't answered.
 * - `planned`: signed, and its time hasn't begun.
 * - `sending`: signed, and in no block that we know.
 * - `arrived`: in a block. The money is there; the network could still take back its newest blocks, so `final` is false.
 * - `paid`: it arrived and nothing can change that. `final` is true.
 * - `stopping`: the person stopped it, and it is NOT certain yet: until it is `stopped` it can still be paid. Say so.
 * - `stopped`: nobody can take this money any more, whoever has the signature. `final` is true.
 * - `missed`: its time ran out without a payment, for good. `final` is true.
 * - `declined`, `withdrawn`: the one who was asked said no, or the one who asked took it back. Nothing was ever signed.
 * - `unclear`: we can't see the network right now. Conclude nothing: not that it was paid, and not that it wasn't.
 */
export const paymentStateSchema = z.enum([
  'to_sign',
  'asked',
  'planned',
  'sending',
  'arrived',
  'paid',
  'stopping',
  'stopped',
  'missed',
  'declined',
  'withdrawn',
  'unclear',
]);
export type PaymentState = z.infer<typeof paymentStateSchema>;

/**
 * Why it isn't on its way although it is signed.
 *
 * - `money`, `service`: it goes on by itself once that is over, until `payBefore`.
 * - `frozen`: nothing of it has gone out, and whoever pays has frozen their account. What is due before they are back doesn't go (`heldBack`). Of an open
 *   link: nobody can collect it until they are back, and its sender can still take it back.
 * - `left_before_freeze`: they froze it after it had been handed to the network. It can't be called back and can still arrive.
 */
export const waitsForSchema = z.enum(['money', 'service', 'frozen', 'left_before_freeze']);

export const paymentSchema = z.object({
  id: idSchema,
  kind: z.enum(['send', 'ask', 'share', 'repeat']),
  state: paymentStateSchema,
  /** Nothing can change the state any more. */
  final: z.boolean(),
  amount: sumSchema,
  note: z.string(),
  from: personSchema,
  /** Without a name when it goes to `toAddress`. */
  to: personSchema,
  /** It was made out to a wallet by its address, and not to a person. Only the one who pays has it here. */
  toAddress: addressSchema.optional(),
  /** For whoever pays: a shop paid a supplier with it. Whoever is paid doesn’t read it. */
  supplier: z.literal(true).optional(),
  /**
   * For whoever pays, until it is signed: they paid another person under the name that is to be paid here. Whoever asks can be that other person, so
   * its words need `sawChange`, exactly as given here, whether it was typed or asked for.
   */
  changed: changeSchema.nullable(),
  waitsFor: waitsForSchema.nullable(),
  /**
   * For whoever pays: it was due while their account was frozen, so nothing was sent, and it never goes by itself. Until `payBefore` they can pay it with
   * a new yes (`sign` with `payNow`), or leave it: with `stop` at once, or by letting the time pass. Either way what was `setAside` is free again.
   */
  heldBack: z.literal(true).optional(),
  /**
   * With `heldBack`: why, where it wasn't a freeze. `wallet`: the wallet it was signed with was disconnected, or its connection ran out, before it went. No
   * yes sends this one any more, and a new payment takes its place.
   */
  heldFor: z.literal('wallet').optional(),
  /** With `heldBack`: its amount is already kept in the wallet for it. The overview's `free` leaves it out, and paying this one needs nothing beside it. */
  setAside: z.literal(true).optional(),
  /** For whoever pays, of one time of a repeat: it was held back and they paid it with a new yes. So it stands by itself too, and its repeat goes on. */
  paidLate: z.literal(true).optional(),
  /** Of one time of a repeat: it can be taken from then on. For whoever pays, and once it arrived for whoever was paid. */
  startsAt: instantSchema.optional(),
  /** Once it arrived: when its block was made, as the network and every list of transfers say it. Left out: nobody wrote it down. */
  arrivedAt: instantSchema.optional(),
  /** For an ask or a share, seen by the one who asked: how often they were reminded, and when they can be again. Null: not again. */
  reminders: z.object({ count: z.number().int(), nextAt: instantSchema.nullable() }).nullable(),
  bill: z.object({ id: idSchema, title: z.string() }).nullable(),
  repeatId: idSchema.nullable(),
  /** After this it can't be paid any more. */
  payBefore: instantSchema,
  transaction: transactionSchema.nullable(),
  /**
   * For whoever pays: the network's fee rose after it went out, so it lies there until the fee falls again. `offered`: `PAYMENT_HURRY` sends the very same
   * one with a higher fee, in the place of the first. `asked`: they pressed, and that is being done. Left out: its fee is enough, or nothing can be done.
   */
  hurry: z.enum(['offered', 'asked']).optional(),
  /** What the person who reads this can do now. A screen offers these and works out nothing itself. */
  can: z.array(z.enum(['sign', 'pay', 'decline', 'withdraw', 'remind', 'stop'])),
  createdAt: instantSchema,
});
export type Payment = z.infer<typeof paymentSchema>;
/** `paidTo`: the wallet that the words pay, for whoever pays and nobody else. The app signs them only when both say the same. */
const paidTo = addressSchema;
export const paymentToSignSchema = z.object({ payment: paymentSchema, paidTo, toSign: z.array(toSignSchema) });

export const billSchema = z.object({
  id: idSchema,
  title: z.string(),
  total: sumSchema,
  /** The part of the person who split it. With the shares it always comes to the total. */
  own: sumSchema,
  /** What has arrived. */
  collected: sumSchema,
  /** What of it nothing can change any more. */
  collectedFinal: sumSchema,
  shares: z.array(paymentSchema),
  createdAt: instantSchema,
});
export type Bill = z.infer<typeof billSchema>;

/**
 * `stopping`: stopped, and not certain yet: at least one of its payments could still be taken. `stopped`: none can, whoever has the signatures.
 * `ended`: every payment is over by itself. `unclear`: we can't see the network right now.
 */
export const repeatSchema = z.object({
  id: idSchema,
  state: z.enum(['to_sign', 'active', 'stopping', 'stopped', 'ended', 'expired', 'unclear']),
  final: z.boolean(),
  from: personSchema,
  to: personSchema,
  amount: sumSchema,
  note: z.string(),
  every: everySchema,
  times: z.number().int(),
  /** One for each time, in order. */
  payments: z.array(z.object({ time: z.number().int(), startsAt: instantSchema, payment: paymentSchema })),
  can: z.array(z.enum(['sign', 'stop'])),
  createdAt: instantSchema,
});
export type Repeat = z.infer<typeof repeatSchema>;
export const repeatToSignSchema = z.object({ repeat: repeatSchema, paidTo, toSign: z.array(toSignSchema) });

/**
 * Money that waits for whoever has the link. It lies in a contract that pays only the holder of the link or its sender.
 *
 * - `to_sign`: nothing has left the wallet.
 * - `sending`: signed, on its way into the contract.
 * - `open`: it can be collected.
 * - `leaving`: somebody is collecting it or it goes back, in no block that nothing can change. `goes` says which. Not certain yet.
 * - `collected`, `returned`: over for good.
 * - `missed`: it never went in. With `heldBack` its sender's account was frozen, and it never does.
 * - `unclear`: we can't see the network right now.
 */
export const linkSchema = z.object({
  id: idSchema,
  /** Finds the link. It opens nothing: that needs the secret, which only the sender's browser and the link itself have. */
  code: z.string().regex(/^[A-Za-z0-9_-]{16,40}$/),
  state: z.enum(['to_sign', 'sending', 'open', 'leaving', 'collected', 'returned', 'missed', 'unclear']),
  final: z.boolean(),
  goes: z.enum(['to_collector', 'back']).nullable(),
  /** The money is in that wallet, collected or back. While it isn't `final` the network could still undo it. */
  arrived: z.boolean(),
  amount: sumSchema,
  note: z.string(),
  from: personSchema,
  /** For the sender and the collector alone. Null again once it goes back: then it is the sender's as if nobody had opened it. */
  collectedBy: personSchema.nullable(),
  /** When we first saw it in that wallet, for the same two. */
  collectedAt: instantSchema.nullish(),
  /** For its sender: the address of its key. Its number follows from it, so the app can hold what takes it back against this very link. */
  claimKey: addressSchema.nullable(),
  waitsFor: waitsForSchema.nullable(),
  /** For its sender: their account was frozen before it went in. Another one takes its place, if they still want it. */
  heldBack: z.literal(true).optional(),
  /** From then on nobody can collect it, and it goes back by itself. */
  openUntil: instantSchema,
  transaction: transactionSchema.nullable(),
  can: z.array(z.enum(['sign', 'collect', 'take_back'])),
  createdAt: instantSchema,
});
export type Link = z.infer<typeof linkSchema>;
export const linkToSignSchema = z.object({ link: linkSchema, toSign: z.array(toSignSchema) });
/** What the link's own key signs, in the browser, so that the money goes to the wallet of whoever is signed in and to nobody else. */
export const linkOpenedSchema = z.object({ link: linkSchema, claim: typedDataSchema.nullable() });

/**
 * What became of the call that carried this id, for whoever never got its answer. `not_certain_yet` is no answer: ask again, and make nothing new
 * meanwhile. The same call again, with the same id, is always harmless.
 *
 * - `paid`: the money left the wallet by it. `final: false`: the network could still take its newest blocks back.
 * - `not_paid`: nothing left. `final: false`: it can still be signed, or it was and came back.
 * - `not_certain_yet`: signed, and not in a block that we know, or we can't see the network.
 *
 * `what: null`: nothing was made under this id, so the call never got here. For a repeat this is about all of its payments: `paid` as soon as one left,
 * and `final` only once none of them can change any more. For a link it is about the money going into it. A bill moves nothing by itself.
 */
export const outcomeSchema = z.object({
  id: idSchema,
  what: z.enum(['payment', 'bill', 'repeat', 'link']).nullable(),
  answer: z.enum(['paid', 'not_paid', 'not_certain_yet']),
  final: z.boolean(),
  /** Of a link: where to go on with it. */
  code: z.string().nullable(),
  /** It was signed and then turned down, also long after the press. The signature is gone, so nothing goes unless they sign again. Null: it wasn't. */
  refused: z.object({ code: z.string(), words: z.string() }).nullable().optional(),
});
export type Outcome = z.infer<typeof outcomeSchema>;

/** Where the money lies, and whether we can work. `service` is `off` or `waiting`: what is signed stays signed and goes out later. */
export const standingSchema = z.object({
  coin: z.string(),
  network: z.string(),
  chainId: z.number().int(),
  token: addressSchema,
  service: z.enum(['on', 'off', 'waiting']),
  links: z.boolean(),
  /** A wallet can be paid by its address too. Left out: only people can. */
  addresses: z.literal(true).optional(),
  /** Payments are paused for everybody: nobody is paid, and what is signed waits. An address can still be sent to. Left out: they aren't. */
  stopped: z.literal(true).optional(),
  /** What the wallet lacks for a payment to a partner can come out of savings in the same step. Left out: the wallet pays all of it. */
  fromSavings: z.literal(true).optional(),
  /** We can see the newest blocks. False: whatever isn't final is `unclear`. */
  seesNetwork: z.boolean(),
  asOf: instantSchema.nullable(),
  /** In seconds, how far the newest block that nothing can change lies behind the newest one. So long it usually takes until something is `final`. */
  settlesIn: z.number().int().nullish(),
});

export const overviewSchema = z.object({
  standing: standingSchema,
  /** What others ask of this person, and it isn't answered. */
  toAnswer: z.array(paymentSchema),
  sent: z.array(paymentSchema),
  received: z.array(paymentSchema),
  asked: z.array(paymentSchema),
  bills: z.array(billSchema),
  repeats: z.array(repeatSchema),
  links: z.array(linkSchema),
  /** Dollars that are signed away and haven't left yet, in whichever part of the app, so a screen doesn't offer them a second time. */
  held: sumSchema,
  /** What their wallet can pay with now: what it has without what is signed away, both at one and the same block. Null: nobody can say right now. */
  free: sumSchema.nullish(),
  /**
   * Only where the overview was asked about a wallet that they brought: which one `free` is about, and why nothing can be paid from it. `contract`: it is a
   * contract on this network. `not_connected`: it isn't connected here now. `other_account`: another account here pays from it. `unknown`: nobody can say right now. Left out of it: it can pay.
   */
  wallet: z
    .object({ address: addressSchema, cant: z.enum(['contract', 'not_connected', 'other_account', 'unknown']).optional() })
    .optional(),
  /** The time of the block that `free` was read at. Left out: the service doesn't say it yet. */
  freeAt: instantSchema.nullish(),
  /**
   * What of the last 24 hours is left before they sign, whatever is in the wallet, for words on a page: signing itself decides. `left`: so much goes
   * through, or null without a limit. `limit`: the whole of it, whatever is left. `everybodys`: it is the one everybody begins with, and they set none. `frees`: when more fits again, the first one first, and how much more than before. `off`: they stopped payments, so
   * nothing goes whatever is left. `raise`: how far they can raise it, a day after they ask, and the one that waits already. Null: nobody can say right now.
   */
  day: z
    .object({
      limited: z.boolean(),
      left: sumSchema.nullable(),
      limit: sumSchema.optional(),
      everybodys: z.boolean().optional(),
      frees: z.array(z.object({ from: instantSchema, amount: sumSchema })),
      off: z.boolean().optional(),
      raise: z.object({ to: sumSchema, next: z.object({ day: sumSchema.nullable(), from: instantSchema }).nullable() }).optional(),
    })
    .nullish(),
});
export type Overview = z.infer<typeof overviewSchema>;

/** A single virtual card belongs to the wallet returned by the account directory. */
const cardVersion = z.string().regex(/^(0|[1-9]\d{0,18})$/);
export const walletCardSettingsSchema = z.object({
  perPayment: amountSchema,
  perDay: amountSchema,
  frozen: z.boolean(),
  version: cardVersion,
});
export const walletCardSchema = z.object({
  owner: addressSchema,
  chainId: z.number().int().positive(),
  token: addressSchema,
  guard: addressSchema,
  cardId: hashSchema,
  time: cardVersion,
  pending: z.boolean(),
  current: walletCardSettingsSchema
    .extend({
      /** In the last 24 hours, and from when on some of it doesn't count any more. Left out: nothing counts now, or the service doesn't say it yet. */
      spent: amountSchema,
      frees: instantSchema.optional(),
      sinceConfirmation: amountSchema,
      withoutPin: z.number().int().nonnegative(),
    })
    .nullable(),
});
export const walletCardChangeSchema = walletCardSettingsSchema
  .extend({
    deadline: cardVersion,
    signature: signatureSchema,
  })
  .strict();
export type WalletCardView = z.infer<typeof walletCardSchema>;
export type WalletCardChange = z.infer<typeof walletCardChangeSchema>;
