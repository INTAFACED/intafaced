import type postgres from 'postgres';
import { z } from 'zod';
import { transaction, type Queryable } from '@intafaced/db';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import {
  MY_VOUCHERS_LIMIT,
  type CampaignLimits,
  type FeeSaverAnswer,
  type FeeSaverAskInput,
  type MyVoucher,
  type MyVouchers,
  type ParticipationRules,
  type RewardRecord,
  type VoucherRedeemResult,
  type VoucherRedemption,
  type VoucherState,
  type VoucherValidation,
} from '@intafaced/contracts/campaigns-catalogue';
import type { WatchVoucher } from '@intafaced/contracts/campaigns-watch';
import { CampaignsError, codeHashOf, maskedCode } from './codes.js';
import { ELIGIBILITY_REFUSAL, effectiveState, eligibilityOf, type CampaignService } from './campaigns.js';
import type { ParticipantSource } from './participants.js';
import type { CampaignParticipant } from '@intafaced/contracts';
import type { PayoutSaga } from './payouts.js';
import { LIMIT_WORDS, drawnOf, limitRefusalOf } from './tasks.js';

type Sql = postgres.Sql;

type VoucherCampaignRow = {
  id: string;
  campaign_id: string;
  code: string | null;
  code_last4: string;
  state: MyVoucher['state'];
  face_asset: string;
  face_amount: string;
  kind: MyVoucher['kind'];
  fee_discount_bps: number | null;
  fee_rebate_bps: number | null;
  fee_rebate_delay_seconds: number | null;
  used_amount: string;
  claim_by: Date | null;
  use_by: Date | null;
  claimed_by: string | null;
  claimed_at: Date | null;
  expired_at: Date | null;
  campaign_name: string;
  campaign_state: Parameters<typeof effectiveState>[0]['state'];
  starts_at: Date | null;
  ends_at: Date | null;
  participation: ParticipationRules | null;
};

type RedemptionRow = {
  reward_key: string;
  period: string;
  amount: string;
  state: RewardRecord['state'];
  reason: string | null;
  ledger_tx_id: string | null;
  posted_at: Date | null;
  created_at: Date;
  owe_tx_id: string | null;
  owed_at: Date | null;
  paid_chain_tx: string | null;
  pay_to_wallet: string | null;
  paid_at: Date | null;
};

type IssuedVoucherRow = {
  id: string;
  code_last4: string;
  state: VoucherState;
  batch_id: string | null;
  claimed_by: string | null;
  claimed_at: Date | null;
  created_at: Date;
};

const toWatchVoucher = (v: IssuedVoucherRow): WatchVoucher => ({
  id: v.id,
  codeLastFour: v.code_last4,
  state: v.state,
  batchId: v.batch_id,
  claimedBy: v.claimed_by,
  claimedAt: v.claimed_at ? v.claimed_at.toISOString() : null,
  issuedAt: v.created_at.toISOString(),
});

const INVALID = 'This code cannot be claimed. Check it and try again.';
const DECIMAL = /^(0|[1-9]\d{0,19})(\.\d{1,18})?$/;

const decimalOf = (raw: string) => formatAmount(parseAmount(raw));
const periodOf = (voucherId: string, sequence: number) => `voucher:${voucherId}:${sequence}`;
const periodPrefix = (voucherId: string) => `voucher:${voucherId}:`;
export const voucherRewardKeyOf = (voucherId: string, accountId: string, sequence: number) =>
  `voucher:${voucherId}:${accountId}:${sequence}`;

export type AttemptLimits = { perAccount: number; perAddress: number; windowSeconds: number };

const USED = (sql: Queryable) => sql`
  (CASE WHEN v.kind = 'fee_saver' THEN (SELECT count(*) FROM campaigns.fee_saver_uses u WHERE u.voucher_id = v.id)::numeric
  ELSE COALESCE((SELECT sum(i.amount) FROM campaigns.reward_intents i
    WHERE i.campaign_id = v.campaign_id AND i.account_id = v.claimed_by
      AND left(i.period, length('voucher:' || v.id || ':')) = 'voucher:' || v.id || ':'
      AND i.state NOT IN ('failed', 'forfeited', 'withheld')), 0) END)::text`;

