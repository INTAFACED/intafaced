import type postgres from 'postgres';
import { z } from 'zod';
import { transaction, type Queryable } from '@intafaced/db';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import {
  INVITEE_LIST_LIMIT,
  REFERRAL_SIDES,
  REWARD_STATES,
  type CampaignLimits,
  type CampaignReferral,
  type InviteeReward,
  type MyInvitee,
  type MyInvitees,
  type ReferralSide,
} from '@intafaced/contracts/campaigns-catalogue';
import type { MarketNames } from './markets.js';
import type { PayoutSaga } from './payouts.js';
import { drawnOf, limitRefusalOf, statusOf } from './tasks.js';

/**
 * Referral programmes: who each invitee is, and how far they are towards qualifying (CM-referral-02, J-campaigns-06).
 *
 * - An invitee is kept once, from `identity.referral.created`, under the `referral` campaign live at the moment they were
 *   attached (the one started last), with that programme's terms copied: a later revision never changes what an invitee
 *   is measured by (RF-6). An invitee attached while none was live has no programme and nothing is tracked for them.
 * - Their own events count, each once by its event id, and only inside the programme's window from the attach: a
 *   verification (`identity.kyc.approved`, at the tier the programme names or above), a crypto deposit svc-pay credited
 *   (`pay.deposit_credit.posted`, in the programme's asset) and a settled spot fill (`trade.fill.settled`, its quote
 *   amount, on a market quoted in that asset). Nothing else is a deposit: a move between the invitee's own wallet and venue
 *   accounts, a bonus, a trial fund or a gift sends no such event, so it never counts (ENGINE EL-8).
 * - Qualified is written once, under a lock on the invitee, the first time every criterion holds; a redelivered or later
 *   event changes nothing.
 * - In that same transaction each side's reward is written once (CM-referral-03, J-campaigns-06 #3): the referrer's and,
 *   in a double-sided programme, the invitee's, from the terms copied at the attach, as one reward intent each keyed
 *   `referral:<programme>:<invitee>:<side>:<account>`. Each must fit the campaign's budget and limits, read under a lock
 *   on the campaign row; one that does not is written `withheld` with the refusal's code, never dropped. A written
 *   intent is owed and paid by the one reward engine: the saga sets our money aside and owes it (`payouts.ts`; an empty
 *   pot leaves it `pending_funding` and the reconciler owes it once, on the same key, after funding), and the payer
 *   pays it to that side's connected wallet with its chain transaction, reading the account's standing first, so a
 *   frozen account keeps it owed (`reward-payer.ts`). Nothing here posts; the saga is asked after the commit, and a
 *   crash before that leaves a `qualified` intent the reconciler posts.
 * - The referrer reads a bounded summary of each invitee (ENGINE EL-6): when they joined, each step done or not, and the
 *   summary state, never who they are, an amount or an event.
 */

type Sql = postgres.Sql;

export type ReferralEventKind = 'verified' | 'deposit' | 'fill';

type InviteeRow = {
  invitee_id: string;
  referrer_id: string;
  attached_at: Date;
  campaign_id: string | null;
  revision: number | null;
  terms: CampaignReferral | null;
  qualified_at: Date | null;
};

type Totals = { verified: boolean; deposited: string; traded: string };

const TIER_RANK: Record<string, number> = { basic: 1, full: 2, institutional: 3 };

/** Whether a verification tier meets the programme's: `full` is met by full or institutional, `basic` by any. */
export function tierMeets(tier: string | null, needed: 'basic' | 'full' | null): boolean {
  if (!tier || !needed) return false;
  return (TIER_RANK[tier] ?? 0) >= TIER_RANK[needed]!;
}

/** The quote asset of a market symbol such as `BTC/USDT`; null for anything else. */
export function quoteOf(symbol: string | null): string | null {
  const m = symbol ? /^[A-Z0-9]{2,12}\/([A-Z0-9]{2,12})$/.exec(symbol) : null;
  return m ? m[1]! : null;
}

/** When an invitee's window closes: the attach plus the programme's seconds; null while either is blank. */
export function windowClosesAt(attachedAt: Date, terms: CampaignReferral | null): Date | null {
  const seconds = terms?.criteria.windowSeconds ?? null;
  return seconds === null ? null : new Date(attachedAt.getTime() + seconds * 1000);
}

