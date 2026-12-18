import { checkPayLedgerReceipt, depositWire, postPayRecipe, withdrawWire } from './ledger-receipt.js';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import type { RampLedger } from './ledger-client.js';
import type { ReversalUnsureWhy } from './custody/deposits/book.js';
import type { Sql } from 'postgres';
import { z } from 'zod';
import { withPayoutLock, payoutTransaction } from './payout-admission.js';
import { transaction } from '@intafaced/db';
import {
  classifyPostOutcome,
  formatAmount,
  parseAmount,
  POST_IN_FLIGHT_BOUND_SECONDS,
  provesPostNotCommitted,
  recipes,
  refusedWith,
  userAvailable,
  withdrawalHoldAccount,
  type Amount,
  type PostRequest,
} from '@intafaced/ledger-client';
import { PayError, assertWithdrawalListLimit } from './payment-service.js';
import { liveAccountsIn } from './sandbox-ledger-guard.js';
import {
  FRESH,
  NOOP_GUARDS,
  composeGuards,
  PayGuardRefusal,
  settleGuardRefusal,
  type GuardReplay,
  type PartialPayGuards,
  type PayGuards,
} from './seams/guards.js';
import {
  GUARD_WITHDRAWAL_LIMITS_UNWIRED,
  type PublishedLimitsView,
  type WithdrawalAllowanceView,
  type WithdrawalLimitReader,
} from './limits/reader.js';
import type { BankInternalWithdrawalPort } from '@intafaced/contracts';
import { asAssetId } from '@intafaced/contracts/asset-id';
import { bankInternalWithdrawalInputSchema, internalWithdrawalTransferId } from '@intafaced/contracts/bank-internal-withdrawal';
import {
  INTERNAL_RAIL,
  publicUnavailableReason,
  resolvePlatformDestination,
  type PublicUnavailableReason,
} from './withdrawals/internal.js';
import {
  assertStoredInternalTransition,
  assertStoredTransition,
  assertTransition,
  customerStatus,
  isCancellable,
  WITHDRAWAL_CANCELED_CODE,
  WITHDRAWAL_DROPPED_CODE,
  type DispatchJournal,
} from './withdrawals/status.js';
import type { WithdrawalEligibility, EligibilityView } from './withdrawals/eligibility.js';
import type { PurchaseHoldGuard } from './withdrawals/purchase-holds/service.js';
import type { WithdrawalHistory, WithdrawalHistoryFilter, WithdrawalHistoryPage } from './withdrawals/history.js';
import { noteAutoTripAccountError } from './halts/autotrip-log.js';
import { isRailHealthFailureCode } from './halts/rail-health.js';
import { payoutRailSourceKey, userHaltKey, type PayHaltStore } from './halts/store.js';
import { assertPayoutDestinationKind, DestinationKindError } from './payout-destination.js';
import {
  railBlockingReason,
  railReasonCode,
  railRefusalIfBlocking,
  type PayoutRailStatus,
  type RailAdapter,
  type RailResult,
  type SettlementInstruction,
} from './rails/rail-adapter.js';
import type { RailRegistry } from './rails/registry.js';
import { assertRailMayMoveValue, type ValueMovementPolicy } from './rails/posture.js';
import { withMoneySpan, withRailSpan } from './tracing.js';
import { railRetryWhileRequested, supportLabel, type ChainReader, type WalletAttempt, type WalletPay } from './wallet/wallet-pay.js';
import { acceptQuoteForSend, type SendOutDoor } from './withdrawals/send-out/door.js';
import { refuseIfFeeUnbound } from './withdrawals/send-out/fee-unbound.js';
import { WithdrawalQuoteError } from './withdrawals/quotes/errors.js';

export interface DepositRecord {
  id: string;
  userId: string;
  assetId: string;
  amount: Amount;
  rail: string;
  railRef: string;
  creditedBy: string;
  status: 'pending' | 'credited';
  createdAt: Date;
}

export interface WithdrawalRecord {
  id: string;
  userId: string;
  assetId: string;
  amount: Amount;
  rail: string;
  destination: { kind: string; ref: string };
  clientRef: string;
  railRef: string | null;
  attempts: number;
  failureCode: string | null;
  status: 'pending' | 'held' | 'sent' | 'failed';
  createdAt: Date;
  networkId: string | null;
  quoteRef: string | null;
  fee: Amount | null;
  journal?: DispatchJournal;
  dispatchJournaled?: boolean | null;
}

interface DepositRow {
  id: string;
  user_id: string;
  asset_id: string;
  amount: string;
  rail: string;
  rail_ref: string;
  credited_by: string;
  status: DepositRecord['status'];
  created_at: Date;
}

interface WithdrawalRow {
  id: string;
  user_id: string;
  asset_id: string;
  amount: string;
  rail: string;
  destination: { kind: string; ref: string };
  client_ref: string;
  rail_ref: string | null;
  attempts: number;
  failure_code: string | null;
  status: WithdrawalRecord['status'];
  created_at: Date;
  network_id?: string | null;
  quote_ref?: string | null;
  fee?: string | null;
  journal?: DispatchJournal;
  dispatch_journaled?: boolean | null;
}

export type CanceledWithdrawal = WithdrawalRecord & { holdReleased: boolean | null };

export interface UserMoneyOptions {
  readonly operatorCreditRails: readonly string[];

  readonly valueMovement?: ValueMovementPolicy;

  readonly guards?: PayGuards;

  readonly claimGuards?: PartialPayGuards;

  readonly haltStore?: PayHaltStore;

  readonly wallet?: WalletPay;

  readonly sendOut?: SendOutDoor;

  readonly chainReader?: ChainReader;

  readonly withdrawalLimits?: WithdrawalLimitReader;

  readonly withdrawalHistory?: WithdrawalHistory;

  readonly withdrawalEligibility?: WithdrawalEligibility;

  readonly purchaseHolds?: PurchaseHoldGuard;

  readonly internalSettlement?: BankInternalWithdrawalPort;

  readonly confirmLater?: boolean;
}

export function openWithdrawalHolds(sql: Sql): (userId: string, assetId: string) => Promise<Amount> {
  return async (userId, assetId) => {
    const rows = await sql<Array<{ total: string }>>`
      SELECT coalesce(sum(amount + coalesce(fee, 0)), 0)::text AS total FROM pay.withdrawals
       WHERE user_id = ${userId} AND asset_id = ${assetId} AND status IN ('pending', 'held')
    `;
    return parseAmount(rows[0]?.total ?? '0');
  };
}

export class UserMoneyService {
  private readonly creditableRails: ReadonlySet<string>;
  private readonly valueMovement: ValueMovementPolicy;
  private readonly guards: PayGuards;
  private readonly haltStore: PayHaltStore | undefined;
  private readonly wallet: WalletPay | undefined;
  private readonly sendOut: SendOutDoor | undefined;
  private readonly chainReader: ChainReader;
  private readonly withdrawalLimits: WithdrawalLimitReader | undefined;
  private readonly withdrawalHistory: WithdrawalHistory | undefined;
  private readonly withdrawalEligibility: WithdrawalEligibility | undefined;
  private readonly purchaseHolds: PurchaseHoldGuard | undefined;
  private readonly internalSettlement: BankInternalWithdrawalPort | undefined;
  private readonly confirmLater: boolean;

  constructor(
    private readonly sql: Sql,
    private readonly ledger: RampLedger,
    private readonly rails: RailRegistry,
    options: UserMoneyOptions,
  ) {
    this.creditableRails = new Set(options.operatorCreditRails);
    this.valueMovement = options.valueMovement ?? 'allow-sandbox';
    this.guards = options.claimGuards ? composeGuards(options.guards ?? NOOP_GUARDS, options.claimGuards) : (options.guards ?? NOOP_GUARDS);
    this.haltStore = options.haltStore;
    this.wallet = options.wallet;
    this.sendOut = options.sendOut;
    this.chainReader = options.chainReader ?? { confirm: async () => 'down' };
    this.withdrawalLimits = options.withdrawalLimits;
    this.withdrawalHistory = options.withdrawalHistory;
    this.withdrawalEligibility = options.withdrawalEligibility;
    this.purchaseHolds = options.purchaseHolds;
    this.internalSettlement = options.internalSettlement;
    this.confirmLater = options.confirmLater === true;
  }