const SELECT_VOUCHER = (sql: Queryable) => sql`
  SELECT v.id, v.campaign_id, v.code, v.code_last4, v.state, v.face_asset, v.face_amount::text AS face_amount, v.kind, v.fee_discount_bps,
    v.fee_rebate_bps, v.fee_rebate_delay_seconds, ${USED(sql)} AS used_amount, v.claim_by, v.use_by, v.claimed_by, v.claimed_at, v.expired_at,
    c.name AS campaign_name, c.state AS campaign_state, c.starts_at, c.ends_at, c.participation
  FROM campaigns.vouchers v JOIN campaigns.campaigns c ON c.id = v.campaign_id`;

export interface VoucherServiceOptions {
  sql: Sql;
  participants: ParticipantSource;
  campaigns: Pick<CampaignService, 'eligibility'>;
  saga: PayoutSaga | null;
  attemptLimits: () => AttemptLimits | null;
  payTo?: (accountId: string, forwarded: Record<string, string>) => Promise<boolean>;
  now?: () => Date;
}

function refuseLeftOutWhateverStatus(rules: ParticipationRules, who: CampaignParticipant): void {
  const answer = eligibilityOf(rules, { ...who, status: 'active' });
  if (answer === 'eligible') return;
  const [code, message] = ELIGIBILITY_REFUSAL[answer];
  throw new CampaignsError(code, message);
}

export class VoucherService {
  private readonly sql: Sql;
  private readonly participants: ParticipantSource;
  private readonly campaigns: Pick<CampaignService, 'eligibility'>;
  private readonly saga: PayoutSaga | null;
  private readonly attemptLimits: () => AttemptLimits | null;
  private readonly payTo: VoucherServiceOptions['payTo'];
  private readonly now: () => Date;

  constructor(options: VoucherServiceOptions) {
    this.sql = options.sql;
    this.participants = options.participants;
    this.campaigns = options.campaigns;
    this.saga = options.saga;
    this.attemptLimits = options.attemptLimits;
    this.payTo = options.payTo;
    this.now = options.now ?? (() => new Date());
  }

  async validate(input: { code: string; accountId: string; source: string | null }): Promise<VoucherValidation> {
    await this.attempt(input.accountId, input.source);
    const v = await this.claimable(input.code, input.accountId);
    return {
      claimable: true,
      campaignName: v.campaign_name,
      face: { asset: v.face_asset, amount: decimalOf(v.face_amount) },
      claimBy: v.claim_by!.toISOString(),
      useBy: v.use_by!.toISOString(),
      feeSaver:
        v.kind === 'fee_saver' && v.fee_discount_bps !== null
          ? { discountBps: v.fee_discount_bps, orders: Number(parseAmount(v.face_amount) / parseAmount('1')) }
          : null,
      feeRebate: feeRebateOf(v),
    };
  }

  async claim(input: { code: string; accountId: string; source: string | null }): Promise<MyVoucher> {
    await this.attempt(input.accountId, input.source);
    const v = await this.claimable(input.code, input.accountId);
    const now = this.now();
    const claimed = await transaction(this.sql, async (tx) => {
      const moved = await tx`
        UPDATE campaigns.vouchers SET state = 'claimed', claimed_by = ${input.accountId}, claimed_at = ${now}, updated_at = now()
        WHERE id = ${v.id} AND state = 'published' AND claimed_by IS NULL AND claim_by > ${now}
          -- The campaign is still live at the claim itself, not only when it was read.
          AND EXISTS (SELECT 1 FROM campaigns.campaigns c WHERE c.id = vouchers.campaign_id
            AND c.state IN ('scheduled', 'active') AND c.starts_at <= ${now} AND c.ends_at > ${now})`;
      if (moved.count === 0) return false;
      await tx`
        INSERT INTO campaigns.audit_log (actor, action, target, detail)
        VALUES (${input.accountId}, 'campaign.voucher.claim', ${v.campaign_id}, ${tx.json({ voucher: v.id })})`;
      return true;
    });
    if (!claimed) throw new CampaignsError('campaigns.voucher_invalid', INVALID);
    return (await this.own(v.id, input.accountId))!;
  }