/**
 * Each step done or not, from what the invitee's counted events add up to. A blank criterion is never met: a programme
 * with one cannot go live, so this only guards a stored row.
 */
export function stepsOf(terms: CampaignReferral, totals: Totals): MyInvitee['steps'] {
  const c = terms.criteria;
  const atLeast = (have: string, min: string | null) => min !== null && parseAmount(have) >= parseAmount(min);
  return {
    verified: totals.verified,
    deposited: atLeast(totals.deposited, c.depositMin),
    traded: atLeast(totals.traded, c.tradeVolumeMin),
  };
}

/** One side's reward key: the programme, the invitee it is for, the side and the account it is paid to. */
export const referralRewardKey = (k: { campaignId: string; inviteeId: string; side: ReferralSide; accountId: string }) =>
  `referral:${k.campaignId}:${k.inviteeId}:${k.side}:${k.accountId}`;

/** The period a side's reward is kept under: one per invitee and side. */
const referralPeriod = (inviteeId: string, side: ReferralSide) => `referral:${inviteeId}:${side}`;

/** The campaign's budget and limits, read under its lock when a side's reward is written. */
const CampaignRow = z.object({
  budget_asset: z.string().nullable(),
  budget_limit: z.string().nullable(),
  limits: z.custom<CampaignLimits>((v) => typeof v === 'object' && v !== null && !Array.isArray(v)).nullable(),
});
type CampaignRow = z.infer<typeof CampaignRow>;

/** One side's reward for one invitee, as the referrer's list reads it. */
const RewardRow = z.object({
  reward_key: z.string(),
  invitee_id: z.string(),
  side: z.enum(REFERRAL_SIDES),
  asset: z.string(),
  amount: z.string(),
  state: z.enum(REWARD_STATES),
  reason: z.string().nullable(),
  hold_until: z.date().nullable(),
  paid_chain_tx: z.string().nullable(),
});
type RewardRow = z.infer<typeof RewardRow>;

export class ReferralService {
  private readonly sql: Sql;
  private readonly markets: MarketNames | null;
  private readonly saga: PayoutSaga | null;
  private readonly payTo: (accountId: string, forwarded: Record<string, string>) => Promise<boolean>;
  private readonly now: () => Date;

  constructor(deps: {
    sql: Sql;
    markets: MarketNames | null;
    saga?: PayoutSaga | null;
    /** Notes the caller's connected wallet on their open rewards, from their own request (`TaskService.recordPayTo`). */
    payTo?: (accountId: string, forwarded: Record<string, string>) => Promise<boolean>;
    now?: () => Date;
  }) {
    this.sql = deps.sql;
    this.markets = deps.markets;
    this.saga = deps.saga ?? null;
    this.payTo = deps.payTo ?? (async () => false);
    this.now = deps.now ?? (() => new Date());
  }

  /**
   * An invitee was attached to their referrer. Kept once by the invitee, under the referral campaign that was live then
   * (read now: the attach may arrive late, so one paused or ended since still counts if it ran then). Returns whether it
   * was new.
   */
  async onAttached(input: { userId: string; referrerId: string; attachedAt: string }): Promise<boolean> {
    const at = new Date(input.attachedAt);
    if (Number.isNaN(at.getTime())) return false;
    const [campaign] = await this.sql<{ id: string; revision: number; referral: CampaignReferral | null }[]>`
      SELECT id, revision, referral FROM campaigns.campaigns
      WHERE type = 'referral' AND referral IS NOT NULL AND state IN ('scheduled', 'active', 'paused', 'ended', 'closed')
        AND starts_at <= ${at} AND (ends_at IS NULL OR ends_at > ${at})
      ORDER BY (state IN ('scheduled', 'active')) DESC, starts_at DESC, created_at DESC LIMIT 1`;
    const made = await this.sql`
      INSERT INTO campaigns.referral_invitees (invitee_id, referrer_id, attached_at, campaign_id, revision, terms)
      VALUES (${input.userId.toLowerCase()}, ${input.referrerId.toLowerCase()}, ${at}, ${campaign?.id ?? null},
        ${campaign?.revision ?? null}, ${campaign?.referral ? this.sql.json(campaign.referral) : null})
      ON CONFLICT (invitee_id) DO NOTHING`;
    return made.count > 0;
  }