  async credit(input: {
    userId: string;
    assetId: string;
    amount: Amount;
    rail: string;
    railRef: string;
    creditedBy: string;
    keyEnv?: 'sandbox';
  }): Promise<DepositRecord> {
    if (input.amount <= 0n) throw new PayError('Deposit amount must be positive', 'pay.invalid_amount');
    if (input.keyEnv === 'sandbox') {
      refuseSandboxLive(
        recipes.deposit({
          userId: input.userId,
          assetId: input.assetId,
          amount: input.amount,
          rail: input.rail,
          railRef: input.railRef,
        }),
      );
    }

    if (!this.rails.has(input.rail)) {
      throw new PayError(`No rail adapter "${input.rail}" — registered: ${this.rails.ids().join(', ')}`, 'pay.rail_unknown');
    }
    if (!this.creditableRails.has(input.rail)) {
      throw new PayError(
        `Rail "${input.rail}" does not accept operator credits — a real rail's deposits arrive through its own confirmation path`,
        'pay.rail_not_creditable',
        { rail: input.rail, creditable: [...this.creditableRails] },
      );
    }

    return withMoneySpan(
      'pay.deposit',
      { operation: 'deposit', rail: input.rail, railRef: input.railRef, amount: formatAmount(input.amount) },
      async (span) => {
        const claimed = await this.claimDeposit(input);

        if (claimed.status === 'credited') return claimed;

        await postPayRecipe(this.ledger, {
          recipe: 'deposit',
          input: depositWire({
            userId: claimed.userId,
            assetId: claimed.assetId,
            amount: claimed.amount,
            rail: claimed.rail,
            railRef: claimed.railRef,
          }),
        });

        await this.sql`
          UPDATE pay.deposits SET status = 'credited', updated_at = now()
           WHERE id = ${claimed.id} AND status = 'pending'
        `;

        span.setAttribute('intafaced.amount', formatAmount(claimed.amount));
        return { ...claimed, status: 'credited' as const };
      },
    );
  }

  async postCustodyDeposit(input: {
    userId: string;
    assetId: string;
    amount: Amount;
    networkId: string;
    txHash: string;
    outputIndex: number;
  }): Promise<{ id: string }> {
    if (input.amount <= 0n) throw new PayError('Deposit amount must be positive', 'pay.invalid_amount');
    const rail = 'crypto-native';
    if (!this.rails.has(rail)) throw new PayError(`No rail adapter "${rail}"`, 'pay.rail_unknown');
    const railRef = `${input.networkId}:${input.txHash}:${input.outputIndex}`;
    return withMoneySpan('pay.deposit', { operation: 'deposit', rail, railRef, amount: formatAmount(input.amount) }, async () => {
      const tx = await postPayRecipe(this.ledger, {
        recipe: 'deposit',
        input: depositWire({ userId: input.userId, assetId: input.assetId, amount: input.amount, rail, railRef }),
      });
      return { id: tx.id };
    });
  }

  async reverseCustodyDeposit(input: {
    userId: string;
    assetId: string;
    amount: Amount;
    networkId: string;
    txHash: string;
    outputIndex: number;
    again: boolean;
  }): Promise<{ state: 'reversed'; id: string } | { state: 'unfunded' } | { state: 'unsure'; why: ReversalUnsureWhy }> {
    if (input.amount <= 0n) throw new PayError('Deposit amount must be positive', 'pay.invalid_amount');
    const rail = 'crypto-native';
    if (!this.rails.has(rail)) throw new PayError(`No rail adapter "${rail}"`, 'pay.rail_unknown');
    const railRef = `${input.networkId}:${input.txHash}:${input.outputIndex}`;
    return withMoneySpan(
      'pay.deposit_reverse',
      { operation: 'deposit_reverse', rail, railRef, amount: formatAmount(input.amount) },
      async () => {
        const call: PostRecipeCall = {
          recipe: 'depositReverse',
          input: depositWire({
            userId: input.userId,
            assetId: input.assetId,
            amount: input.amount,
            rail,
            railRef,
            depositId: `${rail}:${railRef}`,
          }),
        };
        const request = postRecipeRequest(call).request;
        if (input.again) {
          const posted = await this.ledger.getTxByKey(request.idempotencyKey);
          if (posted) return { state: 'reversed' as const, id: (await checkPayLedgerReceipt(this.ledger, request, posted)).id };
        }
        try {
          const tx = await postPayRecipe(this.ledger, call);
          return { state: 'reversed' as const, id: tx.id };
        } catch (err) {
          if (refusedWith(err, ['ledger.insufficient_funds'])) return { state: 'unfunded' as const };
          if (classifyPostOutcome(err) === 'refused') {
            if (refusedWith(err, ['ledger.frozen'])) return { state: 'unsure' as const, why: 'frozen' as const };
            if (provesPostNotCommitted(err)) return { state: 'unsure' as const, why: 'refused' as const };
            return { state: 'unsure' as const, why: 'retried' as const };
          }
          throw err;
        }
      },
    );
  }

  private async claimDeposit(input: {
    userId: string;
    assetId: string;
    amount: Amount;
    rail: string;
    railRef: string;
    creditedBy: string;
  }): Promise<DepositRecord> {
    return transaction(
      this.sql,
      async (tx) => {
        const inserted = await tx<DepositRow[]>`
          INSERT INTO pay.deposits (user_id, asset_id, amount, rail, rail_ref, credited_by, status)
          VALUES (
            ${input.userId}, ${input.assetId}, ${formatAmount(input.amount)}::numeric,
            ${input.rail}, ${input.railRef}, ${input.creditedBy}, 'pending'
          )
          ON CONFLICT ("rail", "rail_ref") DO NOTHING
          RETURNING id, user_id, asset_id, amount, rail, rail_ref, credited_by, status, created_at
        `;
        if (inserted[0]) return toDeposit(inserted[0]);

        const rows = await tx<DepositRow[]>`
          SELECT id, user_id, asset_id, amount, rail, rail_ref, credited_by, status, created_at
            FROM pay.deposits WHERE rail = ${input.rail} AND rail_ref = ${input.railRef} FOR UPDATE
        `;
        const existing = toDeposit(rows[0]!);

        const mismatch = existing.userId !== input.userId || existing.assetId !== input.assetId || existing.amount !== input.amount;
        if (mismatch) {
          throw new PayError(
            `Rail reference ${input.rail}:${input.railRef} was already credited as ` +
              `${formatAmount(existing.amount)} ${existing.assetId} to ${existing.userId}`,
            'pay.deposit_conflict',
            {
              existing: { userId: existing.userId, assetId: existing.assetId, amount: formatAmount(existing.amount) },
              requested: { userId: input.userId, assetId: input.assetId, amount: formatAmount(input.amount) },
            },
          );
        }

        return existing;
      },
      { isolation: 'read committed', maxAttempts: 5 },
    );
  }

  private refuseFreshWithdrawal(adapter: RailAdapter): void {
    const blocked = railBlockingReason(adapter);
    if (!blocked) return;
    throw new PayError(`Rail "${adapter.id}" is not usable (${blocked}). No value moved.`, 'pay.rail_failed', {
      failureCode: railReasonCode(blocked),
    });
  }

