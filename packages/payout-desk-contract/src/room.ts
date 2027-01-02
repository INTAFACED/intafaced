import { z } from 'zod';
import { defineProcedure } from '@intafaced/contracts/procedure';
import {
  addressSchema,
  fields,
  hexSchema,
  lineSchema,
  listInputSchema,
  payoutSummarySchema,
  problemSchema,
  typedDataSchema,
} from './schemas.js';

/**
 * THE DESK AS A ROOM OF THE APP, behind the front door's `/api/firm-payouts`. Every call is one signed-in person's: the account opens the desk, the wallet the
 * app gave it pays, and no key, code or wallet in a request stands for a person. What isn't theirs answers like what isn't there.
 *
 * The second person is named by @name. Whoever names them hears the same answer whether or not anybody is called that, and the link opens for nobody else.
 */
const base = { service: 'svc-payout-desk', transport: 'http', access: { caller: 'signedIn' } } as const;
const INPUT = { 'payout_desk.input_invalid': 'BAD_REQUEST' } as const;
const WHO = { 'payout_desk.sign_in': 'UNAUTHORIZED', 'payout_desk.people_unavailable': 'SERVICE_UNAVAILABLE' } as const;
const WALLET = { 'payout_desk.no_wallet': 'PRECONDITION_FAILED' } as const;
/** They have no desk. */
const DESK = { 'payout_desk.no_desk': 'NOT_FOUND' } as const;
/** There is none, or it is somebody else's. */
const PAYOUT = { 'payout_desk.payout_not_found': 'NOT_FOUND' } as const;
const CHAIN = { 'payout_desk.chain_unavailable': 'SERVICE_UNAVAILABLE', 'payout_desk.not_up_to_date': 'SERVICE_UNAVAILABLE' } as const;
const LIST = { 'payout_desk.list_not_readable': 'BAD_REQUEST' } as const;

/** As somebody types it: with or without the @, in any letters. */
export const nameOfSomebodySchema = z
  .string()
  .max(40)
  .regex(/^\s*@?[a-zA-Z0-9_]{3,32}\s*$/, 'A name has 3 to 32 letters, digits or _.');

export const roomDeskSchema = z.object({
  name: fields.label,
  wallet: addressSchema,
  /** Who signs every payout as well. `joined`: they have opened the link, signed in under that name, and said yes. Null: nobody. */
  approver: z.object({ handle: z.string(), joined: z.boolean(), code: z.string() }).nullable(),
});
export type RoomDesk = z.infer<typeof roomDeskSchema>;

const summarySchema = payoutSummarySchema.pick({
  id: true,
  title: true,
  state: true,
  final: true,
  version: true,
  createdAt: true,
  people: true,
  total: true,
  errors: true,
  warnings: true,
  noteCode: true,
  result: true,
});
export const roomSummarySchema = summarySchema.extend({
  firm: fields.label,
  /** `owner`: it leaves their wallet. `approver`: they sign it as the second person. */
  role: z.enum(['owner', 'approver']),
  /** It waits for the signature of whoever asks. */
  waitsForMe: z.boolean(),
  /** Its owner's signature came here, and the dollars are kept for it or may be: then their own limit for 24 hours counts it already. Only its owner reads it. */
  counted: z.boolean().default(false),
});
export type RoomSummary = z.infer<typeof roomSummarySchema>;

