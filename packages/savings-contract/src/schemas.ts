import { z } from 'zod';

/** Dollars that somebody types: a decimal text with at most 6 decimals. Never a JavaScript number. */
export const amountSchema = z.string().regex(/^(0|[1-9]\d{0,11})(\.\d{1,6})?$/, 'an amount is a decimal text with at most 6 decimals');
/** A sum we report. Wider than what may be asked for, so nothing that is stored can make an answer fail. */
const sumSchema = z.string().regex(/^(0|[1-9]\d{0,19})(\.\d{1,6})?$/);
/** What can also be below zero. */
const gainSchema = z.string().regex(/^-?(0|[1-9]\d{0,19})(\.\d{1,6})?$/);
export const addressSchema = z.string().regex(/^0x[0-9a-fA-F]{40}$/, 'not an address');
export const signatureSchema = z.string().regex(/^0x[0-9a-fA-F]{130}$/, 'not a signature');
/** Made by the app before anything is sent, so a lost answer is asked about under the same id and never repeated. */
export const idSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'not an id');
/** The number of a payment at the dollars. */
export const numberSchema = z.string().regex(/^0x[0-9a-f]{64}$/, 'not a payment number in small letters');
export const instantSchema = z.string().datetime();

/** What the wallet signs (EIP-712), as `eth_signTypedData_v4` takes it. */
export const typedDataSchema = z.object({
  domain: z.object({ name: z.string(), version: z.string(), chainId: z.number().int(), verifyingContract: addressSchema }),
  types: z.record(z.string(), z.array(z.object({ name: z.string(), type: z.string() }))),
  primaryType: z.string(),
  message: z.record(z.string(), z.string()),
});
/**
 * One thing to sign. `plan`: what may be done with their money. `dollars` and `shares`: that our contract may do it. `stop`: that nothing goes in any
 * more, whoever asks for it.
 */
export const partSchema = z.enum(['plan', 'dollars', 'shares', 'stop']);
export type SignPart = z.infer<typeof partSchema>;
export const toSignSchema = z.object({ part: partSchema, typedData: typedDataSchema });
export type ToSign = z.infer<typeof toSignSchema>;
export const signedSchema = z.object({ part: partSchema, signature: signatureSchema });

/**
 * One move between the wallet and the savings.
 *
 * - `sending`: on its way, and in no block that we know.
 * - `arrived`: in a block. The money is there; the network could still take back its newest blocks, so `final` is false.
 * - `done`: it moved, and nothing can change that.
 * - `not_done`: it didn't happen, and we don't send it again. `why` says what stood in its way. While `final` is false, the network has had it and could still
 *   take it; from then on it never will.
 */
export const moveSchema = z.object({
  id: idSchema,
  way: z.enum(['in', 'out']),
  /** `level`: what was more than stays in the wallet, or too little of it. `payment`: for something they pay. `off`: they switched it off. */
  because: z.enum(['level', 'payment', 'off']),
  state: z.enum(['sending', 'arrived', 'done', 'not_done']),
  final: z.boolean(),
  /** What moved. While it is on its way, what is meant to. */
  amount: sumSchema,
  /**
   * `wallet_off`: they have turned off everything that leaves their wallet, so nothing went into savings either. `frozen`: they froze their account,
   * so nothing moves by itself.
   */
  why: z.enum(['pool_short', 'ran_out', 'wallet_off', 'frozen']).nullable(),
  /** What the network took for it. We paid it, never the person. Null: not known yet. */
  fee: z.object({ amount: z.string().regex(/^(0|[1-9]\d*)(\.\d{1,18})?$/), coin: z.string() }).nullable(),
  transaction: z
    .object({
      hash: z.string().regex(/^0x[0-9a-f]{64}$/),
      url: z.string().nullable(),
      /** The block it is in. */
      block: z.string().regex(/^\d+$/).nullish(),
    })
    .nullable(),
  at: instantSchema,
});
export type Move = z.infer<typeof moveSchema>;