  /** A verification tier was granted to an account. */
  onVerified(input: { userId: string; tier: string; eventId: string; at: string }): Promise<boolean> {
    return this.record(input.userId, 'verified', input.eventId, input.at, { tier: input.tier });
  }

  /** A crypto deposit was credited to an account. */
  onDeposit(input: { userId: string; depositId: string; asset: string; amount: string; at: string }): Promise<boolean> {
    return this.record(input.userId, 'deposit', input.depositId, input.at, { asset: input.asset, amount: input.amount });
  }

  /**
   * A spot fill settled for an account. The market is named only for an invitee with a programme; an unreachable market
   * list throws, so the fill comes again.
   */
  async onFill(input: { userId: string; fillId: string; marketId: string; quoteAmount: string; at: string }): Promise<boolean> {
    const invitee = await this.inviteeOf(this.sql, input.userId);
    if (!invitee?.terms) return false;
    if (!this.markets) return false;
    const asset = quoteOf(await this.markets.symbolOf(input.marketId));
    if (!asset) return false;
    return this.record(input.userId, 'fill', input.fillId, input.at, { asset, amount: input.quoteAmount });
  }

  /**
   * Keeps one counted event, once by its id, and qualifies the invitee the first time every criterion holds. Only an
   * invitee with a programme keeps events, and only those inside the window and in the programme's asset or tier.
   */
  private async record(
    userId: string,
    kind: ReferralEventKind,
    eventId: string,
    rawAt: string,
    detail: { asset?: string; amount?: string; tier?: string },
  ): Promise<boolean> {
    const at = new Date(rawAt);
    if (Number.isNaN(at.getTime())) return false;
    const owed: string[] = [];
    const kept = await transaction(this.sql, async (tx) => {
      const [invitee] = await tx<InviteeRow[]>`
        SELECT * FROM campaigns.referral_invitees WHERE invitee_id = ${userId.toLowerCase()} FOR UPDATE`;
      if (!invitee?.terms) return false;
      const terms = invitee.terms;
      const closes = windowClosesAt(invitee.attached_at, terms);
      if (at < invitee.attached_at || !closes || at > closes) return false;
      if (kind === 'verified' && !tierMeets(detail.tier ?? null, terms.criteria.verification)) return false;
      if (kind !== 'verified' && detail.asset !== terms.criteria.asset) return false;
      const made = await tx`
        INSERT INTO campaigns.referral_events (invitee_id, kind, event_id, occurred_at, asset, amount, tier)
        VALUES (${invitee.invitee_id}, ${kind}, ${eventId}, ${at}, ${detail.asset ?? null}, ${detail.amount ?? null},
          ${detail.tier ?? null})
        ON CONFLICT (invitee_id, kind, event_id) DO NOTHING`;
      if (made.count === 0 || invitee.qualified_at) return made.count > 0;
      const steps = stepsOf(terms, await this.totals(tx, invitee.invitee_id));
      if (steps.verified && steps.deposited && steps.traded) {
        await tx`
          UPDATE campaigns.referral_invitees SET qualified_at = now(), updated_at = now()
          WHERE invitee_id = ${invitee.invitee_id} AND qualified_at IS NULL`;
        await tx`
          INSERT INTO campaigns.audit_log (actor, action, target, detail)
          VALUES (${invitee.invitee_id}, ${'campaign.referral.qualify'}, ${invitee.campaign_id!},
            ${tx.json({ referrer: invitee.referrer_id, revision: invitee.revision })})`;
        if (invitee.campaign_id) owed.push(...(await this.writeRewards(tx, { invitee, campaignId: invitee.campaign_id, terms })));
      }
      return true;
    });
    await this.owe(owed);
    return kept;
  }