  async preflightWithdrawal(input: {
    userId: string;
    assetId: string;
    amount: Amount;
    rail: string;
    destination: { kind: string; ref: string };
    clientRef: string;
    networkId?: string | null;
    quoteRef?: string | null;
    keyEnv?: 'sandbox';
  }): Promise<RailAdapter> {
    if (input.amount <= 0n) throw new PayError('Withdrawal amount must be positive', 'pay.invalid_amount');
    const prior = await this.sql<Array<{ status: string }>>`
      SELECT status FROM pay.withdrawals
       WHERE user_id = ${input.userId} AND client_ref = ${input.clientRef}
    `;
    const status = prior[0]?.status;
    const freshAsk = !status || status === 'failed';
    if (freshAsk && (await resolvePlatformDestination(this.sql, input.userId, input.destination)).kind !== 'external') {
      throw new PayError(
        'That address is an account on the platform; send it inside INTAFACED from Withdraw',
        'pay.withdrawal_platform_address',
      );
    }
    if (this.sendOut && freshAsk) this.sendOut.assertSigner(input);
    if (input.keyEnv === 'sandbox') {
      refuseSandboxLive(
        recipes.withdrawHold({
          userId: input.userId,
          assetId: input.assetId,
          amount: input.amount,
          rail: input.rail,
          withdrawalId: input.clientRef,
        }),
      );
    }

    const adapter = this.rails.require(input.rail, 'payout');

    assertRailMayMoveValue(adapter, 'payout', this.valueMovement);

    try {
      assertPayoutDestinationKind(adapter.id, freshAsk ? input.destination : recoveredDestination(input.destination));
    } catch (err) {
      if (err instanceof DestinationKindError) {
        throw new PayError(err.message, err.code);
      }
      throw err;
    }
    if (this.sendOut && freshAsk) await this.sendOut.assertDestination(input);
    return adapter;
  }

  async withdraw(
    input: {
      userId: string;
      assetId: string;
      amount: Amount;
      rail: string;
      destination: { kind: string; ref: string };
      clientRef: string;
      networkId?: string | null;
      quoteRef?: string | null;
      keyEnv?: 'sandbox';
    },
    options: { stopAfterHold?: boolean; dispatch?: boolean } = {},
  ): Promise<WithdrawalRecord> {
    const adapter = await this.preflightWithdrawal(input);
    const confirmsAtDepth = typeof adapter.payoutDepth === 'function';

    return withMoneySpan('pay.withdraw', { operation: 'withdraw', rail: input.rail, amount: formatAmount(input.amount) }, async (span) => {
      try {
        return await withPayoutLock(this.sql, `withdraw:${JSON.stringify([input.userId, input.clientRef])}`, async (connection) => {
          const [priorClaim] = await connection<Array<{ status: string; failure_code: string | null }>>`
            SELECT status, failure_code FROM pay.withdrawals
             WHERE user_id = ${input.userId} AND client_ref = ${input.clientRef}
          `;
          if (priorClaim?.failure_code === WITHDRAWAL_CANCELED_CODE) {
            throw new PayError('This withdrawal was cancelled; start a new one with a new client reference', 'pay.withdrawal_canceled');
          }
          const fresh = !priorClaim || priorClaim.status === 'failed';
          if (fresh) this.refuseFreshWithdrawal(adapter);
          if (this.sendOut && priorClaim?.status === 'failed') {
            this.sendOut.assertSigner(input);
            await this.sendOut.assertDestination(input);
          }

          let claimed = await this.claimWithdrawal(input, connection, fresh, options.stopAfterHold === true);

          if (claimed.status === 'sent') return claimed;

          if (claimed.status === 'held') {
            const [refusal] = await connection`
          SELECT outcome FROM pay.withdrawal_rail_attempts
           WHERE withdrawal_id = ${claimed.id} AND attempt = ${claimed.attempts}
        `;
            if (refusal?.outcome === 'refused') {
              const code = claimed.failureCode ?? 'rail.failed';
              await this.finalizeRailRefusal(claimed, code, connection);
              await this.noteUserWithdrawal(connection, claimed, 'refused', code, `withdraw:${claimed.id}:${claimed.attempts}`);
              throw new PayError('Rail refused the withdrawal', 'pay.rail_failed', {
                withdrawalId: claimed.id,
                failureCode: code,
              });
            }
            if (claimed.failureCode)
              throw new PayError('Original rail refusal is unproven; withdrawal remains held', 'pay.rail_outcome_unknown');
          }

          if (claimed.status !== 'held') this.refuseFreshWithdrawal(adapter);

          const attempt = claimed.attempts;
          const ledgerInput = {
            userId: claimed.userId,
            assetId: claimed.assetId,
            amount: claimed.amount,
            rail: claimed.rail,
            withdrawalId: `${claimed.id}:${attempt}`,
            ...feeLeg(claimed),
          };

          if (claimed.status !== 'held') {
            assertStoredTransition(claimed.status, 'held');
            const firstAsk = await stampHoldAsk(connection, claimed.id);
            try {
              await postPayRecipe(this.ledger, { recipe: 'withdrawHold', input: withdrawWire(ledgerInput) });
            } catch (error) {
              if (firstAsk && provesPostNotCommitted(error)) await clearHoldAsk(connection, claimed.id);
              refuseIfFeeUnbound(error, claimed.id, 'hold');
              throw new PayError(
                `Withdrawal ledger outcome is unknown; original claim remains pending: ${error instanceof Error ? error.message : 'ledger error'}`,
                'pay.ledger_outcome_unknown',
                { withdrawalId: claimed.id },
              );
            }
            if (options.stopAfterHold) return { ...claimed, journal: null };
            await connection`
          UPDATE pay.withdrawals SET status = 'held', failure_code = NULL, dispatch_journaled = true, updated_at = now()
           WHERE id = ${claimed.id} AND status = 'pending'
        `;
          }
          if (options.stopAfterHold) return claimed;

          if (this.confirmLater && confirmsAtDepth && claimed.networkId !== null && !options.dispatch) {
            const [current] = await connection<Array<{ journal: DispatchJournal; dispatch_journaled: boolean | null }>>`
          SELECT CASE WHEN a.outcome = 'accepted' AND a.confirmations > 0 THEN 'confirming' ELSE a.outcome END AS journal,
                 w.dispatch_journaled
            FROM pay.withdrawals w
            LEFT JOIN pay.withdrawal_rail_attempts a ON a.withdrawal_id = w.id AND a.attempt = w.attempts
           WHERE w.id = ${claimed.id}
        `;
            return {
              ...claimed,
              status: 'held',
              journal: current?.journal ?? null,
              dispatchJournaled: current?.dispatch_journaled ?? null,
            };
          }

          const prior = await connection<Array<{ outcome: string; rail_ref: string | null }>>`
        SELECT outcome, rail_ref FROM pay.withdrawal_rail_attempts
         WHERE withdrawal_id = ${claimed.id} AND attempt = ${attempt}
      `;
          const instruction = {
            settlementId: ledgerInput.withdrawalId,
            merchantId: claimed.userId,
            amount: claimed.amount,
            assetId: claimed.assetId,
            window: 'user-withdrawal',
            destination: claimed.destination,
          };
          let queriedRef: string | null = null;
          if (railRetryWhileRequested(prior[0]?.outcome) === 'unknown') {
            let queried = await this.queryRequestedWithdrawal(adapter, instruction, claimed.id);
            if (queried.status === 'reverted') {
              if (this.confirmLater && confirmsAtDepth && claimed.networkId !== null) {
                queried = { status: 'sent', railRef: queried.railRef };
              } else if (!queried.final) {
                throw new PayError('The chain reverted the requested attempt, not final yet; the hold stays', 'pay.rail_outcome_unknown', {
                  withdrawalId: claimed.id,
                  state: 'requested',
                });
              }
            }
            if (queried.status === 'not_sent' || queried.status === 'reverted') {
              const code = queried.status === 'reverted' ? 'rail.reverted' : 'rail.not_sent';
              await connection`
            UPDATE pay.withdrawal_rail_attempts SET outcome = 'refused'
             WHERE withdrawal_id = ${claimed.id} AND attempt = ${attempt} AND outcome = 'requested'
          `;
              await connection`
            UPDATE pay.withdrawals
               SET failure_code = ${code}, updated_at = now()
             WHERE id = ${claimed.id} AND status = 'held'
          `;
              await this.finalizeRailRefusal({ ...claimed, failureCode: code }, code, connection);
              await this.noteUserWithdrawal(connection, claimed, 'refused', code, `withdraw:${claimed.id}:${attempt}`);
              throw new PayError(
                code === 'rail.reverted'
                  ? 'The chain reverted the send; the hold went back'
                  : 'Rail status query confirmed the withdrawal was not sent',
                'pay.rail_failed',
                {
                  failureCode: code,
                  withdrawalId: claimed.id,
                },
              );
            }
            await connection`
          UPDATE pay.withdrawal_rail_attempts SET outcome = 'accepted', rail_ref = ${queried.railRef}
           WHERE withdrawal_id = ${claimed.id} AND attempt = ${attempt} AND outcome = 'requested'
        `;
            queriedRef = queried.railRef;
          }
          const journaledHold =
            claimed.status === 'held' && prior.length === 0
              ? (
                  await connection<Array<{ dispatch_journaled: boolean | null }>>`
                SELECT dispatch_journaled FROM pay.withdrawals WHERE id = ${claimed.id}
              `
                )[0]?.dispatch_journaled === true
              : false;
          const firstDispatch = prior.length === 0 && (claimed.status !== 'held' || journaledHold);
          const accepted = queriedRef ?? (prior[0]?.outcome === 'accepted' && prior[0].rail_ref);
          await connection`
        INSERT INTO pay.withdrawal_rail_attempts(withdrawal_id, attempt, outcome)
        VALUES (${claimed.id}, ${attempt}, 'requested') ON CONFLICT DO NOTHING
      `;
          let result: RailResult | { ok: true; railRef: string };
          try {
            result = accepted
              ? { ok: true, railRef: accepted }
              : (railRefusalIfBlocking(adapter, { amount: claimed.amount, assetId: claimed.assetId }) ??
                (await withRailSpan(adapter.id, 'payout', async () => adapter.payout(instruction))));
          } catch (error) {
            await this.noteUserWithdrawal(connection, claimed, 'throw');
            throw error;
          }
          if (!accepted && (!('amount' in result) || result.amount !== claimed.amount || result.assetId !== claimed.assetId))
            throw new PayError('Rail result does not identify the original withdrawal', 'pay.rail_outcome_unknown');
          if (result.ok && !accepted) {
            if (!('amount' in result) || result.amount !== claimed.amount || result.assetId !== claimed.assetId || !result.railRef.trim())
              throw new PayError('Rail payout receipt differs from the original withdrawal', 'pay.rail_amount_mismatch');
            await connection`
          UPDATE pay.withdrawal_rail_attempts SET outcome = 'accepted', rail_ref = ${result.railRef}
           WHERE withdrawal_id = ${claimed.id} AND attempt = ${attempt} AND outcome = 'requested'
        `;
          }

          if (!result.ok) {
            if (!firstDispatch)
              throw new PayError('Earlier rail result is unknown; original withdrawal remains held', 'pay.rail_outcome_unknown');
            const code = 'failureCode' in result ? (result.failureCode ?? 'rail.failed') : 'rail.failed';
            await connection`
          UPDATE pay.withdrawal_rail_attempts SET outcome = 'refused'
           WHERE withdrawal_id = ${claimed.id} AND attempt = ${attempt} AND outcome = 'requested'
        `;
            await connection`
            UPDATE pay.withdrawals
               SET failure_code = ${code}, updated_at = now()
             WHERE id = ${claimed.id} AND status = 'held'
          `;
            await this.finalizeRailRefusal({ ...claimed, failureCode: code }, code, connection);
            await this.noteUserWithdrawal(connection, claimed, 'refused', code, `withdraw:${claimed.id}:${attempt}`);
            throw new PayError(
              ('failureReason' in result ? result.failureReason : undefined) ?? 'Rail refused the withdrawal',
              'pay.rail_failed',
              {
                failureCode: code,
                withdrawalId: claimed.id,
              },
            );
          }

          if (this.confirmLater && confirmsAtDepth && claimed.networkId !== null) {
            const required = this.sendOut?.settleDepth ?? null;
            const read = await adapter.payoutDepth!(instruction);
            if (read !== null && typeof read === 'object') {
              if (required !== null && read.depth >= required) {
                const code = 'rail.reverted';
                await connection`
              UPDATE pay.withdrawal_rail_attempts SET confirmations = ${read.depth}
               WHERE withdrawal_id = ${claimed.id} AND attempt = ${attempt} AND outcome = 'accepted'
            `;
                await this.finalizeRailRefusal({ ...claimed, failureCode: code }, code, connection);
                await this.noteUserWithdrawal(connection, claimed, 'refused', code, `withdraw:${claimed.id}:${attempt}`);
                throw new PayError('The chain reverted the send; the hold went back', 'pay.rail_failed', {
                  failureCode: code,
                  withdrawalId: claimed.id,
                });
              }
            }
            const depth = typeof read === 'number' ? read : read === null ? null : read.depth;
            if (typeof read !== 'number' || required === null || read < required) {
              if (depth !== null) {
                await connection`
              UPDATE pay.withdrawal_rail_attempts SET confirmations = ${depth}
               WHERE withdrawal_id = ${claimed.id} AND attempt = ${attempt} AND outcome = 'accepted'
            `;
              }
              if (!accepted) await this.noteUserWithdrawal(connection, claimed, 'accepted');
              return {
                ...claimed,
                status: 'held' as const,
                journal: depth !== null && depth > 0 ? ('confirming' as const) : ('accepted' as const),
                dispatchJournaled: true,
              };
            }
          }
          assertStoredTransition('held', 'sent');
          try {
            await postPayRecipe(this.ledger, { recipe: 'withdrawSettle', input: withdrawWire(ledgerInput) });
          } catch (error) {
            refuseIfFeeUnbound(error, claimed.id, 'settle');
            throw new PayError(
              `Withdrawal ledger outcome is unknown; accepted rail receipt remains held: ${error instanceof Error ? error.message : 'ledger error'}`,
              'pay.ledger_outcome_unknown',
              { withdrawalId: claimed.id },
            );
          }

          await connection`
          UPDATE pay.withdrawals
             SET status = 'sent', rail_ref = ${result.railRef}, failure_code = NULL, updated_at = now()
           WHERE id = ${claimed.id}
        `;
          if (!accepted) await this.noteUserWithdrawal(connection, claimed, 'accepted');

          span.setAttribute('intafaced.amount', formatAmount(claimed.amount));
          return { ...claimed, status: 'sent' as const, railRef: result.railRef };
        });
      } catch (error) {
        await settleGuardRefusal(error);
        throw error;
      }
    });
  }

