import type { Queryable } from '@intafaced/db';
import { z } from 'zod';
import { recordFundsPending } from './funds.js';
import { assertCategoryAllows, merchantCategoryRule } from '../onboarding-policy/category.js';
import { postPayRecipe } from '../ledger-receipt.js';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import {
  CaptureReconcileError,
  captureLedgerKey,
  runCaptureReconcile,
  type BookedCaptureCompletion,
  type CaptureReconcileInput,
  type CaptureReconcileMode,
  type CaptureReconcileReport,
} from '../capture-reconcile.js';
import { randomUUID } from 'node:crypto';
import { withPaymentAdmission, type PreparedLifecyclePaymentOperation } from '../payment-admission.js';
import { FRESH, type GuardReplay } from '../seams/guards.js';
import {
  formatAmount,
  houseFees,
  LedgerError,
  merchantFeeReceivableAccount,
  mulBps,
  parseAmount,
  partnerFeeReceivableAccount,
  type Amount,
  type LedgerTx,
} from '@intafaced/ledger-client';
import { isSandboxRailId } from '../sandbox-key-routing.js';
import { isRailHealthBlockingCode, railReasonCode, type PaymentIntent, type RailResult } from '../rails/rail-adapter.js';
import { PayoutAdmissionError, stable } from '../payout-admission.js';
import { assertNoPayerNameHold, holdOnPayerNames } from '../payer-name/holds.js';
import { allocateReceivingAddress, receivingAddressOf, requireReceivingWallet } from '../receiving-wallet/wallet.js';
import { withMoneySpan, withRailSpan } from '../tracing.js';
import type { MerchantRecord, PayService, PayServiceInternal, PaymentRow, PaymentStatus, PaymentView } from '../payment-service.js';
import {
  PayError,
  appendEvent,
  assertTransition,
  completeCheckoutSession,
  insertPayment,
  instrumentFor,
  lockPayment,
  paymentCreationPayload,
  paymentCustodyFor,
  partnerFeeBpsOf,
  paymentFeeBpsOf,
  railPayload,
  readPayment,
  refuseUnusableRail,
  toPayment,
} from './internal.js';

export async function createPayment(
  svc: PayServiceInternal,
  input: {
    requestId?: string;
    identityAuthority?: import('@intafaced/contracts').IdentityOperationIntent['authority'];
    merchantId: string;
    profileId?: string | null;
    amount: Amount;
    assetId: string;
    method: string;
    railAdapter: string;
    instrument?: PaymentIntent['instrument'];
    customerRef?: string;
    metadata?: Record<string, string>;
    keyEnv?: 'live' | 'sandbox';
  },
): Promise<PaymentView> {
  if (input.amount <= 0n) throw new PayError('Payment amount must be positive', 'pay.invalid_amount');

  if (input.keyEnv === 'sandbox' && !isSandboxRailId(input.railAdapter)) {
    throw new PayError(
      'A sandbox API key cannot create a payment on a live rail. NOTHING WAS ATTEMPTED.',
      'pay.sandbox_live_account_refused',
      { railAdapter: input.railAdapter },
    );
  }

  const adapter = svc.rails.require(input.railAdapter, 'authorize');

  if (input.profileId) {
    const profiles = await svc.sql<Array<{ id: string }>>`
      SELECT id FROM pay.payment_profiles
       WHERE id = ${input.profileId} AND merchant_id = ${input.merchantId}
    `;
    if (!profiles[0]) throw new PayError('payment profile not found for merchant', 'pay.profile_not_found');
  }

  const paymentId = input.requestId?.toLowerCase() ?? randomUUID();
  const prior = input.requestId ? await svc.existingPaymentCreation(svc.sql, input, paymentId) : null;
  if (!prior) {
    assertCategoryAllows(await merchantCategoryRule(svc.sql, input.merchantId), input.railAdapter, {
      sandboxKey: input.keyEnv === 'sandbox',
    });
  }
  const custody = paymentCustodyFor(svc.custodyLayer, adapter);
  return admitPaymentOperation(
    svc,
    {
      paymentId,
      merchantId: input.merchantId,
      kind: 'payment.create',
      authority: input.identityAuthority,
      payload: paymentCreationPayload(input, paymentId),
      beforeIdentityAdmit: async (tx, merchant) => {
        if (await svc.existingPaymentCreation(tx, input, paymentId)) return;
        if (custody === 'merchant_wallet') {
          paymentFeeBpsOf(merchant, svc.defaultFeeBps);
          await requireReceivingWallet(tx, input.merchantId);
        }
        if (custody === 'partner') partnerFeeBpsOf(svc.partnerFeeBps, adapter.id);
      },
    },
    async (tx, admitted) => {
      const existing = await svc.existingPaymentCreation(tx, input, paymentId);
      if (existing) return existing;
      if (custody === 'merchant_wallet') paymentFeeBpsOf(await svc.getMerchant(input.merchantId, tx), svc.defaultFeeBps);
      if (custody === 'partner') partnerFeeBpsOf(svc.partnerFeeBps, adapter.id);
      const row = await insertPayment(tx, { ...input, id: paymentId, sandbox: input.keyEnv === 'sandbox', custody });
      if (custody === 'merchant_wallet') await allocateReceivingAddress(tx, input.merchantId, row.id);
      return { ...toPayment(row), capturedAmount: 0n, refundedAmount: 0n, customerRef: input.customerRef ?? null };
    },
  );
}

