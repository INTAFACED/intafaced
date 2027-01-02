import {
  addressSchema,
  amountSchema,
  idSchema,
  instantSchema,
  signatureSchema,
  signedSchema,
  titleSchema,
  toSignSchema,
  transactionSchema,
} from '@intafaced/personal-pay-contract';
import type { ToSign } from '@intafaced/personal-pay-contract';
import { z } from 'zod';

export { TEST_NETWORKS, type Signed, type ToSign } from '@intafaced/personal-pay-contract';

/** A sum we report. Wider than what may be asked for, so nothing that is stored can make an answer fail. */
const sumSchema = z.string().regex(/^(0|[1-9]\d{0,19})(\.\d{1,6})?$/);
/** In every address of a page. It opens what is asked for and nothing about who paid. */
export const codeSchema = z.string().regex(/^[A-Za-z0-9_-]{12,40}$/, 'not a code');
/** Whoever buys without an account proves with this that a purchase is theirs. Their browser makes it, and we keep only its hash. */
export const BUYER_KEY_HEADER = 'x-get-paid-key';
export const buyerKeySchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'not a key');

/** `minute` is a month of one minute. Only a practice network has it. */
export const everySchema = z.enum(['month', 'week', 'minute']);
export type Every = z.infer<typeof everySchema>;
/** The very first of those minutes lasts so many: whoever tries it has to open the chat and join in that time. */
export const FIRST_MINUTES = 3;
/** Signed at the start, one payment for each month. The money stays in the buyer's wallet until its day. */
export const MOST_MONTHS = 12;
/** Whoever pays from an exchange has so long until the money is at the address that their page made for it. */
export const ADDRESS_WAITS_SECONDS = { month: 259_200, week: 86_400, minute: 900, once: 259_200 } as const satisfies Record<
  Every | 'once',
  number
>;
export const MOST_LINES = 30;
export const MOST_BROUGHT = 500;

export const chatSchema = z.enum(['telegram', 'discord']);
export type Chat = z.infer<typeof chatSchema>;

export const lineSchema = z.object({ words: titleSchema, count: z.number().int().min(1).max(9_999), each: amountSchema });

/**
 * A group or a channel of a leader, with our doorman in it.
 * - `waits`: the leader hasn't let the doorman in yet. `door` is where they do.
 * - `ready`: the doorman can let people in and out.
 * - `trouble`: it can't, and `says` is what to do. Nobody is charged meanwhile.
 */
export const groupSchema = z.object({
  id: idSchema,
  chat: chatSchema,
  title: z.string().nullable(),
  state: z.enum(['waits', 'ready', 'trouble']),
  says: z.string().nullable(),
  door: z.string().nullable(),
  /** A Telegram channel can't be told who its leader is. There they open the doorman here first and let it in themselves afterwards. */
  channelDoor: z.string().nullable(),
  createdAt: instantSchema,
});
export type Group = z.infer<typeof groupSchema>;

/**
 * What a leader asks money for. `once`: as often as somebody buys it. `invoice`: once, by whoever it is for. `sale`: once, by whoever stands at the till,
 * and only for some minutes. `member`: again and again, with a place in a group if there is one.
 */
export const offerSchema = z.object({
  id: idSchema,
  code: codeSchema,
  kind: z.enum(['once', 'invoice', 'member', 'sale']),
  title: z.string(),
  amount: sumSchema,
  every: everySchema.nullable(),
  freeDays: z.number().int(),
  group: groupSchema.nullable(),
  /** `open`: anybody can buy. `closed`: nobody new, and whoever is a member stays one. `ended`: nobody is charged any more. */
  state: z.enum(['open', 'closed', 'ended']),
  invoice: z.object({ number: z.string(), to: z.string(), lines: z.array(lineSchema), dueAt: instantSchema, paid: z.boolean() }).nullable(),
  /** The name over the door. Null: the seller goes by their own. */
  shop: z.string().nullable(),
  /** After this nobody can pay it any more. */
  dueAt: instantSchema.nullable(),
  /** Of what is paid only once: whether it is. */
  paid: z.boolean(),
  /** Where its payments go. */
  wallet: addressSchema.optional(),
  /** Their wallet has signed it. */
  signed: z.boolean().optional(),
  /** Its seller is paid into another wallet by now, so nobody new can pay it. */
  moved: z.literal(true).optional(),
  /** People who are in now, or who paid once. */
  members: z.number().int(),
  got: sumSchema,
  createdAt: instantSchema,
});
export type Offer = z.infer<typeof offerSchema>;

/**
 * What a leader made with a wallet that they trade with, from the exchange's own public lists (svc-trader-record). We ask for all of it, so nobody
 * leaves out a bad month, and it is read again every week.
 */
