import type { Sql } from 'postgres';
import { router } from '@intafaced/contracts/trpc';
import type { ActionApprovalConsumer } from '../action-approval-consume.js';
import { MerchantOpsError, wrapOps } from '../merchant-ops/errors.js';
import { resolveMerchantCaller } from '../merchant-ops/roles.js';
import { teamMemberCheck } from '../team-member-write.js';
import { ReceivingWallets } from './wallet.js';
import { outsideFundsOf } from './outside-funds.js';
import {
  PAY_MERCHANT_RECEIVING_WALLET_CANCEL_PENDING,
  PAY_MERCHANT_RECEIVING_WALLET_GET,
  PAY_MERCHANT_RECEIVING_WALLET_OUTSIDE_FUNDS,
  PAY_MERCHANT_RECEIVING_WALLET_SAVE,
} from '@intafaced/contracts/pay-merchant-receiving-wallet-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { payRefusal } from '../record-refusal.js';

export interface ReceivingWalletMountDeps {
  readonly sql: Sql;
  readonly approvals?: ActionApprovalConsumer | undefined;
  readonly holdSeconds?: number | null | undefined;
  readonly clock?: (() => Date) | undefined;
}

/**
 * `merchantReceivingWallet.*` (J-merchant-04, launch money model): the business's own receiving wallet, whose addresses a
 * payer's crypto goes straight to. The business is the caller's own, resolved from the signed principal and never taken
 * from the request. Reads take the merchant read scope; a save or pending-change cancel takes `pay:write` (or
 * `pay:onboard` for an active member of a verified business), then role and interactive-session checks, and a save
 * consumes a fresh confirmation bound to the new key. Without a database every procedure refuses `pay.merchant_ops_unavailable`.
 */
export function createReceivingWalletRouter(deps: ReceivingWalletMountDeps | undefined) {
  const wallets = deps
    ? new ReceivingWallets(deps.sql, { approvals: deps.approvals, holdSeconds: deps.holdSeconds, clock: deps.clock })
    : null;
  const need = () => {
    if (!wallets || !deps) throw new MerchantOpsError('pay.merchant_ops_unavailable', 'unavailable');
    return { wallets, sql: deps.sql };
  };
  const teamMember = teamMemberCheck(() => need().sql);
  const callerOf = (ctx: {
    principal: { userId: string; sid?: string | undefined; kid?: string | undefined; mfa?: boolean; sub_account?: string | undefined };
  }) => resolveMerchantCaller(need().sql, ctx.principal);
  return router({
    merchantReceivingWallet: router({
      get: mountRecord(
        PAY_MERCHANT_RECEIVING_WALLET_GET,
        ({ ctx }) => wrapOps(async () => need().wallets.get(await callerOf(ctx))),
        payRefusal,
      ),
      save: mountRecord(
        PAY_MERCHANT_RECEIVING_WALLET_SAVE,
        ({ ctx, input }) => wrapOps(async () => need().wallets.save(await callerOf(ctx), input)),
        { refusalOf: payRefusal, checks: { teamMember } },
      ),
      cancelPending: mountRecord(
        PAY_MERCHANT_RECEIVING_WALLET_CANCEL_PENDING,
        ({ ctx }) => wrapOps(async () => need().wallets.cancelPending(await callerOf(ctx))),
        { refusalOf: payRefusal, checks: { teamMember } },
      ),
      /** The business's money in its own wallet or with the partner, as the chain or the partner last reported it. */
      outsideFunds: mountRecord(
        PAY_MERCHANT_RECEIVING_WALLET_OUTSIDE_FUNDS,
        ({ ctx }) => wrapOps(async () => outsideFundsOf(need().sql, await callerOf(ctx))),
        payRefusal,
      ),
    }),
  });
}