  async advanceWithdrawal(withdrawalId: string): Promise<WithdrawalRecord> {
    const row = await this.getWithdrawal(withdrawalId);
    return this.withdraw(
      {
        userId: row.userId,
        assetId: row.assetId,
        amount: row.amount,
        rail: row.rail,
        destination: row.destination,
        clientRef: row.clientRef,
        networkId: row.networkId,
        quoteRef: row.quoteRef,
      },
      { dispatch: true },
    );
  }

  async platformDestination(
    userId: string,
    destination: { kind: string; ref: string },
  ): Promise<{ kind: 'internal' | 'self' | 'external' } | { kind: 'unavailable'; reason: PublicUnavailableReason }> {
    const place = await resolvePlatformDestination(this.sql, userId, destination);
    return place.kind === 'unavailable' ? { kind: 'unavailable', reason: publicUnavailableReason(place.reason) } : { kind: place.kind };
  }

  async withdrawInternal(input: {
    userId: string;
    assetId: string;
    amount: Amount;
    destination: { kind: string; ref: string };
    clientRef: string;
    keyEnv?: 'sandbox';
  }): Promise<WithdrawalRecord> {
    if (input.amount <= 0n) throw new PayError('Withdrawal amount must be positive', 'pay.invalid_amount');
    if (input.keyEnv === 'sandbox') {
      refuseSandboxLive(
        recipes.withdrawHold({
          userId: input.userId,
          assetId: input.assetId,
          amount: input.amount,
          rail: INTERNAL_RAIL,
          withdrawalId: input.clientRef,
        }),
      );
    }
    const bank = this.internalSettlement;
    if (!bank)
      throw new PayError('Internal settlement is not connected in this process; nothing was claimed', 'pay.internal_settlement_unwired');
    const terms = bankInternalWithdrawalInputSchema.shape;
    if (!terms.assetId.safeParse(input.assetId).success) {
      throw new PayError('This asset cannot settle inside the platform', 'pay.internal_asset_unsupported');
    }
    if (!terms.amount.safeParse(formatAmount(input.amount)).success) {
      throw new PayError('This amount cannot settle inside the platform', 'pay.invalid_amount');
    }

    return withMoneySpan(
      'pay.withdraw',
      { operation: 'withdraw', rail: INTERNAL_RAIL, amount: formatAmount(input.amount) },
      async (span) => {
        try {
          return await withPayoutLock(this.sql, `withdraw:${JSON.stringify([input.userId, input.clientRef])}`, async (connection) => {
            const [prior] = await connection<Array<{ id: string; status: string; attempts: number; failure_code: string | null }>>`
            SELECT id, status, attempts, failure_code FROM pay.withdrawals
             WHERE user_id = ${input.userId} AND client_ref = ${input.clientRef}
          `;
            if (prior?.failure_code === WITHDRAWAL_CANCELED_CODE) {
              throw new PayError('This withdrawal was cancelled; start a new one with a new client reference', 'pay.withdrawal_canceled');
            }
            const fresh = !prior || prior.status === 'failed';
            const asked =
              prior?.status === 'pending' &&
              (
                await connection`
                SELECT 1 FROM pay.withdrawal_rail_attempts
                 WHERE withdrawal_id = ${prior.id} AND attempt = ${prior.attempts}
              `
              ).length > 0;

            const place = await resolvePlatformDestination(connection, input.userId, input.destination);
            if (place.kind === 'self') {
              throw new PayError(
                'That address is one of your own on the platform; a withdrawal to yourself is refused',
                'pay.withdrawal_self_send',
              );
            }
            if (place.kind === 'external') {
              throw new PayError('That address belongs to no account on the platform', 'pay.internal_destination_external');
            }
            if (place.kind === 'unavailable' && (!asked || place.toUserId === null)) {
              throw new PayError(
                'That platform address cannot take a transfer now; nothing was sent',
                'pay.internal_destination_unavailable',
                {
                  reason: publicUnavailableReason(place.reason),
                },
              );
            }
            const toUserId = place.toUserId!;

            const claimed = await this.claimWithdrawal({ ...input, rail: INTERNAL_RAIL }, connection, fresh);
            if (claimed.status === 'sent') return claimed;
            if (claimed.status !== 'pending') {
              throw new PayError('An internal withdrawal is never held; its state is unknown', 'pay.rail_outcome_unknown', {
                withdrawalId: claimed.id,
              });
            }
            const attempt = claimed.attempts;

            await connection`
            INSERT INTO pay.withdrawal_rail_attempts(withdrawal_id, attempt, outcome)
            VALUES (${claimed.id}, ${attempt}, 'requested') ON CONFLICT DO NOTHING
          `;
            const answer = await bank.settle({
              transferId: internalWithdrawalTransferId(claimed.id),
              fromUserId: claimed.userId,
              toUserId,
              assetId: asAssetId(claimed.assetId),
              amount: formatAmount(claimed.amount),
            });

            if (answer.state === 'posted') {
              assertStoredInternalTransition('pending', 'sent');
              await payoutTransaction(connection, async (tx) => {
                await tx`
                UPDATE pay.withdrawal_rail_attempts SET outcome = 'accepted', rail_ref = ${answer.ledgerTxId}
                 WHERE withdrawal_id = ${claimed.id} AND attempt = ${attempt}
              `;
                await tx`
                UPDATE pay.withdrawals SET status = 'sent', rail_ref = ${answer.ledgerTxId}, failure_code = NULL, updated_at = now()
                 WHERE id = ${claimed.id} AND status = 'pending'
              `;
              });
              span.setAttribute('intafaced.amount', formatAmount(claimed.amount));
              return { ...claimed, status: 'sent' as const, railRef: answer.ledgerTxId, failureCode: null, journal: 'accepted' as const };
            }

            if (answer.state === 'refused') {
              assertStoredInternalTransition('pending', 'failed');
              await payoutTransaction(connection, async (tx) => {
                await tx`
                UPDATE pay.withdrawal_rail_attempts SET outcome = 'refused'
                 WHERE withdrawal_id = ${claimed.id} AND attempt = ${attempt} AND outcome = 'requested'
              `;
                await tx`
                UPDATE pay.withdrawals
                   SET status = 'failed', failure_code = ${answer.code}, attempts = attempts + 1, updated_at = now()
                 WHERE id = ${claimed.id} AND status = 'pending'
              `;
              });
              throw new PayError('The transfer inside the platform was refused; nothing moved', 'pay.internal_settlement_refused', {
                withdrawalId: claimed.id,
                failureCode: answer.code,
              });
            }

            throw new PayError(
              'The transfer inside the platform has no answer yet; retry with the same client reference to finish it',
              'pay.rail_outcome_unknown',
              { withdrawalId: claimed.id, state: 'requested' },
            );
          });
        } catch (error) {
          await settleGuardRefusal(error);
          throw error;
        }
      },
    );
  }