  /**
   * Each side's reward for a qualified invitee, written once by its key, from the terms copied at the attach (RF-6).
   * Returns the keys written `qualified`, for the saga. The campaign row is locked so two invitees qualifying at once
   * never both fit the budget's last room.
   */
  private async writeRewards(
    tx: Queryable,
    { invitee, campaignId, terms }: { invitee: InviteeRow; campaignId: string; terms: CampaignReferral },
  ): Promise<string[]> {
    const sides: { side: ReferralSide; accountId: string; reward: CampaignReferral['rewards']['referrer'] }[] = [
      { side: 'referrer', accountId: invitee.referrer_id, reward: terms.rewards.referrer },
    ];
    if (terms.sides === 'double') sides.push({ side: 'referee', accountId: invitee.invitee_id, reward: terms.rewards.referee });
    const [campaign] = CampaignRow.array().parse(
      await tx`
        SELECT budget_asset, budget_limit::text AS budget_limit, limits FROM campaigns.campaigns
        WHERE id = ${campaignId} FOR UPDATE`,
    );
    const written: string[] = [];
    for (const { side, accountId, reward } of sides) {
      // A side with no reward cannot go live (`campaigns.reward_unset` refuses activation); a stored row without one owes nothing.
      if (!reward) continue;
      const key = referralRewardKey({ campaignId, inviteeId: invitee.invitee_id, side, accountId });
      const refusal = await this.refusalOf(tx, { campaignId, accountId, campaign: campaign ?? null, reward });
      const state = refusal ? 'withheld' : 'qualified';
      // Both unique keys name the same row: the reward key is the programme, the period (invitee and side) and the account,
      // so a clash on either is this side's reward already written.
      const made = await tx`
        INSERT INTO campaigns.reward_intents (reward_key, campaign_id, account_id, period, asset, amount, state, reason, form)
        VALUES (${key}, ${campaignId}, ${accountId}, ${referralPeriod(invitee.invitee_id, side)}, ${reward.asset},
          ${formatAmount(parseAmount(reward.amount))}, ${state}, ${refusal}, 'paid')
        ON CONFLICT DO NOTHING`;
      if (made.count === 0) continue;
      await tx`INSERT INTO campaigns.redemption_attempts (reward_key, outcome, reason) VALUES (${key}, ${state}, ${refusal})`;
      await tx`
        INSERT INTO campaigns.audit_log (actor, action, target, detail)
        VALUES ('svc-campaigns', 'campaign.referral.reward', ${campaignId},
          ${tx.json({ rewardKey: key, side, state, reason: refusal })})`;
      if (state === 'qualified') written.push(key);
    }
    return written;
  }

  /** Why one side's reward cannot be given now: the budget's asset, the campaign's limits or its budget's room. */
  private async refusalOf(
    tx: Queryable,
    {
      campaignId,
      accountId,
      campaign,
      reward,
    }: {
      campaignId: string;
      accountId: string;
      campaign: CampaignRow | null;
      reward: NonNullable<CampaignReferral['rewards']['referrer']>;
    },
  ): Promise<string | null> {
    if (!campaign?.budget_limit || campaign.budget_asset !== reward.asset) return 'campaigns.budget_asset_mismatch';
    const over = await limitRefusalOf(tx, campaignId, accountId, campaign.limits);
    if (over) return over;
    if ((await drawnOf(tx, campaignId)) + parseAmount(reward.amount) > parseAmount(campaign.budget_limit)) {
      return 'campaigns.budget_exhausted';
    }
    return null;
  }

  /** Asks the saga to owe each new reward; one it cannot owe now stays for the reconciler, on the same key. */
  private async owe(keys: readonly string[]): Promise<void> {
    if (!this.saga) return;
    for (const key of keys) await this.saga.attempt(key).catch(() => false);
  }

  private async inviteeOf(sql: Sql, userId: string): Promise<InviteeRow | null> {
    const [row] = await sql<InviteeRow[]>`SELECT * FROM campaigns.referral_invitees WHERE invitee_id = ${userId.toLowerCase()}`;
    return row ?? null;
  }

  private async totals(sql: Queryable, inviteeId: string): Promise<Totals> {
    const [row] = await sql<{ verified: boolean; deposited: string; traded: string }[]>`
      SELECT bool_or(kind = 'verified') IS TRUE AS verified,
        COALESCE(sum(amount) FILTER (WHERE kind = 'deposit'), 0)::text AS deposited,
        COALESCE(sum(amount) FILTER (WHERE kind = 'fill'), 0)::text AS traded
      FROM campaigns.referral_events WHERE invitee_id = ${inviteeId}`;
    return { verified: row?.verified ?? false, deposited: row?.deposited ?? '0', traded: row?.traded ?? '0' };
  }

