import { sum, type Amount } from '../money.js';
import type { AccountRef, EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError } from '../types.js';
import { insuranceFund, merchantClearing, merchantProceeds, railBoundary, userAvailable } from '../accounts.js';

/**
 * CHARGEBACK RECIPES (§6.1 · pay.fraud).
 *
 * ╔═══════════════════════════════════════════════════════════════════════════╗
 * ║ ⚠ OWNER SIGN-OFF REQUIRED BEFORE MERGE — DIRECTION §3 CLASS M CARVE-OUT.  ║
 * ║                                                                           ║
 * ║ A new ledger recipe is money law. This file is DESIGNED, WRITTEN and       ║
 * ║ TESTED so the owner has something concrete to say yes or no to, and it is  ║
 * ║ deliberately NOT WIRED: nothing in svc-pay calls any of it, so landing it  ║
 * ║ moves no value anywhere. The signature the owner is being asked for is on  ║
 * ║ four questions, each answered in a section below:                          ║
 * ║                                                                           ║
 * ║   1. WHO IS DEBITED when a chargeback lands.        → `chargebackOpen`     ║
 * ║   2. WHERE THE LOSS SITS when they cannot pay.      → `chargebackShortfall`║
 * ║   3. WHAT HAPPENS WHEN THE BACKSTOP IS ALSO EMPTY.  → it FAILS, on purpose ║
 * ║   4. HOW THE MONEY COMES BACK if we win.            → `chargebackWon`      ║
 * ║                                                                           ║
 * ║ No EXISTING recipe is modified by this change.                            ║
 * ╚═══════════════════════════════════════════════════════════════════════════╝
 *
 * ── WHY THIS FILE HAD TO EXIST BEFORE ANY CARD RAIL DOES
 *
 * `docs/adr/2026-08-04-pay-rails-and-psp-socket.md` (Accepted): *"There is no
 * chargeback recipe and no `disputes` table. A card rail's most characteristic
 * event has no compensating entry to post. The `disputed` status exists in the
 * transition map as a dead end with no writer. Until a chargeback can be posted,
 * a card rail cannot be honest about what it did — which is a §0.6 problem after
 * all, arriving from the direction nobody was watching."*
 *
 * Its done bar for `pay.rails`, clause 3: *"A chargeback recipe exists in
 * `packages/ledger-client` before any rail can report a dispute."*
 *
 * ── A CHARGEBACK IS NOT A REFUND, AND THE DIFFERENCE IS THE WHOLE DESIGN
 *
 * `paymentRefund` already moves value from a merchant back out through the rail.
 * The postings look similar. Three facts make them different recipes rather than
 * one with a flag, and every one of them changes what the ledger must record:
 *
 *   · A REFUND IS OURS. The merchant chose it, svc-pay initiates it, and the
 *     rail can REFUSE it — which is why `paymentRefundReverse` exists to put the
 *     value back. A chargeback is THEIRS. The payer's bank has already taken the
 *     money before we hear about it. There is nothing to attempt and nothing to
 *     reverse; the only open question is whose balance the hole is in.
 *
 *   · A REFUND CANNOT OVERDRAW ANYONE. If the merchant's balance will not cover
 *     it, the post fails and no refund goes out — the correct outcome, because
 *     we simply do not send it. A chargeback has already gone out. Failing the
 *     post does not un-take the money; it only leaves the book unable to say
 *     where the money went. So a chargeback needs somewhere for the loss to sit
 *     when the merchant cannot cover it, and a refund never does.
 *
 *   · THE IDEMPOTENCY KEY IS THE DISPUTE, NOT THE PAYMENT. One charge can be
 *     disputed more than once — a second presentment, an arbitration after a won
 *     representment. Keying on the payment would make the second dispute find
 *     the first's transaction, return it, and silently book nothing at all for a
 *     second removal of real money. `RailEvent.disputeId` is separate from
 *     `railRef` for exactly this reason, and these keys follow it.
 *
 * ── THE SEQUENCE
 *
 *   chargebackOpen               merchant (clearing and/or balance) → rail
 *   chargebackShortfall          insurance fund                     → rail
 *   chargebackWon                rail → merchant, in the same proportions
 *   chargebackShortfallRecovered rail → insurance fund
 *
 * `lost`, `accepted` and `expired` post NOTHING FURTHER. That is not an omission.
 * The money left at `chargebackOpen`, when the payer's bank took it; the three
 * terminal statuses record which way the argument went, and an argument is not a
 * movement. A recipe for "we lost" would double-debit the merchant.
 *
 * ── THE HONEST LIMIT OF A RECIPE, STATED ONCE
 *
 * A recipe is a pure function with no reading of the world. It cannot check that
 * `chargebackOpen` + `chargebackShortfall` sum to what the bank actually took,
 * because it has never seen the dispute. That check belongs to svc-pay, against
 * the `RailDispute.amount` the rail reported. `loanCollateralRelease` states the
 * same limit about the same class of precondition, and for the same reason.
 */

