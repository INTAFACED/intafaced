import { z } from 'zod';
import { defineProcedure } from './procedure.js';
const base = { service: 'svc-bank', module: 'bank', transport: 'trpc', refusals: {} } as const;
const read = { ...base, kind: 'query', access: { caller: 'scope', scope: 'bank:read', module: 'bank' } } as const;
const write = { ...base, kind: 'mutation', access: { caller: 'scope', scope: 'bank:write', module: 'bank' } } as const;
const id = z.string().guid();
const unit = z.string().regex(/^[1-9]\d{0,11}$/);
const cents = z.string().regex(/^(?:0|[1-9]\d{0,11})$/);
const destination = z.object({
  name: z.string().min(1).max(80),
  country: z.enum(['DE', 'GB', 'US', 'ID']),
  bank: z.string().max(16),
  account: z.string().min(1).max(40),
});
const currency = z.enum(['EUR', 'GBP', 'USD', 'IDR']);
const payee = destination.pick({ name: true, country: true }).extend({ id, currency, tail: z.string().length(4) });
const price = z.object({ payee: id, minor: unit, currency, debit: unit, fee: z.literal('0') });
const repeats = z.object({ cadence: z.enum(['once', 'weekly', 'monthly']), times: z.string().regex(/^(?:[1-9]|1[0-2]|ongoing)$/) });
const order = price.extend({
  ...repeats.shape,
  id,
  plan: id,
  dueMs: z.string(),
  monthly: z.object({ day: z.string(), timeZone: z.string(), stopped: z.boolean(), nextMs: z.string().nullable() }).optional(),
  invoiceDueDay: z.iso.date().optional(),
  repeatedFrom: id.optional(),
  billLabel: z.string().optional(),
  // The name of a shop that was paid at its till.
  shop: z.string().optional(),
  // Paid from their own wallet and not from Spending. Its number there is this order's own.
  fromWallet: z.literal(true).optional(),
  // The dollars went straight to the partner. Nobody here can promise them back, so nobody is told to pay another way.
  straight: z.literal(true).optional(),
  // At `returning`: until when the partner says that they are back.
  backByMs: z.string().optional(),
  // The shop was paid, and the partner took that back. At `returned` all of its dollars are with them again, before that the rest is on its way.
  reversed: z.literal(true).optional(),
  // Dollars of it that came back: the shop gave it back, or they had paid another way too.
  backCents: unit.optional(),
  // Dollars that the shop gave back and that aren't with them yet. `sinceMs`: when the partner had its rupiah.
  backOnWay: z.object({ cents: unit, sinceMs: z.string() }).optional(),
  // Cents of `debit` that stay with us. The rest went to the partner that pays the shop.
  ours: unit.optional(),
  // Cents of `debit` that this partner asks beyond its own rate. Missing: nobody wrote it down, and that isn't none.
  theirs: cents.optional(),
  // Their first bill at this shop: what of it comes back to them. `none`: the sale went back, and this with it.
  newGuest: z.object({ cents, state: z.enum(['waiting', 'came', 'none', 'owed']), atMs: z.string().nullable() }).optional(),
  // At a till: no answer for so long that they may pay another way. `elsewhere`: they have said that they did.
  inDoubt: z.literal(true).optional(),
  elsewhere: z.literal(true).optional(),
  // Cancelled because the time to pay it ran out, and it is certain that nothing left. A skip or a stop never says this.
  expired: z.literal(true).optional(),
  leftMs: z.string().optional(),
  arrivedMs: z.string().optional(),
  // When the bank last said how this payment stands. Missing: it hasn't yet, or nobody wrote it down then.
  heardMs: z.string().optional(),
  reference: z.string().optional(),
  number: z.string(),
  stage: z.enum([
    'waiting',
    'reserved',
    'cancelling',
    'cancelled',
    'submitting',
    'accepted',
    'on_way',
    'arrived',
    'stopped',
    'returned',
    'review',
    // Only of `straight`. The shop has nothing: the dollars are on their way back to the wallet, or its rupiah lie with the partner in the guest's name.
    'returning',
    'kept',
  ]),
  missing: z
    .string()
    .regex(/^[1-9]\d*$/)
    .optional(),
  why: z.literal('day').optional(),
  wait: z
    .object({
      reason: z.enum(['day', 'firstDay', 'turn', 'spending', 'frozen', 'bank', 'sent', 'checking']),
      fromMs: z.string().optional(),
      limit: z.enum(['1000', '5000']).optional(),
    })
    .optional(),
  pause: z.string().optional(),
  leavesMs: z.string().optional(),
  /** Too large to go to somebody new at once, out of their own wallet: nothing of it has left. `now`: its day is over, and the wallet may sign it once. */
  toSign: z.object({ now: z.boolean(), untilMs: z.string() }).optional(),
  /** The bill that waited its day, which this is the payment of. */
  waited: id.optional(),
});
const testId = '11111111-1111-4111-8111-111111111111';
const receiving = z.object({
  account: z.string(),
  reference: z.string(),
  events: z.array(z.object({ id: z.string(), cents: unit, stage: z.enum(['credited', 'recalled', 'missing', 'different', 'review']) })),
});
export const BANK_PAY_RECEIVE = defineProcedure({ ...write, name: 'bank.bankPay.receive', path: 'bankPay.receive', output: receiving });
export const BANK_PAY_HOME = defineProcedure({
  ...read,
  name: 'bank.bankPay.home',
  path: 'bankPay.home',
  output: z.object({
    monthlyBills: z.boolean().optional(),
    /** Nothing of theirs is in Spending, so a bill is paid from their own wallet or not at all. */
    onlyWallet: z.boolean().optional(),
    unavailable: z.boolean().optional(),
    directory: z.array(destination.extend({ currency })),
    payees: z.array(payee),
    invoices: z.array(z.object({ plan: id, payee: id })).optional(),
    orders: z.array(order),
    receiving: receiving.nullable(),
  }),
});
export const BANK_PAY_ORDERS = defineProcedure({ ...read, name: 'bank.bankPay.orders', path: 'bankPay.orders', output: z.array(order) });
export const BANK_PAY_SAVE = defineProcedure({
  ...write,
  name: 'bank.bankPay.save',
  path: 'bankPay.save',
  input: destination.extend({ id }),
  output: z.object({ match: z.enum(['exact', 'unknown', 'different']), id: id.nullable() }),
  samples: [
    { verdict: 'accept', input: { id: testId, name: 'Test Cottage', bank: '000000', country: 'GB', account: '00000001' } },
    { verdict: 'refuse', input: 42 },
  ],
});
const dollars = z.string().regex(/^\d+(?:\.\d+)?$/);
/** What a shop shows at its till. It is sent as it was scanned: who is paid and how much is read from it by the partner that pays. */
const shopCode = z.string().regex(/^[\x20-\x7e]{20,512}$/);
const sampleCode =
  '00020101021151440014ID.CO.QRIS.WWW0215ID00000000000020303UMI5204581453033605802ID5920Simulated Warung Dua6004Ubud63042934';