  private async claimWithdrawal(
    input: {
      userId: string;
      assetId: string;
      amount: Amount;
      rail: string;
      destination: { kind: string; ref: string };
      clientRef: string;
      networkId?: string | null;
      quoteRef?: string | null;
    },
    connection: Sql,
    fresh: boolean,
    stopAfterHold = false,
  ): Promise<WithdrawalRecord> {
    return payoutTransaction(connection, async (tx) => {
      const quoteRef = input.quoteRef ?? null;
      const networkId = quoteRef === null ? null : (input.networkId ?? null);
      const [prior] = await tx<Array<{ fee: string | null }>>`
          SELECT fee FROM pay.withdrawals WHERE user_id = ${input.userId} AND client_ref = ${input.clientRef}
        `;
      let fee: Amount | null = prior?.fee == null ? null : parseAmount(prior.fee);
      if (!prior && quoteRef !== null) {
        if (networkId === null) {
          throw new WithdrawalQuoteError('withdrawal_quote.terms_differ', 'a quoted withdrawal names the network its quote is for');
        }
        fee = (await acceptQuoteForSend(tx, { ...input, networkId, quoteRef }, new Date())).fee;
      }
      await this.guards.beforeUserMoneyWithdrawal({
        tx,
        ...input,
        ...(fee !== null && fee > 0n ? { fee } : {}),
        stopAfterHold,
        replay: await this.classifyWithdrawal(tx, input),
      });
      if (fresh) await this.assertNotHeldFromPurchase(tx, { ...input, amount: input.amount + (fee ?? 0n) });

      const inserted = prior
        ? []
        : await tx<WithdrawalRow[]>`
          INSERT INTO pay.withdrawals (user_id, asset_id, amount, rail, destination, client_ref, status, network_id, quote_ref, fee)
          VALUES (
            ${input.userId}, ${input.assetId}, ${formatAmount(input.amount)}::numeric, ${input.rail},
            ${tx.json(input.destination as never)}, ${input.clientRef}, 'pending',
            ${networkId}, ${quoteRef}, ${fee === null ? null : formatAmount(fee)}::numeric
          )
          ON CONFLICT ("user_id", "client_ref") DO NOTHING
          RETURNING id, user_id, asset_id, amount, rail, destination, client_ref, rail_ref, attempts, failure_code, status, created_at, network_id, quote_ref, fee
        `;
      if (inserted[0]) return toWithdrawal(inserted[0]);

      const rows = await tx<WithdrawalRow[]>`
          SELECT id, user_id, asset_id, amount, rail, destination, client_ref, rail_ref, attempts, failure_code, status, created_at, network_id, quote_ref, fee
            FROM pay.withdrawals WHERE user_id = ${input.userId} AND client_ref = ${input.clientRef} FOR UPDATE
        `;
      const existing = toWithdrawal(rows[0]!);

      const mismatch =
        existing.assetId !== input.assetId ||
        existing.amount !== input.amount ||
        existing.rail !== input.rail ||
        existing.destination.kind !== input.destination.kind ||
        existing.destination.ref !== input.destination.ref ||
        existing.quoteRef !== quoteRef ||
        existing.networkId !== networkId;
      if (mismatch) {
        throw new PayError(
          `Client reference "${input.clientRef}" already names a withdrawal of ` +
            `${formatAmount(existing.amount)} ${existing.assetId} to ${existing.destination.kind}`,
          'pay.withdrawal_conflict',
          { withdrawalId: existing.id },
        );
      }

      if (existing.status === 'failed') {
        assertStoredTransition('failed', 'pending');
        await tx`
          UPDATE pay.withdrawals
             SET status = 'pending', failure_code = NULL, hold_attempted_at = NULL, updated_at = now()
           WHERE id = ${existing.id} AND status = 'failed'
        `;
        return { ...existing, status: 'pending', failureCode: null };
      }

      return existing;
    });
  }