const debit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'debit', amount });
const credit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'credit', amount });

function requirePositive(name: string, value: Amount): void {
  if (value <= 0n) throw new InvalidEntryError(`${name} must be positive`);
}

function requireNonNegative(name: string, value: Amount): void {
  if (value < 0n) throw new InvalidEntryError(`${name} cannot be negative`);
}

export interface ChargebackInput {
  disputeId: string;
  paymentId: string;
  merchantId: string;
  merchantUserId: string;
  assetId: string;
  rail: string;

  fromClearing: Amount;

  fromMerchantBalance: Amount;
  settledPot?: 'proceeds' | 'user';
}

function settledLeg(input: ChargebackInput): AccountRef {
  return input.settledPot === 'user'
    ? userAvailable(input.merchantUserId, input.assetId)
    : merchantProceeds(input.merchantId, input.assetId);
}

function chargebackTotal(input: ChargebackInput, label: string): Amount {
  requireNonNegative('clearing leg', input.fromClearing);
  requireNonNegative('merchant balance leg', input.fromMerchantBalance);
  const total = sum([input.fromClearing, input.fromMerchantBalance]);
  requirePositive(label, total);
  return total;
}

export function chargebackOpen(input: ChargebackInput): PostRequest {
  const total = chargebackTotal(input, 'chargeback amount');

  const entries: EntryInput[] = [
    ...(input.fromClearing > 0n ? [credit(merchantClearing(input.merchantId, input.assetId), input.fromClearing)] : []),
    ...(input.fromMerchantBalance > 0n ? [credit(settledLeg(input), input.fromMerchantBalance)] : []),
    debit(railBoundary(input.rail, input.assetId), total),
  ];

  return {
    idempotencyKey: `pay.chargeback.open:${input.disputeId}`,
    module: 'pay',
    reason: 'pay.chargeback.opened',
    meta: {
      disputeId: input.disputeId,
      paymentId: input.paymentId,
      merchantId: input.merchantId,
      rail: input.rail,
      fromClearing: input.fromClearing.toString(),
      fromMerchantBalance: input.fromMerchantBalance.toString(),
    },
    entries,
  };
}

export interface ChargebackShortfallInput {
  disputeId: string;
  paymentId: string;
  merchantId: string;
  assetId: string;
  rail: string;
  amount: Amount;
}

export function chargebackShortfall(input: ChargebackShortfallInput): PostRequest {
  requirePositive('chargeback shortfall', input.amount);
  return {
    idempotencyKey: `pay.chargeback.shortfall:${input.disputeId}`,
    module: 'pay',
    reason: 'pay.chargeback.shortfall.covered',
    meta: {
      disputeId: input.disputeId,
      paymentId: input.paymentId,
      merchantId: input.merchantId,
      rail: input.rail,
    },
    entries: [credit(insuranceFund(input.assetId), input.amount), debit(railBoundary(input.rail, input.assetId), input.amount)],
  };
}

export function chargebackWon(input: ChargebackInput): PostRequest {
  const total = chargebackTotal(input, 'recovered chargeback amount');

  const entries: EntryInput[] = [
    credit(railBoundary(input.rail, input.assetId), total),
    ...(input.fromClearing > 0n ? [debit(merchantClearing(input.merchantId, input.assetId), input.fromClearing)] : []),
    ...(input.fromMerchantBalance > 0n ? [debit(settledLeg(input), input.fromMerchantBalance)] : []),
  ];

  return {
    idempotencyKey: `pay.chargeback.won:${input.disputeId}`,
    module: 'pay',
    reason: 'pay.chargeback.won',
    meta: {
      disputeId: input.disputeId,
      paymentId: input.paymentId,
      merchantId: input.merchantId,
      rail: input.rail,
      fromClearing: input.fromClearing.toString(),
      fromMerchantBalance: input.fromMerchantBalance.toString(),
    },
    entries,
  };
}

export function chargebackShortfallRecovered(input: ChargebackShortfallInput): PostRequest {
  requirePositive('recovered shortfall', input.amount);
  return {
    idempotencyKey: `pay.chargeback.shortfall.recovered:${input.disputeId}`,
    module: 'pay',
    reason: 'pay.chargeback.shortfall.recovered',
    meta: {
      disputeId: input.disputeId,
      paymentId: input.paymentId,
      merchantId: input.merchantId,
      rail: input.rail,
    },
    entries: [credit(railBoundary(input.rail, input.assetId), input.amount), debit(insuranceFund(input.assetId), input.amount)],
  };
}