const numberEnd = z.string().regex(/^[0-9A-Z]{4}$/);
export const BANK_PAY_SHOP = defineProcedure({
  ...write,
  name: 'bank.bankPay.shop',
  path: 'bankPay.shop',
  input: z.object({ code: shopCode }),
  output: z.object({
    // Null: nobody here can pay this shop.
    shop: z
      .object({
        payee: id,
        name: z.string(),
        city: z.string(),
        tail: z.string().length(4),
        // This name and town are known here by a number that ends so, and the code has another: it may be somebody else's.
        usual: numberEnd.nullable(),
        // With `charge`, what the till adds to its bill. Only with `asksTip` may more be paid.
        minor: unit.nullable(),
        charge: unit.nullable(),
        asksTip: z.boolean(),
        // One bill, which can be paid once. `taken`: somebody has. `paid`: this person's own payment of it.
        once: z.boolean(),
        taken: z.boolean(),
        // The shop called this code off.
        closed: z.boolean(),
        paid: id.nullable(),
      })
      .nullable(),
  }),
  samples: [
    { verdict: 'accept', input: { code: sampleCode } },
    { verdict: 'refuse', input: 42 },
  ],
});
export const BANK_PAY_SHOP_CODES = defineProcedure({
  ...read,
  name: 'bank.bankPay.shopCodes',
  path: 'bankPay.shopCodes',
  output: z.array(z.object({ name: z.string(), about: z.string(), minor: unit.nullable(), code: shopCode })),
});
/** False: the partner doesn't answer, so nobody is asked to scan. */
export const BANK_PAY_SHOPS_OPEN = defineProcedure({
  ...read,
  name: 'bank.bankPay.shopsOpen',
  path: 'bankPay.shopsOpen',
  output: z.object({ open: z.boolean() }),
});
/** They got no answer and paid another way. What never reached the shop is called off, and what did comes back. */
export const BANK_PAY_SHOP_ELSEWHERE = defineProcedure({
  ...write,
  name: 'bank.bankPay.shopElsewhere',
  path: 'bankPay.shopElsewhere',
  input: z.object({ id }),
  output: order,
  samples: [
    { verdict: 'accept', input: { id: testId } },
    { verdict: 'refuse', input: 42 },
  ],
});
/**
 * What a shop gives back of one sale. Only with `done` whoever paid has their dollars, since `atMs`. `checking` with `onWayMs`: the partner has its rupiah since
 * then, and the dollars are on their way. `checking` without it: the partner hasn't said yet.
 */