export async function admitPaymentOperation<T>(
  svc: PayServiceInternal,
  input: PreparedLifecyclePaymentOperation & { beforeIdentityAdmit?: (tx: Queryable, merchant: MerchantRecord) => Promise<void> },
  effect: (tx: Queryable, admitted: boolean) => Promise<T>,
): Promise<T> {
  try {
    return await withPaymentAdmission(
      svc.sql,
      svc.identityOperationAdmission,
      input,
      async (tx) => {
        const merchant = await svc.lockMerchantEligibility(tx, input.merchantId);
        svc.assertMerchantActive(merchant);
        if (input.beforeIdentityAdmit) await input.beforeIdentityAdmit(tx, merchant);
      },
      async (tx, admitted) => {
        if (!admitted) svc.assertMerchantActive(await svc.lockMerchantEligibility(tx, input.merchantId));
        await svc.guards.beforePaymentAdmit({
          tx,
          kind: input.kind,
          paymentId: input.paymentId,
          merchantId: input.merchantId,
          payload: input.payload,
          replay: await svc.classifyPaymentAdmission(tx, input),
        });
        return effect(tx, admitted);
      },
      svc.identityAuthorityGuard,
    );
  } catch (error) {
    if (error instanceof PayoutAdmissionError) throw new PayError(error.message, error.code);
    throw error;
  }
}

const BEYOND_CAPTURE: ReadonlySet<string> = new Set(['captured', 'settled', 'refunded', 'disputed']);

export async function classifyPaymentAdmission(
  svc: PayServiceInternal,
  tx: Queryable,
  input: PreparedLifecyclePaymentOperation,
): Promise<GuardReplay> {
  const rows = await tx<Array<{ status: PaymentStatus; custody: PaymentRow['custody']; rail_adapter: string }>>`
    SELECT status, custody, rail_adapter FROM pay.payments WHERE id=${input.paymentId}
  `;
  const row = rows[0];
  const status = row?.status;
  if (!status) return FRESH;
  if (input.kind === 'payment.create') return { kind: 'replay', reason: 'payment_exists' };
  const beyondCapture = BEYOND_CAPTURE.has(status);
  if (input.kind === 'payment.authorize') {
    return beyondCapture || status === 'authorized' ? { kind: 'replay', reason: 'already_authorized' } : FRESH;
  }
  if (beyondCapture) return { kind: 'replay', reason: 'already_captured' };
  if (
    status === 'authorized' &&
    (await svc.ledger.getTxByKey(captureLedgerKey({ id: input.paymentId, custody: row.custody, rail_adapter: row.rail_adapter })))
  )
    return { kind: 'recovery', reason: 'ledger_already_booked' };
  return FRESH;
}