export const tradingSchema = z.object({
  address: addressSchema,
  from: instantSchema,
  to: instantSchema,
  /** From the first deposit on. False: before `from` the exchange has nothing that can be checked. */
  whole: z.boolean(),
  /** Dollars and cents on perps, less every fee, with what is still open at its last price. A loss is below zero. */
  made: z.string().regex(/^-?\d+(\.\d{1,2})?$/),
  /** Of the whole record, with every trade: `#<this>` on the page of svc-trader-record. */
  record: z.string().regex(/^[\w-]{1,40}$/),
  /** Of the made-up leader. */
  madeUp: z.boolean(),
});
export type Trading = z.infer<typeof tradingSchema>;
/**
 * The same as its leader sees it. `none`: they show nothing. `failed`: there is nothing to show now, and `says` says why. It is tried again by itself.
 */
export const myTradingSchema = z.object({
  state: z.enum(['none', 'reading', 'shown', 'failed']),
  /** Their own name, which their trading wallet signs. Null: we don't know it yet. */
  leader: z.string().nullable(),
  address: addressSchema.nullable(),
  says: z.string().nullable(),
  /** About how long the reading still takes. Null: nobody can say yet. */
  minutesLeft: z.number().int().nullable(),
  shown: tradingSchema.nullable(),
});
export type MyTrading = z.infer<typeof myTradingSchema>;

/** Who is paid, as whoever pays sees it. `since`: when this leader began to get paid here. `trading`: only on the page of something they sell. */
export const leaderSchema = z.object({
  handle: z.string().nullable(),
  since: instantSchema,
  wallet: addressSchema,
  trading: tradingSchema.nullable(),
});

/** Where the money moves, and in which coin. A wallet signs for this and nothing else. */
export const networkSchema = z.object({ name: z.string(), chainId: z.number().int(), token: addressSchema, coin: z.string() });

/** What a link opens, for anybody who has it. Nothing in it says who bought. */
export const pageSchema = z.object({
  code: codeSchema,
  kind: offerSchema.shape.kind,
  title: z.string(),
  amount: sumSchema,
  every: everySchema.nullable(),
  freeDays: z.number().int(),
  months: z.number().int(),
  leader: leaderSchema,
  group: z.object({ chat: chatSchema, title: z.string().nullable(), ready: z.boolean() }).nullable(),
  invoice: z.object({ number: z.string(), to: z.string(), lines: z.array(lineSchema), dueAt: instantSchema }).nullable(),
  shop: z.string().nullable(),
  dueAt: instantSchema.nullable(),
  /** Of an order of a web shop: where whoever has paid goes on. It lies at the shop itself. */
  backTo: z.object({ shop: z.string(), url: z.string() }).nullable().optional(),
  /** Why nothing can be bought now. Null: it can. `busy`: somebody has signed to pay it, and it hasn't come yet. `moved`: its seller is paid into another wallet now. `paused`: its seller takes no payments for now. */
  shut: z.enum(['closed', 'ended', 'paid', 'busy', 'overdue', 'door', 'service', 'moved', 'paused']).nullable(),
  /** With `busy`, where the buyer sends it: until then it is kept for whoever signed. Null: nobody can say. */
  busyUntil: instantSchema.nullable().optional(),
  /** With `busy`, where nobody is paying any more: a card's payment was refused, and its number can be used until then. Whose no it was isn't said. */
  freeAt: instantSchema.nullable().optional(),
  /** With `busy`: from about when the next one can pay, because nothing of that payment can arrive any more. With `busyUntil` its time isn't over yet, without it is. Null: nobody can say, or nobody can pay it then. */
  opensAt: instantSchema.nullable().optional(),
  network: networkSchema,
  /** `buyer`: whoever pays without an account sends it from their own wallet, and pays the network's fee. Otherwise we do both. */
  sends: z.enum(['us', 'buyer']).optional(),
  /** What the seller's wallet signed about this page (`offerData`). Null: nothing. */
  signed: signatureSchema.nullable().optional(),
  /** Whoever has no wallet can try it with one that this page makes. Only where the money isn't real. */
  practice: z.boolean(),
});
export type Page = z.infer<typeof pageSchema>;

/**
 * - `to_sign`: made, and nobody signed it.
 * - `held`: signed, and not sent on purpose. `why` says what it waits for. Nothing has left.
 * - `planned`: signed for a time that hasn't begun. With `paused` nobody has agreed to it yet, and it may still be refused.
 * - `sending`: on its way.
 * - `arrived`: in a block. The network could still take back its newest blocks, so `final` is false.
 * - `paid`: there for good.
 * - `stopping`: taken back, and until that is certain it can still be paid.
 * - `stopped`, `missed`: it never left, and it can't any more.
 * - `unclear`: we can't see the network right now. Conclude nothing.
 */