/** What they have in savings, all of it read at one block. */
export const holdingSchema = z.object({
  /** What it is worth now. */
  worth: sumSchema,
  /** What can be back in the wallet right now, by one press or for a payment. Never more than the pool can pay this second. */
  canLeaveNow: sumSchema,
  /**
   * Why that is less than what it is worth. `lent_out`: the rest is lent out, and comes back as the borrower repays. `on_its_way`: a part is already
   * coming out. `must_sign`: we can't bring it back before they sign again; they can still go to the pool themselves.
   */
  why: z.enum(['lent_out', 'on_its_way', 'must_sign']).nullable(),
  /**
   * What it has earned since the beginning, to the last millionth: what it is worth, and all that came out, less all that went in. Below zero after a
   * loss. Null: somebody moved shares by hand, so nobody can say.
   */
  earned: gainSchema.nullable(),
  putIn: sumSchema,
  takenOut: sumSchema,
  /** The last time a loan was lost while they had something in it. Everybody in the pool carries a loss by their share. */
  lostAt: instantSchema.nullable(),
});
export type Holding = z.infer<typeof holdingSchema>;

/** What savings bring right now. It changes with what the borrower pays and how much is lent, so it is no promise. */
export const rateSchema = z.object({
  /** In percent for a year, if nothing changed. */
  percent: z.string().regex(/^\d+(\.\d{1,4})?$/),
  /** Who pays it. `practice`: a borrower of ours on the practice network. */
  paidBy: z.enum(['practice', 'borrowers']),
  /** All that lies in the pool, and what of it is lent out now. */
  poolHas: sumSchema,
  poolLent: sumSchema,
});

export const planSchema = z.object({
  /** Stays in the wallet as cash. */
  keep: amountSchema,
  /** No more than this goes into savings. */
  most: amountSchema,
  /** Until then money goes in by itself. Coming out has no end. */
  until: instantSchema,
});
export type SavingsPlan = z.infer<typeof planSchema>;

/**
 * - `off`: nothing goes in, and nothing of theirs is in it.
 * - `starting`: signed, and the network hasn't taken it yet.
 * - `on`.
 * - `stopping`: switched off. Nothing goes in any more, and what is inside comes back as fast as the pool pays.
 * - `must_sign`: it was on, and doesn't put anything in before they sign again. What is inside stays theirs and goes on earning.
 */
export const savingsStateSchema = z.enum(['off', 'starting', 'on', 'stopping', 'must_sign']);
export type SavingsState = z.infer<typeof savingsStateSchema>;

export const overviewSchema = z.object({
  /** The block that everything about money below was read at, and its time by the network's clock. Null: the network can't be seen. */
  asOf: z.object({ block: z.string().regex(/^\d+$/), at: instantSchema }).nullable(),
  /** Whether they have a wallet here that savings can belong to. Without one there are none, and nothing that couldn't be read. */
  wallet: z.boolean(),
  /**
   * They have another wallet since, and their savings lie at this one, the one before it. All of it stays there and comes back there, so none of it can be
   * paid with from the new one, and what this says of a wallet (`free`, `coming`, `spokenFor`) is null. Left out: they lie at the wallet they have now.
   */
  elsewhere: addressSchema.optional(),
  coin: z.string(),
  network: z.string(),
  /** Which dollars these are. What the wallet signs is held against it. */
  dollars: z.object({ chainId: z.number().int(), token: addressSchema }),
  /** Our contract, the pool, and our contract before this one, where somebody may still save. Dollars that go there from the wallet, or come from there, only change their place. */
  at: z.array(addressSchema),
  /** The money there is worth nothing, and the borrower is a program of ours. */
  practice: z.boolean(),
  state: savingsStateSchema,
  plan: planSchema.nullable(),
  /** Off, and they haven't signed yet that nothing goes in any more, by an approval that still runs. We put nothing in all the same. */
  canSignStop: z.boolean(),
  /** What the wallet has, without what is promised to somebody. Null: nobody can say right now. */
  free: sumSchema.nullable(),
  /** The moment of the network's clock that `free` is of. It can be a little later than `asOf`. Null: nobody can say right now. Left out by an older service. */
  freeAt: instantSchema.nullish(),
  /** What is on its way out of savings and surely isn't in `free` yet, so the two can be added up. Null: nobody can say right now. Left out by an older service. */
  coming: sumSchema.nullish(),
  /**
   * What other payments still need, of `free` and of what is coming out of savings together: those that wait for money from savings, and for two minutes
   * from then on those whose money is there and that haven't paid. Each counts in full until its own number is laid aside or gone. It can be more than
   * `free`. Another payment has only what is left. Null: nobody can say right now.
   */
  spokenFor: sumSchema.nullable(),
  /**
   * Of `spokenFor`, what is for which payment, by the number it is signed with. A payment that is looked at again leaves out its own by it, and nobody has to
   * guess how long it is kept. One that was asked for without a number is only in the sum. Null: nobody can say right now. Left out by an older service.
   */
  spokenBy: z.array(z.object({ pays: numberSchema, need: amountSchema })).nullish(),
  /** Null: nobody can say right now. That is never the same as nothing. */
  savings: holdingSchema.nullable(),
  rate: rateSchema.nullable(),
  /**
   * What one of these dollars trades at. `isOne` false: nothing new goes in, because it trades below $0.99 or above $1.01, or (`price` null) nobody has said
   * it lately. What is inside comes out and pays all the same. Left out: nobody can see the network right now, or an older service.
   */
  dollar: z
    .object({
      price: z
        .string()
        .regex(/^-?\d+(\.\d{1,8})?$/)
        .nullable(),
      isOne: z.boolean(),
    })
    .nullish(),
  /** What goes in next, and from when on. `again`: it should have gone in before, and wasn't taken. It never left the wallet. Null: nothing. */
  next: z.object({ amount: sumSchema, from: instantSchema, again: z.boolean() }).nullable(),
  /** The last time something should have gone in, everything that leaves their wallet was turned off. What is inside comes out all the same. */
  walletOff: z.boolean(),
  /**
   * While this says something nothing moves by itself, neither in nor back. `frozen`: they froze their account. `unanswered`: nobody can say right now
   * whether they did. What they ask for themselves, to switch it off or to pay, still brings their money back into their wallet.
   */
  held: z.enum(['frozen', 'unanswered']).nullable(),
  /** For whoever switches it on. */
  offers: z.object({
    /** What lies above their level goes in from then on, because a payment of a moment ago comes first. Null: right after their yes. */
    from: instantSchema.nullable(),
    /** What left the wallet in the last fourteen days, and at least a floor of ours. Null: nobody can say right now. */
    keep: amountSchema.nullable(),
    most: amountSchema,
    /** Less than this never goes in: the network's fee would be more than a week brings. */
    leastMove: amountSchema,
  }),
  /** The newest first. */
  moves: z.array(moveSchema),
  /** Only where the borrower is a program of ours: how it is doing. `dry`: it has borrowed all that was there. Null: nothing to try out here. */
  practiceDay: z.enum(['calm', 'dry']).nullable(),
});
export type Overview = z.infer<typeof overviewSchema>;