  async redeem(input: {
    voucherId: string;
    amount: string;
    sequence: number;
    accountId: string;
    forwarded?: Record<string, string>;
  }): Promise<VoucherRedeemResult> {
    if (!this.saga) throw new CampaignsError('campaigns.reward_saga_unwired', 'Vouchers cannot be redeemed: the ledger is not connected');
    const raw = input.amount.trim();
    if (!DECIMAL.test(raw) || parseAmount(raw) <= 0n) {
      throw new CampaignsError('campaigns.voucher_amount_invalid', 'The amount must be a positive decimal');
    }
    const units = parseAmount(raw);
    const period = periodOf(input.voucherId, input.sequence);
    const who = await this.participants.read(input.accountId);
    if (!who) throw new CampaignsError('campaigns.participant_unread', 'Your account could not be checked for this redemption');
    const withheld = who.status !== 'active' ? `account.${who.status}` : null;
    const [rules] = await this.sql<{ participation: ParticipationRules | null }[]>`
      SELECT c.participation FROM campaigns.vouchers v JOIN campaigns.campaigns c ON c.id = v.campaign_id
      WHERE v.id = ${input.voucherId} AND v.claimed_by = ${input.accountId}`;
    if (rules?.participation) refuseLeftOutWhateverStatus(rules.participation, who);
    const outcome = await transaction(this.sql, async (tx) => {
      const [v] = await tx<VoucherCampaignRow[]>`
        SELECT v.id, v.campaign_id, v.state, v.face_asset, v.face_amount::text AS face_amount, v.kind, v.use_by, v.claimed_by
        FROM campaigns.vouchers v WHERE v.id = ${input.voucherId} FOR UPDATE`;
      if (!v || v.claimed_by !== input.accountId) throw new CampaignsError('campaigns.voucher_invalid', INVALID);
      if (v.kind !== 'cash') {
        throw new CampaignsError(
          'campaigns.voucher_not_cash',
          v.kind === 'fee_rebate'
            ? 'This coupon pays part of our builder fee back after each fill; it is not redeemed for cash'
            : 'This coupon lowers our builder fee on your orders; it is not redeemed for cash',
        );
      }
      const [usage] = await tx<{ used_amount: string }[]>`
        SELECT ${USED(tx)} AS used_amount FROM campaigns.vouchers v WHERE v.id = ${v.id}`;
      v.used_amount = usage!.used_amount;
      const key = voucherRewardKeyOf(v.id, input.accountId, input.sequence);
      const [first] = await tx<{ amount: string }[]>`
        SELECT amount::text AS amount FROM campaigns.reward_intents WHERE reward_key = ${key}`;
      if (first) {
        if (parseAmount(first.amount) !== units) {
          throw new CampaignsError('campaigns.voucher_sequence_invalid', `Redemption ${input.sequence} of this voucher was another amount`);
        }
        return { key, created: false, withheld: false };
      }
      if (v.state === 'deactivated') {
        throw new CampaignsError('campaigns.voucher_deactivated', 'This voucher was deactivated, so it cannot be used');
      }
      if (v.state === 'expired' || !v.use_by || v.use_by <= this.now()) {
        throw new CampaignsError('campaigns.voucher_expired', 'This voucher’s use-by has passed');
      }
      const [count] = await tx<{ n: number }[]>`
        SELECT count(*)::int AS n FROM campaigns.reward_intents
        WHERE campaign_id = ${v.campaign_id} AND account_id = ${input.accountId}
          AND left(period, ${periodPrefix(v.id).length}) = ${periodPrefix(v.id)}`;
      const n = count!.n;
      if (input.sequence !== n + 1) {
        throw new CampaignsError('campaigns.voucher_sequence_invalid', `The next redemption of this voucher is number ${n + 1}`);
      }
      const left = parseAmount(v.face_amount) - parseAmount(v.used_amount);
      if (units > left) {
        throw new CampaignsError(
          'campaigns.voucher_exceeds_remaining',
          `Only ${formatAmount(left)} ${v.face_asset} is left on this voucher`,
        );
      }
      const [campaign] = await tx<
        {
          state: string;
          starts_at: Date | null;
          ends_at: Date | null;
          budget_asset: string | null;
          budget_limit: string | null;
          limits: CampaignLimits | null;
        }[]
      >`
        SELECT state, starts_at, ends_at, budget_asset, budget_limit::text AS budget_limit, limits
        FROM campaigns.campaigns WHERE id = ${v.campaign_id} FOR UPDATE`;
      const live = effectiveState(campaign as Parameters<typeof effectiveState>[0], this.now());
      if (live !== 'active' && live !== 'ended') {
        throw new CampaignsError('campaign.not_active', `This voucher’s campaign is ${live}, so it pays nothing now`);
      }
      if (!campaign!.budget_asset || campaign!.budget_limit === null) {
        throw new CampaignsError('campaigns.budget_unset', 'This campaign has no budget set, so nothing can be redeemed');
      }
      if (campaign!.budget_asset !== v.face_asset) {
        throw new CampaignsError('campaigns.budget_asset_mismatch', 'The budget and the voucher are in different assets');
      }
      const over = withheld ? null : await limitRefusalOf(tx, v.campaign_id, input.accountId, campaign!.limits);
      if (over) throw new CampaignsError(over, LIMIT_WORDS[over]);
      if (!withheld && (await drawnOf(tx, v.campaign_id)) + units > parseAmount(campaign!.budget_limit)) {
        throw new CampaignsError('campaigns.budget_exhausted', 'This campaign’s budget has no room for this redemption');
      }
      const amount = formatAmount(units);
      await tx`
        INSERT INTO campaigns.reward_intents (reward_key, campaign_id, account_id, period, asset, amount, state, reason, form)
        VALUES (${key}, ${v.campaign_id}, ${input.accountId}, ${period}, ${v.face_asset}, ${amount},
          ${withheld ? 'withheld' : 'qualified'}, ${withheld}, 'paid')`;
      await tx`
        INSERT INTO campaigns.redemption_attempts (reward_key, outcome, reason)
        VALUES (${key}, ${withheld ? 'withheld' : 'qualified'}, ${withheld})`;
      if (!withheld) {
        await tx`
          UPDATE campaigns.vouchers SET state = ${units === left ? 'used' : 'partially_used'}, updated_at = now()
          WHERE id = ${v.id}`;
      }
      await tx`
        INSERT INTO campaigns.audit_log (actor, action, target, detail)
        VALUES (${input.accountId}, 'campaign.voucher.redeem', ${v.campaign_id},
          ${tx.json({ voucher: v.id, rewardKey: key, sequence: input.sequence, amount })})`;
      return { key, created: true, withheld: withheld !== null };
    });
    if (this.payTo && input.forwarded) await this.payTo(input.accountId, input.forwarded);
    if (outcome.created && !outcome.withheld) await this.saga.attempt(outcome.key);
    const voucher = (await this.own(input.voucherId, input.accountId))!;
    const redemption = voucher.redemptions.find((r) => r.sequence === input.sequence)!;
    return { redemption, voucher, created: outcome.created };
  }