export async function existingPaymentCreation(
  svc: PayServiceInternal,
  tx: Queryable,
  input: Parameters<PayService['createPayment']>[0],
  paymentId: string,
): Promise<PaymentView | null> {
  const existing = await tx`SELECT id FROM pay.payments WHERE id=${paymentId}`;
  if (!existing[0]) return null;
  const current = await readPayment(tx, paymentId);
  const [created] = await tx`SELECT payload FROM pay.payment_events WHERE payment_id=${paymentId} AND event='created' LIMIT 1`;
  const expected = {
    amount: formatAmount(input.amount),
    assetId: input.assetId,
    method: input.method,
    railAdapter: input.railAdapter,
    customerRef: input.customerRef ?? null,
    instrument: input.instrument ?? null,
    metadata: input.metadata ?? {},
    ...(input.keyEnv === 'sandbox' ? { sandbox: true } : {}),
  };
  if (
    current.merchant_id !== input.merchantId.toLowerCase() ||
    current.profile_id !== (input.profileId?.toLowerCase() ?? null) ||
    !created ||
    stable(created.payload) !== stable(expected)
  )
    throw new PayError('Creation request differs from the original payment', 'pay.identity_admission_conflict');
  return svc.view(tx, current);
}

export async function authorize(
  svc: PayServiceInternal,
  paymentId: string,
  options: { identityAuthority?: import('@intafaced/contracts').IdentityOperationIntent['authority'] } = {},
): Promise<PaymentView> {
  return withMoneySpan('pay.authorize', { operation: 'authorize', paymentId }, async () => {
    const original = await readPayment(svc.sql, paymentId);
    if (['authorized', 'captured', 'settled'].includes(original.status)) return svc.getPayment(paymentId);
    if (svc.identityOperationAdmission) {
      const prepared =
        await svc.sql`SELECT payload FROM pay.payment_admissions WHERE business_id=${`payment.create:${paymentId.toLowerCase()}`}`;
      if (prepared[0])
        await svc.admitPaymentOperation(
          {
            paymentId,
            merchantId: original.merchant_id,
            kind: 'payment.create',
            payload: prepared[0].payload as Record<string, unknown>,
          },
          async (tx) => svc.view(tx, await readPayment(tx, paymentId)),
        );
    }
    const outcome = await svc.admitPaymentOperation(
      {
        paymentId,
        merchantId: original.merchant_id,
        kind: 'payment.authorize',
        authority: options.identityAuthority,
        payload: {
          paymentId,
          merchantId: original.merchant_id,
          amount: formatAmount(parseAmount(original.amount)),
          assetId: original.currency,
          railId: original.rail_adapter,
          method: original.method,
          instrument: (await instrumentFor(svc.sql, paymentId)) ?? null,
        },
      },
      async (tx, admitted) => {
        const observed = await readPayment(tx, paymentId);

        if (observed.status === 'authorized' || observed.status === 'captured' || observed.status === 'settled') {
          return { declined: false as const, view: await svc.view(tx, observed) };
        }

        const row = await lockPayment(tx, paymentId);
        if (row.status === 'authorized' || row.status === 'captured' || row.status === 'settled') {
          return { declined: false as const, view: await svc.view(tx, row) };
        }
        assertTransition(row, 'authorized');
        if (
          admitted &&
          (parseAmount(row.amount) !== parseAmount(original.amount) ||
            row.currency !== original.currency ||
            row.rail_adapter !== original.rail_adapter)
        )
          throw new PayError('Authorization payload changed after admission', 'pay.identity_admission_conflict');

        if ((await svc.paymentIsSandbox(tx, row.id)) && !isSandboxRailId(row.rail_adapter)) {
          throw new PayError(
            'A sandbox API key cannot create a payment on a live rail. NOTHING WAS ATTEMPTED.',
            'pay.sandbox_live_account_refused',
            { railAdapter: row.rail_adapter },
          );
        }

        const adapter = svc.rails.require(row.rail_adapter, 'authorize');
        refuseUnusableRail(adapter, svc.now());
        if (adapter.checksPayerName) await assertNoPayerNameHold(tx, row.id);

        const receiveAt = await receivingAddressOf(tx, row.id);
        const intent: PaymentIntent = {
          paymentId: row.id,
          merchantId: row.merchant_id,
          amount: parseAmount(row.amount),
          assetId: row.currency,
          method: row.method,
          instrument: await instrumentFor(tx, row.id),
          ...(receiveAt ? { receiveAt } : {}),
        };

        const result = await withRailSpan(adapter.id, 'authorize', async () => adapter.authorize(intent));
        if (!result.ok && isRailHealthBlockingCode(result.failureCode ?? '')) {
          const failureCode = railReasonCode(result.failureCode ?? '');
          throw new PayError(
            `Rail "${adapter.id}" is not usable (${result.failureReason ?? failureCode}). No value moved.`,
            'pay.rail_failed',
            { failureCode },
          );
        }
        await appendEvent(tx, row.id, 'rail.authorize', railPayload(result));

        if (result.ok && adapter.checksPayerName) {
          const received = result.status === 'pending' ? pendingReceived(result) : result.amount;
          const names = await holdOnPayerNames(tx, svc.payerNameMatchRule, row, { payerNames: result.payerNames, received });
          if (names === 'held') {
            await tx`UPDATE pay.payments SET rail_ref = ${result.railRef || null}, updated_at = now() WHERE id = ${row.id}`;
            return { declined: false as const, view: await svc.view(tx, { ...row, rail_ref: result.railRef || null }) };
          }
        }

        if (!result.ok) {
          await appendEvent(tx, row.id, 'failed', {
            failureCode: result.failureCode ?? 'rail.failed',
            failureReason: result.failureReason ?? null,
          });
          await tx`UPDATE pay.payments SET status = 'failed', updated_at = now() WHERE id = ${row.id}`;
          return { declined: true as const, result, view: await svc.view(tx, { ...row, status: 'failed' }) };
        }

        if (result.status === 'pending') {
          await tx`
            UPDATE pay.payments SET rail_ref = ${result.railRef || null}, updated_at = now() WHERE id = ${row.id}
          `;
          await appendEvent(tx, row.id, 'rail.pending', railPayload(result));
          return { declined: false as const, view: await svc.view(tx, { ...row, rail_ref: result.railRef || null }) };
        }

        await tx`
          UPDATE pay.payments
             SET status = 'authorized', rail_ref = ${result.railRef},
                 amount = ${formatAmount(result.amount)}::numeric, updated_at = now()
           WHERE id = ${row.id}
        `;
        await appendEvent(tx, row.id, 'authorized', { amount: formatAmount(result.amount), railRef: result.railRef });

        return {
          declined: false as const,
          view: await svc.view(tx, {
            ...row,
            status: 'authorized',
            rail_ref: result.railRef,
            amount: formatAmount(result.amount),
          }),
        };
      },
    );

    if (outcome.declined) {
      throw new PayError(outcome.result.failureReason ?? 'Rail declined the authorization', 'pay.rail_declined', {
        failureCode: outcome.result.failureCode,
      });
    }

    if (outcome.view.status === 'authorized') {
      svc.notifyPaymentEvent('payment.authorized', outcome.view);
    } else if (outcome.view.status === 'failed') {
      svc.notifyPaymentEvent('payment.failed', outcome.view);
    }
    return outcome.view;
  });
}