export const paymentStateSchema = z.enum([
  'to_sign',
  'held',
  'planned',
  'sending',
  'arrived',
  'paid',
  'stopping',
  'stopped',
  'missed',
  'unclear',
]);
export type PaymentState = z.infer<typeof paymentStateSchema>;
/** `seat`: until they are in. `door`: the doorman can't work. `left`: they went out of the group themselves. `price`: it costs less now. `money`: the wallet is short. `paused`: nobody can say right now whether the account of whoever pays is frozen, or whether its wallet can promise it. `sent`: it was on its way when they said stop, so it can still arrive. `ours`: we couldn't take it in time, so that time costs nothing. `stray`: it came without a yes here, so it bought nothing and the seller can give it back. `funds`: it goes once the money has come to its address. `frozen`: it fell due while the account of whoever pays was frozen, so it never goes by itself any more. With `to_sign` they can still pay it by a new yes. `yours`: signed, and it goes once their own wallet sends it. */
export const whySchema = z.enum([
  'seat',
  'door',
  'left',
  'price',
  'money',
  'final',
  'service',
  'paused',
  'sent',
  'ours',
  'stray',
  'funds',
  'frozen',
  'yours',
]);
export type Why = z.infer<typeof whySchema>;
/** What it was paid with. A card has no wallet and no transaction: whoever keeps the cards says what became of it. */
export const howSchema = z.enum(['wallet', 'card']);
export type How = z.infer<typeof howSchema>;
export const paymentSchema = z.object({
  id: idSchema,
  how: howSchema,
  /** The first is 1. */
  n: z.number().int(),
  amount: sumSchema,
  state: paymentStateSchema,
  why: whySchema.nullable(),
  final: z.boolean(),
  /** It had arrived, and the network took it back. It isn't paid, and `state` says what becomes of it now. */
  undone: z.literal(true).optional(),
  /** The card said no, so nothing was paid and we never send it. Until `payBefore` the sale is kept all the same. Left out: nobody has said no. */
  refused: z.literal(true).optional(),
  startsAt: instantSchema,
  /** After this nobody can take it any more. */
  payBefore: instantSchema,
  covers: z.object({ from: instantSchema, until: instantSchema }).nullable(),
  transaction: transactionSchema.nullable(),
  /** When it arrived. `final` says whether that is certain. */
  paidAt: instantSchema.nullable(),
  /** What went back of it, and what is on its way back. */
  back: sumSchema,
  backComing: sumSchema,
  /** When the last part of it was back in their wallet for good. Null: nothing is, yet. */
  backAt: instantSchema.nullable(),
  /** So much its seller has signed to give back, and it hasn't left. It leaves once this payment is `final`. Left out: nothing. */
  backAgreed: sumSchema.optional(),
  /** We take all of that there, so its seller has nothing left to do. Left out: their own wallet still has to send it. */
  backByUs: z.literal(true).optional(),
  /** About when it is final, by how far behind the network is with that now. Left out: it is final, or nobody can say. */
  finalAt: instantSchema.optional(),
});
export type Payment = z.infer<typeof paymentSchema>;

/** Where somebody stands at the door of a group. `link`: they open the chat. `ask`: the doorman knows them, and they haven't asked to join yet. */
export const seatSchema = z.object({
  chat: chatSchema,
  title: z.string().nullable(),
  state: z.enum(['link', 'ask', 'in', 'out', 'left', 'refused']),
  /** What to open next. */
  door: z.string().nullable(),
});
export type Seat = z.infer<typeof seatSchema>;

/** What somebody reads who came back from a chat. `link`: where the group is. `code`: the page they joined on. `group`: the leader's own. */
export const arrivedSchema = z.object({
  says: z.string(),
  link: z.string().nullable(),
  code: codeSchema.nullable(),
  group: idSchema.nullable(),
});
export type Arrived = z.infer<typeof arrivedSchema>;

/** What is left at the address of a purchase goes on to wherever its owner says. */
export const restSchema = z.object({
  id: idSchema,
  to: addressSchema,
  amount: sumSchema,
  state: paymentStateSchema,
  why: whySchema.nullable(),
  final: z.boolean(),
  transaction: transactionSchema.nullable(),
});
export type Rest = z.infer<typeof restSchema>;
/** An address that a page made for one purchase, for whoever pays from an exchange. Only that browser can sign for it, and we never can. */
export const ownAddressSchema = z.object({
  wallet: addressSchema,
  /** What lies there now. Null: we can’t see the network. */
  has: sumSchema.nullable(),
  /** So much has still to come for the next payment, whenever that is. */
  misses: sumSchema,
  /** Until when the first payment waits for it. Null: it has come, or it is too late. */
  until: instantSchema.nullable(),
  /** So much of it is for nothing that is signed, so it can go on. */
  rest: sumSchema,
  /** The newest first. */
  sent: z.array(restSchema),
});
export type OwnAddress = z.infer<typeof ownAddressSchema>;