  async feeSaver(input: FeeSaverAskInput): Promise<FeeSaverAnswer> {
    return transaction(this.sql, async (tx) => {
      if (input.mode === 'take') await tx`SELECT pg_advisory_xact_lock(hashtext(${`fee-saver:${input.accountId}`}))`;
      const [taken] = await tx<{ voucher_id: string; code: string | null; code_last4: string; discount_bps: number; sequence: number }[]>`
        SELECT u.voucher_id, v.code, v.code_last4, u.discount_bps, u.sequence
        FROM campaigns.fee_saver_uses u JOIN campaigns.vouchers v ON v.id = u.voucher_id
        WHERE u.account_id = ${input.accountId} AND u.order_key = ${input.orderKey}`;
      if (taken) {
        return {
          coupon: {
            voucherId: taken.voucher_id,
            code: taken.code ?? maskedCode(taken.code_last4),
            discountBps: taken.discount_bps,
            sequence: taken.sequence,
          },
        };
      }
      if (input.mode === 'read') return { coupon: null };
      const now = this.now();
      const rows = await tx<VoucherCampaignRow[]>`
        ${SELECT_VOUCHER(tx)}
        WHERE v.claimed_by = ${input.accountId} AND v.kind = 'fee_saver' AND v.state IN ('claimed', 'partially_used')
          AND v.use_by > ${now}
        ORDER BY v.fee_discount_bps DESC, v.use_by ASC, v.id ASC`;
      const best = rows.find((r) => {
        const live = effectiveState({ ...r, state: r.campaign_state }, now);
        return (live === 'active' || live === 'ended') && parseAmount(r.used_amount) < parseAmount(r.face_amount);
      });
      if (!best) return { coupon: null };
      if (input.mode === 'quote') {
        return {
          coupon: {
            voucherId: best.id,
            code: best.code ?? maskedCode(best.code_last4),
            discountBps: best.fee_discount_bps!,
            sequence: null,
          },
        };
      }
      const sequence = Number(parseAmount(best.used_amount) / parseAmount('1')) + 1;
      await tx`
        INSERT INTO campaigns.fee_saver_uses (voucher_id, account_id, order_key, sequence, discount_bps, created_at)
        VALUES (${best.id}, ${input.accountId}, ${input.orderKey}, ${sequence}, ${best.fee_discount_bps}, ${now})`;
      const orders = Number(parseAmount(best.face_amount) / parseAmount('1'));
      await tx`
        UPDATE campaigns.vouchers SET state = ${sequence >= orders ? 'used' : 'partially_used'}, updated_at = now()
        WHERE id = ${best.id}`;
      await tx`
        INSERT INTO campaigns.audit_log (actor, action, target, detail)
        VALUES (${input.accountId}, 'campaign.voucher.fee_saver_take', ${best.campaign_id},
          ${tx.json({ voucher: best.id, orderKey: input.orderKey, sequence, discountBps: best.fee_discount_bps })})`;
      return {
        coupon: { voucherId: best.id, code: best.code ?? maskedCode(best.code_last4), discountBps: best.fee_discount_bps!, sequence },
      };
    });
  }