function assertCapturable(row: { id: string; status: string }): void {
  if (row.status === 'authorized') return;
  throw new PayError(`Payment ${row.id} is ${row.status}; only an authorized payment is captured`, 'pay.invalid_transition', {
    from: row.status,
    to: 'captured',
  });
}

export async function capture(
  svc: PayServiceInternal,
  paymentId: string,
  options: {
    amount?: Amount;
    identityAuthority?: import('@intafaced/contracts').IdentityOperationIntent['authority'];
    keyEnv?: 'sandbox';
  } = {},
): Promise<PaymentView> {
  const original = await readPayment(svc.sql, paymentId);
  if (BEYOND_CAPTURE.has(original.status)) return svc.getPayment(paymentId);
  assertCapturable(original);
  return withMoneySpan('pay.capture', { operation: 'capture', paymentId }, async (span) =>
    svc
      .admitPaymentOperation(
        {
          paymentId,
          merchantId: original.merchant_id,
          kind: 'payment.capture',
          authority: options.identityAuthority,
          payload: {
            paymentId,
            merchantId: original.merchant_id,
            amount: formatAmount(parseAmount(original.amount)),
            requestedAmount: options.amount === undefined ? null : formatAmount(options.amount),
            assetId: original.currency,
            railId: original.rail_adapter,
            railRef: original.rail_ref,
          },
        },
        async (tx, admitted) => {
          const observed = await readPayment(tx, paymentId);

          if (BEYOND_CAPTURE.has(observed.status)) return svc.view(tx, observed);

          // MUST KILL: Merchant → payment is the single svc-pay money lock order. The shared
          // merchant lock (taken in admitPaymentOperation, before the guard)
          // intentionally spans the rail + ledger calls below: if released
          // earlier, a cutoff could commit after this check but before the
          // irreversible capture, recreating the stale-eligibility race.
          const row = await lockPayment(tx, paymentId);
          if (BEYOND_CAPTURE.has(row.status)) return svc.view(tx, row);
          assertCapturable(row);
          if (svc.rails.has(row.rail_adapter) && svc.rails.get(row.rail_adapter).checksPayerName) await assertNoPayerNameHold(tx, row.id);
          if (
            admitted &&
            (parseAmount(row.amount) !== parseAmount(original.amount) ||
              row.currency !== original.currency ||
              row.rail_adapter !== original.rail_adapter ||
              row.rail_ref !== original.rail_ref)
          )
            throw new PayError('Capture payload changed after admission', 'pay.identity_admission_conflict');

          const authorized = parseAmount(row.amount);

          if (options.amount !== undefined) {
            if (options.amount > authorized) {
              throw new PayError(
                `Cannot capture ${formatAmount(options.amount)} against an authorization of ${formatAmount(authorized)}`,
                'pay.capture_exceeds_authorized',
                { authorized: formatAmount(authorized), requested: formatAmount(options.amount) },
              );
            }
            if (options.amount < authorized) {
              throw new PayError(
                'Partial capture is not expressible through the RailAdapter interface (§6.1) — refund the difference instead',
                'pay.partial_capture_unsupported',
                { authorized: formatAmount(authorized), requested: formatAmount(options.amount) },
              );
            }
          }

          if (!row.rail_ref) {
            throw new PayError(`Payment ${row.id} has no rail reference to capture`, 'pay.invalid_transition');
          }

          const custody = row.custody ?? 'platform';
          const outside = custody !== 'platform';
          const bookedFee =
            custody === 'merchant_wallet' || custody === 'partner'
              ? await existingOutsideCustodyFee(svc, { ...row, custody }, authorized)
              : null;
          const feeCall = outside && !bookedFee ? await outsideCustodyFeeCall(svc, tx, row, authorized) : null;

          svc.refuseSandboxLive(
            options.keyEnv === 'sandbox' || (await svc.paymentIsSandbox(tx, row.id)),
            postRecipeRequest(
              feeCall ??
                paymentCaptureCall({
                  paymentId: row.id,
                  merchantId: row.merchant_id,
                  assetId: row.currency,
                  amount: authorized,
                  rail: row.rail_adapter,
                  railRef: row.rail_ref,
                }),
            ).request,
          );

          const adapter = svc.rails.require(row.rail_adapter, 'capture');
          refuseUnusableRail(adapter, svc.now());
          const railRef = row.rail_ref;

          const result = await withRailSpan(adapter.id, 'capture', async () => adapter.capture(railRef, { authorized }));
          await appendEvent(tx, row.id, 'rail.capture', railPayload(result));

          if (!result.ok) {
            throw new PayError(result.failureReason ?? 'Rail failed to capture', 'pay.rail_failed', {
              failureCode: result.failureCode,
            });
          }

          if (result.amount !== authorized || result.assetId !== row.currency) {
            throw new PayError(
              `Rail captured ${formatAmount(result.amount)} against an authorization of ${formatAmount(authorized)}`,
              'pay.rail_amount_mismatch',
              { authorized: formatAmount(authorized), captured: formatAmount(result.amount) },
            );
          }

          const posted = outside
            ? (bookedFee ?? (feeCall ? await postPayRecipe(svc.ledger, feeCall) : null))
            : await postPayRecipe(
                svc.ledger,
                paymentCaptureCall({
                  paymentId: row.id,
                  merchantId: row.merchant_id,
                  assetId: row.currency,
                  amount: result.amount,
                  rail: adapter.id,
                  railRef: result.railRef,
                }),
              );

          if (result.funds?.state === 'pending') {
            await recordFundsPending(tx, row.id, {
              ...(result.funds.availableOn ? { availableOn: result.funds.availableOn } : {}),
              source: 'rail.capture',
            });
          }

          const view = await svc.finishBookedCapture(tx, row, {
            ledgerTxId: posted?.id ?? null,
            amount: result.amount,
            railRef: result.railRef,
            ...(bookedFee ? { postedAt: bookedFee.postedAt } : {}),
          });
          span.setAttribute('intafaced.amount', formatAmount(result.amount));
          return view;
        },
      )
      .then((view) => {
        if (view.status === 'captured') svc.notifyPaymentEvent('payment.captured', view);
        return view;
      }),
  );
}