const hash = z.string().regex(/^0x[0-9a-f]{64}$/);
export const roomLineSchema = lineSchema.omit({ receiptUrl: true });
export const roomPayoutSchema = roomSummarySchema.extend({
  problems: z.array(problemSchema),
  lines: z.array(roomLineSchema),
  paysAgainFor: z.string().nullable(),
  /** Null until approval was asked for. */
  approval: z
    .object({
      expiresAt: fields.instant,
      approvers: z.array(z.object({ role: z.enum(['firm', 'second', 'owner']), approvedAt: fields.instant.nullable() })),
    })
    .nullable(),
  /** What the wallet of whoever asks has to sign. Null: nothing now. */
  toSign: typedDataSchema.nullable(),
  /** What `toSign` is made of beside the list, so that the app works out for itself that it is for exactly this list. There whenever `toSign` is. */
  terms: z.object({ payout: z.string().regex(/^0x[0-9a-f]{64}$/), firm: addressSchema, second: addressSchema.nullable() }).nullable(),
  /** Who of this list is also in a payout that was asked for after this one. */
  newer: z.array(z.object({ line: z.number().int().positive(), message: z.string() })),
  /** `frozen`: the account of whoever asks was frozen after they had signed. `stopped`: it was taken back, and it needs a new yes. Nobody reads that somebody else's account is frozen. */
  stoppedBy: z.enum(['frozen', 'stopped']).nullable(),
  /**
   * Dollars that stay kept for a version that doesn't go on, because its owner had signed it: at the latest until what they signed ends. `toStop`: what their
   * wallet signs to have them back now. Null once it has (`stopping`), until the network has taken it for good. `terms`: what the number in it is made of.
   */
  held: z
    .array(
      z.object({
        version: z.number().int().positive(),
        amount: fields.amountOut,
        until: fields.instant,
        stopping: z.boolean(),
        toStop: typedDataSchema.nullable(),
        terms: z.object({ payout: hash, second: addressSchema, ends: z.string().regex(/^\d{1,20}$/), list: hash }),
      }),
    )
    .default([]),
  transaction: hexSchema.nullable(),
});
export type RoomPayout = z.infer<typeof roomPayoutSchema>;

export const roomSchema = z.object({
  limits: z.object({
    people: z.number().int(),
    perPerson: fields.amountOut,
    perPayout: fields.amountOut,
    /** From this much on two people have to approve. */
    twoApproversFrom: fields.amountOut.nullable(),
  }),
  /** Their own. Null: they have none. */
  desk: roomDeskSchema.nullable(),
  /** The firms whose payouts they approve as the second person. `by`: the @name that opened the desk. */
  approvesFor: z.array(z.object({ firm: fields.label, by: z.string() })),
  /** The newest hundred, their own and those they approve. */
  payouts: z.array(roomSummarySchema),
});
export type DeskRoom = z.infer<typeof roomSchema>;

/** `heading`: a first row that names the columns, where the person wrote none and the app put it over their `csv`. Lines are counted without it. */
const roomListSchema = listInputSchema.extend({
  heading: z
    .string()
    .min(1)
    .max(200)
    .regex(/^[^\r\n"]+$/, 'A heading is one line.')
    .optional(),
});
const LINES = { lines: [{ address: '0x1111111111111111111111111111111111111111', amount: '12.5', name: 'Ada' }] };
const SIGNED = `0x${'11'.repeat(65)}`;
const ID = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11';
const id = z.object({ id: z.string() });
const code = z.object({ code: z.string() });
const version = z.number().int().positive();

export const ROOM_READ = defineProcedure({
  ...base,
  name: 'payout_desk.room.read',
  method: 'GET',
  path: '/v1/room',
  refusals: WHO,
  output: roomSchema,
});

/** One desk for each account. Opened again it is the same one, and its name stays. */
export const ROOM_OPEN = defineProcedure({
  ...base,
  name: 'payout_desk.room.open',
  method: 'POST',
  path: '/v1/room/desk',
  refusals: {
    ...INPUT,
    ...WHO,
    ...WALLET,
    'payout_desk.wallet_not_allowed': 'CONFLICT',
    'payout_desk.second_approver_not_allowed': 'BAD_REQUEST',
  },
  input: z.object({ name: fields.label, approver: nameOfSomebodySchema.nullable() }).strict(),
  output: roomDeskSchema,
  samples: [
    { verdict: 'accept', input: { name: 'North Studio', approver: '@sam' } },
    { verdict: 'accept', input: { name: 'North Studio', approver: null } },
    { verdict: 'refuse', input: { name: '', approver: null } },
    { verdict: 'refuse', input: { name: 'North Studio', approver: 'no spaces please' } },
  ],
});

/** Somebody else, while the one before has not joined. Whoever has joined stays: taking them away would take away the second signature. */
export const ROOM_APPROVER = defineProcedure({
  ...base,
  name: 'payout_desk.room.approver',
  method: 'POST',
  path: '/v1/room/desk/approver',
  refusals: {
    ...INPUT,
    ...WHO,
    ...DESK,
    'payout_desk.second_approver_not_allowed': 'BAD_REQUEST',
    'payout_desk.approver_joined': 'CONFLICT',
  },
  input: z.object({ approver: nameOfSomebodySchema.nullable() }).strict(),
  output: roomDeskSchema,
  samples: [
    { verdict: 'accept', input: { approver: 'sam' } },
    { verdict: 'refuse', input: {} },
  ],
});

/** What the second person's link opens. For everybody but the one who was named it is a link that leads nowhere. */
const JOIN = { 'payout_desk.link_not_found': 'NOT_FOUND' } as const;
const joining = z.object({ firm: fields.label, by: z.string(), joined: z.boolean() });
export const ROOM_JOIN_READ = defineProcedure({
  ...base,
  name: 'payout_desk.room.join.read',
  method: 'GET',
  path: '/v1/room/join/:code',
  params: code,
  refusals: { ...WHO, ...JOIN },
  output: joining,
});
export const ROOM_JOIN = defineProcedure({
  ...base,
  name: 'payout_desk.room.join',
  method: 'POST',
  path: '/v1/room/join/:code',
  params: code,
  refusals: { ...INPUT, ...WHO, ...WALLET, ...JOIN },
  input: z.object({}).strict().optional(),
  output: joining,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: { handle: 'sam' } },
  ],
});

