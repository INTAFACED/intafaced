import type { Queryable } from '@intafaced/db';
import { createHash } from 'node:crypto';
import type { Sql } from 'postgres';
import type { ActionApproval, ActionApprovalConsumeInput, ReceivingWallet, ReceivingWalletSaveInput } from '@intafaced/contracts';
import { customerStepUpPayloadHash } from '@intafaced/contracts/customer-step-up';
import { ActionApprovalConsumeError, unwiredApprovalConsumer, type ActionApprovalConsumer } from '../action-approval-consume.js';
import { maskDestination } from '../control/mask-destination.js';
import { MerchantOpsError } from '../merchant-ops/errors.js';
import { iso } from '../merchant-ops/money.js';
import { recordMerchantNotification } from '../merchant-ops/notifications.js';
import { assertPermission, type MerchantCaller } from '../merchant-ops/roles.js';
import { PayError } from '../payment-service/internal.js';
import { readExtendedPublicKey, receivingAddress } from './keys.js';

/**
 * The business's own receiving wallet and the addresses given out from it (J-merchant-04, launch money model, OWNER 226).
 *
 * One row per business in `pay.merchant_receiving_wallets`. Every team role reads it; the owner and admins
 * (`profile.manage`) set or change it from an interactive session with a fresh single-use confirmation bound to the
 * new key (`pay.step_up.receivingWallet.save`). Changing an already-set key stages the new key beside the active one
 * for `PAY_DESTINATION_HOLD_SECONDS` (refused with `pay.destination_hold_unset` when blank); until the hold passes,
 * new crypto payments keep using the active wallet, the business is notified, and the owner can cancel the pending
 * change (`cancelPending`). A save names the version it was made from, so it never overwrites a newer one, and a
 * retried save (same request id, same details) is answered without a second write.
 */

export const PAY_RECEIVING_WALLET_STEP_UP = 'pay.step_up.receivingWallet.save' as const;

interface WalletRow {
  network_family: 'evm';
  extended_public_key: string;
  first_address: string;
  saved_at: Date;
  version: number;
  request_id: string;
  request_hash: string;
  pending_network_family: 'evm' | null;
  pending_extended_public_key: string | null;
  pending_first_address: string | null;
  pending_saved_by: string | null;
  pending_activates_at: Date | null;
}

export interface ReceivingWalletsOptions {
  readonly approvals?: ActionApprovalConsumer | undefined;
  readonly holdSeconds?: number | null | undefined;
  readonly clock?: (() => Date) | undefined;
}

const UNSET: ReceivingWallet = {
  set: false,
  family: null,
  extendedPublicKey: null,
  firstAddress: null,
  savedAt: null,
  version: 0,
  pending: null,
};

function view(row: WalletRow | undefined): ReceivingWallet {
  if (!row) return UNSET;
  return {
    set: true,
    family: row.network_family,
    extendedPublicKey: row.extended_public_key,
    firstAddress: row.first_address,
    savedAt: iso(row.saved_at),
    version: row.version,
    pending:
      row.pending_network_family && row.pending_extended_public_key && row.pending_first_address && row.pending_activates_at
        ? {
            family: row.pending_network_family,
            extendedPublicKey: row.pending_extended_public_key,
            firstAddress: row.pending_first_address,
            activatesAt: iso(row.pending_activates_at),
          }
        : null,
  };
}

async function promoteDuePending(sql: Queryable, merchantId: string, now: Date): Promise<void> {
  await sql`
    UPDATE pay.merchant_receiving_wallets
       SET network_family = pending_network_family,
           extended_public_key = pending_extended_public_key,
           first_address = pending_first_address,
           saved_by = pending_saved_by,
           saved_at = pending_activates_at,
           version = version + 1,
           pending_network_family = NULL,
           pending_extended_public_key = NULL,
           pending_first_address = NULL,
           pending_saved_by = NULL,
           pending_activates_at = NULL
     WHERE merchant_id = ${merchantId}
       AND pending_activates_at IS NOT NULL
       AND pending_activates_at <= ${now}`;
}