export async function finishBookedCapture(
  svc: PayServiceInternal,
  tx: Queryable,
  row: PaymentRow,
  booked: BookedCaptureCompletion,
): Promise<PaymentView> {
  await svc.guards.afterPaymentCaptureBooked({
    tx,
    paymentId: row.id,
    merchantId: row.merchant_id,
    assetId: row.currency,
    amount: booked.amount,
    ...(booked.postedAt ? { at: booked.postedAt } : {}),
  });
  await appendEvent(tx, row.id, 'captured', {
    amount: formatAmount(booked.amount),
    railRef: booked.railRef,
    ledgerTxId: booked.ledgerTxId,
  });
  await tx`UPDATE pay.payments SET status = 'captured', updated_at = now() WHERE id = ${row.id}`;
  await completeCheckoutSession(tx, { id: row.id, amount: booked.amount, currency: row.currency });
  return svc.view(tx, { ...row, status: 'captured' });
}

const PricingHistoryRow = z.object({ from_fee_bps: z.number().int() });

export async function reconcileAuthorizedCaptures(
  svc: PayServiceInternal,
  input: CaptureReconcileInput,
  mode: CaptureReconcileMode,
): Promise<CaptureReconcileReport> {
  try {
    return await runCaptureReconcile(
      {
        sql: svc.sql,
        ledger: svc.ledger,
        lockMerchant: async (tx, merchantId) => {
          await svc.lockMerchantEligibility(tx, merchantId);
        },
        complete: async (tx, row, booked) => {
          if (booked.funds?.state === 'pending') {
            await recordFundsPending(tx, row.id, {
              ...(booked.funds.availableOn ? { availableOn: booked.funds.availableOn } : {}),
              source: 'rail.capture',
            });
          }
          return svc.finishBookedCapture(tx, row as PaymentRow, booked);
        },
        onReconciled: (view) => {
          if (view.status === 'captured') svc.notifyPaymentEvent('payment.captured', view as PaymentView);
        },
        feeBpsFor: async (tx, row, asOf) => {
          if (row.custody === 'merchant_wallet') {
            if (asOf) {
              const history = PricingHistoryRow.array().parse(
                await tx`
                  SELECT from_fee_bps
                    FROM pay.merchant_pricing_events
                   WHERE merchant_id = ${row.merchant_id}
                     AND created_at > ${asOf}
                   ORDER BY created_at ASC, seq ASC
                   LIMIT 1
                `,
              );
              if (history[0]) return history[0].from_fee_bps;
            }
            return paymentFeeBpsOf(await svc.getMerchant(row.merchant_id, tx), svc.defaultFeeBps);
          }
          return partnerFeeBpsOf(svc.partnerFeeBps, row.rail_adapter);
        },
        queryRailCapture: async (railAdapter, railRef) => {
          if (!svc.rails.has(railAdapter)) return { status: 'unknown' };
          const adapter = svc.rails.get(railAdapter);
          if (typeof adapter.queryCapture !== 'function') return { status: 'unknown' };
          return adapter.queryCapture(railRef);
        },
      },
      input,
      mode,
    );
  } catch (error) {
    if (error instanceof CaptureReconcileError) throw new PayError(error.message, error.code);
    throw error;
  }
}