const tillRefund = z.object({
  id,
  sale: id,
  minor: unit,
  state: z.enum(['checking', 'done', 'refused']),
  atMs: z.string().nullable(),
  onWayMs: z.string().optional(),
  // The manager who gave it back, and null for the owner. `asked`: who at the till had asked for it.
  by: z.string().nullish(),
  asked: z.string().nullish(),
});
/** One sale at somebody's own till, in whole rupiah. The shop is told nothing about what its customer paid with. */
const tillSale = z.object({
  id,
  minor: unit,
  what: z.string(),
  // In dollars it is the end of the page's address that guests pay on.
  code: z.string().regex(/^[\x20-\x7e]{12,512}$/),
  madeMs: z.string(),
  // Null: not seen yet. The receipt number is the same as the customer's.
  arrivedMs: z.string().nullable(),
  receipt: z.string().nullable(),
  // The cashier who took it. Null: the owner.
  by: z.string().nullable(),
  // A part of one bill: which, and how much the whole of it is.
  split: z.object({ id, minor: unit }).nullable(),
  // The shop called its code off, and nobody can pay it any more.
  closed: z.boolean(),
  // In dollars: somebody is paying it, and then it is in and could still be taken back. Only with `arrivedMs` it is paid.
  onWay: z.enum(['busy', 'received']).nullish(),
  // In dollars: a payment was refused, and until then nobody can pay this code.
  refusedUntilMs: z.string().nullish(),
  // In dollars: so many cents the owner has signed to give back, and the guest hasn't got them yet. Nobody asks for them a second time.
  backAgreed: unit.nullish(),
  // In rupiah: somebody has said yes to this code, and nobody knows yet whether the shop gets it. It says nothing of who or with what.
  paying: z.boolean().optional(),
  // Whoever is behind this code gives guests nothing back, so the shop does it in cash. It reads that before anybody pays.
  cashBack: z.boolean().optional(),
  // In rupiah, of the last payment for this code. `missed`: it never got to the shop, so the code can be paid again. `reversed`: it was paid, and taken back later.
  unpaid: z.enum(['missed', 'reversed']).nullish(),
  // With `reversed`: what the partner took back, all that the shop hadn't given back of it by then, and when.
  reversed: z.object({ minor: z.string().regex(/^\d{1,12}$/), atMs: z.string() }).nullish(),
  // Whole rupiah that have gone back. A refund still under way isn't in it, but counts for what can go back.
  refunded: z.string().regex(/^\d{1,12}$/),
  refunds: z.array(tillRefund),
});
/** Nothing, or whole rupiah as somebody counts them. */
const counted = z.string().regex(/^(?:0|[1-9]\d{0,11})$/);
/** One sale in cash, as whoever took it wrote it down. `given`: what the customer handed over, so less the price it is the change. */
const tillCashSale = z.object({
  id,
  minor: unit,
  what: z.string(),
  atMs: z.string(),
  given: unit,
  by: z.string().nullable(),
  split: z.object({ id, minor: unit }).nullable(),
  refunded: counted,
  refunds: z.array(tillRefund),
});
/** Somebody who works at the till. Their number is the end of their link. `manages`: they run the till while the owner is away. */
const tillStaff = z.array(z.object({ id, name: z.string(), manages: z.boolean().optional() }));
const pin = z.string().regex(/^\d{6,8}$/);
/** What customers read before they pay, as a shop code can carry it. `number`: the national one, which the partner gives. */
const tillShop = z.object({
  name: z.string().regex(/^[!-~](?:[ -~]{0,23}[!-~])?$/),
  city: z.string().regex(/^[!-~](?:[ -~]{0,13}[!-~])?$/),
});
/** In dollars `city` and `number` are empty. */
const tillShopNow = z.object({ name: z.string(), city: z.string(), number: z.string() });
/**
 * Which of the caller's two shops. Missing: the one in rupiah, where `minor` is whole rupiah. `usd`: the one in dollars, where every `minor` is cents and what
 * guests pay lies in the owner's own wallet. Each has its own name, cashiers, drawer and days, and nothing of one is ever added into the other.
 */