async function walletOf(sql: Queryable, merchantId: string): Promise<WalletRow | undefined> {
  const [row] = await sql<WalletRow[]>`
    SELECT network_family, extended_public_key, first_address, saved_at, version, request_id, request_hash,
           pending_network_family, pending_extended_public_key, pending_first_address, pending_saved_by, pending_activates_at
      FROM pay.merchant_receiving_wallets WHERE merchant_id = ${merchantId}`;
  return row;
}

/**
 * Consume one same-person approval minted by svc-identity for `pay.step_up.receivingWallet.save`.
 * A missing, foreign, reused, unwired or mismatched approval refuses `pay.receiving_wallet_step_up_required` and writes nothing.
 */
async function verifyReceivingWalletStepUp(
  approvals: ActionApprovalConsumer,
  input: {
    readonly approvalId: string | null | undefined;
    readonly userId: string;
    readonly sessionId: string | null | undefined;
    readonly merchantId: string;
    readonly family: 'evm';
    readonly extendedPublicKey: string;
  },
): Promise<void> {
  const approvalId = input.approvalId?.trim() ?? '';
  const sessionId = input.sessionId?.trim() ?? '';
  if (!approvalId || !sessionId) {
    throw new MerchantOpsError('pay.receiving_wallet_step_up_required', 'forbidden');
  }
  const payloadHash = customerStepUpPayloadHash(PAY_RECEIVING_WALLET_STEP_UP, {
    actor: input.userId,
    merchantId: input.merchantId,
    family: input.family,
    extendedPublicKey: input.extendedPublicKey,
  });
  let consumed: ActionApproval;
  try {
    consumed = await approvals.consume({
      approvalId,
      operationId: approvalId,
      payloadHash,
      targetService: 'svc-pay',
      targetId: PAY_RECEIVING_WALLET_STEP_UP,
      expectedVersion: '1',
      principalUserId: input.userId,
      principalSessionId: sessionId,
    } satisfies ActionApprovalConsumeInput);
  } catch (err) {
    if (err instanceof ActionApprovalConsumeError) {
      throw new MerchantOpsError('pay.receiving_wallet_step_up_required', 'forbidden');
    }
    throw new MerchantOpsError('pay.receiving_wallet_step_up_required', 'forbidden');
  }
  if (
    consumed.kind !== 'same_person' ||
    consumed.status !== 'CONSUMED' ||
    consumed.requesterId !== input.userId ||
    consumed.approverId !== input.userId ||
    consumed.targetService !== 'svc-pay' ||
    consumed.targetId !== PAY_RECEIVING_WALLET_STEP_UP
  ) {
    throw new MerchantOpsError('pay.receiving_wallet_step_up_required', 'forbidden');
  }
}

export class ReceivingWallets {
  private readonly approvals: ActionApprovalConsumer;
  private readonly holdSeconds: number | null;
  private readonly clock: () => Date;

  constructor(
    private readonly sql: Sql,
    options: ReceivingWalletsOptions = {},
  ) {
    this.approvals = options.approvals ?? unwiredApprovalConsumer();
    this.holdSeconds = options.holdSeconds ?? null;
    this.clock = options.clock ?? (() => new Date());
  }

  async get(caller: MerchantCaller): Promise<ReceivingWallet> {
    await promoteDuePending(this.sql, caller.merchantId, this.clock());
    return view(await walletOf(this.sql, caller.merchantId));
  }