function pendingReceived(result: RailResult): Amount {
  const received = result.raw?.received;
  if (typeof received !== 'string') return 0n;
  try {
    return parseAmount(received);
  } catch {
    return 0n;
  }
}

function paymentCaptureCall(input: {
  paymentId: string;
  merchantId: string;
  assetId: string;
  amount: Amount;
  rail: string;
  railRef: string;
}): PostRecipeCall {
  return {
    recipe: 'paymentCapture',
    input: {
      paymentId: input.paymentId,
      merchantId: input.merchantId,
      assetId: input.assetId,
      amount: formatAmount(input.amount),
      rail: input.rail,
      railRef: input.railRef,
    },
  };
}

async function existingOutsideCustodyFee(
  svc: PayServiceInternal,
  row: PaymentRow & { custody: 'merchant_wallet' | 'partner' },
  authorized: Amount,
): Promise<LedgerTx | null> {
  const key = captureLedgerKey({ id: row.id, custody: row.custody, rail_adapter: row.rail_adapter });
  const booked = await svc.ledger.getTxByKey(key);
  if (!booked) return null;

  const refuse = () => new LedgerError('Ledger acknowledgement does not match the original payment request', 'pay.ledger_receipt_mismatch');
  const expectedReason = row.custody === 'merchant_wallet' ? 'merchant_fee.earned' : 'partner_fee.earned';
  if (
    typeof booked.id !== 'string' ||
    !booked.id.trim() ||
    typeof booked.hash !== 'string' ||
    !booked.hash.trim() ||
    !(booked.postedAt instanceof Date) ||
    !Number.isFinite(booked.postedAt.getTime()) ||
    booked.idempotencyKey !== key ||
    booked.module !== 'pay' ||
    booked.reason !== expectedReason ||
    !Array.isArray(booked.entries) ||
    booked.entries.length !== 2
  ) {
    throw refuse();
  }

  const houseFeesAccountId = (await svc.ledger.balance(houseFees('pay', row.currency))).accountId;
  const receivableAccountId = (
    await svc.ledger.balance(
      row.custody === 'merchant_wallet'
        ? merchantFeeReceivableAccount('pay', row.merchant_id, row.currency)
        : partnerFeeReceivableAccount(row.rail_adapter, row.currency),
    )
  ).accountId;
  if (!houseFeesAccountId || !receivableAccountId || houseFeesAccountId === receivableAccountId) throw refuse();

  const debit = booked.entries.find((e) => e.direction === 'debit' && e.accountId === houseFeesAccountId);
  const credit = booked.entries.find((e) => e.direction === 'credit' && e.accountId === receivableAccountId);
  if (
    !debit ||
    !credit ||
    debit.txId !== booked.id ||
    credit.txId !== booked.id ||
    debit.assetId !== row.currency ||
    credit.assetId !== row.currency ||
    debit.amount !== credit.amount ||
    debit.amount <= 0n ||
    debit.amount > authorized
  ) {
    throw refuse();
  }

  if (!outsideFeeMetaMatches(row, booked.meta, { authorized, fee: debit.amount })) throw refuse();
  return booked;
}