  /** The caller's own invitees, in the order they joined, each as the bounded summary. */
  async myInvitees(input: { referrerId: string; forwarded?: Record<string, string> }): Promise<MyInvitees> {
    const referrer = input.referrerId.toLowerCase();
    // The caller's own connected wallet, read from their own request, is noted on their open rewards: it is where their
    // side of each referral reward is paid.
    if (input.forwarded && Object.keys(input.forwarded).length > 0) {
      await this.payTo(input.referrerId, input.forwarded).catch(() => false);
    }
    const [{ total } = { total: 0 }] = await this.sql<{ total: number }[]>`
      SELECT count(*)::int AS total FROM campaigns.referral_invitees WHERE referrer_id = ${referrer}`;
    const rows = await this.sql<(InviteeRow & Totals & { name: string | null })[]>`
      SELECT i.*, c.name,
        COALESCE(bool_or(e.kind = 'verified'), false) AS verified,
        COALESCE(sum(e.amount) FILTER (WHERE e.kind = 'deposit'), 0)::text AS deposited,
        COALESCE(sum(e.amount) FILTER (WHERE e.kind = 'fill'), 0)::text AS traded
      FROM campaigns.referral_invitees i
      LEFT JOIN campaigns.campaigns c ON c.id = i.campaign_id
      LEFT JOIN campaigns.referral_events e ON e.invitee_id = i.invitee_id
      WHERE i.referrer_id = ${referrer}
      GROUP BY i.invitee_id, c.name
      ORDER BY i.attached_at, i.invitee_id
      LIMIT ${INVITEE_LIST_LIMIT}`;
    const now = this.now();
    const rewards = await this.rewardsOf(rows.map((r) => r.invitee_id));
    return {
      total,
      invitees: rows.map((r, index) => {
        const closes = windowClosesAt(r.attached_at, r.terms);
        const steps = r.terms
          ? stepsOf(r.terms, { verified: r.verified, deposited: r.deposited, traded: r.traded })
          : { verified: false, deposited: false, traded: false };
        const state: MyInvitee['state'] = !r.terms
          ? 'no_programme'
          : r.qualified_at
            ? 'qualified'
            : closes && now > closes
              ? 'window_closed'
              : 'in_progress';
        return {
          place: index + 1,
          attachedAt: r.attached_at.toISOString(),
          state,
          steps,
          qualifiedAt: r.qualified_at ? r.qualified_at.toISOString() : null,
          windowClosesAt: closes ? closes.toISOString() : null,
          programme: r.campaign_id && r.name ? { id: r.campaign_id, name: r.name } : null,
          rewards: {
            mine: this.rewardOf(rewards.get(`${r.invitee_id}:referrer`), now, true),
            theirs: this.rewardOf(rewards.get(`${r.invitee_id}:referee`), now, false),
          },
        };
      }),
    };
  }

  /** Each side's reward for these invitees, by `<invitee>:<side>`. */
  private async rewardsOf(inviteeIds: string[]): Promise<Map<string, RewardRow>> {
    if (inviteeIds.length === 0) return new Map();
    const rows = RewardRow.array().parse(
      await this.sql`
        SELECT reward_key, split_part(period, ':', 2) AS invitee_id, split_part(period, ':', 3) AS side, asset,
          amount::text AS amount, state, reason, hold_until, paid_chain_tx
        FROM campaigns.reward_intents
        WHERE period LIKE 'referral:%' AND split_part(period, ':', 2) = ANY(${inviteeIds})`,
    );
    return new Map(rows.map((r) => [`${r.invitee_id}:${r.side}`, r]));
  }

  /**
   * One side's reward as the referrer sees it. Their own: its state, amount, reason and the chain transaction that paid
   * it. Their invitee's: its state and amount only, never where it was paid (the chain transaction names the invitee's
   * wallet, ENGINE EL-6).
   */
  private rewardOf(row: RewardRow | undefined, now: Date, mine: boolean): InviteeReward | null {
    if (!row) return null;
    return {
      state: row.state,
      status: statusOf(row.state, row.hold_until, now),
      asset: row.asset,
      amount: formatAmount(parseAmount(row.amount)),
      reason: mine ? row.reason : null,
      chainTx: mine && row.state === 'paid' ? row.paid_chain_tx : null,
    };
  }
}
