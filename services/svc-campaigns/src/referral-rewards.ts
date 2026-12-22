import { z } from 'zod';
import type postgres from 'postgres';
import type { Queryable } from '@intafaced/db';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import {
  REWARD_STATES,
  REWARD_STATUS_OF,
  type CampaignLimits,
  type CampaignReferral,
  type ReferralTier,
  type RewardState,
  type RewardStatus,
} from '@intafaced/contracts/campaigns-catalogue';
import {
  REFERRAL_EARNINGS_LIMIT,
  REFERRAL_PROGRAMMES_LIMIT,
  REFERRAL_REWARD_SKIPS,
  REFERRAL_SIDES,
  type ReferralEarning,
  type ReferralEarnings,
  type ReferralRewardSkip,
  type ReferralSide,
  type ReferralStanding,
} from '@intafaced/contracts/campaigns-referral-earnings';
import { drawnOf, limitRefusalOf } from './tasks.js';

type Sql = postgres.Sql;
type Reward = { asset: string; amount: string };

const jsonObject = <T>() => z.custom<T>((v) => typeof v === 'object' && v !== null && !Array.isArray(v));

const CampaignBudgetRow = z.object({
  budget_asset: z.string().nullable(),
  budget_limit: z.string().nullable(),
  limits: jsonObject<CampaignLimits>().nullable(),
});
const CountRow = z.object({ n: z.number() });

const EarningRow = z.object({
  invitee_id: z.string(),
  side: z.enum(REFERRAL_SIDES),
  campaign_id: z.string(),
  name: z.string().nullable(),
  qualified_count: z.number().nullable(),
  tier: z.number().nullable(),
  reward_key: z.string().nullable(),
  skipped: z.enum(REFERRAL_REWARD_SKIPS).nullable(),
  qualified_at: z.date(),
  place: z.number().nullable(),
  asset: z.string().nullable(),
  amount: z.string().nullable(),
  state: z.enum(REWARD_STATES).nullable(),
  reason: z.string().nullable(),
  attempts: z.number().nullable(),
  hold_until: z.date().nullable(),
});
type EarningRow = z.infer<typeof EarningRow>;

const TotalRow = z.object({ state: z.enum(REWARD_STATES), asset: z.string(), held: z.boolean(), total: z.string(), n: z.number() });

const StandingRow = z.object({
  campaign_id: z.string(),
  name: z.string(),
  limits: jsonObject<CampaignLimits>().nullable(),
  qualified: z.number(),
  terms: jsonObject<CampaignReferral>().nullable(),
});

export const referralRewardKeyOf = (campaignId: string, inviteeId: string, side: ReferralSide) =>
  `referral:${campaignId}:${inviteeId}:${side}`;
export const referralPeriodOf = (inviteeId: string, side: ReferralSide) => `referral:${inviteeId}:${side}`;

export function tierOf(tiers: readonly ReferralTier[] | undefined, qualified: number): { tier: number; reward: Reward } | null {
  const list = tiers ?? [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const reached = list[i];
    if (reached && reached.qualified <= qualified) return { tier: i + 1, reward: reached.reward };
  }
  return null;
}

export function nextTierOf(
  tiers: readonly ReferralTier[] | undefined,
  qualified: number,
): { tier: number; qualified: number; reward: Reward } | null {
  const list = tiers ?? [];
  const i = list.findIndex((t) => t.qualified > qualified);
  const next = list[i];
  return i < 0 || !next ? null : { tier: i + 1, qualified: next.qualified, reward: next.reward };
}

export type LimitSkip = Extract<
  ReferralRewardSkip,
  'campaigns.per_customer_limit_unset' | 'campaigns.customer_limit_reached' | 'campaigns.redemption_limit_reached'
>;

export type SideDecision = { pay: Amount; skipped: null } | { pay: null; skipped: ReferralRewardSkip };

export function decideSide(input: {
  reward: Reward | null;
  budgetAsset: string | null;
  budgetLimit: Amount | null;
  drawn: Amount;
  limit: LimitSkip | null;
}): SideDecision {
  if (!input.reward) return { pay: null, skipped: 'campaigns.reward_unset' };
  if (input.budgetAsset === null || input.budgetLimit === null) return { pay: null, skipped: 'campaigns.budget_unset' };
  if (input.reward.asset !== input.budgetAsset) return { pay: null, skipped: 'campaigns.budget_asset_mismatch' };
  if (input.limit) return { pay: null, skipped: input.limit };
  const pay = parseAmount(input.reward.amount);
  if (pay <= 0n) return { pay: null, skipped: 'campaigns.reward_unset' };
  if (input.drawn + pay > input.budgetLimit) return { pay: null, skipped: 'campaigns.budget_exhausted' };
  return { pay, skipped: null };
}