function outsideFeeMetaMatches(
  row: Pick<PaymentRow, 'id' | 'merchant_id' | 'rail_adapter'> & { custody: 'merchant_wallet' | 'partner' },
  meta: LedgerTx['meta'] | undefined,
  amounts: { readonly authorized: Amount; readonly fee: Amount },
): boolean {
  const metaPayment = meta?.paymentId;
  if (metaPayment !== undefined && (typeof metaPayment !== 'string' || metaPayment.toLowerCase() !== row.id.toLowerCase())) {
    return false;
  }
  if (row.custody === 'merchant_wallet') {
    const metaMerchant = meta?.merchantId;
    if (metaMerchant !== undefined && (typeof metaMerchant !== 'string' || metaMerchant.toLowerCase() !== row.merchant_id.toLowerCase())) {
      return false;
    }
  } else {
    const metaPartner = meta?.partnerId;
    if (metaPartner !== undefined && (typeof metaPartner !== 'string' || metaPartner !== row.rail_adapter)) return false;
  }
  const metaGross = meta?.grossAmount;
  if (metaGross !== undefined) {
    if (typeof metaGross !== 'string') return false;
    let parsedGross: Amount;
    try {
      parsedGross = parseAmount(metaGross);
    } catch {
      return false;
    }
    if (parsedGross !== amounts.authorized) return false;
  }
  const metaRate = meta?.rateBps;
  if (metaRate !== undefined) {
    if (typeof metaRate !== 'number' || !Number.isInteger(metaRate) || metaRate <= 0 || metaRate > 10_000) return false;
    if (mulBps(amounts.authorized, metaRate, 'floor') !== amounts.fee) return false;
  }
  return true;
}

async function outsideCustodyFeeCall(
  svc: PayServiceInternal,
  tx: Queryable,
  row: PaymentRow,
  gross: Amount,
): Promise<PostRecipeCall | null> {
  const bps =
    row.custody === 'merchant_wallet'
      ? paymentFeeBpsOf(await svc.getMerchant(row.merchant_id, tx), svc.defaultFeeBps)
      : partnerFeeBpsOf(svc.partnerFeeBps, row.rail_adapter);
  if (mulBps(gross, bps, 'floor') === 0n) return null;
  return row.custody === 'merchant_wallet'
    ? {
        recipe: 'merchantFeeEarn',
        input: {
          module: 'pay',
          merchantId: row.merchant_id,
          paymentId: row.id,
          assetId: row.currency,
          grossAmount: formatAmount(gross),
          rate: { bps },
        },
      }
    : {
        recipe: 'partnerFeeEarn',
        input: {
          partnerId: row.rail_adapter,
          module: 'pay',
          paymentId: row.id,
          assetId: row.currency,
          grossAmount: formatAmount(gross),
          rate: { bps },
        },
      };
}