/** `id`: made by whoever asks, once for each new list. The same one again is the same payout, so a lost answer makes no second one. */
export const ROOM_PAYOUT_MAKE = defineProcedure({
  ...base,
  name: 'payout_desk.room.payouts.create',
  method: 'POST',
  path: '/v1/room/payouts',
  refusals: { ...INPUT, ...WHO, ...DESK, ...CHAIN, ...LIST, 'payout_desk.idempotency_key_reused': 'CONFLICT' },
  input: z.object({ id: z.string().uuid(), title: fields.label, list: roomListSchema }).strict(),
  output: roomPayoutSchema,
  samples: [
    { verdict: 'accept', input: { id: ID, title: 'January', list: LINES } },
    { verdict: 'refuse', input: { title: 'January', list: LINES } },
  ],
});
export const ROOM_PAYOUT_READ = defineProcedure({
  ...base,
  name: 'payout_desk.room.payouts.read',
  method: 'GET',
  path: '/v1/room/payouts/:id',
  params: id,
  refusals: { ...WHO, ...PAYOUT },
  output: roomPayoutSchema,
});
const CHANGES = { ...INPUT, ...WHO, ...DESK, ...PAYOUT, ...CHAIN, 'payout_desk.not_possible_now': 'CONFLICT' } as const;
export const ROOM_PAYOUT_LIST = defineProcedure({
  ...base,
  name: 'payout_desk.room.payouts.list',
  method: 'POST',
  path: '/v1/room/payouts/:id/list',
  params: id,
  refusals: { ...CHANGES, ...LIST, 'payout_desk.list_changed': 'CONFLICT', 'payout_desk.list_locked': 'CONFLICT' },
  input: z.object({ version, list: roomListSchema }).strict(),
  output: roomPayoutSchema,
  samples: [
    { verdict: 'accept', input: { version: 1, list: LINES } },
    { verdict: 'refuse', input: { list: LINES } },
  ],
});
/** Fixes the list, so that it can be signed. `acceptWarnings`: as many as were read. */
export const ROOM_PAYOUT_ASK = defineProcedure({
  ...base,
  name: 'payout_desk.room.payouts.ask',
  method: 'POST',
  path: '/v1/room/payouts/:id/ask',
  params: id,
  refusals: {
    ...CHANGES,
    'payout_desk.list_changed': 'CONFLICT',
    'payout_desk.list_has_errors': 'CONFLICT',
    'payout_desk.warnings_not_accepted': 'CONFLICT',
    'payout_desk.pays_again': 'CONFLICT',
    /** The second person was named and has not joined yet. */
    'payout_desk.approver_waits': 'CONFLICT',
    'payout_desk.frozen': 'FORBIDDEN',
    'payout_desk.freeze_unknown': 'SERVICE_UNAVAILABLE',
    'payout_desk.stopped': 'SERVICE_UNAVAILABLE',
  },
  input: z.object({ version, acceptWarnings: z.number().int().nonnegative(), payAgainFor: z.string().max(200).optional() }).strict(),
  output: roomPayoutSchema,
  samples: [
    { verdict: 'accept', input: { version: 1, acceptWarnings: 0 } },
    { verdict: 'refuse', input: { version: 1 } },
  ],
});
/**
 * One approval, for whichever part whoever asks has in it. The owner's is the one that takes the dollars: they are kept free for it from that moment, and
 * a no is heard here, before the signature is kept. It goes out when everybody has signed.
 */