  async mine(input: { accountId: string; forwarded?: Record<string, string> }): Promise<MyVouchers> {
    if (this.payTo && input.forwarded) await this.payTo(input.accountId, input.forwarded).catch(() => false);
    const rows = await this.sql<VoucherCampaignRow[]>`
      ${SELECT_VOUCHER(this.sql)}
      WHERE v.claimed_by = ${input.accountId}
      ORDER BY v.claimed_at DESC, v.id LIMIT ${MY_VOUCHERS_LIMIT}`;
    const redemptions = await this.redemptionsOf(rows, input.accountId);
    const uses = await this.feeSaverUsesOf(rows);
    const accruals = await this.feeRebateAccrualsOf(rows);
    const now = this.now();
    return {
      vouchers: rows.map((r) => toMine(r, redemptions.get(r.id) ?? [], now, uses.get(r.id) ?? [], accruals.get(r.id) ?? [])),
    };
  }

  async expire(input: { accountId?: string; limit?: number } = {}): Promise<number> {
    return transaction(this.sql, async (tx) => {
      const gone = await tx<{ id: string; campaign_id: string; claimed_by: string }[]>`
        UPDATE campaigns.vouchers SET state = 'expired', expired_at = ${this.now()}, updated_at = now()
        WHERE id IN (
          SELECT v.id FROM campaigns.vouchers v
          WHERE v.state IN ('claimed', 'partially_used', 'used') AND v.use_by <= ${this.now()}
            ${input.accountId ? tx`AND v.claimed_by = ${input.accountId}` : tx``}
            AND ${USED(tx)}::numeric < v.face_amount
          ORDER BY v.use_by LIMIT ${input.limit ?? 500} FOR UPDATE SKIP LOCKED)
        AND state IN ('claimed', 'partially_used', 'used')
        RETURNING id, campaign_id, claimed_by`;
      for (const g of gone) {
        await tx`
          INSERT INTO campaigns.audit_log (actor, action, target, detail)
          VALUES ('svc-campaigns', 'campaign.voucher.expire', ${g.campaign_id}, ${tx.json({ voucher: g.id, account: g.claimed_by })})`;
      }
      return gone.length;
    });
  }