/**
 * Money that comes out for a payment.
 *
 * - `enough`: the wallet has it already. Nothing moved.
 * - `coming`: on its way.
 * - `there`: in the wallet. Pay now.
 * - `not_there`: it didn't come and won't under this id. `why` says what stood in its way. Nothing was lost. Said for good: if it lands after all, it lies in
 *   the wallet for whatever they like.
 */
export const fillSchema = z.object({
  id: idSchema,
  need: amountSchema,
  state: z.enum(['enough', 'coming', 'there', 'not_there']),
  move: moveSchema.nullable(),
});
export type Fill = z.infer<typeof fillSchema>;

/** Where a part of a payment lies that takes it out of savings itself, and the most shares it may cost. `name` and `version`: what the pool calls itself in a permit. */
export const fromSavingsSchema = z.object({
  pool: addressSchema,
  name: z.string(),
  version: z.string(),
  mostShares: z.string().regex(/^[1-9]\d{0,77}$/),
});
export type FromSavings = z.infer<typeof fromSavingsSchema>;

/** A day by the clock of UTC. */
export const dayOnlySchema = z.iso.date();
/** Wallet and savings at one block, both as the network itself says them. */
export const dayPointSchema = z.object({
  block: z.string().regex(/^\d+$/),
  at: instantSchema,
  /** The dollars that lie in the wallet itself, promised or not. */
  wallet: sumSchema,
  worth: sumSchema,
  /** These three count from the beginning up to this block. */
  putIn: sumSchema,
  takenOut: sumSchema,
  earned: gainSchema.nullable(),
});
export type DayPoint = z.infer<typeof dayPointSchema>;
/**
 * What a statement of one day begins and ends with. Null: nobody can say, and it is never nothing. Without savings they are zero, and the wallet is
 * read all the same.
 */
export const daySchema = z.object({
  day: dayOnlySchema,
  /** At the last block before the day began, which is where the day before ends. A network that began later is read at its first block. */
  opens: dayPointSchema.nullable(),
  /** At the last block of the day, and of today at the newest one we have read. What moved after `at` isn't in it yet. */
  closes: dayPointSchema.nullable(),
  /** What savings earned between the two. Below zero after a loss. */
  earned: gainSchema.nullable(),
});
export type SavingsDay = z.infer<typeof daySchema>;