/** What somebody bought, as they see it themselves. */
export const purchaseSchema = z.object({
  id: idSchema,
  code: codeSchema,
  title: z.string(),
  kind: offerSchema.shape.kind,
  leader: leaderSchema,
  amount: sumSchema,
  every: everySchema.nullable(),
  /**
   * - `to_sign`: nothing has been signed.
   * - `to_fund`: signed, and the money has still to come to the address that was made for it. It buys nothing until then.
   * - `door`: signed, and charged once they are in.
   * - `going`: the money is on its way.
   * - `on`: paid, or free for now.
   * - `short`: this month isn't paid yet, and they are still in until `outAt`. With `asks: 'cheaper'` it only waits for the lower price to be signed.
   * - `paused`: signed, and kept back though the money is there: their account is frozen, or something can't be asked right now. They are still in.
   * - `ends`: they said stop. They stay until `paidUntil`.
   * - `over`: nothing goes any more.
   */
  state: z.enum(['to_sign', 'to_fund', 'door', 'going', 'on', 'short', 'paused', 'ends', 'over', 'unclear']),
  paidUntil: instantSchema.nullable(),
  outAt: instantSchema.nullable(),
  /** The next payment that will go by itself, and whether it is soon enough to say so. */
  next: z.object({ at: instantSchema, amount: sumSchema, soon: z.boolean() }).nullable(),
  /** One question at a time. `cheaper`: sign the lower price. `again`: the last signed month is near. `stop`: they left the group. */
  asks: z.enum(['skipped', 'cheaper', 'again', 'stop']).nullable(),
  /** What their own trading has earned the leader and takes off their next month. */
  off: sumSchema,
  /** So many days are free before its first payment. They are given once, so it can be none where the page still says some. */
  freeDays: z.number().int().min(0).optional(),
  /** Nothing is signed any more, because their wallet couldn't promise it: what to tell them. They can sign again. */
  refused: z.string().nullable().optional(),
  seat: seatSchema.nullable(),
  payments: z.array(paymentSchema),
  /** Null: it is paid from a wallet or by card, or nobody has shown yet that the wallet is theirs. */
  address: ownAddressSchema.nullable(),
  /** `door`: another account of theirs in the chat gets a new door. `send`: their own wallet can send it now. */
  can: z.array(z.enum(['sign', 'stop', 'renew', 'stay', 'door', 'send'])),
  createdAt: instantSchema,
});
export type Purchase = z.infer<typeof purchaseSchema>;
export const purchaseToSignSchema = z.object({ purchase: purchaseSchema, toSign: z.array(toSignSchema) });
/**
 * What a wallet signs to open its purchase in another browser. It names the one browser that asked, so nobody else can do anything with it, and no token
 * knows it: it moves nothing. `at` is in seconds.
 */
export const FIND_LASTS_SECONDS = 600;
export const findData = (it: {
  wallet: string;
  code: string;
  browser: string;
  at: number;
  network: Page['network'];
}): ToSign['typedData'] => ({
  domain: { name: 'INTAFACED Get paid', version: '1', chainId: it.network.chainId, verifyingContract: it.network.token },
  types: {
    EIP712Domain: [
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      { name: 'chainId', type: 'uint256' },
      { name: 'verifyingContract', type: 'address' },
    ],
    OpenPurchase: [
      { name: 'what', type: 'string' },
      { name: 'wallet', type: 'address' },
      { name: 'link', type: 'string' },
      { name: 'browser', type: 'string' },
      { name: 'at', type: 'uint256' },
    ],
  },
  primaryType: 'OpenPurchase',
  message: {
    what: 'Open here what I bought by this link. This moves no money.',
    wallet: it.wallet.toLowerCase(),
    link: it.code,
    browser: it.browser,
    at: String(it.at),
  },
});
/**
 * What a wallet signs before it pays real money by a link, once in each browser: that whoever asks has it. It moves nothing, and opens nothing that was
 * bought before.
 */
export const proveData = (it: Parameters<typeof findData>[0]): ToSign['typedData'] => {
  const { message, ...data } = findData(it);
  return { ...data, message: { ...message, what: 'I want to pay by this link, and this wallet is mine. This moves no money.' } };
};
/** The same time for a trading wallet's word that it is this leader's. It names them, so nobody else can show it as their own. */
export const tradingData = (it: { wallet: string; leader: string; at: number; network: Page['network'] }): ToSign['typedData'] => ({
  domain: { name: 'INTAFACED Get paid', version: '1', chainId: it.network.chainId, verifyingContract: it.network.token },
  types: {
    EIP712Domain: [
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      { name: 'chainId', type: 'uint256' },
      { name: 'verifyingContract', type: 'address' },
    ],
    ShowTrading: [
      { name: 'what', type: 'string' },
      { name: 'wallet', type: 'address' },
      { name: 'leader', type: 'string' },
      { name: 'at', type: 'uint256' },
    ],
  },
  primaryType: 'ShowTrading',
  message: {
    what: 'Show everybody on my page what I made or lost with this wallet. This moves no money.',
    wallet: it.wallet.toLowerCase(),
    leader: `@${it.leader}`,
    at: String(it.at),
  },
});
/** What a wallet signs to be the one that somebody is paid into. Names them, so that nobody puts a wallet of somebody else's in. It moves nothing. */
export const paidIntoData = (it: {
  wallet: string;
  seller: string;
  at: number;
  network: Pick<Page['network'], 'chainId' | 'token'>;
}): ToSign['typedData'] => ({
  domain: { name: 'INTAFACED Get paid', version: '1', chainId: it.network.chainId, verifyingContract: it.network.token },
  types: {
    EIP712Domain: [
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      { name: 'chainId', type: 'uint256' },
      { name: 'verifyingContract', type: 'address' },
    ],
    PayInto: [
      { name: 'what', type: 'string' },
      { name: 'wallet', type: 'address' },
      { name: 'seller', type: 'string' },
      { name: 'at', type: 'uint256' },
    ],
  },
  primaryType: 'PayInto',
  message: {
    what: 'Pay what I sell into this wallet. This moves no money.',
    wallet: it.wallet.toLowerCase(),
    seller: `@${it.seller}`,
    at: String(it.at),
  },
});
/**
 * What the wallet of before signs so that the next one counts at once. It names that one change (`ask`) and both wallets, so a yes to one is never a yes to
 * another. It moves nothing.
 */