  async pruneAttempts(limit = 5000): Promise<number> {
    const limits = this.attemptLimits();
    if (!limits) return 0;
    const before = new Date(this.now().getTime() - limits.windowSeconds * 1000);
    const gone = await this.sql`
      DELETE FROM campaigns.voucher_attempts WHERE id IN (
        SELECT id FROM campaigns.voucher_attempts WHERE at <= ${before} ORDER BY at LIMIT ${limit})`;
    return gone.count;
  }

  private async attempt(accountId: string, source: string | null): Promise<void> {
    const limits = this.attemptLimits();
    if (!limits) {
      throw new CampaignsError('campaigns.attempt_limit_unset', 'Voucher code checks are closed: the attempt limit is not set');
    }
    const since = new Date(this.now().getTime() - limits.windowSeconds * 1000);
    await transaction(this.sql, async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`voucher:attempts:${accountId}`}))`;
      if (source) await tx`SELECT pg_advisory_xact_lock(hashtext(${`voucher:attempts:source:${source}`}))`;
      const [counts] = await tx<{ account: number; address: number }[]>`
        SELECT
          (SELECT count(*)::int FROM campaigns.voucher_attempts WHERE account_id = ${accountId} AND at > ${since}) AS account,
          (SELECT count(*)::int FROM campaigns.voucher_attempts WHERE source = ${source} AND at > ${since}) AS address`;
      if (counts!.account >= limits.perAccount || (source !== null && counts!.address >= limits.perAddress)) {
        throw new CampaignsError('campaigns.attempt_limit_reached', 'Too many voucher code checks; try again later');
      }
      await tx`INSERT INTO campaigns.voucher_attempts (account_id, source, at) VALUES (${accountId}, ${source}, ${this.now()})`;
    });
  }

  private async claimable(raw: string, accountId: string): Promise<VoucherCampaignRow> {
    const rows = await this.sql<VoucherCampaignRow[]>`${SELECT_VOUCHER(this.sql)} WHERE v.code_hash = ${codeHashOf(raw)} LIMIT 2`;
    const now = this.now();
    const [v] = rows;
    if (!v || rows.length > 1 || v.state !== 'published' || effectiveState({ ...v, state: v.campaign_state }, now) !== 'active') {
      throw new CampaignsError('campaigns.voucher_invalid', INVALID);
    }
    if (!v.claim_by || !v.use_by) {
      throw new CampaignsError('campaigns.voucher_window_unset', 'This voucher’s claim-by or use-by is not set, so it cannot be claimed');
    }
    if (v.claim_by <= now) throw new CampaignsError('campaigns.voucher_invalid', INVALID);
    if (v.participation) await this.refuseIneligible(v.participation, accountId);
    return v;
  }

  private async refuseIneligible(rules: ParticipationRules, accountId: string): Promise<void> {
    const answer = await this.campaigns.eligibility(rules, accountId);
    if (answer === 'eligible') return;
    const [code, message] = ELIGIBILITY_REFUSAL[answer];
    throw new CampaignsError(code, message);
  }

  private async own(voucherId: string, accountId: string): Promise<MyVoucher | null> {
    const [row] = await this.sql<VoucherCampaignRow[]>`
      ${SELECT_VOUCHER(this.sql)} WHERE v.id = ${voucherId} AND v.claimed_by = ${accountId}`;
    if (!row) return null;
    const uses = (await this.feeSaverUsesOf([row])).get(row.id) ?? [];
    const accruals = (await this.feeRebateAccrualsOf([row])).get(row.id) ?? [];
    return toMine(row, (await this.redemptionsOf([row], accountId)).get(row.id) ?? [], this.now(), uses, accruals);
  }

  private async feeRebateAccrualsOf(rows: readonly VoucherCampaignRow[]): Promise<Map<string, FeeRebateAccrual[]>> {
    const out = new Map<string, FeeRebateAccrual[]>();
    const ids = rows.filter((r) => r.kind === 'fee_rebate').map((r) => r.id);
    if (ids.length === 0) return out;
    const found = AccrualRow.array().parse(
      await this.sql`
      SELECT a.voucher_id, a.sequence, a.fill_id, a.builder_fee::text AS builder_fee, a.amount::text AS amount, a.filled_at,
        i.hold_until AS payable_at, a.created_at
      FROM campaigns.fee_rebate_accruals a JOIN campaigns.reward_intents i ON i.reward_key = a.reward_key
      WHERE a.voucher_id IN ${this.sql(ids)} ORDER BY a.voucher_id, a.sequence`,
    );
    for (const a of found) {
      const list = out.get(a.voucher_id) ?? [];
      list.push({
        sequence: a.sequence,
        fillId: a.fill_id,
        builderFee: decimalOf(a.builder_fee),
        amount: decimalOf(a.amount),
        filledAt: a.filled_at.toISOString(),
        payableAt: (a.payable_at ?? a.created_at).toISOString(),
      });
      out.set(a.voucher_id, list);
    }
    return out;
  }

  private async feeSaverUsesOf(rows: readonly VoucherCampaignRow[]): Promise<Map<string, FeeSaverUse[]>> {
    const out = new Map<string, FeeSaverUse[]>();
    const ids = rows.filter((r) => r.kind === 'fee_saver').map((r) => r.id);
    if (ids.length === 0) return out;
    const found = await this.sql<{ voucher_id: string; sequence: number; order_key: string; created_at: Date }[]>`
      SELECT voucher_id, sequence, order_key, created_at FROM campaigns.fee_saver_uses
      WHERE voucher_id IN ${this.sql(ids)} ORDER BY voucher_id, sequence`;
    for (const u of found) {
      const list = out.get(u.voucher_id) ?? [];
      list.push({ sequence: u.sequence, orderKey: u.order_key, at: u.created_at.toISOString() });
      out.set(u.voucher_id, list);
    }
    return out;
  }

  private async redemptionsOf(rows: readonly VoucherCampaignRow[], accountId: string): Promise<Map<string, VoucherRedemption[]>> {
    const out = new Map<string, VoucherRedemption[]>();
    if (rows.length === 0) return out;
    const found = await this.sql<RedemptionRow[]>`
      SELECT reward_key, period, amount::text AS amount, state, reason, ledger_tx_id, posted_at, created_at,
        owe_tx_id, owed_at, paid_chain_tx, pay_to_wallet, paid_at
      FROM campaigns.reward_intents
      WHERE account_id = ${accountId} AND campaign_id IN ${this.sql([...new Set(rows.map((r) => r.campaign_id))])}
        AND left(period, 8) = 'voucher:'`;
    for (const r of found) {
      const [, voucherId, n] = r.period.split(':') as [string, string, string];
      const list = out.get(voucherId) ?? [];
      list.push({
        sequence: Number(n),
        amount: decimalOf(r.amount),
        createdAt: r.created_at.toISOString(),
        reward: {
          rewardKey: r.reward_key,
          state: r.state,
          reason: r.reason,
          ledgerTxId: r.ledger_tx_id,
          postedAt: r.posted_at ? r.posted_at.toISOString() : null,
          owed: r.owe_tx_id && r.owed_at ? { txId: r.owe_tx_id, at: r.owed_at.toISOString() } : null,
          payout:
            r.state === 'paid' && r.paid_chain_tx && r.pay_to_wallet && r.paid_at
              ? { chainTx: r.paid_chain_tx, toWallet: r.pay_to_wallet, at: r.paid_at.toISOString() }
              : null,
        },
      });
      out.set(voucherId, list);
    }
    for (const list of out.values()) list.sort((a, b) => a.sequence - b.sequence);
    return out;
  }

  async deactivate(input: { voucherId: string; actor: string }): Promise<WatchVoucher> {
    return transaction(this.sql, async (tx) => {
      const [v] = await tx<(IssuedVoucherRow & { campaign_id: string })[]>`
        SELECT id, campaign_id, code_last4, state, batch_id, claimed_by, claimed_at, created_at FROM campaigns.vouchers
        WHERE id = ${input.voucherId} FOR UPDATE`;
      if (!v) throw new CampaignsError('campaigns.voucher_unknown', 'No such voucher');
      if (v.state === 'deactivated') return toWatchVoucher(v);
      if (!['generated', 'published', 'active', 'claimed', 'partially_used'].includes(v.state)) {
        throw new CampaignsError(
          'campaign.invalid_transition',
          `A voucher that is ${v.state.replace('_', ' ')} has nothing left to deactivate`,
        );
      }
      const [done] = await tx<IssuedVoucherRow[]>`
        UPDATE campaigns.vouchers SET state = 'deactivated', deactivated_by = ${input.actor}, deactivated_at = ${this.now()}, updated_at = now()
        WHERE id = ${v.id} RETURNING id, code_last4, state, batch_id, claimed_by, claimed_at, created_at`;
      await tx`
        INSERT INTO campaigns.audit_log (actor, action, target, detail)
        VALUES (${input.actor}, 'campaign.voucher.deactivate', ${v.campaign_id}, ${tx.json({ voucher: v.id, was: v.state })})`;
      return toWatchVoucher(done!);
    });
  }
}

type FeeSaverUse = { sequence: number; orderKey: string; at: string };
type FeeRebateAccrual = NonNullable<MyVoucher['feeRebate']>['accruals'][number];
const AccrualRow = z.object({
  voucher_id: z.string(),
  sequence: z.number().int(),
  fill_id: z.string(),
  builder_fee: z.string(),
  amount: z.string(),
  filled_at: z.date(),
  payable_at: z.date().nullable(),
  created_at: z.date(),
});

const feeRebateOf = (v: Pick<VoucherCampaignRow, 'kind' | 'fee_rebate_bps' | 'fee_rebate_delay_seconds'>) =>
  v.kind === 'fee_rebate' && v.fee_rebate_bps !== null && v.fee_rebate_delay_seconds !== null
    ? { rebateBps: v.fee_rebate_bps, delaySeconds: v.fee_rebate_delay_seconds }
    : null;

function toMine(
  v: VoucherCampaignRow,
  redemptions: VoucherRedemption[],
  now: Date,
  uses: FeeSaverUse[] = [],
  accruals: FeeRebateAccrual[] = [],
): MyVoucher {
  const face = parseAmount(v.face_amount);
  const used = parseAmount(v.used_amount);
  const expired = v.state === 'expired' || (used < face && v.use_by !== null && v.use_by <= now);
  return {
    id: v.id,
    code: v.code ?? maskedCode(v.code_last4),
    campaignId: v.campaign_id,
    campaignName: v.campaign_name,
    state:
      v.state === 'deactivated' ? 'deactivated' : expired ? 'expired' : used === 0n ? 'claimed' : used >= face ? 'used' : 'partially_used',
    face: { asset: v.face_asset, amount: formatAmount(face) },
    used: formatAmount(used),
    remaining: formatAmount(face - used),
    claimedAt: v.claimed_at!.toISOString(),
    useBy: v.use_by!.toISOString(),
    expiredAt: v.expired_at ? v.expired_at.toISOString() : null,
    redemptions,
    kind: v.kind,
    feeSaver:
      v.kind === 'fee_saver' && v.fee_discount_bps !== null
        ? { discountBps: v.fee_discount_bps, orders: Number(face / parseAmount('1')), uses }
        : null,
    feeRebate: (() => {
      const terms = feeRebateOf(v);
      return terms ? { ...terms, accruals } : null;
    })(),
  };
}