  private async noteUserWithdrawal(
    connection: Sql,
    claimed: { userId: string; rail: string },
    outcome: 'accepted' | 'refused' | 'throw',
    failureCode?: string | null,
    eventKey?: string,
  ): Promise<void> {
    if (!this.haltStore) return;
    const target = { level: 'user' as const, userId: claimed.userId };
    const source = payoutRailSourceKey(claimed.rail);
    try {
      if (outcome === 'accepted') {
        await this.haltStore.recordSuccess('payout', target, source, connection);
        return;
      }
      if (outcome === 'refused' && !isRailHealthFailureCode(failureCode)) return;
      await this.haltStore.recordFailure('payout', target, source, connection, eventKey);
    } catch (error) {
      noteAutoTripAccountError({
        op: outcome === 'accepted' ? 'recordSuccess' : 'recordFailure',
        scope: 'payout',
        target: userHaltKey(claimed.userId),
        sourceKey: source,
        name: error instanceof Error ? error.name : 'unknown',
      });
    }
  }

  private async classifyWithdrawal(tx: Sql, input: { userId: string; clientRef: string }): Promise<GuardReplay> {
    const rows = await tx<Array<{ id: string; status: WithdrawalRecord['status']; attempts: number; rail: string }>>`
      SELECT id, status, attempts, rail FROM pay.withdrawals WHERE user_id = ${input.userId} AND client_ref = ${input.clientRef}
    `;
    const row = rows[0];
    if (!row || row.status === 'failed') return FRESH;
    if (row.status === 'sent') return { kind: 'replay', reason: 'withdrawal_already_sent' };
    if (row.rail === INTERNAL_RAIL && row.status === 'pending') {
      const [asked] = await tx`
        SELECT 1 FROM pay.withdrawal_rail_attempts WHERE withdrawal_id = ${row.id} AND attempt = ${row.attempts}
      `;
      return asked ? { kind: 'recovery', reason: 'withdrawal_internal_send_asked' } : FRESH;
    }
    if (row.status === 'held') {
      const [attempt] = await tx<Array<{ outcome: string; rail_ref: string | null }>>`
        SELECT outcome, rail_ref FROM pay.withdrawal_rail_attempts WHERE withdrawal_id = ${row.id} AND attempt = ${row.attempts}
      `;
      const railAnswered = attempt?.outcome === 'refused' || (attempt?.outcome === 'accepted' && Boolean(attempt.rail_ref));
      return railAnswered
        ? { kind: 'replay', reason: 'withdrawal_rail_outcome_recorded' }
        : { kind: 'recovery', reason: 'withdrawal_hold_booked' };
    }
    return (await this.ledger.getTxByKey(`withdraw.hold:${row.id}:${row.attempts}`))
      ? { kind: 'recovery', reason: 'withdrawal_hold_booked' }
      : FRESH;
  }

  private async queryRequestedWithdrawal(
    adapter: RailAdapter,
    instruction: SettlementInstruction,
    withdrawalId: string,
  ): Promise<{ status: 'sent'; railRef: string } | { status: 'not_sent' } | { status: 'reverted'; railRef: string; final: boolean }> {
    const unknown = (message: string): never => {
      throw new PayError(message, 'pay.rail_outcome_unknown', { withdrawalId, state: 'requested' });
    };
    if (typeof adapter.payoutIdempotencyKey !== 'function' || typeof adapter.queryPayout !== 'function') {
      return unknown('Rail has no status query for the requested attempt; the hold stays');
    }
    let queried: PayoutRailStatus;
    try {
      queried = await withRailSpan(adapter.id, 'queryPayout', async () => adapter.queryPayout!(adapter.payoutIdempotencyKey!(instruction)));
    } catch {
      return unknown('Rail status query failed for the requested attempt; the hold stays');
    }
    if (queried.status === 'not_sent') return { status: 'not_sent' };
    if (queried.status === 'reverted') {
      if (!queried.railRef.trim()) return unknown('Rail reported a revert with no reference; the hold stays');
      return { status: 'reverted', railRef: queried.railRef, final: queried.final };
    }
    if (queried.status !== 'sent') return unknown('Rail cannot say whether the requested attempt was sent; the hold stays');
    if (
      !queried.railRef?.trim() ||
      (queried.amount !== null && queried.amount !== instruction.amount) ||
      (queried.assetId !== null && queried.assetId !== instruction.assetId)
    ) {
      throw new PayError('Rail status does not match the held withdrawal', 'pay.rail_amount_mismatch', {
        withdrawalId,
        state: 'requested',
      });
    }
    return { status: 'sent', railRef: queried.railRef };
  }

  private async finalizeRailRefusal(claimed: WithdrawalRecord, failureCode: string, connection: Sql): Promise<void> {
    const attempt = claimed.attempts;
    const ledgerInput = {
      userId: claimed.userId,
      assetId: claimed.assetId,
      amount: claimed.amount,
      rail: claimed.rail,
      withdrawalId: `${claimed.id}:${attempt}`,
      ...feeLeg(claimed),
    };
    assertStoredTransition('held', 'failed');
    try {
      await postPayRecipe(this.ledger, { recipe: 'withdrawReverse', input: withdrawWire(ledgerInput) });
    } catch (error) {
      refuseIfFeeUnbound(error, claimed.id, 'reverse');
      throw error;
    }
    await connection`
        UPDATE pay.withdrawals
           SET status = 'failed', attempts = attempts + 1,
               failure_code = ${failureCode}, updated_at = now()
         WHERE id = ${claimed.id} AND status = 'held'
      `;
  }