export const agreeData = (it: {
  ask: string;
  from: string;
  wallet: string;
  seller: string;
  network: Pick<Page['network'], 'chainId' | 'token'>;
}): ToSign['typedData'] => ({
  domain: { name: 'INTAFACED Get paid', version: '1', chainId: it.network.chainId, verifyingContract: it.network.token },
  types: {
    EIP712Domain: [
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      { name: 'chainId', type: 'uint256' },
      { name: 'verifyingContract', type: 'address' },
    ],
    AgreeToPayInto: [
      { name: 'what', type: 'string' },
      { name: 'from', type: 'address' },
      { name: 'to', type: 'address' },
      { name: 'seller', type: 'string' },
      { name: 'change', type: 'string' },
    ],
  },
  primaryType: 'AgreeToPayInto',
  message: {
    what: 'Pay what I sell into the new wallet from now on, and no longer into this one. This moves no money.',
    from: it.from.toLowerCase(),
    to: it.wallet.toLowerCase(),
    seller: `@${it.seller}`,
    change: it.ask,
  },
});
/** Another wallet that they asked to be paid into. Until `counts` the one of before is paid, and only then this one. */
export const nextWalletSchema = z.object({
  id: idSchema,
  wallet: addressSchema,
  own: z.boolean(),
  askedAt: instantSchema,
  counts: instantSchema,
});
/**
 * Where what they sell is paid. `own`: a wallet that they brought, and not the one that the app gave them. Null: they have none yet. `seller`: the name that
 * a wallet signs for (`paidIntoData`). Null: nobody can look it up now.
 */
export const paidIntoSchema = z.object({
  wallet: addressSchema.nullable(),
  own: z.boolean(),
  seller: z.string().nullable(),
  /** The money is real here, so their links pay a wallet of their own or none. */
  ownOnly: z.literal(true).optional(),
  next: nextWalletSchema.optional(),
  /** Since when they let none of their links take a payment. */
  pausedAt: instantSchema.optional(),
});
export type PaidInto = z.infer<typeof paidIntoSchema>;
/** What a seller's wallet signs about something they sell, so that a page can check where the money goes, how much it is and for what. It moves nothing. */
export const offerData = (it: {
  wallet: string;
  code: string;
  title: string;
  amount: string;
  network: Pick<Page['network'], 'chainId' | 'token'>;
}): ToSign['typedData'] => ({
  domain: { name: 'INTAFACED Get paid', version: '1', chainId: it.network.chainId, verifyingContract: it.network.token },
  types: {
    EIP712Domain: [
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      { name: 'chainId', type: 'uint256' },
      { name: 'verifyingContract', type: 'address' },
    ],
    AskForMoney: [
      { name: 'what', type: 'string' },
      { name: 'wallet', type: 'address' },
      { name: 'link', type: 'string' },
      { name: 'title', type: 'string' },
      { name: 'amount', type: 'string' },
    ],
  },
  primaryType: 'AskForMoney',
  message: {
    what: 'I ask for this amount by this link, to this wallet. This moves no money.',
    wallet: it.wallet.toLowerCase(),
    link: it.code,
    title: it.title,
    amount: it.amount,
  },
});
/** What a wallet hands to the token itself: the payment that it has signed, and nothing else. */
export const toSendSchema = z.object({
  payment: idSchema,
  chainId: z.number().int(),
  to: addressSchema,
  data: z.string().regex(/^0x[0-9a-fA-F]+$/),
});
export type ToSend = z.infer<typeof toSendSchema>;
export const wordsSchema = z.object({ toSign: z.array(toSignSchema) });
/** Whoever signs the next months before the last ones are over holds both, and takes back or signs anew all of them at once. */
export const signaturesSchema = z
  .array(signedSchema)
  .min(1)
  .max(2 * MOST_MONTHS);