export type QualifiedInvitee = {
  invitee_id: string;
  referrer_id: string;
  campaign_id: string;
  revision: number | null;
  terms: CampaignReferral;
};

export async function writeReferralRewards(tx: Queryable, invitee: QualifiedInvitee): Promise<string[]> {
  const [campaign] = CampaignBudgetRow.array().parse(
    await tx`
      SELECT budget_asset, budget_limit::text AS budget_limit, limits FROM campaigns.campaigns
      WHERE id = ${invitee.campaign_id} FOR UPDATE`,
  );
  if (!campaign) return [];
  const [counted] = CountRow.array().parse(
    await tx`
      SELECT count(*)::int AS n FROM campaigns.referral_invitees
      WHERE referrer_id = ${invitee.referrer_id} AND campaign_id = ${invitee.campaign_id} AND qualified_at IS NOT NULL`,
  );
  const qualified = Math.max(counted?.n ?? 1, 1);
  const terms = invitee.terms;
  const reached = tierOf(terms.tiers, qualified);
  const sides: ReferralSide[] = terms.sides === 'double' ? ['referrer', 'referee'] : ['referrer'];
  const written: string[] = [];
  for (const side of sides) {
    const [done] = await tx`
      SELECT 1 FROM campaigns.referral_rewards WHERE invitee_id = ${invitee.invitee_id} AND side = ${side}`;
    if (done) continue;
    const accountId = side === 'referrer' ? invitee.referrer_id : invitee.invitee_id;
    const reward = side === 'referrer' ? (reached?.reward ?? terms.rewards.referrer) : terms.rewards.referee;
    const decision = decideSide({
      reward,
      budgetAsset: campaign.budget_asset,
      budgetLimit: campaign.budget_limit === null ? null : parseAmount(campaign.budget_limit),
      drawn: await drawnOf(tx, invitee.campaign_id),
      limit: await limitRefusalOf(tx, invitee.campaign_id, accountId, campaign.limits),
    });
    const key = decision.pay === null || !reward ? null : referralRewardKeyOf(invitee.campaign_id, invitee.invitee_id, side);
    if (key && decision.pay !== null && reward) {
      await tx`
        INSERT INTO campaigns.reward_intents (reward_key, campaign_id, account_id, period, asset, amount, state, hold_until, form)
        VALUES (${key}, ${invitee.campaign_id}, ${accountId}, ${referralPeriodOf(invitee.invitee_id, side)}, ${reward.asset},
          ${formatAmount(decision.pay)}, 'held', now(), 'paid')`;
      await tx`INSERT INTO campaigns.redemption_attempts (reward_key, outcome) VALUES (${key}, 'held')`;
      written.push(key);
    }
    await tx`
      INSERT INTO campaigns.referral_rewards (invitee_id, side, account_id, campaign_id, qualified_count, tier, reward_key, skipped)
      VALUES (${invitee.invitee_id}, ${side}, ${accountId}, ${invitee.campaign_id}, ${side === 'referrer' ? qualified : null},
        ${side === 'referrer' ? (reached?.tier ?? null) : null}, ${key}, ${decision.skipped})`;
    await tx`
      INSERT INTO campaigns.audit_log (actor, action, target, detail)
      VALUES ('svc-campaigns', ${'campaign.referral.reward'}, ${invitee.campaign_id},
        ${tx.json({
          side,
          rewardKey: key,
          amount: decision.pay === null ? null : formatAmount(decision.pay),
          skipped: decision.skipped,
          tier: side === 'referrer' ? (reached?.tier ?? null) : null,
          revision: invitee.revision,
        })})`;
  }
  return written;
}

const decimalOf = (raw: string) => (raw.includes('.') ? raw.replace(/0+$/, '').replace(/\.$/, '') : raw);

function statusOf(state: RewardState, holdUntil: Date | null, now: Date): RewardStatus {
  if (state === 'owed' && holdUntil && holdUntil > now) return 'on_hold';
  return REWARD_STATUS_OF[state];
}

const NOT_COUNTED_AGAINST_PER_CUSTOMER_LIMIT = ['failed', 'forfeited', 'withheld', 'cancelled'] as const;

function earningOf(r: EarningRow, now: Date): ReferralEarning {
  return {
    side: r.side,
    place: r.side === 'referrer' ? r.place : null,
    programme: r.name ? { id: r.campaign_id, name: r.name } : null,
    qualifiedAt: r.qualified_at.toISOString(),
    qualifiedCount: r.side === 'referrer' ? r.qualified_count : null,
    tier: r.side === 'referrer' ? r.tier : null,
    reward:
      r.reward_key && r.state && r.asset && r.amount !== null
        ? {
            rewardKey: r.reward_key,
            asset: r.asset,
            amount: decimalOf(r.amount),
            state: r.state,
            status: statusOf(r.state, r.hold_until, now),
            reason: r.reason,
            tries: r.attempts ?? 0,
          }
        : null,
    skipped: r.reward_key ? null : r.skipped,
  };
}