  async cancelWithdrawal(input: { userId: string; withdrawalId: string }): Promise<CanceledWithdrawal> {
    const [found] = await this.sql<WithdrawalRow[]>`
      SELECT id, user_id, asset_id, amount, rail, destination, client_ref, rail_ref, attempts, failure_code, status, created_at, network_id, quote_ref, fee
        FROM pay.withdrawals WHERE id = ${input.withdrawalId} AND user_id = ${input.userId}
    `;
    if (!found) throw new PayError('No such withdrawal', 'pay.withdrawal_not_found');
    return withPayoutLock(this.sql, `withdraw:${JSON.stringify([input.userId, found.client_ref])}`, async (connection) => {
      const [row] = await connection<WithdrawalRow[]>`
        SELECT id, user_id, asset_id, amount, rail, destination, client_ref, rail_ref, attempts, failure_code, status, created_at, network_id, quote_ref, fee,
               dispatch_journaled
          FROM pay.withdrawals WHERE id = ${input.withdrawalId}
      `;
      const current = toWithdrawal(row!);
      const shown = customerStatus(current.status, current.failureCode);
      const holdKey = `${current.id}:${current.attempts}`;
      if (shown === 'canceled') {
        let released: boolean | null;
        try {
          released = (await this.ledger.getTxByKey(`withdraw.reverse:${holdKey}`)) !== null;
        } catch {
          released = null;
        }
        return { ...current, holdReleased: released };
      }
      const resuming = current.failureCode === WITHDRAWAL_CANCELED_CODE;
      const refuse = (reason: string, state: string = shown): never => {
        throw new PayError(reason, 'pay.withdrawal_not_cancellable', { withdrawalId: current.id, state });
      };
      if (current.status === 'sent') return refuse('The withdrawal was sent and cannot be reversed');
      if (current.status === 'failed') return refuse('The withdrawal already failed and its funds are back in the balance');
      const [attempt] = await connection<Array<{ outcome: string }>>`
        SELECT outcome FROM pay.withdrawal_rail_attempts WHERE withdrawal_id = ${current.id} AND attempt = ${current.attempts}
      `;
      if (attempt?.outcome === 'accepted') return refuse('The withdrawal was broadcast and cannot be reversed', 'broadcast');
      if (attempt?.outcome === 'requested') {
        return refuse('A send was asked for and its outcome is unknown; the withdrawal stays held until it is known', 'dispatching');
      }
      if (attempt) return refuse('The withdrawal has a send attempt on record and cannot be cancelled');
      if (current.status === 'held' && row!.dispatch_journaled !== true) {
        return refuse('The withdrawal was held before sends were journalled, so whether it was sent is unknown; it stays held');
      }
      if (!isCancellable(current.status, current.failureCode, null, row!.dispatch_journaled)) {
        return refuse('The withdrawal is being put back after a refusal and cannot be cancelled');
      }
      assertTransition(current.status === 'held' ? 'held' : 'requested', 'canceled');
      const mayStillLand = current.status === 'pending' && (await holdMayStillLand(connection, current.id));
      let holdBooked: boolean;
      try {
        holdBooked = (await this.ledger.getTxByKey(`withdraw.hold:${holdKey}`)) !== null;
      } catch (error) {
        throw new PayError(
          `Withdrawal hold could not be read; the withdrawal stays ${current.status}: ${error instanceof Error ? error.message : 'ledger error'}`,
          'pay.ledger_outcome_unknown',
          { withdrawalId: current.id },
        );
      }
      if (current.status === 'held' && !holdBooked) return refuse('The withdrawal has no hold on the ledger to give back');
      if (mayStillLand && !holdBooked) {
        throw new PayError(
          'The withdrawal hold was just asked for and may still land; try the cancel again in a few minutes',
          'pay.ledger_outcome_unknown',
          { withdrawalId: current.id },
        );
      }
      if (!resuming) {
        await connection`
          UPDATE pay.withdrawals SET failure_code = ${WITHDRAWAL_CANCELED_CODE}, updated_at = now()
           WHERE id = ${current.id} AND status = ${current.status}::pay.withdrawal_status
        `;
      }
      if (holdBooked) {
        try {
          await postPayRecipe(this.ledger, {
            recipe: 'withdrawReverse',
            input: withdrawWire({
              userId: current.userId,
              assetId: current.assetId,
              amount: current.amount,
              rail: current.rail,
              withdrawalId: holdKey,
              ...feeLeg(current),
            }),
          });
        } catch (error) {
          refuseIfFeeUnbound(error, current.id, 'reverse');
          throw new PayError(
            `Withdrawal ledger outcome is unknown; the withdrawal stays ${current.status}: ${error instanceof Error ? error.message : 'ledger error'}`,
            'pay.ledger_outcome_unknown',
            { withdrawalId: current.id },
          );
        }
      }
      await connection`
        UPDATE pay.withdrawals SET status = 'failed', failure_code = ${WITHDRAWAL_CANCELED_CODE}, updated_at = now()
         WHERE id = ${current.id} AND status = ${current.status}::pay.withdrawal_status
      `;
      return { ...current, status: 'failed', failureCode: WITHDRAWAL_CANCELED_CODE, holdReleased: holdBooked };
    });
  }

  async reverseDroppedWithdrawal(input: { withdrawalId: string; expectedAttempt: number }): Promise<WithdrawalRecord> {
    const [found] = await this.sql<WithdrawalRow[]>`
      SELECT id, user_id, asset_id, amount, rail, destination, client_ref, rail_ref, attempts, failure_code, status, created_at, network_id, quote_ref, fee
        FROM pay.withdrawals WHERE id = ${input.withdrawalId}
    `;
    if (!found) throw new PayError('No such withdrawal', 'pay.withdrawal_not_found');
    return withPayoutLock(this.sql, `withdraw:${JSON.stringify([found.user_id, found.client_ref])}`, async (connection) => {
      const [row] = await connection<WithdrawalRow[]>`
        SELECT id, user_id, asset_id, amount, rail, destination, client_ref, rail_ref, attempts, failure_code, status, created_at, network_id, quote_ref, fee
          FROM pay.withdrawals WHERE id = ${input.withdrawalId}
      `;
      const current = toWithdrawal(row!);
      if (current.status === 'failed' && current.failureCode === WITHDRAWAL_DROPPED_CODE) return current;
      if (current.status !== 'held') {
        throw new PayError('Only a held withdrawal can be reversed after its transaction was dropped', 'pay.withdrawal_not_reversible', {
          withdrawalId: current.id,
          state: customerStatus(current.status, current.failureCode),
        });
      }
      if (current.attempts !== input.expectedAttempt) {
        throw new PayError('The withdrawal is no longer on the attempt this reverse was approved for', 'pay.withdrawal_not_reversible', {
          withdrawalId: current.id,
          state: 'held',
        });
      }
      let holdBooked: boolean;
      try {
        holdBooked = (await this.ledger.getTxByKey(`withdraw.hold:${current.id}:${current.attempts}`)) !== null;
      } catch (error) {
        throw new PayError(
          `Withdrawal hold could not be read; the withdrawal stays held: ${error instanceof Error ? error.message : 'ledger error'}`,
          'pay.ledger_outcome_unknown',
          { withdrawalId: current.id },
        );
      }
      if (!holdBooked) {
        throw new PayError('The withdrawal has no hold on the ledger to reverse', 'pay.withdrawal_not_reversible', {
          withdrawalId: current.id,
          state: 'held',
        });
      }
      assertStoredTransition('held', 'failed');
      try {
        await postPayRecipe(this.ledger, {
          recipe: 'withdrawReverse',
          input: withdrawWire({
            userId: current.userId,
            assetId: current.assetId,
            amount: current.amount,
            rail: current.rail,
            withdrawalId: `${current.id}:${current.attempts}`,
            ...feeLeg(current),
          }),
        });
      } catch (error) {
        refuseIfFeeUnbound(error, current.id, 'reverse');
        throw new PayError(
          `Withdrawal ledger outcome is unknown; the withdrawal stays held: ${error instanceof Error ? error.message : 'ledger error'}`,
          'pay.ledger_outcome_unknown',
          { withdrawalId: current.id },
        );
      }
      await connection`
        UPDATE pay.withdrawals
           SET status = 'failed', attempts = attempts + 1, failure_code = ${WITHDRAWAL_DROPPED_CODE}, updated_at = now()
         WHERE id = ${current.id} AND status = 'held'
      `;
      return { ...current, status: 'failed', attempts: current.attempts + 1, failureCode: WITHDRAWAL_DROPPED_CODE };
    });
  }

  private requireWallet(): WalletPay {
    if (!this.wallet) throw new PayError('Wallet rules are not configured', 'pay.wallet_unconfigured');
    return this.wallet;
  }

  estimateWithdrawalFee(input: { assetId: string; chain: string; address: string }) {
    return this.requireWallet().estimateFee(input);
  }

  remainingWithdrawalCap(userId: string, assetId: string) {
    return this.requireWallet().remainingCap(userId, assetId);
  }

  async supportReadWithdrawal(withdrawalId: string, ownerUserId: string) {
    const rows = await this.sql<WithdrawalRow[]>`
      SELECT id, user_id, asset_id, amount, rail, destination, client_ref, rail_ref, attempts, failure_code, status, created_at, network_id, quote_ref, fee
        FROM pay.withdrawals WHERE id = ${withdrawalId}
    `;
    const row = rows[0];
    if (!row) throw new PayError(`Withdrawal ${withdrawalId} not found`, 'pay.wallet_not_found');
    if (row.user_id !== ownerUserId) throw new PayError('This withdrawal belongs to another account', 'pay.wallet_forbidden');
    const attempts = await this.sql<Array<{ outcome: string; rail_ref: string | null }>>`
      SELECT outcome, rail_ref FROM pay.withdrawal_rail_attempts
       WHERE withdrawal_id = ${withdrawalId}
       ORDER BY attempt
    `;
    const mapped: WalletAttempt[] = attempts.map((attempt) => ({
      outcome: attempt.outcome === 'accepted' || attempt.outcome === 'requested' ? attempt.outcome : 'refused',
      railRef: attempt.rail_ref,
    }));
    return {
      withdrawalId: row.id,
      userId: row.user_id,
      label: await supportLabel(mapped, this.chainReader),
      controls: [] as string[],
      attempts: mapped,
      status: row.status,
    };
  }