/** A member as their leader sees them. Never a wallet's balance, and never what they do elsewhere. */
export const memberSchema = z.object({
  id: idSchema,
  offer: idSchema,
  name: z.string(),
  /** Moved over by the leader with a day until which they have paid. */
  brought: z.boolean(),
  state: purchaseSchema.shape.state,
  seat: seatSchema.shape.state.nullable(),
  paidUntil: instantSchema.nullable(),
  outAt: instantSchema.nullable(),
  /** For somebody who was brought and hasn't signed yet: what the leader sends them. */
  invite: codeSchema.nullable(),
  payments: z.array(paymentSchema),
  joinedAt: instantSchema,
});
export type Member = z.infer<typeof memberSchema>;

/** Money that goes back to whoever paid. The leader signs it; it goes once the payment itself can't be undone. */
export const backSchema = z.object({
  id: idSchema,
  payment: idSchema,
  amount: sumSchema,
  to: z.string(),
  state: paymentStateSchema,
  why: whySchema.nullable(),
  final: z.boolean(),
  transaction: transactionSchema.nullable(),
  createdAt: instantSchema,
});
export type Back = z.infer<typeof backSchema>;
export const backToSignSchema = z.object({ back: backSchema, toSign: z.array(toSignSchema) });

/** One line of what came in: a payment, with who it is from and what for. */
export const cameSchema = z.object({
  id: idSchema,
  member: idSchema,
  from: z.string(),
  how: howSchema,
  /** The wallet it came from, as the network shows it to everybody. What is given back goes there. Null: it was paid by card. */
  wallet: addressSchema.nullable(),
  /** Of a card: the number under which it can be given back at the till. Null: it came from a wallet. */
  ref: z.string().nullable(),
  for: z.string(),
  kind: offerSchema.shape.kind,
  /** An order of a web shop, which the till doesn't offer again. Left out by a service that doesn't know of them. */
  web: z.boolean().optional(),
  /** Sold at the till of a shop with cashiers, which has it in a book of its own. Left out by a service that doesn't know of them. */
  till: z.boolean().optional(),
  code: codeSchema,
  amount: sumSchema,
  back: sumSchema,
  backComing: sumSchema,
  /** When the last part of it was back in their wallet for good. Null: nothing is, yet. */
  backAt: instantSchema.nullable(),
  at: instantSchema,
  final: z.boolean(),
  /** Whoever paid sent it by themselves, and the seller said what it was for. It may have come from an exchange, which takes nothing back. */
  byHand: z.literal(true).optional(),
  transaction: transactionSchema.nullable(),
  /** Nobody said yes to it here: somebody sent it by themselves. It bought nothing, and it can go back. */
  stray: z.boolean(),
  /** What can still be given back. */
  left: sumSchema,
  /** About when it is final, by how far behind the network is with that now. Left out: it is final, or nobody can say. */
  finalAt: instantSchema.optional(),
  /**
   * Refunds that the seller has signed and that haven't left. They leave once this is final, and until then each can be cancelled. `short`: their wallet has
   * less than that now, so it waits for the money. Left out: none.
   */
  waiting: z.array(z.object({ back: idSchema, amount: sumSchema, short: z.literal(true).optional() })).optional(),
  /** What goes back is sent by the seller's own wallet, and only once the payment is final. Left out: they only sign it, and we send it. */
  ownBack: z.literal(true).optional(),
  /** A refund that the seller has signed and their wallet hasn't sent. `over`: its time is up, and what it was for is free again within minutes. */
  toSend: z
    .object({ back: idSchema, amount: sumSchema, until: instantSchema, over: z.boolean(), from: addressSchema.optional() })
    .nullable()
    .optional(),
});
export type Came = z.infer<typeof cameSchema>;
/**
 * A refund that its seller has signed and that hasn't left their wallet. `until`: after that it can't be sent any more and has to be started again. `final`:
 * the sale can't be undone, so it may leave now. `from`: the wallet it leaves.
 */
export const backWaitsSchema = z.object({
  back: idSchema,
  payment: idSchema,
  code: codeSchema,
  amount: sumSchema,
  until: instantSchema,
  final: z.boolean(),
  from: addressSchema,
});
export type BackWaits = z.infer<typeof backWaitsSchema>;
/** What had come, and the network took back. It counts nowhere, and whoever sold it was told that it is paid. `again`: it is being sent once more. */
export const undoneSchema = cameSchema
  .pick({ id: true, for: true, kind: true, code: true, amount: true })
  .extend({ at: instantSchema, again: z.boolean() });