  /**
   * Sets or changes the business's receiving wallet. A private key refuses `pay.receiving_wallet_private_key` and a key
   * that does not read refuses `pay.receiving_wallet_invalid`, before any confirmation is spent or anything is stored.
   * Saving or changing requires a fresh single-use confirmation bound to the new key (`pay.receiving_wallet_step_up_required`).
   * A save made from an older version refuses `pay.receiving_wallet_stale`; the same request id with other details refuses
   * `pay.request_id_reused`. The first save takes effect at once; changing an already-set wallet waits out
   * `PAY_DESTINATION_HOLD_SECONDS` (blank refuses `pay.destination_hold_unset`), notifies the business, and keeps new
   * payments on the old wallet until the hold passes.
   */
  async save(caller: MerchantCaller, input: ReceivingWalletSaveInput): Promise<{ wallet: ReceivingWallet; replayed: boolean }> {
    assertPermission(caller, 'profile.manage');
    if (caller.viaApiKey || !caller.interactive) throw new MerchantOpsError('pay.receiving_wallet_interactive_only', 'forbidden');
    const key = readExtendedPublicKey(input.extendedPublicKey);
    const extendedPublicKey = key.publicExtendedKey;
    const firstAddress = receivingAddress(key, 0);
    const hash = createHash('sha256')
      .update(JSON.stringify({ expectedVersion: input.expectedVersion, family: input.family, extendedPublicKey }))
      .digest('hex');

    // Pre-check before spending the single-use confirmation (re-checked authoritatively under the advisory lock below).
    await promoteDuePending(this.sql, caller.merchantId, this.clock());
    const existing = await walletOf(this.sql, caller.merchantId);
    if (existing && existing.request_id === input.requestId) {
      if (existing.request_hash !== hash) throw new MerchantOpsError('pay.request_id_reused', 'conflict');
      return { wallet: view(existing), replayed: true };
    }
    if (!input.stepUpApprovalId?.trim() || !caller.sessionId?.trim()) {
      throw new MerchantOpsError('pay.receiving_wallet_step_up_required', 'forbidden');
    }
    if ((existing?.version ?? 0) !== input.expectedVersion) {
      throw new MerchantOpsError('pay.receiving_wallet_stale', 'conflict');
    }
    if (existing) {
      const sameActive = existing.network_family === input.family && existing.extended_public_key === extendedPublicKey;
      if (sameActive && existing.pending_extended_public_key !== null) {
        throw new MerchantOpsError('pay.receiving_wallet_change_pending', 'conflict');
      }
      if (!sameActive && this.holdSeconds === null) {
        throw new MerchantOpsError('pay.destination_hold_unset', 'precondition');
      }
    }

    await verifyReceivingWalletStepUp(this.approvals, {
      approvalId: input.stepUpApprovalId,
      userId: caller.userId,
      sessionId: caller.sessionId,
      merchantId: caller.merchantId,
      family: input.family,
      extendedPublicKey,
    });

    return this.sql.begin(async (tx) => {
      // One save at a time per business: the first save has no row to lock yet.
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`pay.merchant_receiving_wallets:${caller.merchantId}`}, 0))`;
      const now = this.clock();
      await promoteDuePending(tx, caller.merchantId, now);
      const current = await walletOf(tx, caller.merchantId);
      if (current && current.request_id === input.requestId) {
        if (current.request_hash !== hash) throw new MerchantOpsError('pay.request_id_reused', 'conflict');
        return { wallet: view(current), replayed: true };
      }
      if ((current?.version ?? 0) !== input.expectedVersion) {
        throw new MerchantOpsError('pay.receiving_wallet_stale', 'conflict');
      }
      if (!current) {
        const [saved] = await tx<WalletRow[]>`
          INSERT INTO pay.merchant_receiving_wallets
            (merchant_id, network_family, extended_public_key, first_address, saved_by, saved_at, request_id, request_hash)
          VALUES (${caller.merchantId}, ${input.family}, ${extendedPublicKey}, ${firstAddress}, ${caller.userId},
                  ${now}, ${input.requestId}::uuid, ${hash})
          RETURNING network_family, extended_public_key, first_address, saved_at, version, request_id, request_hash,
                    pending_network_family, pending_extended_public_key, pending_first_address, pending_saved_by, pending_activates_at`;
        await recordMerchantNotification(tx, {
          merchantId: caller.merchantId,
          kind: 'payout_destination',
          title: 'Receiving wallet set',
          body: `A receiving wallet (${maskDestination('crypto', firstAddress)}) was set for crypto checkout payments.`,
          subjectType: 'receiving_wallet',
          subjectId: caller.merchantId,
          dedupeKey: `receiving-wallet:set:${saved!.version}:${now.toISOString()}`,
        });
        return { wallet: view(saved), replayed: false };
      }

      const sameActive = current.network_family === input.family && current.extended_public_key === extendedPublicKey;
      if (sameActive) {
        if (current.pending_extended_public_key !== null) {
          throw new MerchantOpsError('pay.receiving_wallet_change_pending', 'conflict');
        }
        return { wallet: view(current), replayed: true };
      }

      if (this.holdSeconds === null) {
        throw new MerchantOpsError('pay.destination_hold_unset', 'precondition');
      }
      const activatesAt = new Date(now.getTime() + this.holdSeconds * 1000);
      const [saved] = await tx<WalletRow[]>`
        UPDATE pay.merchant_receiving_wallets
           SET pending_network_family = ${input.family},
               pending_extended_public_key = ${extendedPublicKey},
               pending_first_address = ${firstAddress},
               pending_saved_by = ${caller.userId},
               pending_activates_at = ${activatesAt},
               version = version + 1,
               request_id = ${input.requestId}::uuid,
               request_hash = ${hash}
         WHERE merchant_id = ${caller.merchantId}
        RETURNING network_family, extended_public_key, first_address, saved_at, version, request_id, request_hash,
                  pending_network_family, pending_extended_public_key, pending_first_address, pending_saved_by, pending_activates_at`;
      await recordMerchantNotification(tx, {
        merchantId: caller.merchantId,
        kind: 'payout_destination',
        title: 'Receiving wallet change pending',
        body: `A receiving wallet change to ${maskDestination('crypto', firstAddress)} is pending until ${activatesAt.toISOString()}. New crypto payments keep going to the current wallet until then.`,
        subjectType: 'receiving_wallet',
        subjectId: caller.merchantId,
        dedupeKey: `receiving-wallet:pending:${saved!.version}:${activatesAt.toISOString()}`,
      });
      return { wallet: view(saved), replayed: false };
    });
  }

  /**
   * Owner only, interactive session, never an API key: cancels a pending receiving wallet change during its hold so
   * new crypto payments keep going to the current wallet. No step-up is needed because cancelling only lowers risk.
   * Refuses `pay.receiving_wallet_not_pending` when nothing is pending or the hold has already passed.
   */
  async cancelPending(caller: MerchantCaller): Promise<{ wallet: ReceivingWallet; cancelled: boolean }> {
    if (caller.role !== 'owner') throw new MerchantOpsError('pay.team_role_forbidden', 'forbidden');
    if (caller.viaApiKey || !caller.interactive) throw new MerchantOpsError('pay.receiving_wallet_interactive_only', 'forbidden');
    return this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`pay.merchant_receiving_wallets:${caller.merchantId}`}, 0))`;
      const now = this.clock();
      await promoteDuePending(tx, caller.merchantId, now);
      const current = await walletOf(tx, caller.merchantId);
      if (!current || !current.pending_extended_public_key || !current.pending_first_address || !current.pending_activates_at) {
        throw new MerchantOpsError('pay.receiving_wallet_not_pending', 'conflict');
      }
      const cancelledFirstAddress = current.pending_first_address;
      const [updated] = await tx<WalletRow[]>`
        UPDATE pay.merchant_receiving_wallets
           SET pending_network_family = NULL,
               pending_extended_public_key = NULL,
               pending_first_address = NULL,
               pending_saved_by = NULL,
               pending_activates_at = NULL,
               version = version + 1
         WHERE merchant_id = ${caller.merchantId}
           AND pending_activates_at IS NOT NULL
           AND pending_activates_at > ${now}
        RETURNING network_family, extended_public_key, first_address, saved_at, version, request_id, request_hash,
                  pending_network_family, pending_extended_public_key, pending_first_address, pending_saved_by, pending_activates_at`;
      if (!updated) throw new MerchantOpsError('pay.receiving_wallet_not_pending', 'conflict');
      await recordMerchantNotification(tx, {
        merchantId: caller.merchantId,
        kind: 'payout_destination',
        title: 'Receiving wallet change cancelled',
        body: `The pending receiving wallet change to ${maskDestination('crypto', cancelledFirstAddress)} was cancelled. Crypto payments keep going to ${maskDestination('crypto', updated.first_address)}.`,
        subjectType: 'receiving_wallet',
        subjectId: caller.merchantId,
        dedupeKey: `receiving-wallet:cancelled:${updated.version}:${now.toISOString()}`,
      });
      return { wallet: view(updated), cancelled: true };
    });
  }
}