  async getWithdrawal(withdrawalId: string): Promise<WithdrawalRecord> {
    const rows = await this.sql<WithdrawalRow[]>`
      SELECT w.id, w.user_id, w.asset_id, w.amount, w.rail, w.destination, w.client_ref, w.rail_ref, w.attempts, w.failure_code,
             w.status, w.created_at, w.network_id, w.quote_ref, w.fee, w.dispatch_journaled,
             CASE WHEN a.outcome = 'accepted' AND a.confirmations > 0 THEN 'confirming' ELSE a.outcome END AS journal
        FROM pay.withdrawals w
        LEFT JOIN pay.withdrawal_rail_attempts a ON a.withdrawal_id = w.id AND a.attempt = w.attempts
       WHERE w.id = ${withdrawalId}
    `;
    const row = rows[0];
    if (!row) throw new PayError(`Withdrawal ${withdrawalId} not found`, 'pay.withdrawal_not_found');
    return toWithdrawal(row);
  }

  async listWithdrawals(userId: string, limit?: number): Promise<WithdrawalRecord[]> {
    const page = assertWithdrawalListLimit(limit);
    const rows = await this.sql<WithdrawalRow[]>`
      SELECT w.id, w.user_id, w.asset_id, w.amount, w.rail, w.destination, w.client_ref, w.rail_ref, w.attempts, w.failure_code,
             w.status, w.created_at, w.network_id, w.quote_ref, w.fee, w.dispatch_journaled,
             CASE WHEN a.outcome = 'accepted' AND a.confirmations > 0 THEN 'confirming' ELSE a.outcome END AS journal
        FROM pay.withdrawals w
        LEFT JOIN pay.withdrawal_rail_attempts a ON a.withdrawal_id = w.id AND a.attempt = w.attempts
       WHERE w.user_id = ${userId} ORDER BY w.created_at DESC LIMIT ${page}
    `;
    return rows.map(toWithdrawal);
  }

  async availableBalance(userId: string, assetId: string): Promise<Amount> {
    return (await this.ledger.balance(userAvailable(userId, assetId))).amount;
  }

  async withdrawalAllowance(userId: string, assetId: string): Promise<WithdrawalAllowanceView> {
    if (!this.withdrawalLimits) throw new PayGuardRefusal(GUARD_WITHDRAWAL_LIMITS_UNWIRED, 'unavailable');
    return this.withdrawalLimits.allowance(userId, assetId);
  }

  async withdrawalTierLimits(): Promise<PublishedLimitsView> {
    if (!this.withdrawalLimits) throw new PayGuardRefusal(GUARD_WITHDRAWAL_LIMITS_UNWIRED, 'unavailable');
    return this.withdrawalLimits.published();
  }

  async searchWithdrawals(userId: string, filter: WithdrawalHistoryFilter): Promise<WithdrawalHistoryPage> {
    if (!this.withdrawalHistory) throw new PayError('Withdrawal history is not wired', 'pay.withdrawal_history_unwired');
    return this.withdrawalHistory.search(userId, filter);
  }

  async withdrawalEligibilityFor(userId: string, assetId: string): Promise<EligibilityView> {
    if (!this.withdrawalEligibility) throw new PayError('Withdrawal eligibility is not wired', 'pay.withdrawal_eligibility_unwired');
    return this.withdrawalEligibility.read(userId, assetId);
  }

  private async assertNotHeldFromPurchase(tx: Sql, input: { userId: string; assetId: string; amount: Amount }): Promise<void> {
    if (!this.purchaseHolds) return;
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`purchase-hold:${input.userId}:${input.assetId}`}, 0))`;
    const held = await this.purchaseHolds.held(input.userId, input.assetId);
    if (held.heldAmount === 0n) return;
    const [claimed] = await tx<Array<{ total: string }>>`
      SELECT coalesce(sum(amount + coalesce(fee, 0)), 0)::text AS total FROM pay.withdrawals
       WHERE user_id = ${input.userId} AND asset_id = ${input.assetId} AND status = 'pending'
    `;
    const available = await this.availableBalance(input.userId, input.assetId);
    const free = available - held.heldAmount - parseAmount(claimed?.total ?? '0');
    const withdrawable = free > 0n ? free : 0n;
    if (input.amount <= withdrawable) return;
    const facts = { heldAmount: formatAmount(held.heldAmount), withdrawable: formatAmount(withdrawable) };
    if (!held.periodSet) {
      throw new PayError(
        'Part of your balance is held after a card, ACH or PayPal purchase and the release period is not set, so it cannot be withdrawn yet',
        'pay.purchase_hold_period_unset',
        facts,
      );
    }
    throw new PayError(
      `Part of your balance is held after a card, ACH or PayPal purchase until ${held.earliestReleaseAt}; you can withdraw up to ${facts.withdrawable} now`,
      'pay.withdrawal_amount_held',
      facts,
    );
  }

  async heldBalance(withdrawal: WithdrawalRecord): Promise<Amount> {
    const account = withdrawalHoldAccount(withdrawal.userId, withdrawal.assetId, `${withdrawal.id}:${withdrawal.attempts}`);
    return (await this.ledger.balance(account)).amount;
  }
}

function toDeposit(row: DepositRow): DepositRecord {
  return {
    id: row.id,
    userId: row.user_id,
    assetId: row.asset_id,
    amount: parseAmount(row.amount),
    rail: row.rail,
    railRef: row.rail_ref,
    creditedBy: row.credited_by,
    status: row.status,
    createdAt: row.created_at,
  };
}

function toWithdrawal(row: WithdrawalRow): WithdrawalRecord {
  return {
    id: row.id,
    userId: row.user_id,
    assetId: row.asset_id,
    amount: parseAmount(row.amount),
    rail: row.rail,
    destination: row.destination,
    clientRef: row.client_ref,
    railRef: row.rail_ref,
    attempts: Number(row.attempts),
    failureCode: row.failure_code,
    status: row.status,
    createdAt: row.created_at,
    networkId: row.network_id ?? null,
    quoteRef: row.quote_ref ?? null,
    fee: row.fee == null ? null : parseAmount(row.fee),
    ...('journal' in row ? { journal: row.journal ?? null } : {}),
    ...('dispatch_journaled' in row ? { dispatchJournaled: row.dispatch_journaled ?? null } : {}),
  };
}

function feeLeg(withdrawal: Pick<WithdrawalRecord, 'fee'>): { fee?: Amount } {
  return withdrawal.fee !== null && withdrawal.fee > 0n ? { fee: withdrawal.fee } : {};
}

function refuseSandboxLive(request: PostRequest): void {
  const live = liveAccountsIn(request);
  if (live.length === 0) return;
  throw new PayError('A sandbox payment cannot post to a live ledger account. NOTHING WAS POSTED.', 'pay.sandbox_live_account_refused', {
    accounts: live.map((account) => `${account.ownerType}:${account.ownerId}:${account.kind}`),
  });
}

const HoldAsk = z.object({ flag: z.boolean() });

async function stampHoldAsk(connection: Sql, withdrawalId: string): Promise<boolean> {
  const [first] = HoldAsk.array().parse(
    await connection`SELECT hold_attempted_at IS NULL AS flag FROM pay.withdrawals WHERE id = ${withdrawalId}`,
  );
  await connection`UPDATE pay.withdrawals SET hold_attempted_at = now() WHERE id = ${withdrawalId} AND status = 'pending'`;
  return first?.flag === true;
}

async function clearHoldAsk(connection: Sql, withdrawalId: string): Promise<void> {
  await connection`UPDATE pay.withdrawals SET hold_attempted_at = NULL WHERE id = ${withdrawalId} AND status = 'pending'`;
}

async function holdMayStillLand(connection: Sql, withdrawalId: string): Promise<boolean> {
  const [ask] = HoldAsk.array().parse(
    await connection`
      SELECT hold_attempted_at IS NOT NULL
             AND hold_attempted_at > now() - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS}) AS flag
        FROM pay.withdrawals WHERE id = ${withdrawalId}
    `,
  );
  return ask?.flag === true;
}

function recoveredDestination(destination: { kind: string; ref: string }): { kind: string; ref: string } {
  return { ...destination, kind: destination.kind.trim() };
}