export type Undone = z.infer<typeof undoneSchema>;
/** The owner of a shared card said no to it. Before this nobody can pay the same code, because the refused payment could still be used. */
const refusedUntil = instantSchema.nullish();
/** Dollars that came to the wallet by themselves. `same`: exactly what this one costs. Which sale it was for only the seller says. */
export const looseSchema = z.object({
  tx: z.string().regex(/^0x[0-9a-f]{64}$/),
  /** Which one of that transaction's payments to this wallet. */
  log: z.number().int().nonnegative(),
  from: addressSchema,
  amount: sumSchema,
  at: instantSchema,
  same: z.boolean(),
  transaction: transactionSchema.nullable(),
});
export type Loose = z.infer<typeof looseSchema>;
/** So many transfers that came by themselves and stand beside no link, only beside this sale (`saleSchema.loose`). */
export const handsSchema = z.object({ code: codeSchema, title: z.string(), count: z.number().int().positive() });
export type Hands = z.infer<typeof handsSchema>;
/** One sale, or anything else that is sold by a link, with every payment of it, however long ago. */
export const saleSchema = z.object({
  offer: offerSchema,
  came: z.array(cameSchema),
  undone: z.array(undoneSchema).optional(),
  /** What came to this wallet since, and may have been meant for it. */
  loose: z.array(looseSchema).optional(),
  refusedUntil,
});
export type Sale = z.infer<typeof saleSchema>;

/**
 * One movement of money in a seller's book, as it stands in a file for their accountant. A payment is one line and every refund of it is another, each on
 * the day it moved, so a refund in May of a sale in April stands in May.
 */
export const bookLineSchema = z.object({
  /** The payment's id, or the refund's own. */
  id: idSchema,
  /** `other`: somebody sent it without a purchase. */
  did: z.enum(['sale', 'refund', 'other']),
  at: instantSchema,
  for: z.string(),
  /** The name over the door of the till or web shop it was sold in. Null: their own. */
  shop: z.string().nullable(),
  /** The number of the invoice. */
  invoice: z.string().nullable(),
  /** Who paid, or got it back. */
  who: z.string(),
  how: howSchema,
  amount: sumSchema,
  /** Of a refund: the payment it belongs to. */
  of: idSchema.nullable(),
  /** False: it is in a block, and for some minutes the network could still take it back. */
  final: z.boolean(),
  transaction: z.string().nullable(),
});
export type BookLine = z.infer<typeof bookLineSchema>;
/** `net` is `got` less `back`, and each is the sum of its lines to the last unit. The first line is the oldest. */
export const bookSchema = z.object({
  from: instantSchema,
  to: instantSchema,
  lines: z.array(bookLineSchema),
  got: sumSchema,
  back: sumSchema,
  net: z.string().regex(/^-?\d+(\.\d+)?$/),
});
export type Book = z.infer<typeof bookSchema>;

/**
 * What a transaction of theirs was, so that a list of what moved in their wallet says a name and not only an address. `did`: `sold` and `bought` are the
 * payment, `gave_back` and `got_back` what went back of one, each as whoever asks sees it. Paid with a shared card, only the card's owner `got_back`.
 */
export const movedSchema = z.object({
  hash: z.string(),
  did: z.enum(['sold', 'bought', 'gave_back', 'got_back']),
  /** Who stands at the other end. Null: nobody has said a name. */
  who: z.string().nullable(),
  for: z.string(),
  /** Only where whoever asks paid it and `got_back`: of which payment, how much as the network showed it, and when. */
  back: z.object({ of: idSchema, amount: sumSchema, at: instantSchema }).optional(),
  /** Only where whoever asks `bought` something once, straight from their own wallet. One with a card is kept with the cards, a membership with theirs. */
  paid: z.object({ id: idSchema, amount: sumSchema, at: instantSchema, final: z.boolean() }).optional(),
});
export type MovedFor = z.infer<typeof movedSchema>;

/** What a card counts in: whole cents. */
const centsSchema = z.string().regex(/^(0|[1-9]\d{0,11})(\.\d{1,2})?$/, 'not whole cents');
/** Whoever keeps the cards names each payment, and each time money goes back, with a number of their own. */
export const refSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/, 'not a ref');
export { centsSchema };
/** A sale as whoever keeps the cards sees it. `held`: nobody else can pay it until they have said how it ended. That time has no end of its own. */
export const cardSaleSchema = z.object({
  ref: refSchema,
  /** `Came.id` and `Payment.id` of the same payment. */
  payment: idSchema,
  state: z.enum(['held', 'paid', 'declined']),
  code: codeSchema,
  amount: sumSchema,
  /** How much of it has gone back. */
  back: sumSchema,
  title: z.string(),
  shop: z.string().nullable(),
  until: instantSchema,
  /** Whose sale it is. Nobody else is told. */
  seller: z.string(),
});
export type CardSale = z.infer<typeof cardSaleSchema>;
/** One sale of a shop whose cashiers and days `svc-bank` keeps. `received`: it is in a block, and can still be taken back. `paid`: it can't any more. */
export const counterSaleSchema = z.object({
  id: idSchema,
  code: codeSchema,
  amount: sumSchema,
  /** `busy`: somebody has signed it. `over`: nobody can pay it any more. */
  state: z.enum(['open', 'busy', 'received', 'paid', 'over']),
  /** Only while it is `open`. */
  refusedUntil,
  /** `Came.id` of the payment that paid for it. */
  payment: idSchema.nullable(),
  how: howSchema.nullable(),
  at: instantSchema.nullable(),
  /** What has gone back of it. */
  backs: z.array(z.object({ id: idSchema, amount: sumSchema, at: instantSchema, final: z.boolean() })),
  /** Signed to go back, and not seen on the network yet. Until its time is over nobody can say that it never goes. */
  backOpen: sumSchema,
});
export type CounterSale = z.infer<typeof counterSaleSchema>;
/** One thing that only the leader can settle. `twice`: the same person paid the same thing twice within a day. `stray`: somebody sent money without buying anything. */
export const needsSchema = z.object({
  what: z.enum(['twice', 'stray', 'door', 'waiting', 'final', 'back', 'by_hand']),
  words: z.string(),
  payment: idSchema.nullable(),
  group: idSchema.nullable(),
  /** The link that it is about, where it is neither a payment nor a group. */
  offer: idSchema.optional(),
});
export type Needs = z.infer<typeof needsSchema>;