const WALLET_UNSET_MESSAGE = 'This business has not set its own receiving wallet, so it cannot take crypto yet. Nothing was started.';

/** Refuses `pay.receiving_wallet_unset` before admission or payment creation when the business has no wallet set. */
export async function requireReceivingWallet(tx: Queryable, merchantId: string): Promise<void> {
  if (!(await walletOf(tx, merchantId))) {
    throw new PayError(WALLET_UNSET_MESSAGE, 'pay.receiving_wallet_unset');
  }
}

/**
 * Gives one payment a fresh receiving address of its business's own wallet, in the caller's transaction (hosted
 * checkout or `createPayment`). Promotes a pending wallet change whose hold has passed; until then it derives from
 * the active key. An advisory transaction lock on the extended public key serialises concurrent allocations so two
 * payments never race for one child index. The next index is one past the highest given out from this key; a payment
 * that already has one gets the same one back. No wallet set refuses `pay.receiving_wallet_unset` before anything is
 * written, so a payer is never shown an address nothing will count.
 */
export async function allocateReceivingAddress(
  tx: Queryable,
  merchantId: string,
  paymentId: string,
  now: Date = new Date(),
): Promise<string> {
  const [given] = await tx<Array<{ address: string }>>`
    SELECT address FROM pay.merchant_receive_addresses WHERE payment_id = ${paymentId}`;
  if (given) return given.address;
  await promoteDuePending(tx, merchantId, now);
  const wallet = await walletOf(tx, merchantId);
  if (!wallet) {
    throw new PayError(WALLET_UNSET_MESSAGE, 'pay.receiving_wallet_unset');
  }
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`pay.merchant_receive_addresses:${wallet.extended_public_key}`}, 0))`;
  const key = readExtendedPublicKey(wallet.extended_public_key);
  const [next] = await tx<Array<{ next: number }>>`
    SELECT COALESCE(MAX(child_index) + 1, 0)::int AS next
      FROM pay.merchant_receive_addresses WHERE extended_public_key = ${wallet.extended_public_key}`;
  const index = next!.next;
  const address = receivingAddress(key, index);
  await tx`
    INSERT INTO pay.merchant_receive_addresses (merchant_id, extended_public_key, child_index, address, payment_id)
    VALUES (${merchantId}, ${wallet.extended_public_key}, ${index}, ${address}, ${paymentId})`;
  return address;
}

/** The receiving address a payment was given, or null for a payment that was not paid to its business's own wallet. */
export async function receivingAddressOf(sql: Queryable, paymentId: string): Promise<string | null> {
  const [row] = await sql<Array<{ address: string }>>`SELECT address FROM pay.merchant_receive_addresses WHERE payment_id = ${paymentId}`;
  return row?.address ?? null;
}