const which = { till: z.literal('usd').optional() };
/** `staff`: whoever pressed, missing for the owner. It has to be who stands there when it arrives, so nothing is done in another shop or under another name. */
const hand = { staff: id.optional(), ...which };
export const BANK_PAY_TILL = defineProcedure({
  ...write,
  name: 'bank.bankPay.till',
  path: 'bankPay.till',
  // All parts of one bill together are never more than the bill.
  input: z.object({ id, minor: unit, what: z.string().max(60), split: z.object({ id, minor: unit }).optional(), ...which }),
  output: tillSale,
  samples: [
    { verdict: 'accept', input: { id: testId, minor: '16000', what: 'Coffee' } },
    { verdict: 'refuse', input: 42 },
  ],
});
/** The same `id` is the same refund, so asking again after a lost answer gives nothing back twice. */
export const BANK_PAY_TILL_REFUND = defineProcedure({
  ...write,
  name: 'bank.bankPay.tillRefund',
  path: 'bankPay.tillRefund',
  // In dollars only what was paid in cash. The rest goes back from the owner's wallet, which signs it.
  input: z.object({ id, sale: id, minor: unit, ...hand }),
  output: tillRefund,
  samples: [
    { verdict: 'accept', input: { id: testId, sale: testId, minor: '100000' } },
    { verdict: 'refuse', input: 42 },
  ],
});
/** What somebody at the till wants to have given back of one sale. Whoever gives it uses this `id` as the refund's. `no`: declined. `agreed`: in dollars the owner
 * has signed a refund of this sale, which leaves once the sale is final. `mine`: whoever reads it has asked for it. */
const tillAsk = z.object({
  id,
  sale: id,
  minor: unit,
  by: z.string(),
  atMs: z.string(),
  no: z.boolean(),
  agreed: z.boolean().optional(),
  mine: z.boolean().optional(),
});
/** Asked again after a lost answer, it stays one. A cashier asks about what they sold, and a manager about every sale. */
export const BANK_PAY_TILL_ASK = defineProcedure({
  ...write,
  name: 'bank.bankPay.tillAsk',
  path: 'bankPay.tillAsk',
  input: z.object({ id, sale: id, minor: unit, ...which }),
  output: z.array(tillAsk),
  samples: [
    { verdict: 'accept', input: { id: testId, sale: testId, minor: '100000' } },
    { verdict: 'refuse', input: 42 },
  ],
});
/** The owner's no, or a manager's. */
export const BANK_PAY_TILL_ASK_NO = defineProcedure({
  ...write,
  name: 'bank.bankPay.tillAskNo',
  path: 'bankPay.tillAskNo',
  input: z.object({ id, ...hand }),
  output: z.object({ ok: z.literal(true) }),
  samples: [
    { verdict: 'accept', input: { id: testId } },
    { verdict: 'refuse', input: 42 },
  ],
});
/** What waits for the caller's yes in both of their shops. `sells` false: nobody works for them, so nobody asks. */
export const BANK_PAY_TILL_ASKS = defineProcedure({
  ...read,
  name: 'bank.bankPay.tillAsks',
  path: 'bankPay.tillAsks',
  output: z.object({ sells: z.boolean(), asks: z.array(tillAsk.extend({ till: z.literal('usd').optional() })) }),
});
/** Opens the drawer with what lies in it. One is open at a time, and the day closes it. */
export const BANK_PAY_TILL_DRAWER = defineProcedure({
  ...write,
  name: 'bank.bankPay.tillDrawer',
  path: 'bankPay.tillDrawer',
  input: z.object({ id, counted, ...hand }),
  output: z.object({ ok: z.literal(true) }),
  samples: [
    { verdict: 'accept', input: { id: testId, counted: '200000' } },
    { verdict: 'refuse', input: 42 },
  ],
});
/** The same `id` is the same sale, and its cash lies in the drawer once. */
export const BANK_PAY_TILL_CASH = defineProcedure({
  ...write,
  name: 'bank.bankPay.tillCash',
  path: 'bankPay.tillCash',
  input: z.object({ id, minor: unit, what: z.string().max(60), given: unit, split: z.object({ id, minor: unit }).optional(), ...hand }),
  output: tillCashSale,
  samples: [
    { verdict: 'accept', input: { id: testId, minor: '45000', what: 'Coffee', given: '50000' } },
    { verdict: 'refuse', input: 42 },
  ],
});
/** Counts the drawer while the till stays open. Says only whether it fits. What doesn't is written down once `sure`, and by how much is the owner's to read. */
export const BANK_PAY_TILL_COUNT = defineProcedure({
  ...write,
  name: 'bank.bankPay.tillCount',
  path: 'bankPay.tillCount',
  input: z.object({ id, counted, last: id, sure: z.boolean().optional(), ...hand }),
  output: z.object({ fits: z.boolean() }),
  samples: [
    { verdict: 'accept', input: { id: testId, counted: '275000', last: testId } },
    { verdict: 'refuse', input: 42 },
  ],
});
/** How much a shop's managers may give back without the owner, all of them together: of one sale, and within 24 hours. `used`: within the last 24. */
const tillLimits = z.object({ one: counted, day: counted, used: z.string().regex(/^\d{1,15}$/) }).nullable();
export const BANK_PAY_TILL_SALES = defineProcedure({
  ...read,
  name: 'bank.bankPay.tillSales',
  path: 'bankPay.tillSales',
  input: z.object(which).nullish(),
  // `checked` false: nobody could say what came in, so a sale that looks open may have been paid.
  // `shop` null: they haven't named it yet, and sell nothing before that. `me`: whoever is on shift here. A cashier reads what they sold themselves, and with
  // `manages` they read every sale.
  output: z.object({
    checked: z.boolean(),
    nowMs: z.string().optional(),
    me: z.string().nullable(),
    manages: z.boolean().optional(),
    // The end of that cashier's own address: opened again during the shift, it leads straight back to the till.
    link: id.nullish(),
    // All the rupiah that lie with the partner for this shop. Null: whoever isn't the owner, who doesn't read it.
    held: z
      .string()
      .regex(/^\d{1,15}$/)
      .nullish(),
    // Whom the caller can let go: everybody for the owner, the cashiers for a manager, and nobody for a cashier.
    staff: tillStaff,
    shop: tillShopNow.nullable(),
    sales: z.array(tillSale),
    // The drawer that is open now. Null: none is. `last`: its newest line, which a count names so that no sale slips in beside it.
    drawer: z.object({ openedMs: z.string(), openedBy: z.string().nullable(), last: id, countedMs: z.string().nullable() }).nullish(),
    // Cash never came from the partner, so it is no part of `sales`. A cashier reads their own.
    cash: z.array(tillCashSale).nullish(),
    // What is asked to be given back, the newest first. A cashier reads their own, and everybody a no to their own.
    asks: z.array(tillAsk).nullish(),
    // For a manager: of which sales they can give something back now, and up to how much. What isn't here is the owner's to give.
    gives: z.array(z.object({ sale: id, upTo: unit })).nullish(),
    // Null: the owner has set none, so managers give nothing back. Nor does a cashier read them.
    limits: tillLimits.optional(),
  }),
  samples: [
    { verdict: 'accept', input: { till: 'usd' } },
    { verdict: 'accept', input: null },
    { verdict: 'refuse', input: { till: 'eur' } },
  ],
});
const whole = z.string().regex(/^\d{1,15}$/);
const signed = z.string().regex(/^-?\d{1,15}$/);
const tillHands = z.array(z.object({ by: z.string().nullable(), minor: signed }));
/**
 * The cash of one day, beside what the partner brought. `off`: what the counts found more, or below zero less, than the book said. `has`: what lies
 * there by the book, which after a count is what was counted. `hands`: who took how much since the count before it, and `since` after the last one.
 */