/** So many days ahead a leader sees: as long as the longest month, so that everybody who pays by the month stands in it. */
export const AHEAD_DAYS = 31;
/**
 * What members have signed for the days ahead, and who goes. It is a promise and no money yet: a wallet can be empty by then, and anybody can stop before
 * their day. Null: the network can't be seen, or there are too many to add up.
 */
export const aheadSchema = z.object({
  until: instantSchema,
  amount: sumSchema,
  count: z.number().int(),
  /** The same sum in quarters of an hour, so that a screen can put them together by the days of wherever somebody is. */
  days: z.array(z.object({ at: instantSchema, amount: sumSchema, count: z.number().int() })),
  /**
   * The soonest first. `stopped`: they said so. `unsigned`: they have signed for nothing after that day, and are asked. `price`: what they signed is more
   * than it costs now, and it isn't taken before they sign the lower one. `out`: they aren't in the group, and nobody is charged who isn't.
   */
  goes: z.array(
    z.object({
      member: idSchema,
      offer: idSchema,
      name: z.string(),
      at: instantSchema,
      why: z.enum(['stopped', 'unsigned', 'price', 'out']),
    }),
  ),
  /** So many go besides those. */
  more: z.number().int(),
});
export type Ahead = z.infer<typeof aheadSchema>;

/** The leader's morning. Only what arrived is added up; what we can't see is null, never zero. */
export const morningSchema = z.object({
  since: instantSchema,
  asOf: instantSchema.nullable(),
  /** What came since then, without what went back of it. */
  arrived: sumSchema.nullable(),
  /** The same sum taken apart: `got` less `back` is `arrived`, and so is `wallet` with `spending`, where money that was paid by card lies. */
  parts: z.object({ got: sumSchema, back: sumSchema, wallet: sumSchema, spending: sumSchema }).nullable(),
  coming: z.object({ amount: sumSchema, count: z.number().int(), certainIn: z.number().int().nullable() }).nullable(),
  /** The newest of them. `more`: so many others came too, and `arrived` counts them. */
  came: z.array(cameSchema),
  more: z.number().int(),
  /** Since then, the newest first. */
  undone: z.array(undoneSchema).optional(),
  needs: z.array(needsSchema),
  /** Left out by a service that doesn't know of them. */
  hands: z.array(handsSchema).optional(),
  short: z.array(z.object({ member: idSchema, name: z.string(), amount: sumSchema, until: instantSchema })),
  ahead: aheadSchema.nullable(),
  members: z.object({ now: z.number().int(), fresh: z.number().int(), left: z.number().int(), endsSoon: z.number().int() }),
  offers: z.array(offerSchema),
  groups: z.array(groupSchema),
  /** The chats that our doorman can work in right now. */
  chats: z.array(chatSchema),
  /** Everything this person buys themselves. */
  buys: z.array(purchaseSchema),
  practice: z.boolean(),
  /** In practice: the code of a made-up leader's page, to see how it is to buy. */
  example: codeSchema.nullable(),
  /** What this leader shows of their trading. Null: nobody reads the exchange here. */
  trading: myTradingSchema.nullable(),
  paidInto: paidIntoSchema.optional(),
  network: networkSchema,
});
export type Morning = z.infer<typeof morningSchema>;

export { addressSchema, amountSchema, idSchema, instantSchema, signatureSchema, titleSchema };

/** The sale, including where the money goes, stays in the signed payment. */
export function walletCardSaleWords(sale: Pick<Page, 'code' | 'title' | 'shop' | 'amount'>, partner: string): string {
  return JSON.stringify({ sale: sale.code, title: sale.title, shop: sale.shop, amount: sale.amount, partner: partner.toLowerCase() });
}
export const walletCardSaleSchema = z.object({ id: idSchema, state: z.enum(['ready', 'checking', 'paid']) });