export const ROOM_PAYOUT_SIGN = defineProcedure({
  ...base,
  name: 'payout_desk.room.payouts.sign',
  method: 'POST',
  path: '/v1/room/payouts/:id/sign',
  params: id,
  refusals: {
    ...INPUT,
    ...WHO,
    ...PAYOUT,
    ...CHAIN,
    'payout_desk.list_changed': 'CONFLICT',
    'payout_desk.not_possible_now': 'CONFLICT',
    'payout_desk.signature_invalid': 'BAD_REQUEST',
    'payout_desk.frozen': 'FORBIDDEN',
    'payout_desk.freeze_unknown': 'SERVICE_UNAVAILABLE',
    'payout_desk.stopped': 'SERVICE_UNAVAILABLE',
    'payout_desk.not_enough': 'CONFLICT',
    'payout_desk.wallet_off': 'CONFLICT',
    'payout_desk.over_day': 'CONFLICT',
    /** Nobody can say whether the dollars are free. Nothing was kept, and the same call asks again. */
    'payout_desk.money_unseen': 'SERVICE_UNAVAILABLE',
  },
  input: z.object({ version, signature: hexSchema }).strict(),
  output: roomPayoutSchema,
  samples: [
    { verdict: 'accept', input: { version: 1, signature: SIGNED } },
    { verdict: 'refuse', input: { version: 1, signature: 'yes' } },
  ],
});
export const ROOM_PAYOUT_WITHDRAW = defineProcedure({
  ...base,
  name: 'payout_desk.room.payouts.withdraw',
  method: 'POST',
  path: '/v1/room/payouts/:id/withdraw',
  params: id,
  refusals: CHANGES,
  input: z.object({}).strict().optional(),
  output: roomPayoutSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: { all: true } },
  ],
});
/** Their wallet's word that one cancelled version is never paid, and so its dollars are free again. Handed in again it is the same. */
export const ROOM_PAYOUT_STOP = defineProcedure({
  ...base,
  name: 'payout_desk.room.payouts.stop',
  method: 'POST',
  path: '/v1/room/payouts/:id/stop',
  params: id,
  refusals: { ...CHANGES, 'payout_desk.signature_invalid': 'BAD_REQUEST' },
  input: z.object({ version, signature: hexSchema }).strict(),
  output: roomPayoutSchema,
  samples: [
    { verdict: 'accept', input: { version: 1, signature: SIGNED } },
    { verdict: 'refuse', input: { version: 1, signature: 'yes' } },
  ],
});
/** The same list once more as a new version that nobody has signed. The contract pays a payout once, whichever version reaches it. */
export const ROOM_PAYOUT_GO_ON = defineProcedure({
  ...base,
  name: 'payout_desk.room.payouts.goOn',
  method: 'POST',
  path: '/v1/room/payouts/:id/go-on',
  params: id,
  refusals: CHANGES,
  input: z.object({}).strict().optional(),
  output: roomPayoutSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: { version: 1 } },
  ],
});

/** What a desk paid into the wallet of whoever asks, and nothing of the others on the same list. */
export const receivedSchema = z.object({
  /** `<chain>:<transaction>:<number of its log>`, as everywhere in the app: in another list the same one is the same payment. */
  id: z.string().regex(/^\d+:0x[0-9a-f]{64}:\d+$/),
  firm: fields.label,
  title: fields.label,
  amount: fields.amountOut,
  at: fields.instant,
});
export type ReceivedFromDesk = z.infer<typeof receivedSchema>;
/** What the desk of whoever asks paid, by its transaction, so that the list of their money says what it was. */
export const paidByDeskSchema = z.object({
  id: fields.id,
  transaction: z.string().regex(/^0x[0-9a-f]{64}$/),
  title: fields.label,
  people: z.number().int().positive(),
  firm: fields.label.optional(),
  /** What nobody could take, and came back to the desk's own wallet in one piece. Null: everybody got theirs. Missing: the service is older than this. */
  back: fields.amountOut.nullable().optional(),
});
export type PaidByDesk = z.infer<typeof paidByDeskSchema>;
export const ROOM_MOVED = defineProcedure({
  ...base,
  name: 'payout_desk.room.moved',
  method: 'GET',
  path: '/v1/room/moved',
  refusals: WHO,
  /** The newest 200 of each. */
  output: z.object({ received: z.array(receivedSchema), paid: z.array(paidByDeskSchema) }),
});