const tillDrawer = z.object({
  openedMs: whole,
  openedBy: z.string().nullable(),
  float: whole,
  sales: whole,
  gross: whole,
  back: whole,
  off: signed,
  has: signed,
  counts: z.array(z.object({ atMs: whole, by: z.string().nullable(), counted: whole, off: signed, hands: tillHands })),
  since: tillHands,
  last: id,
});
/** Whole rupiah. `no` and `closedMs` null: what has come since the last close. `net`: what came less the fee, what went back and what was reversed. */
const tillDay = z.object({
  no: whole.nullable(),
  closedMs: whole.nullable(),
  sales: whole,
  gross: whole,
  fee: whole,
  back: whole,
  // What new guests cost.
  guests: whole.nullish(),
  // What the partner took back of sales, of this day or an earlier one. A day that is closed stays as it was, and the reversal is on the day it happened.
  reversed: whole.optional(),
  net: signed,
  // Null: no drawer was open.
  cash: tillDrawer.nullish(),
  // The manager who closed it. Null: the owner, or nobody yet.
  by: z.string().nullish(),
});
const tillDays = z.object({
  open: tillDay,
  // Payments and refunds that the partner's statement has otherwise. Null: it doesn't say. Either way the day stays open.
  // `reversed`: it is about a sale that the partner took back.
  gaps: z
    .array(z.object({ receipt: z.string(), ours: signed.nullable(), theirs: signed.nullable(), reversed: z.boolean().optional() }))
    .nullable(),
  // On its way back and in no day yet, so the day waits for it. Only in dollars.
  going: whole.nullish(),
  // The newest first.
  days: z.array(tillDay),
  // What went back within seven days, the newest first. `by`: the manager who gave it back, and null for the owner. `asked`: who had asked for it.
  gave: z
    .array(
      z.object({
        id,
        atMs: whole,
        minor: whole,
        cash: z.boolean(),
        what: z.string(),
        by: z.string().nullable(),
        asked: z.string().nullable(),
        // Nobody gave it: the partner took back the sale whose number is `of`.
        reversed: z.boolean().optional(),
        of: z.string().nullish(),
      }),
    )
    .nullish(),
  // All the rupiah that lie with the partner for this shop. Null: a manager, who doesn't read it.
  held: whole.nullish(),
});
export const BANK_PAY_TILL_DAYS = defineProcedure({
  ...read,
  name: 'bank.bankPay.tillDays',
  path: 'bankPay.tillDays',
  input: z.object(which).nullish(),
  output: tillDays,
  samples: [
    { verdict: 'accept', input: { till: 'usd' } },
    { verdict: 'accept', input: null },
    { verdict: 'refuse', input: { till: 'eur' } },
  ],
});
/** Closes what came since the last close, if every rupiah is explained. The same `id` is the same day. */
export const BANK_PAY_TILL_CLOSE = defineProcedure({
  ...write,
  name: 'bank.bankPay.tillClose',
  path: 'bankPay.tillClose',
  // With a drawer open: what was counted in it, and its newest line by then.
  input: z.object({ id, counted: counted.optional(), last: id.optional(), ...hand }),
  output: tillDays,
  samples: [
    { verdict: 'accept', input: { id: testId } },
    { verdict: 'refuse', input: 42 },
  ],
});
/** The lines of one closed day, or of a time. */
export const BANK_PAY_TILL_BOOK = defineProcedure({
  ...read,
  name: 'bank.bankPay.tillBook',
  path: 'bankPay.tillBook',
  input: z.object({
    day: z
      .string()
      .regex(/^[1-9]\d{0,8}$/)
      .optional(),
    fromMs: whole.optional(),
    toMs: whole.optional(),
    ...hand,
  }),
  output: z.array(
    z.object({
      back: z.boolean(),
      // It went for a new guest, and not back to somebody.
      guest: z.boolean().nullish(),
      // The partner took a sale back, `of`, and this is what the shop hadn't given back of it by then.
      reversed: z.boolean().nullish(),
      // Cash, which was never at the partner. `off`: no sale, but what a count found more or less than the book said.
      cash: z.boolean().nullish(),
      off: z.boolean().nullish(),
      madeMs: whole,
      // When the partner had it in the shop's bank, or took it back.
      bankMs: whole,
      receipt: z.string(),
      // The sale that a refund belongs to.
      of: z.string().nullable(),
      minor: whole,
      fee: whole,
      what: z.string(),
      // Who sold it, counted it or gave it back. Null: the owner. `asked`: who had asked for it back.
      by: z.string().nullable(),
      asked: z.string().nullish(),
      day: whole.nullable(),
    }),
  ),
  samples: [
    { verdict: 'accept', input: { day: '1' } },
    { verdict: 'accept', input: { fromMs: '0', toMs: '1' } },
    { verdict: 'refuse', input: 42 },
  ],
});
const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
/** When a shop gives something for a new guest, on its own clock: `zone` is how many minutes it is ahead of UTC. `from` and `to` the same: all day. */
const offerHours = z.object({ from: clock, to: clock, zone: z.enum(['420', '480', '540']) });
const tillGuests = z.object({
  // Null: never set. `most` and `spent`: whole rupiah within seven days.
  offer: offerHours.extend({ on: z.boolean(), most: whole, spent: whole }).nullable(),
  // The newest first, and nothing of who they are. `taken`: the shop has given its part at `takenMs`. `waiting`: it does then. `owed`: its bank didn't take it, so nobody has it yet.
  guests: z.array(
    z.object({
      receipt: z.string(),
      atMs: whole,
      minor: whole,
      cost: whole,
      state: z.enum(['waiting', 'taken', 'none', 'owed']),
      takenMs: whole,
    }),
  ),
});
export const BANK_PAY_TILL_GUESTS = defineProcedure({
  ...read,
  name: 'bank.bankPay.tillGuests',
  path: 'bankPay.tillGuests',
  output: tillGuests,
});
/** What the shop gives for new guests from the next bill on. Switched off, it still keeps what it has promised. */
export const BANK_PAY_TILL_OFFER = defineProcedure({
  ...write,
  name: 'bank.bankPay.tillOffer',
  path: 'bankPay.tillOffer',
  input: offerHours.extend({ on: z.boolean(), most: z.string().regex(/^[1-9]\d{0,11}$/) }),
  output: tillGuests,
  samples: [
    { verdict: 'accept', input: { on: true, from: '14:00', to: '17:00', zone: '480', most: '500000' } },
    { verdict: 'refuse', input: { on: true, from: '24:00', to: '17:00', zone: '480', most: '500000' } },
  ],
});
/** Shops that give this person something back for their first bill there. `upTo`: the biggest bill that it still holds for. */
export const BANK_PAY_SHOP_OFFERS = defineProcedure({
  ...read,
  name: 'bank.bankPay.shopOffers',
  path: 'bankPay.shopOffers',
  output: z.array(offerHours.extend({ name: z.string(), city: z.string(), now: z.boolean(), upTo: whole })),
});
/** Calls off a code that nobody has paid. Was somebody quicker, the sale comes back as paid. */
export const BANK_PAY_TILL_VOID = defineProcedure({
  ...write,
  name: 'bank.bankPay.tillVoid',
  path: 'bankPay.tillVoid',
  input: z.object({ id, ...which }),
  output: tillSale,
  samples: [
    { verdict: 'accept', input: { id: testId } },
    { verdict: 'refuse', input: 42 },
  ],
});
/** Opens the shop, or changes what its customers read. Asked again, it stays the same shop. */
export const BANK_PAY_TILL_SHOP = defineProcedure({
  ...write,
  name: 'bank.bankPay.tillShop',
  path: 'bankPay.tillShop',
  input: z.union([z.object({ till: z.literal('usd'), name: z.string().trim().min(1).max(64) }), tillShop]),
  output: tillShopNow,
  samples: [
    { verdict: 'accept', input: { name: 'Kopi Satu', city: 'Ubud' } },
    { verdict: 'refuse', input: 42 },
  ],
});
/** A cashier with a PIN. Only for the caller's own shop. Asked again, it is the same cashier. */
export const BANK_PAY_TILL_HIRE = defineProcedure({
  ...write,
  name: 'bank.bankPay.tillHire',
  path: 'bankPay.tillHire',
  input: z.object({ id, name: z.string().min(1).max(40), pin, ...which }),
  output: tillStaff,
  samples: [
    { verdict: 'accept', input: { id: testId, name: 'Made', pin: '123456' } },
    { verdict: 'refuse', input: 42 },
  ],
});
/** Makes somebody who works at the till a manager, or a cashier again. Only for the caller's own shop. */
export const BANK_PAY_TILL_ROLE = defineProcedure({
  ...write,
  name: 'bank.bankPay.tillRole',
  path: 'bankPay.tillRole',
  input: z.object({ id, role: z.enum(['cashier', 'manager']), ...which }),
  output: tillStaff,
  samples: [
    { verdict: 'accept', input: { id: testId, role: 'manager' } },
    { verdict: 'refuse', input: { id: testId, role: 'owner' } },
  ],
});
/** Two zeros: nothing any more. */
export const BANK_PAY_TILL_LIMITS = defineProcedure({
  ...write,
  name: 'bank.bankPay.tillLimits',
  path: 'bankPay.tillLimits',
  input: z.object({ one: counted, day: counted, ...which }),
  output: tillLimits,
  samples: [
    { verdict: 'accept', input: { one: '100000', day: '500000' } },
    { verdict: 'refuse', input: { one: '100000' } },
  ],
});
/** They are out at once. A manager lets cashiers go, and only the owner a manager. */
export const BANK_PAY_TILL_FIRE = defineProcedure({
  ...write,
  name: 'bank.bankPay.tillFire',
  path: 'bankPay.tillFire',
  input: z.object({ id, ...hand }),
  output: tillStaff,
  samples: [
    { verdict: 'accept', input: { id: testId } },
    { verdict: 'refuse', input: 42 },
  ],
});
/** A cashier begins, from an account of their own. The shift belongs to this session. */
export const BANK_PAY_TILL_ENTER = defineProcedure({
  ...write,
  name: 'bank.bankPay.tillEnter',
  path: 'bankPay.tillEnter',
  input: z.object({ staff: id, pin }),
  output: z.object({ ok: z.literal(true) }),
  samples: [
    { verdict: 'accept', input: { staff: testId, pin: '123456' } },
    { verdict: 'refuse', input: 42 },
  ],
});
export const BANK_PAY_TILL_LEAVE = defineProcedure({
  ...write,
  name: 'bank.bankPay.tillLeave',
  path: 'bankPay.tillLeave',
  output: z.object({ ok: z.literal(true) }),
});
export const BANK_PAY_QUOTE = defineProcedure({
  ...read,
  name: 'bank.bankPay.quote',
  path: 'bankPay.quote',
  // `shopCode`: at a till, so that they read what comes back to them.
  input: price.pick({ payee: true, minor: true }).extend({ shopCode: shopCode.optional() }),
  output: price.extend({
    // `nowLeft`: the room for what goes within a day, shared with the card and all else that leaves. `dayLeft`: what can still be set aside for bills.
    preview: z
      .object({
        atMs: z.string(),
        perDollar: unit,
        dayLeft: dollars,
        nowLeft: dollars,
        missing: z
          .string()
          .regex(/^[1-9]\d*$/)
          .optional(),
        leavesMs: z.string().optional(),
        // A shop's partner can't pay it at this moment, so nobody is asked to.
        notNow: z.literal(true).optional(),
        // `rate`: nobody can confirm the partner's rate for rupiah, or it is too far from the market's.
        // `guest`: the partner takes the guest's own dollars, and only from somebody whom it knows.
        why: z.enum(['rate', 'guest']).optional(),
        // The dollars go straight from the wallet to the partner. Then `payer` has to be named, and Spending can't pay it.
        straight: z.literal(true).optional(),
        // Where it can be paid from somebody's own wallet: the address of whoever makes it.
        wallet: z
          .string()
          .regex(/^0x[0-9a-fA-F]{40}$/)
          .optional(),
        // At a shop: cents of `debit` that are ours. `free`: cents left this month on which somebody who trades here pays us nothing.
        ours: cents.optional(),
        // Cents of `debit` that the partner asks beyond `minor` at `perDollar`. That and both parts add up to `debit`.
        theirs: cents.optional(),
        free: cents.optional(),
        // Their first bill at a shop that gives something back for it: how much, and from when it is theirs.
        back: z.object({ cents: unit, atMs: z.string() }).optional(),
      })
      .optional(),
  }),
  samples: [
    { verdict: 'accept', input: { payee: testId, minor: '400' } },
    { verdict: 'refuse', input: 42 },
  ],
});
export const BANK_PAY_SCHEDULE = defineProcedure({
  ...write,
  name: 'bank.bankPay.schedule',
  path: 'bankPay.schedule',
  input: price.extend({
    ...repeats.shape,
    reference: z
      .string()
      .regex(/^[A-Z0-9][A-Z0-9_./-]{0,47}$/)
      .optional(),
    invoiceDueDay: z.iso.date().optional(),
    previousPayment: id.optional(),
    previousInvoice: z.union([id, z.literal('first')]).optional(),
    shopCode: shopCode.optional(),
    /** The end of the number they were told this shop is known by, where the code has another. */
    warned: numberEnd.optional(),
    /** The cents they read would come back to them. If that has changed, nothing is paid. */
    back: unit.optional(),
    /** A shop, or a bill paid now, straight from their own wallet: nothing leaves by this, their wallet signs next. Asked again after that, it goes on and says how it stands. */
    from: z.literal('wallet').optional(),
    /** With `from`: too large to go to somebody new at once. Nothing is signed. Its owner is told, and can sign it a day later. */
    announce: z.boolean().optional(),
    /** With `from`: the bill that waited its day. This is its one payment, of the same sum to the same account. */
    waited: id.optional(),
    /** The wallet that signs, where the price says `straight`: the partner gives its address for that one alone. */
    payer: z
      .string()
      .regex(/^0x[0-9a-fA-F]{40}$/)
      .optional(),
    billLabel: z.string().min(1).max(60).optional(),
    source: z.enum(['new', 'bill']),
    id,
    timeZone: z.string().min(1).max(48).optional(),
    nextMs: z
      .string()
      .regex(/^[1-9]\d{0,12}$/)
      .optional(),
    firstMs: z.string().regex(/^(?:now|[1-9]\d{0,12})$/),
  }),
  output: order,
  samples: [
    {
      verdict: 'accept',
      input: {
        id: testId,
        payee: testId,
        minor: '400',
        currency: 'GBP',
        debit: '500',
        fee: '0',
        firstMs: '1900000000000',
        times: '3',
        source: 'new',
        cadence: 'monthly',
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});
export const BANK_PAY_CANCEL = defineProcedure({
  ...write,
  name: 'bank.bankPay.cancel',
  path: 'bankPay.cancel',
  input: z.union([z.strictObject({ id }), z.strictObject({ monthlyPlan: id, skip: id })]),
  output: z.array(order),
  samples: [
    { verdict: 'accept', input: { id: testId } },
    { verdict: 'accept', input: { monthlyPlan: testId, skip: testId } },
    { verdict: 'refuse', input: { id: testId, skip: testId } },
    { verdict: 'refuse', input: 42 },
  ],
});