export async function referralEarnings(sql: Sql, input: { accountId: string; now: Date }): Promise<ReferralEarnings> {
  const me = input.accountId.toLowerCase();
  const rows = EarningRow.array().parse(
    await sql`
      SELECT r.invitee_id, r.side, r.campaign_id, c.name, r.qualified_count, r.tier, r.reward_key, r.skipped, i.qualified_at,
        CASE WHEN r.side = 'referrer' THEN (
          SELECT count(*)::int FROM campaigns.referral_invitees x
          WHERE x.referrer_id = i.referrer_id AND (x.attached_at, x.invitee_id) <= (i.attached_at, i.invitee_id)) END AS place,
        ri.asset, ri.amount::text AS amount, ri.state, ri.reason, ri.attempts, ri.hold_until
      FROM campaigns.referral_rewards r
      JOIN campaigns.referral_invitees i ON i.invitee_id = r.invitee_id
      LEFT JOIN campaigns.campaigns c ON c.id = r.campaign_id
      LEFT JOIN campaigns.reward_intents ri ON ri.reward_key = r.reward_key
      WHERE r.account_id = ${me}
      ORDER BY r.created_at DESC, r.invitee_id, r.side
      LIMIT ${REFERRAL_EARNINGS_LIMIT + 1}`,
  );
  const sums = TotalRow.array().parse(
    await sql`
      SELECT ri.state, ri.asset, (ri.hold_until IS NOT NULL AND ri.hold_until > ${input.now}) AS held,
        sum(ri.amount)::text AS total, count(*)::int AS n
      FROM campaigns.referral_rewards r JOIN campaigns.reward_intents ri ON ri.reward_key = r.reward_key
      WHERE r.account_id = ${me}
      GROUP BY 1, 2, 3`,
  );
  const standings = StandingRow.array().parse(
    await sql`
      SELECT i.campaign_id, c.name, c.limits,
        (count(*) FILTER (WHERE i.qualified_at IS NOT NULL))::int AS qualified,
        (array_agg(i.terms ORDER BY i.attached_at DESC, i.invitee_id DESC))[1] AS terms
      FROM campaigns.referral_invitees i JOIN campaigns.campaigns c ON c.id = i.campaign_id
      WHERE i.referrer_id = ${me} AND i.campaign_id IS NOT NULL
      GROUP BY i.campaign_id, c.name, c.limits
      ORDER BY max(i.attached_at) DESC, i.campaign_id
      LIMIT ${REFERRAL_PROGRAMMES_LIMIT}`,
  );

  const totals = new Map<string, { status: RewardStatus; asset: string; amount: Amount; count: number }>();
  for (const s of sums) {
    const status: RewardStatus = s.state === 'owed' && s.held ? 'on_hold' : REWARD_STATUS_OF[s.state];
    const key = `${status}\u0000${s.asset}`;
    const was = totals.get(key) ?? { status, asset: s.asset, amount: 0n, count: 0 };
    totals.set(key, { ...was, amount: was.amount + parseAmount(s.total), count: was.count + s.n });
  }

  const programmes: ReferralStanding[] = [];
  for (const s of standings) {
    const per = s.limits?.perCustomer;
    let cycle: ReferralStanding['cycle'] = null;
    if (per?.count && per.periodSeconds) {
      const [used] = CountRow.array().parse(
        await sql`
          SELECT count(*)::int AS n FROM campaigns.reward_intents
          WHERE campaign_id = ${s.campaign_id} AND account_id = ${me} AND state NOT IN ${sql(NOT_COUNTED_AGAINST_PER_CUSTOMER_LIMIT)}
            AND created_at > ${input.now} - make_interval(secs => ${per.periodSeconds})`,
      );
      cycle = { count: per.count, periodSeconds: per.periodSeconds, used: used?.n ?? 0 };
    }
    programmes.push({
      programme: { id: s.campaign_id, name: s.name },
      qualified: s.qualified,
      tier: tierOf(s.terms?.tiers, s.qualified)?.tier ?? null,
      next: nextTierOf(s.terms?.tiers, s.qualified),
      cycle,
    });
  }

  return {
    earnings: rows.slice(0, REFERRAL_EARNINGS_LIMIT).map((r) => earningOf(r, input.now)),
    totals: [...totals.values()].map((t) => ({ status: t.status, asset: t.asset, amount: formatAmount(t.amount), count: t.count })),
    programmes,
    more: rows.length > REFERRAL_EARNINGS_LIMIT,
  };
}
