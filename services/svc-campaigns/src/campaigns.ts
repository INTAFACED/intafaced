import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type postgres from 'postgres';
import { transaction, type Queryable } from '@intafaced/db';
import {
  BONUS_APPLIES_TO,
  CAMPAIGN_STATES,
  CAMPAIGN_TYPES,
  CUSTOMER_CAMPAIGN_STATES,
  DIVIDEND_OWNER_QUESTION,
  DRAW_USER_TYPES,
  PARKED_CAMPAIGN_TYPES,
  type Campaign,
  type CampaignAction,
  type CampaignCalendar,
  type CampaignCatalogue,
  type CampaignDefinitionInput,
  type CampaignEligibility,
  type CampaignGate,
  type CampaignJoinResult,
  type CampaignReviewResult,
  type CampaignState,
  type CampaignTasks,
  type CampaignType,
  type CampaignView,
  type CampaignVoucher,
  VOUCHER_KINDS,
  VOUCHER_LIST_LIMIT,
  VOUCHER_STATES,
  type VoucherWindow,
  type CampaignLimits,
  type CampaignReferral,
  type CampaignCompetition,
  type CampaignDraw,
  type CampaignDistribution,
  type CampaignPool,
  type CampaignTrialPass,
  type MyCampaigns,
  type Participation,
  type ParticipationRules,
  type RewardLock,
  EARNING_TRIGGERS,
  type EarningEvaluateInput,
  type EarningEvaluation,
  type EarningRule,
  type EarningTrigger,
  type RuleGroup,
  type RuleLibraryEntry,
  type RuleTestResult,
} from '@intafaced/contracts/campaigns-catalogue';
import type { CampaignParticipant } from '@intafaced/contracts';
import { formatAmount, parseAmount as parseAmount18 } from '@intafaced/ledger-client';
import { CampaignsError, codeHashOf, lastFourOf, maskedCode } from './codes.js';
import { parseWindowTime } from './drops.js';
import type { ParticipantSource } from './participants.js';
import { parseFormula } from './formula.js';
import { evaluateEarning } from './points.js';
import { checkRule, evaluateRule, tryRule, type RuleLimits } from './rules.js';

type Sql = postgres.Sql;

const jsonObject = <T>() => z.custom<T>((v) => typeof v === 'object' && v !== null && !Array.isArray(v));
const jsonArray = <T>() => z.custom<T>((v) => Array.isArray(v));

const CampaignRow = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(CAMPAIGN_TYPES),
  state: z.enum(CAMPAIGN_STATES),
  revision: z.number(),
  rules: z.string(),
  starts_at: z.date().nullable(),
  ends_at: z.date().nullable(),
  weekdays: z.array(z.number()).nullable(),
  hours_from: z.string().nullable(),
  hours_to: z.string().nullable(),
  participation: jsonObject<ParticipationRules>().nullable(),
  budget_asset: z.string().nullable(),
  budget_limit: z.string().nullable(),
  reward_asset: z.string().nullable(),
  reward_amount: z.string().nullable(),
  tasks: jsonObject<CampaignTasks>().nullable(),
  time_zone_blank: z.boolean(),
  earning: jsonArray<EarningRule[]>(),
  vouchers: jsonObject<VoucherWindow>().nullable(),
  limits: jsonObject<CampaignLimits>().nullable(),
  referral: jsonObject<CampaignReferral>().nullable(),
  competition: jsonObject<CampaignCompetition>().nullable(),
  draw: jsonObject<CampaignDraw>().nullable(),
  distribution: jsonObject<CampaignDistribution>().nullable(),
  pool: jsonObject<CampaignPool>().nullable(),
  trial_pass: jsonObject<CampaignTrialPass>().nullable(),
  budget_drawn: z.string().optional(),
  created_by: z.string(),
  submitted_by: z.string().nullable(),
  approved_by: z.string().nullable(),
  approved_revision: z.number().nullable(),
  created_at: z.date(),
  updated_at: z.date(),
});
type CampaignRow = z.infer<typeof CampaignRow>;

const ChangeRow = z.object({
  campaign_id: z.string(),
  revision: z.number(),
  definition: jsonObject<CampaignDefinitionInput>(),
  state: z.enum(['draft', 'pending_approval']),
  created_by: z.string(),
  submitted_by: z.string().nullable(),
  created_at: z.date(),
  updated_at: z.date(),
});
type ChangeRow = z.infer<typeof ChangeRow>;

const RuleRow = z.object({
  name: z.string(),
  revision: z.number(),
  tree: jsonObject<RuleGroup>(),
  created_by: z.string(),
  created_at: z.date(),
});
type RuleRow = z.infer<typeof RuleRow>;

const toRuleEntry = (r: RuleRow): RuleLibraryEntry => ({
  name: r.name,
  revision: r.revision,
  tree: r.tree,
  createdBy: r.created_by,
  createdAt: r.created_at.toISOString(),
});

const REVISABLE: readonly CampaignState[] = ['approved', 'scheduled', 'active', 'paused'];

const ParticipationRow = z.object({
  participation_key: z.string(),
  campaign_id: z.string(),
  revision: z.number(),
  created_at: z.date(),
});
type ParticipationRow = z.infer<typeof ParticipationRow>;
const VoucherRow = z.object({
  id: z.string(),
  campaign_id: z.string(),
  code: z.string().nullable(),
  code_last4: z.string(),
  issue_key: z.string(),
  revision: z.number(),
  face_asset: z.string(),
  face_amount: z.string(),
  kind: z.enum(VOUCHER_KINDS),
  fee_discount_bps: z.number().nullable(),
  fee_rebate_bps: z.number().nullable(),
  fee_rebate_delay_seconds: z.number().nullable(),
  state: z.enum(VOUCHER_STATES),
  issued_by: z.string(),
  claim_by: z.date().nullable(),
  use_by: z.date().nullable(),
  created_at: z.date(),
});
type VoucherRow = z.infer<typeof VoucherRow>;
export type VoucherKindColumns = Pick<VoucherRow, 'kind' | 'fee_discount_bps' | 'fee_rebate_bps' | 'fee_rebate_delay_seconds'>;

const toVoucher = (v: VoucherRow): CampaignVoucher => ({
  id: v.id,
  campaignId: v.campaign_id,
  code: v.code ?? maskedCode(v.code_last4),
  revision: v.revision,
  face: { asset: v.face_asset, amount: decimalOf(v.face_amount) },
  kind: v.kind,
  feeSaver:
    v.kind === 'fee_saver' && v.fee_discount_bps !== null ? { discountBps: v.fee_discount_bps, orders: Number(v.face_amount) } : null,
  feeRebate:
    v.kind === 'fee_rebate' && v.fee_rebate_bps !== null && v.fee_rebate_delay_seconds !== null
      ? { rebateBps: v.fee_rebate_bps, delaySeconds: v.fee_rebate_delay_seconds }
      : null,
  state: v.state,
  issuedBy: v.issued_by,
  issuedAt: v.created_at.toISOString(),
  claimBy: v.claim_by ? v.claim_by.toISOString() : null,
  useBy: v.use_by ? v.use_by.toISOString() : null,
});

const ReviewRow = z.object({ review_key: z.string(), campaign_id: z.string(), created_at: z.date() });
type ReviewRow = z.infer<typeof ReviewRow>;
const IdRow = z.object({ id: z.string() });
const DrawnRow = z.object({ budget_drawn: z.string() });
const CodeHolderRow = z.object({ id: z.string(), campaign_id: z.string() });
const CountRow = z.object({ n: z.number() });
const AheadRow = CampaignRow.pick({ participation: true, state: true, starts_at: true, ends_at: true });
const JoinedCampaignRow = CampaignRow.extend({ p_key: z.string(), p_revision: z.number(), p_created_at: z.date() });

const DECIMAL = /^(0|[1-9]\d{0,19})(\.\d{1,18})?$/;
const ASSET = /^[A-Z0-9]{2,12}$/;

const decimalOf = (raw: string) => (raw.includes('.') ? raw.replace(/0+$/, '').replace(/\.$/, '') : raw);

function parseAmount(raw: unknown, unset: 'campaigns.budget_unset' | 'campaigns.reward_unset', what: string): string | null {
  if (typeof raw === 'number' || typeof raw === 'bigint') {
    throw new CampaignsError('campaigns.number_on_wire', `${what} must be a decimal string, not a number`);
  }
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) return null;
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!DECIMAL.test(value) || !/[1-9]/.test(value)) throw new CampaignsError(unset, `${what} must be a positive decimal`);
  return value;
}

function parseAsset(raw: string, unset: 'campaigns.budget_unset' | 'campaigns.reward_unset', what: string): string | null {
  const value = raw.trim().toUpperCase();
  if (!value) return null;
  if (!ASSET.test(value)) throw new CampaignsError(unset, `${what} asset is not an asset symbol`);
  return value;
}

export function parseTimeZone(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: value });
  } catch (cause) {
    throw new Error(`CAMPAIGNS_PLATFORM_TIME_ZONE is not a known time zone: ${value}`, { cause });
  }
  return value;
}

const WEEKDAY: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

export function outsideWindow(
  row: Pick<CampaignRow, 'weekdays' | 'hours_from' | 'hours_to'>,
  at: Date,
  timeZone: string,
): 'day' | 'hour' | null {
  const clock = zonedClock(at, timeZone);
  if (row.weekdays && !row.weekdays.includes(clock.weekday)) return 'day';
  if (row.hours_from && row.hours_to && (clock.hhmm < row.hours_from || clock.hhmm >= row.hours_to)) return 'hour';
  return null;
}

export function zonedClock(at: Date, timeZone: string): { weekday: number; hhmm: string } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return { weekday: WEEKDAY[part('weekday')]!, hhmm: `${part('hour')}:${part('minute')}` };
}

export function effectiveState(row: Pick<CampaignRow, 'state' | 'starts_at' | 'ends_at'>, now: Date): CampaignState {
  let state = row.state;
  if (state === 'scheduled' && row.starts_at && row.starts_at <= now) state = 'active';
  if ((state === 'scheduled' || state === 'active' || state === 'paused') && row.ends_at && row.ends_at <= now) state = 'ended';
  return state;
}

const isParked = (type: CampaignType) => (PARKED_CAMPAIGN_TYPES as readonly string[]).includes(type);

const budgetRequired = (row: CampaignRow) => !(row.type === 'voucher' && Boolean(row.vouchers?.feeSaver)) && row.type !== 'trial_pass';

function gateOf(row: CampaignRow, timeZone: string | null): CampaignGate['missing'] {
  const missing: CampaignGate['missing'] = [];
  if (isParked(row.type)) missing.push({ code: 'owner.decision', field: 'type' });
  if (row.type === 'distribution' && row.distribution?.kind === 'dividend') missing.push({ code: 'owner.decision', field: 'dividend' });
  const feeSaver = row.type === 'voucher' && Boolean(row.vouchers?.feeSaver);
  if (budgetRequired(row) && (!row.budget_asset || row.budget_limit === null))
    missing.push({ code: 'campaigns.budget_unset', field: 'budget' });
  if (!row.participation) missing.push({ code: 'campaigns.rules_unset', field: 'participation' });
  else if (row.participation.regionScope === 'listed' && !row.participation.restrictedRegions?.length) {
    missing.push({ code: 'campaigns.region_list_unset', field: 'restrictedRegions' });
  }
  if (!row.starts_at || !row.ends_at) missing.push({ code: 'campaigns.time_frame_unset', field: 'timeFrame' });
  if (!timeZone || row.time_zone_blank) missing.push({ code: 'campaigns.timezone_unset', field: 'timeZone' });
  if (!row.limits?.perCustomer?.count || !row.limits.perCustomer.periodSeconds) {
    missing.push({ code: 'campaigns.per_customer_limit_unset', field: 'perCustomerLimit' });
  }
  const welcome = row.type === 'welcome';
  const referral = row.type === 'referral';
  const competition = row.type === 'competition';
  const draw = row.type === 'draw';
  const distribution = row.type === 'distribution';
  const pool = row.type === 'pool';
  const trialPass = row.type === 'trial_pass';
  if (
    !welcome &&
    !feeSaver &&
    !referral &&
    !competition &&
    !draw &&
    !distribution &&
    !pool &&
    !trialPass &&
    (!row.reward_asset || row.reward_amount === null)
  ) {
    missing.push({ code: 'campaigns.reward_unset', field: 'reward' });
  }
  if (referral) missing.push(...referralGaps(row.referral));
  if (competition) missing.push(...competitionGaps(row.competition, row.budget_limit));
  if (draw) missing.push(...drawGaps(row.draw, row.budget_limit));
  if (distribution) missing.push(...distributionGaps(row.distribution, row.starts_at, row.ends_at));
  if (pool) missing.push(...poolGaps(row.pool, row.budget_limit));
  if (trialPass) missing.push(...trialPassGaps(row.trial_pass));
  const rewardAssets = welcome
    ? (row.tasks?.steps ?? []).flatMap((s) => (s.reward ? [s.reward.asset] : []))
    : referral
      ? [row.referral?.rewards.referrer?.asset, row.referral?.rewards.referee?.asset].filter(Boolean)
      : competition || draw || distribution || pool || trialPass
        ? []
        : [row.reward_asset];
  if (row.budget_asset && rewardAssets.some((a) => a && a !== row.budget_asset)) {
    missing.push({ code: 'campaigns.budget_asset_mismatch', field: 'budget' });
  }
  if (welcome && !row.tasks) missing.push({ code: 'campaigns.no_tasks', field: 'tasks' });
  if (welcome && row.tasks && (row.tasks.welcomeWindowSeconds ?? null) === null) {
    missing.push({ code: 'campaigns.window_unset', field: 'welcomeWindow' });
  }
  if (!welcome && row.tasks && row.tasks.claimWindowSeconds === null) {
    missing.push({ code: 'campaigns.claim_window_unset', field: 'claimWindow' });
  }
  if (row.tasks && (row.tasks.holdSeconds ?? null) === null) {
    missing.push({ code: 'campaigns.hold_period_unset', field: 'holdPeriod' });
  }
  const lock = row.tasks?.lock ?? null;
  if (lock?.kind === 'locked' && lock.seconds === null) missing.push({ code: 'campaigns.lock_period_unset', field: 'lockPeriod' });
  if (lock?.kind === 'bonus' && lock.expirySeconds === null) missing.push({ code: 'campaigns.bonus_expiry_unset', field: 'bonusExpiry' });
  if (lock?.kind === 'bonus' && lock.appliesTo.length === 0) missing.push({ code: 'campaigns.bonus_scope_unset', field: 'bonusScope' });
  return missing;
}

function referralGaps(p: CampaignReferral | null): CampaignGate['missing'] {
  if (!p) return [{ code: 'campaigns.criteria_unset', field: 'referralCriteria' }];
  const c = p.criteria;
  const out: CampaignGate['missing'] = [];
  const blank = (
    [
      ['verification', c.verification],
      ['criteriaAsset', c.asset],
      ['depositMin', c.depositMin],
      ['tradeVolumeMin', c.tradeVolumeMin],
      ['qualifyWindow', c.windowSeconds],
    ] as const
  ).filter(([, v]) => v === null);
  for (const [field] of blank) out.push({ code: 'campaigns.criteria_unset', field });
  if (!p.rewards.referrer) out.push({ code: 'campaigns.reward_unset', field: 'referrerReward' });
  if (p.sides === 'double' && !p.rewards.referee) out.push({ code: 'campaigns.reward_unset', field: 'refereeReward' });
  return out;
}

function refuseGate(missing: CampaignGate['missing']): void {
  const first = missing[0];
  if (!first) return;
  const names = missing.map((m) => m.field).join(', ');
  const message =
    first.code === 'owner.decision'
      ? first.field === 'dividend'
        ? DIVIDEND_OWNER_QUESTION
        : 'This campaign type waits for an owner decision'
      : `The campaign cannot go live until these are set: ${names}`;
  throw new CampaignsError(first.code, message);
}

const iso = (d: Date) => d.toISOString();

function budgetOf(r: CampaignRow): Campaign['budget'] {
  if (!r.budget_asset || r.budget_limit === null) return null;
  const limit = decimalOf(r.budget_limit);
  const drawn = r.budget_drawn ? parseAmount18(r.budget_drawn) : 0n;
  const rest = parseAmount18(r.budget_limit) - drawn;
  return { asset: r.budget_asset, limit, left: formatAmount(rest > 0n ? rest : 0n) };
}

function toCampaign(r: CampaignRow, timeZone: string | null, now: Date, change: ChangeRow | null = null): Campaign {
  return {
    id: r.id,
    name: r.name,
    type: r.type,
    state: effectiveState(r, now),
    revision: r.revision,
    rules: r.rules,
    startsAt: r.starts_at ? iso(r.starts_at) : null,
    endsAt: r.ends_at ? iso(r.ends_at) : null,
    timeZone: r.time_zone_blank ? null : timeZone,
    timeZoneBlank: r.time_zone_blank,
    windows: {
      weekdays: r.weekdays,
      hours: r.hours_from && r.hours_to ? { from: r.hours_from, to: r.hours_to } : null,
    },
    participation: r.participation,
    budget: budgetOf(r),
    reward: r.reward_asset && r.reward_amount !== null ? { asset: r.reward_asset, amount: decimalOf(r.reward_amount) } : null,
    tasks: r.tasks,
    vouchers: r.vouchers,
    limits: r.limits,
    referral: r.referral,
    competition: r.competition,
    draw: r.draw,
    distribution: r.distribution,
    pool: r.pool,
    trialPass: r.trial_pass,
    earning: r.earning,
    createdBy: r.created_by,
    submittedBy: r.submitted_by,
    approvedBy: r.approved_by,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
    pendingChange: change
      ? {
          revision: change.revision,
          state: change.state,
          createdBy: change.created_by,
          submittedBy: change.submitted_by,
          definition: change.definition,
          updatedAt: iso(change.updated_at),
        }
      : null,
  };
}

function inputOf(d: Definition): CampaignDefinitionInput {
  return {
    name: d.name,
    type: d.type,
    rules: d.rules,
    startsAt: d.startsAt ? iso(d.startsAt) : null,
    endsAt: d.endsAt ? iso(d.endsAt) : null,
    weekdays: d.weekdays,
    hours: d.hoursFrom && d.hoursTo ? { from: d.hoursFrom, to: d.hoursTo } : null,
    participation: d.participation,
    budget: d.budgetAsset && d.budgetLimit ? { asset: d.budgetAsset, limit: d.budgetLimit } : null,
    reward: d.rewardAsset && d.rewardAmount ? { asset: d.rewardAsset, amount: d.rewardAmount } : null,
    tasks: d.tasks,
    ...(d.earning.length > 0 ? { earning: d.earning } : {}),
    ...(d.vouchers ? { vouchers: d.vouchers } : {}),
    ...(d.limits ? { limits: d.limits } : {}),
    ...(d.referral ? { referral: d.referral } : {}),
    ...(d.competition ? { competition: d.competition } : {}),
    ...(d.draw ? { draw: d.draw } : {}),
    ...(d.distribution ? { distribution: d.distribution } : {}),
    ...(d.pool ? { pool: d.pool } : {}),
    ...(d.trialPass ? { trialPass: d.trialPass } : {}),
    ...(d.timeZoneBlank ? { timeZone: null } : {}),
  };
}

function rowWith(r: CampaignRow, d: Definition): CampaignRow {
  return {
    ...r,
    name: d.name,
    type: d.type,
    rules: d.rules,
    starts_at: d.startsAt,
    ends_at: d.endsAt,
    weekdays: d.weekdays,
    hours_from: d.hoursFrom,
    hours_to: d.hoursTo,
    participation: d.participation,
    budget_asset: d.budgetAsset,
    budget_limit: d.budgetLimit,
    reward_asset: d.rewardAsset,
    reward_amount: d.rewardAmount,
    tasks: d.tasks,
    time_zone_blank: d.timeZoneBlank,
    earning: d.earning,
    vouchers: d.vouchers,
    limits: d.limits,
    referral: d.referral,
    competition: d.competition,
    draw: d.draw,
    distribution: d.distribution,
    pool: d.pool,
    trial_pass: d.trialPass,
  };
}

function inputOfRow(r: CampaignRow): CampaignDefinitionInput {
  return inputOf({
    name: r.name,
    type: r.type,
    rules: r.rules,
    startsAt: r.starts_at,
    endsAt: r.ends_at,
    weekdays: r.weekdays,
    hoursFrom: r.hours_from,
    hoursTo: r.hours_to,
    participation: r.participation,
    budgetAsset: r.budget_asset,
    budgetLimit: r.budget_limit === null ? null : decimalOf(r.budget_limit),
    rewardAsset: r.reward_asset,
    rewardAmount: r.reward_amount === null ? null : decimalOf(r.reward_amount),
    tasks: r.tasks,
    timeZoneBlank: r.time_zone_blank,
    earning: r.earning,
    vouchers: r.vouchers,
    limits: r.limits,
    referral: r.referral,
    competition: r.competition,
    draw: r.draw,
    distribution: r.distribution,
    pool: r.pool,
    trialPass: r.trial_pass,
  });
}

function toParticipation(r: ParticipationRow): Participation {
  return { campaignId: r.campaign_id, participationKey: r.participation_key, revision: r.revision, joinedAt: iso(r.created_at) };
}

const CUSTOMER_STATES = CUSTOMER_CAMPAIGN_STATES as readonly CampaignState[];

function toView(
  r: CampaignRow,
  timeZone: string,
  now: Date,
  mine: Participation | null,
  eligibility: CampaignEligibility | null = null,
): CampaignView | null {
  const c = toCampaign(r, timeZone, now);
  if (!(CUSTOMER_STATES as readonly string[]).includes(c.state)) return null;
  if (!c.startsAt || !c.endsAt || !c.participation) return null;
  if (!c.budget && budgetRequired(r)) return null;
  return {
    id: c.id,
    name: c.name,
    type: c.type,
    state: c.state as CampaignView['state'],
    rules: c.rules,
    startsAt: c.startsAt,
    endsAt: c.endsAt,
    timeZone,
    windows: c.windows,
    participation: c.participation,
    budget: c.budget,
    reward: c.reward,
    tasks: c.tasks,
    competition: c.competition,
    draw: c.draw,
    distribution: c.distribution,
    pool: c.pool,
    trialPass: c.trialPass,
    mine,
    eligibility,
  };
}

const isOpen = (state: CampaignState) => state === 'active' || state === 'paused' || state === 'scheduled';

const needsParticipant = (rules: ParticipationRules) =>
  rules.exclusions.length > 0 || rules.regionScope === 'listed' || Boolean(rules.rule);

export function eligibilityOf(rules: ParticipationRules, who: CampaignParticipant | null): CampaignEligibility['state'] {
  if (!needsParticipant(rules)) return 'eligible';
  if (!who) return 'unread';
  if (who.status !== 'active') return 'not_eligible';
  if (rules.exclusions.includes('business') && who.accountType === 'business') return 'not_eligible';
  if (rules.exclusions.includes('institution') && who.kycTier === 'institutional') return 'not_eligible';
  if (rules.regionScope === 'listed' && (!who.region || (rules.restrictedRegions ?? []).includes(who.region))) {
    return 'region_blocked';
  }
  if (rules.rule && !evaluateRule(rules.rule.tree, who).passes) return 'not_eligible';
  return 'eligible';
}

export const ELIGIBILITY_REFUSAL = {
  not_eligible: ['campaigns.not_eligible', 'This campaign’s rules leave out your account'],
  region_blocked: ['campaigns.region_blocked', 'This campaign is not open in your region'],
  unread: ['campaigns.participant_unread', 'Your account could not be checked against this campaign’s rules'],
} as const;

export const participationKeyOf = (campaignId: string, accountId: string) => `campaign:join:${campaignId}:${accountId}`;
const voucherKeyOf = (campaignId: string, code: string) => `voucher:issue:${campaignId}:${code}`;
export const reviewKeyOf = (campaignId: string, accountId: string) => `campaign:review:${campaignId}:${accountId}`;

const MOVES: Record<CampaignAction, { from: readonly CampaignState[]; to: CampaignState }> = {
  submit: { from: ['draft'], to: 'pending_approval' },
  approve: { from: ['pending_approval'], to: 'approved' },
  activate: { from: ['approved'], to: 'active' },
  pause: { from: ['active'], to: 'paused' },
  resume: { from: ['paused'], to: 'active' },
  end: { from: ['scheduled', 'active', 'paused'], to: 'ended' },
  close: { from: ['ended'], to: 'closed' },
  archive: { from: ['draft', 'pending_approval', 'approved', 'ended', 'closed'], to: 'archived' },
};

type Definition = {
  name: string;
  type: CampaignType;
  rules: string;
  startsAt: Date | null;
  endsAt: Date | null;
  weekdays: number[] | null;
  hoursFrom: string | null;
  hoursTo: string | null;
  participation: ParticipationRules | null;
  budgetAsset: string | null;
  budgetLimit: string | null;
  rewardAsset: string | null;
  rewardAmount: string | null;
  tasks: CampaignTasks | null;
  timeZoneBlank: boolean;
  earning: EarningRule[];
  vouchers: VoucherWindow | null;
  limits: CampaignLimits | null;
  referral: CampaignReferral | null;
  competition: CampaignCompetition | null;
  draw: CampaignDraw | null;
  distribution: CampaignDistribution | null;
  pool: CampaignPool | null;
  trialPass: CampaignTrialPass | null;
};

function parseCampaignZone(raw: string | null | undefined, platform: string | null): boolean {
  if (raw === undefined) return false;
  const value = raw?.trim() ?? '';
  if (!value) return true;
  if (!platform)
    throw new CampaignsError('campaigns.timezone_unset', 'The platform time zone is not set, so no campaign time zone can be picked');
  if (value !== platform) {
    throw new CampaignsError('campaigns.timezone_not_platform', `Campaigns run in the platform time zone, ${platform}, in this version`);
  }
  return false;
}

function parseDefinition(input: CampaignDefinitionInput, platformZone: string | null): Definition {
  const type = input.type.trim();
  if (!(CAMPAIGN_TYPES as readonly string[]).includes(type)) {
    throw new CampaignsError('campaign.type_unknown', `Unknown campaign type: ${type || 'blank'}`);
  }
  const startsAt = input.startsAt?.trim() ? parseWindowTime(input.startsAt, 'The campaign start') : null;
  const endsAt = input.endsAt?.trim() ? parseWindowTime(input.endsAt, 'The campaign end') : null;
  if (startsAt && endsAt && endsAt <= startsAt) {
    throw new CampaignsError('campaigns.window_invalid', 'The campaign must end after it starts');
  }
  const weekdays = input.weekdays ? [...new Set(input.weekdays)].sort((a, b) => a - b) : null;
  const hours = input.hours ?? null;
  if (hours && hours.to <= hours.from) throw new CampaignsError('campaigns.window_invalid', 'The hour window must end after it starts');
  const participation = input.participation ? parseParticipation(input.participation) : null;
  const budgetAsset = input.budget ? parseAsset(input.budget.asset, 'campaigns.budget_unset', 'The budget') : null;
  const budgetLimit = input.budget ? parseAmount(input.budget.limit, 'campaigns.budget_unset', 'The budget limit') : null;
  const rewardAsset = input.reward ? parseAsset(input.reward.asset, 'campaigns.reward_unset', 'The reward') : null;
  const rewardAmount = input.reward ? parseAmount(input.reward.amount, 'campaigns.reward_unset', 'The reward amount') : null;
  const tasks = input.tasks ? parseTasks(type as CampaignType, input.tasks) : null;
  const longest = Math.max(0, ...(tasks?.steps ?? []).map((s) => s.streakDays ?? 0));
  if (longest > 0 && (weekdays || hours)) {
    throw new CampaignsError('campaigns.tasks_invalid', 'A streak runs every day: a streak campaign has no weekday or hour windows');
  }
  if (longest > 0 && startsAt && endsAt && endsAt.getTime() - startsAt.getTime() < longest * 86_400_000) {
    throw new CampaignsError('campaigns.tasks_invalid', `The time frame is shorter than the ${longest}-day streak`);
  }
  return {
    name: input.name.trim(),
    type: type as CampaignType,
    rules: input.rules?.trim() ?? '',
    startsAt,
    endsAt,
    weekdays,
    hoursFrom: hours?.from ?? null,
    hoursTo: hours?.to ?? null,
    participation,
    budgetAsset: budgetAsset && budgetLimit ? budgetAsset : null,
    budgetLimit: budgetAsset && budgetLimit ? budgetLimit : null,
    rewardAsset: rewardAsset && rewardAmount ? rewardAsset : null,
    rewardAmount: rewardAsset && rewardAmount ? rewardAmount : null,
    tasks,
    timeZoneBlank: parseCampaignZone(input.timeZone, platformZone),
    earning: parseEarning(input.earning ?? []),
    vouchers: input.vouchers ? parseVoucherWindow(type as CampaignType, input.vouchers) : null,
    limits: input.limits ? limitsOf(input.limits) : null,
    referral: input.referral ? parseReferral(type as CampaignType, input.referral) : null,
    competition: input.competition ? parseCompetition(type as CampaignType, input.competition) : null,
    draw: input.draw ? parseDraw(type as CampaignType, input.draw) : null,
    distribution: input.distribution ? parseDistribution(type as CampaignType, input.distribution) : null,
    pool: input.pool ? parsePool(type as CampaignType, input.pool) : null,
    trialPass: input.trialPass ? parseTrialPass(type as CampaignType, input.trialPass) : null,
  };
}

function parseCompetition(type: CampaignType, input: CampaignCompetition): CampaignCompetition {
  if (type !== 'competition') {
    throw new CampaignsError('campaigns.competition_invalid', 'Only a competition campaign has competition terms');
  }
  const prizes = [...input.prizes].sort((a, b) => a.rank - b.rank);
  prizes.forEach((p, i) => {
    if (p.rank !== i + 1) throw new CampaignsError('campaigns.competition_invalid', 'The prize table names each place once, from first');
    if (parseAmount18(p.amount) <= 0n) throw new CampaignsError('campaigns.competition_invalid', 'Every prize is above zero');
  });
  for (let i = 0; i < input.milestones.length; i += 1) {
    const m = input.milestones[i]!;
    if (parseAmount18(m.amount) <= 0n || parseAmount18(m.volume) <= 0n) {
      throw new CampaignsError('campaigns.competition_invalid', 'A milestone has a volume and a prize above zero');
    }
    if (i > 0 && parseAmount18(m.volume) <= parseAmount18(input.milestones[i - 1]!.volume)) {
      throw new CampaignsError('campaigns.competition_invalid', 'Each milestone tier needs more volume than the one before');
    }
  }
  return {
    basis: input.basis,
    volumeAsset: input.volumeAsset,
    threshold: input.threshold === null ? null : decimalOf(input.threshold),
    seats: input.seats,
    prizes: prizes.map((p) => ({ rank: p.rank, amount: decimalOf(p.amount) })),
    milestones: input.milestones.map((m) => ({ volume: decimalOf(m.volume), amount: decimalOf(m.amount) })),
  };
}

function competitionGaps(c: CampaignCompetition | null, poolLimit: string | null): CampaignGate['missing'] {
  if (!c) return [{ code: 'campaigns.competition_unset', field: 'competition' }];
  const out: CampaignGate['missing'] = [];
  if (c.basis === 'returns') out.push({ code: 'owner.decision', field: 'rankingBasis' });
  if (c.volumeAsset === null) out.push({ code: 'campaigns.competition_unset', field: 'volumeAsset' });
  if (c.threshold === null) out.push({ code: 'campaigns.competition_unset', field: 'threshold' });
  if (c.seats === null) out.push({ code: 'campaigns.competition_unset', field: 'seats' });
  if (c.prizes.length === 0) out.push({ code: 'campaigns.reward_unset', field: 'prizes' });
  if (c.seats !== null && poolLimit !== null) {
    const places = c.prizes.reduce((n, p) => n + parseAmount18(p.amount), 0n);
    const milestones = c.milestones.reduce((n, m) => n + parseAmount18(m.amount), 0n) * BigInt(c.seats);
    if (places + milestones > parseAmount18(poolLimit)) out.push({ code: 'campaigns.prize_pool_short', field: 'budget' });
  }
  return out;
}

function parseDraw(type: CampaignType, input: CampaignDraw): CampaignDraw {
  if (type !== 'draw') throw new CampaignsError('campaigns.draw_invalid', 'Only a draw campaign has draw terms');
  const prizes = [...input.prizes].sort((a, b) => a.rank - b.rank);
  prizes.forEach((p, i) => {
    if (p.rank !== i + 1) throw new CampaignsError('campaigns.draw_invalid', 'The prize table names each place once, from first');
    if (parseAmount18(p.amount) <= 0n) throw new CampaignsError('campaigns.draw_invalid', 'Every prize is above zero');
  });
  if (new Set(input.caps.map((c) => c.userType)).size !== input.caps.length) {
    throw new CampaignsError('campaigns.draw_invalid', 'Each user type has one cap');
  }
  return {
    chancesPerFill: input.chancesPerFill,
    caps: input.caps.map((c) => ({ userType: c.userType, cap: c.cap })),
    prizes: prizes.map((p) => ({ rank: p.rank, amount: decimalOf(p.amount) })),
  };
}

function drawGaps(d: CampaignDraw | null, poolLimit: string | null): CampaignGate['missing'] {
  if (!d) return [{ code: 'campaigns.draw_unset', field: 'draw' }];
  const out: CampaignGate['missing'] = [];
  if (d.chancesPerFill === null) out.push({ code: 'campaigns.draw_unset', field: 'chancesPerFill' });
  for (const userType of DRAW_USER_TYPES) {
    const cap = d.caps.find((c) => c.userType === userType);
    if (!cap || cap.cap === null) out.push({ code: 'campaigns.draw_unset', field: `cap.${userType}` });
  }
  if (d.prizes.length === 0) out.push({ code: 'campaigns.reward_unset', field: 'prizes' });
  if (poolLimit !== null && d.prizes.reduce((n, p) => n + parseAmount18(p.amount), 0n) > parseAmount18(poolLimit)) {
    out.push({ code: 'campaigns.prize_pool_short', field: 'budget' });
  }
  return out;
}

function parseDistribution(type: CampaignType, input: CampaignDistribution): CampaignDistribution {
  if (type !== 'distribution') {
    throw new CampaignsError('campaigns.distribution_invalid', 'Only a distribution campaign has distribution terms');
  }
  const snapshotAt = input.snapshotAt ? parseWindowTime(input.snapshotAt, 'The snapshot time').toISOString() : null;
  return { kind: input.kind, snapshotAt, equityAsset: input.equityAsset };
}

function distributionGaps(d: CampaignDistribution | null, startsAt: Date | null, endsAt: Date | null): CampaignGate['missing'] {
  if (!d) return [{ code: 'campaigns.distribution_unset', field: 'distribution' }];
  const out: CampaignGate['missing'] = [];
  if (!d.snapshotAt) out.push({ code: 'campaigns.distribution_unset', field: 'snapshotAt' });
  else if ((startsAt && new Date(d.snapshotAt) < startsAt) || (endsAt && new Date(d.snapshotAt) > endsAt)) {
    out.push({ code: 'campaigns.distribution_invalid', field: 'snapshotAt' });
  }
  if (!d.equityAsset) out.push({ code: 'campaigns.distribution_unset', field: 'equityAsset' });
  return out;
}

function parseTrialPass(type: CampaignType, input: CampaignTrialPass): CampaignTrialPass {
  if (type !== 'trial_pass') throw new CampaignsError('campaigns.trial_pass_invalid', 'Only a trial pass campaign has trial pass terms');
  return { tierId: input.tierId?.trim() || null, seconds: input.seconds ?? null };
}

function trialPassGaps(t: CampaignTrialPass | null): CampaignGate['missing'] {
  if (!t) return [{ code: 'campaigns.trial_pass_unset', field: 'trialPass' }];
  const missing: CampaignGate['missing'] = [];
  if (!t.tierId) missing.push({ code: 'campaigns.trial_pass_unset', field: 'trialPass.tierId' });
  if (t.seconds === null) missing.push({ code: 'campaigns.trial_pass_unset', field: 'trialPass.seconds' });
  return missing;
}

function parsePool(type: CampaignType, input: CampaignPool): CampaignPool {
  if (type !== 'pool') throw new CampaignsError('campaigns.pool_invalid', 'Only a pool campaign has pool terms');
  const amount = (raw: string | null) => (raw === null ? null : decimalOf(raw));
  if (input.dailySlice !== null && parseAmount18(input.dailySlice) <= 0n) {
    throw new CampaignsError('campaigns.pool_invalid', 'The daily slice is above zero');
  }
  if (input.perUserCap !== null && parseAmount18(input.perUserCap) <= 0n) {
    throw new CampaignsError('campaigns.pool_invalid', 'The per-user cap is above zero');
  }
  return {
    activityAsset: input.activityAsset,
    dailySlice: amount(input.dailySlice),
    perUserCap: amount(input.perUserCap),
    minBalance: amount(input.minBalance),
    daySeconds: input.daySeconds,
  };
}

function poolGaps(p: CampaignPool | null, poolLimit: string | null): CampaignGate['missing'] {
  if (!p) return [{ code: 'campaigns.pool_unset', field: 'pool' }];
  const out: CampaignGate['missing'] = [];
  for (const field of ['activityAsset', 'dailySlice', 'perUserCap', 'minBalance', 'daySeconds'] as const) {
    if (p[field] === null) out.push({ code: 'campaigns.pool_unset', field });
  }
  if (poolLimit !== null && p.dailySlice !== null && parseAmount18(p.dailySlice) > parseAmount18(poolLimit)) {
    out.push({ code: 'campaigns.prize_pool_short', field: 'budget' });
  }
  return out;
}

function parseReferral(type: CampaignType, input: CampaignReferral): CampaignReferral {
  if (type !== 'referral') throw new CampaignsError('campaigns.referral_invalid', 'Only a referral campaign has a referral programme');
  if (input.sides === 'single' && input.rewards.referee) {
    throw new CampaignsError('campaigns.referral_invalid', 'A single-sided programme rewards the referrer only');
  }
  const c = input.criteria;
  const tiers = parseReferralTiers(input);
  return {
    sides: input.sides,
    criteria: {
      verification: c.verification,
      asset: c.asset,
      depositMin: c.depositMin === null ? null : decimalOf(c.depositMin),
      tradeVolumeMin: c.tradeVolumeMin === null ? null : decimalOf(c.tradeVolumeMin),
      windowSeconds: c.windowSeconds,
    },
    rewards: {
      referrer: input.rewards.referrer ? { asset: input.rewards.referrer.asset, amount: decimalOf(input.rewards.referrer.amount) } : null,
      referee: input.rewards.referee ? { asset: input.rewards.referee.asset, amount: decimalOf(input.rewards.referee.amount) } : null,
    },
    ...(tiers.length > 0 ? { tiers } : {}),
  };
}

// CM-referral-04: tiers raise the referrer's reward by how many invitees have qualified. They rise strictly, pay in the
// flat referrer reward's asset, and pay something; a programme with tiers and no flat referrer reward is refused, since
// invitees before the first tier would have nothing named.
function parseReferralTiers(input: CampaignReferral): NonNullable<CampaignReferral['tiers']> {
  const tiers = input.tiers ?? [];
  if (tiers.length === 0) return [];
  const flat = input.rewards.referrer;
  if (!flat) throw new CampaignsError('campaigns.referral_invalid', 'Set the referrer reward before its tiers');
  let last = 1;
  return tiers.map((t) => {
    if (t.qualified <= last)
      throw new CampaignsError('campaigns.referral_invalid', 'Each tier needs more qualified invitees than the one before');
    if (t.reward.asset !== flat.asset)
      throw new CampaignsError('campaigns.referral_invalid', 'Every tier pays in the referrer reward’s asset');
    if (!/[1-9]/.test(t.reward.amount)) throw new CampaignsError('campaigns.referral_invalid', 'A tier must pay more than zero');
    last = t.qualified;
    return { qualified: t.qualified, reward: { asset: t.reward.asset, amount: decimalOf(t.reward.amount) } };
  });
}

function limitsOf(input: CampaignLimits): CampaignLimits {
  const per = input.perCustomer;
  return {
    perCustomer: per && (per.count !== null || per.periodSeconds !== null) ? { count: per.count, periodSeconds: per.periodSeconds } : null,
    totalRedemptions: input.totalRedemptions,
  };
}

function parseVoucherWindow(type: CampaignType, input: NonNullable<CampaignDefinitionInput['vouchers']>): VoucherWindow {
  if (type !== 'voucher') {
    throw new CampaignsError('campaigns.voucher_window_invalid', 'Only a voucher campaign has a claim-by and use-by');
  }
  const claimBy = input.claimBy?.trim() ? parseWindowTime(input.claimBy, 'The voucher claim-by') : null;
  const useBy = input.useBy?.trim() ? parseWindowTime(input.useBy, 'The voucher use-by') : null;
  if (claimBy && useBy && useBy < claimBy) {
    throw new CampaignsError('campaigns.voucher_window_invalid', 'A voucher’s use-by cannot be before its claim-by');
  }
  const feeSaver = input.feeSaver ? { discountBps: input.feeSaver.discountBps, orders: input.feeSaver.orders } : null;
  const feeRebate = input.feeRebate ? { rebateBps: input.feeRebate.rebateBps, delaySeconds: input.feeRebate.delaySeconds } : null;
  if (feeSaver && feeRebate) {
    throw new CampaignsError(
      'campaigns.voucher_window_invalid',
      'A coupon either lowers our builder fee or pays part of it back, not both',
    );
  }
  return {
    claimBy: claimBy ? iso(claimBy) : null,
    useBy: useBy ? iso(useBy) : null,
    ...(feeSaver ? { feeSaver } : {}),
    ...(feeRebate ? { feeRebate } : {}),
  };
}

function parseEarning(rules: readonly EarningRule[]): EarningRule[] {
  const seen = new Set<string>();
  return rules.map((r) => {
    const trigger = EARNING_TRIGGERS[r.trigger as EarningTrigger];
    if (!trigger) throw new CampaignsError('campaigns.trigger_unknown', `"${r.trigger}" is not a trigger in the catalogue`);
    const name = r.name.trim();
    if (seen.has(name.toLowerCase())) throw new CampaignsError('campaigns.earning_rule_name_taken', `Two earning rules are named ${name}`);
    seen.add(name.toLowerCase());
    parseFormula(r.formula, trigger.names);
    return {
      name,
      trigger: r.trigger,
      minAmount: r.minAmount ?? null,
      formula: r.formula.trim(),
      ...(r.effect === 'points' ? { effect: 'points' as const } : {}),
    };
  });
}

function lockOf(lock: RewardLock | null): RewardLock | null {
  if (!lock) return null;
  if (lock.kind === 'bonus') {
    return { kind: 'bonus', expirySeconds: lock.expirySeconds, appliesTo: BONUS_APPLIES_TO.filter((p) => lock.appliesTo.includes(p)) };
  }
  const s = lock.step;
  return {
    kind: 'locked',
    seconds: lock.seconds,
    step: { title: s.title.trim(), event: s.event, market: s.market ?? null, side: s.side ?? null, count: s.count, streakDays: null },
  };
}

const WELCOME_EVENTS = ['identity.verified', 'pay.deposit', 'trade.fill'] as const;

function parseWelcome(input: CampaignTasks): CampaignTasks {
  const seen = new Set<string>();
  const steps = input.steps.map((s) => {
    if (!(WELCOME_EVENTS as readonly string[]).includes(s.event) || seen.has(s.event)) {
      throw new CampaignsError('campaigns.tasks_invalid', 'A welcome task is verify, first deposit or first trade, each once');
    }
    seen.add(s.event);
    if (s.count !== 1 || s.market || s.side || s.streakDays) {
      throw new CampaignsError('campaigns.tasks_invalid', 'A welcome task is one event on any market and side');
    }
    const amount = s.reward ? s.reward.amount.trim() : '';
    if (s.reward && (!DECIMAL.test(amount) || !/[1-9]/.test(amount))) {
      throw new CampaignsError('campaigns.reward_unset', `The reward of “${s.title.trim()}” must be a positive decimal`);
    }
    const asset = s.reward ? parseAsset(s.reward.asset, 'campaigns.reward_unset', 'The task reward') : null;
    return {
      title: s.title.trim(),
      event: s.event,
      market: null,
      side: null,
      count: 1,
      streakDays: null,
      reward: asset ? { asset, amount } : null,
    };
  });
  if (input.lock) throw new CampaignsError('campaigns.tasks_invalid', 'A welcome reward is paid, never locked or a bonus');
  return {
    steps,
    claimWindowSeconds: input.claimWindowSeconds,
    holdSeconds: input.holdSeconds ?? null,
    lock: null,
    kycGate: input.kycGate,
    welcomeWindowSeconds: input.welcomeWindowSeconds ?? null,
  };
}

function parseTasks(type: CampaignType, input: CampaignTasks): CampaignTasks {
  if (type === 'welcome') return parseWelcome(input);
  if (type !== 'task') throw new CampaignsError('campaigns.tasks_invalid', 'Only a task campaign has steps');
  const counted = (s: CampaignTasks['steps'][number]) => s.event === 'trade.fill' || s.event === 'pay.deposit';
  if (input.steps.some((s) => !counted(s) || s.reward) || (input.welcomeWindowSeconds ?? null) !== null) {
    throw new CampaignsError(
      'campaigns.tasks_invalid',
      'A task campaign counts spot fills and venue deposits, with one reward for the campaign',
    );
  }
  if (input.steps.some((s) => s.event === 'pay.deposit' && (s.count !== 1 || s.market || s.side || s.streakDays))) {
    throw new CampaignsError('campaigns.tasks_invalid', 'A deposit step is one venue deposit, on no market or side, never a streak');
  }
  if (input.steps.some((s) => s.streakDays && s.count !== 1)) {
    throw new CampaignsError('campaigns.tasks_invalid', 'A streak step counts one event a day: its count is 1');
  }
  return {
    steps: input.steps.map((s) => ({
      title: s.title.trim(),
      event: s.event,
      market: s.market ?? null,
      side: s.side ?? null,
      count: s.count,
      streakDays: s.streakDays ?? null,
    })),
    claimWindowSeconds: input.claimWindowSeconds,
    holdSeconds: input.holdSeconds ?? null,
    lock: lockOf(input.lock ?? null),
    kycGate: input.kycGate,
  };
}

function parseParticipation(input: ParticipationRules): ParticipationRules {
  const unwired = input.exclusions.filter((e) => e === 'market_maker' || e === 'staff');
  if (unwired.length > 0) {
    throw new CampaignsError(
      'campaigns.eligibility_unwired',
      `Identity holds no ${unwired.join(' or ')} mark yet, so a campaign cannot exclude them`,
    );
  }
  const regions = [...new Set(input.restrictedRegions ?? [])].sort();
  return {
    exclusions: [...new Set(input.exclusions)].sort(),
    regionScope: input.regionScope,
    restrictedRegions: input.regionScope === 'listed' && regions.length > 0 ? regions : null,
    ...(input.rule ? { rule: input.rule } : {}),
  };
}

function sameDefinition(r: CampaignRow, d: Definition): boolean {
  const at = (x: Date | null) => (x ? x.getTime() : null);
  const amount = (x: string | null) => (x === null ? null : decimalOf(x));
  return (
    r.name === d.name &&
    r.type === d.type &&
    r.rules === d.rules &&
    at(r.starts_at) === at(d.startsAt) &&
    at(r.ends_at) === at(d.endsAt) &&
    JSON.stringify(r.weekdays) === JSON.stringify(d.weekdays) &&
    r.hours_from === d.hoursFrom &&
    r.hours_to === d.hoursTo &&
    canonical(r.participation) === canonical(d.participation) &&
    r.budget_asset === d.budgetAsset &&
    amount(r.budget_limit) === amount(d.budgetLimit) &&
    r.reward_asset === d.rewardAsset &&
    amount(r.reward_amount) === amount(d.rewardAmount) &&
    canonical(r.tasks) === canonical(d.tasks) &&
    canonical(r.earning) === canonical(d.earning) &&
    canonical(r.vouchers) === canonical(d.vouchers) &&
    canonical(r.limits) === canonical(d.limits) &&
    canonical(r.referral) === canonical(d.referral) &&
    canonical(r.competition) === canonical(d.competition) &&
    canonical(r.draw) === canonical(d.draw) &&
    canonical(r.distribution) === canonical(d.distribution) &&
    canonical(r.pool) === canonical(d.pool) &&
    canonical(r.trial_pass) === canonical(d.trialPass) &&
    r.time_zone_blank === d.timeZoneBlank
  );
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

const isUniqueViolation = (err: unknown) => (err as { code?: string } | null)?.code === '23505';

export interface CampaignServiceOptions {
  sql: Sql;
  timeZone: () => string | null;
  participants: ParticipantSource;
  ruleLimits?: () => RuleLimits;
  now?: () => Date;
}

export class CampaignService {
  private readonly sql: Sql;
  private readonly now: () => Date;
  private readonly timeZone: () => string | null;
  private readonly participants: ParticipantSource;
  private readonly ruleLimits: () => RuleLimits;

  constructor(options: CampaignServiceOptions) {
    this.sql = options.sql;
    this.ruleLimits = options.ruleLimits ?? (() => ({ depth: null, size: null }));
    this.participants = options.participants;
    this.now = options.now ?? (() => new Date());
    this.timeZone = options.timeZone;
  }

  async create(input: { definition: CampaignDefinitionInput; actor: string }): Promise<Campaign> {
    const d = parseDefinition(input.definition, this.timeZone());
    const id = `cmp_${randomUUID()}`;
    try {
      return await transaction(this.sql, async (tx) => {
        await this.checkCampaignRule(tx, d);
        const [row] = CampaignRow.array().parse(
          await tx`
          INSERT INTO campaigns.campaigns (id, name, type, rules, starts_at, ends_at, weekdays, hours_from, hours_to,
            participation, budget_asset, budget_limit, reward_asset, reward_amount, tasks, time_zone_blank, earning, vouchers, limits, referral, competition, draw, distribution, pool, trial_pass, created_by)
          VALUES (${id}, ${d.name}, ${d.type}, ${d.rules}, ${d.startsAt}, ${d.endsAt}, ${d.weekdays}, ${d.hoursFrom},
            ${d.hoursTo}, ${d.participation ? tx.json(d.participation) : null}, ${d.budgetAsset}, ${d.budgetLimit},
            ${d.rewardAsset}, ${d.rewardAmount}, ${d.tasks ? tx.json(d.tasks as postgres.JSONValue) : null}, ${d.timeZoneBlank}, ${tx.json(d.earning as postgres.JSONValue)},
            ${d.vouchers ? tx.json(d.vouchers) : null}, ${d.limits ? tx.json(d.limits as postgres.JSONValue) : null},
            ${d.referral ? tx.json(d.referral) : null}, ${d.competition ? tx.json(d.competition) : null},
            ${d.draw ? tx.json(d.draw) : null}, ${d.distribution ? tx.json(d.distribution) : null},
            ${d.pool ? tx.json(d.pool) : null}, ${d.trialPass ? tx.json(d.trialPass) : null}, ${input.actor})
          RETURNING *`,
        );
        await audit(tx, input.actor, 'campaign.create', id, { name: d.name, type: d.type });
        return toCampaign(row!, this.timeZone(), this.now());
      });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      const [same] = CampaignRow.array().parse(
        await this.sql`
        SELECT * FROM campaigns.campaign_rows WHERE lower(name) = lower(${d.name}) AND state <> 'archived'`,
      );
      if (same && same.created_by === input.actor && same.state === 'draft' && sameDefinition(same, d)) {
        return toCampaign(same, this.timeZone(), this.now());
      }
      throw new CampaignsError('campaign.name_taken', 'Another campaign already uses this name');
    }
  }

  async update(input: { id: string; revision: number; definition: CampaignDefinitionInput; actor: string }): Promise<Campaign> {
    const d = parseDefinition(input.definition, this.timeZone());
    try {
      return await transaction(this.sql, async (tx) => {
        const [row] = CampaignRow.array().parse(await tx`SELECT * FROM campaigns.campaigns WHERE id = ${input.id} FOR UPDATE`);
        if (!row) throw new CampaignsError('campaign.unknown', 'No such campaign');
        const state = effectiveState(row, this.now());
        if (REVISABLE.includes(state)) return await this.change(tx, row, d, input);
        if (row.revision !== input.revision) {
          throw new CampaignsError('campaign.revision_conflict', `The campaign is at revision ${row.revision}, not ${input.revision}`);
        }
        if (row.state !== 'draft') {
          throw new CampaignsError('campaign.not_draft', `A campaign that is ${state} is not edited`);
        }
        await this.checkCampaignRule(tx, d);
        const [out] = CampaignRow.array().parse(
          await tx`
          UPDATE campaigns.campaigns SET name = ${d.name}, type = ${d.type}, rules = ${d.rules}, starts_at = ${d.startsAt},
            ends_at = ${d.endsAt}, weekdays = ${d.weekdays}, hours_from = ${d.hoursFrom}, hours_to = ${d.hoursTo},
            participation = ${d.participation ? tx.json(d.participation) : null}, budget_asset = ${d.budgetAsset},
            budget_limit = ${d.budgetLimit}, reward_asset = ${d.rewardAsset}, reward_amount = ${d.rewardAmount},
            tasks = ${d.tasks ? tx.json(d.tasks as postgres.JSONValue) : null}, time_zone_blank = ${d.timeZoneBlank},
            earning = ${tx.json(d.earning as postgres.JSONValue)}, vouchers = ${d.vouchers ? tx.json(d.vouchers) : null},
            limits = ${d.limits ? tx.json(d.limits as postgres.JSONValue) : null},
            referral = ${d.referral ? tx.json(d.referral) : null},
            competition = ${d.competition ? tx.json(d.competition) : null},
            draw = ${d.draw ? tx.json(d.draw) : null},
            distribution = ${d.distribution ? tx.json(d.distribution) : null},
            pool = ${d.pool ? tx.json(d.pool) : null},
            trial_pass = ${d.trialPass ? tx.json(d.trialPass) : null},
            revision = revision + 1, updated_at = now()
          WHERE id = ${input.id}
          RETURNING *, (SELECT budget_drawn FROM campaigns.campaign_rows WHERE id = ${input.id}) AS budget_drawn`,
        );
        await audit(tx, input.actor, 'campaign.update', input.id, { name: d.name, type: d.type });
        return toCampaign(out!, this.timeZone(), this.now());
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new CampaignsError('campaign.name_taken', 'Another campaign already uses this name');
      throw err;
    }
  }

  private async change(
    tx: Queryable,
    row: CampaignRow,
    d: Definition,
    input: { id: string; revision: number; actor: string },
  ): Promise<Campaign> {
    const [open] = ChangeRow.array().parse(await tx`SELECT * FROM campaigns.campaign_changes WHERE campaign_id = ${row.id} FOR UPDATE`);
    const expected = open ? open.revision : row.revision;
    if (input.revision !== expected) {
      throw new CampaignsError('campaign.revision_conflict', `The campaign's latest revision is ${expected}, not ${input.revision}`);
    }
    if (d.type !== row.type) throw new CampaignsError('campaign.type_locked', 'A live campaign keeps its type');
    await this.checkCampaignRule(tx, d);
    await this.checkChange(tx, row, d);
    const definition = tx.json(inputOf(d) as postgres.JSONValue);
    const [out] = ChangeRow.array().parse(
      await tx`
      INSERT INTO campaigns.campaign_changes (campaign_id, revision, definition, state, created_by)
      VALUES (${row.id}, ${expected + 1}, ${definition}, 'draft', ${input.actor})
      ON CONFLICT (campaign_id) DO UPDATE SET revision = EXCLUDED.revision, definition = EXCLUDED.definition, state = 'draft',
        created_by = EXCLUDED.created_by, submitted_by = NULL, updated_at = now()
      RETURNING *`,
    );
    await audit(tx, input.actor, 'campaign.change', row.id, { revision: out!.revision, live: row.revision });
    const [read] = CampaignRow.array().parse(await tx`SELECT * FROM campaigns.campaign_rows WHERE id = ${row.id}`);
    return toCampaign(read!, this.timeZone(), this.now(), out!);
  }

  private async checkChange(tx: Queryable, row: CampaignRow, d: Definition): Promise<void> {
    const [drawn] = DrawnRow.array().parse(await tx`SELECT budget_drawn FROM campaigns.campaign_rows WHERE id = ${row.id}`);
    if (d.budgetLimit && parseAmount18(d.budgetLimit) < parseAmount18(drawn?.budget_drawn ?? '0')) {
      throw new CampaignsError('campaigns.budget_below_drawn', `Rewards already draw ${decimalOf(drawn!.budget_drawn)} of this budget`);
    }
    const [other] = IdRow.array().parse(
      await tx`
      SELECT id FROM campaigns.campaigns WHERE lower(name) = lower(${d.name}) AND state <> 'archived' AND id <> ${row.id}`,
    );
    if (other) throw new CampaignsError('campaign.name_taken', 'Another campaign already uses this name');
  }

  private async moveChange(tx: Queryable, row: CampaignRow, open: ChangeRow, action: CampaignAction, actor: string): Promise<Campaign> {
    const timeZone = this.timeZone();
    const now = this.now();
    const d = parseDefinition(open.definition, timeZone);
    const merged = rowWith(row, d);
    const read = async (change: ChangeRow | null) => {
      const [r] = CampaignRow.array().parse(await tx`SELECT * FROM campaigns.campaign_rows WHERE id = ${row.id}`);
      return toCampaign(r!, timeZone, now, change);
    };
    if (action === 'submit') {
      if (open.state === 'pending_approval') return read(open);
      refuseGate(gateOf(merged, timeZone));
      if (d.endsAt && d.endsAt <= now) throw new CampaignsError('campaign.invalid_transition', 'The campaign’s end time has passed');
      const [out] = ChangeRow.array().parse(
        await tx`
        UPDATE campaigns.campaign_changes SET state = 'pending_approval', submitted_by = ${actor}, updated_at = now()
        WHERE campaign_id = ${row.id} RETURNING *`,
      );
      await audit(tx, actor, 'campaign.change.submit', row.id, { revision: open.revision });
      return read(out!);
    }
    if (action !== 'approve') {
      throw new CampaignsError(
        'campaign.invalid_transition',
        `Revision ${open.revision} is a change waiting to go live: it cannot ${action}`,
      );
    }
    if (open.state !== 'pending_approval') {
      throw new CampaignsError('campaign.invalid_transition', `Revision ${open.revision} has not been sent for approval`);
    }
    if (actor === open.created_by || actor === open.submitted_by || actor === row.created_by) {
      throw new CampaignsError('campaigns.second_person_required', 'A second person approves; the one who wrote or asked for it cannot');
    }
    const state = effectiveState(row, now);
    if (!REVISABLE.includes(state)) {
      throw new CampaignsError('campaign.invalid_transition', `A campaign that is ${state} takes no change`);
    }
    refuseGate(gateOf(merged, timeZone));
    if (d.endsAt && d.endsAt <= now) throw new CampaignsError('campaign.invalid_transition', 'The campaign’s end time has passed');
    await this.checkChange(tx, row, d);
    await tx`
      UPDATE campaigns.campaigns SET name = ${d.name}, rules = ${d.rules}, starts_at = ${d.startsAt}, ends_at = ${d.endsAt},
        weekdays = ${d.weekdays}, hours_from = ${d.hoursFrom}, hours_to = ${d.hoursTo},
        participation = ${d.participation ? tx.json(d.participation) : null}, budget_asset = ${d.budgetAsset},
        budget_limit = ${d.budgetLimit}, reward_asset = ${d.rewardAsset}, reward_amount = ${d.rewardAmount},
        tasks = ${d.tasks ? tx.json(d.tasks as postgres.JSONValue) : null}, time_zone_blank = ${d.timeZoneBlank},
        earning = ${tx.json(d.earning as postgres.JSONValue)}, vouchers = ${d.vouchers ? tx.json(d.vouchers) : null},
            limits = ${d.limits ? tx.json(d.limits as postgres.JSONValue) : null},
            referral = ${d.referral ? tx.json(d.referral) : null},
            competition = ${d.competition ? tx.json(d.competition) : null},
            draw = ${d.draw ? tx.json(d.draw) : null},
            distribution = ${d.distribution ? tx.json(d.distribution) : null},
            pool = ${d.pool ? tx.json(d.pool) : null},
            trial_pass = ${d.trialPass ? tx.json(d.trialPass) : null},
        revision = ${open.revision}, submitted_by = ${open.submitted_by}, approved_by = ${actor},
        approved_revision = ${open.revision}, updated_at = now()
      WHERE id = ${row.id}`;
    await tx`
      INSERT INTO campaigns.campaign_revisions (campaign_id, revision, definition, submitted_by, approved_by)
      VALUES (${row.id}, ${open.revision}, ${tx.json(open.definition as postgres.JSONValue)}, ${open.submitted_by!}, ${actor})
      ON CONFLICT (campaign_id, revision) DO NOTHING`;
    await tx`DELETE FROM campaigns.campaign_changes WHERE campaign_id = ${row.id}`;
    await audit(tx, actor, 'campaign.change.approve', row.id, { revision: open.revision, replaced: row.revision });
    return read(null);
  }

  async validate(input: { id: string }): Promise<CampaignGate> {
    const [row] = CampaignRow.array().parse(await this.sql`SELECT * FROM campaigns.campaign_rows WHERE id = ${input.id}`);
    if (!row) throw new CampaignsError('campaign.unknown', 'No such campaign');
    const [open] = ChangeRow.array().parse(await this.sql`SELECT * FROM campaigns.campaign_changes WHERE campaign_id = ${input.id}`);
    const timeZone = this.timeZone();
    return { missing: gateOf(open ? rowWith(row, parseDefinition(open.definition, timeZone)) : row, timeZone) };
  }

  async transition(input: { id: string; action: CampaignAction; revision: number; actor: string }): Promise<Campaign> {
    const move = MOVES[input.action];
    return transaction(this.sql, async (tx) => {
      const [open] = ChangeRow.array().parse(await tx`SELECT * FROM campaigns.campaign_changes WHERE campaign_id = ${input.id} FOR UPDATE`);
      if (open && open.revision === input.revision) {
        const [live] = CampaignRow.array().parse(await tx`SELECT * FROM campaigns.campaigns WHERE id = ${input.id} FOR UPDATE`);
        return this.moveChange(tx, live!, open, input.action, input.actor);
      }
      const row = await this.lock(tx, input.id, input.revision);
      const now = this.now();
      const current = effectiveState(row, now);
      const timeZone = this.timeZone();
      const landed = input.action === 'activate' ? current === 'active' || current === 'scheduled' : current === move.to;
      if (landed && !move.from.includes(current)) {
        if (input.action === 'approve' && input.actor !== row.approved_by) {
          throw new CampaignsError('campaigns.second_person_required', 'This revision was approved by someone else');
        }
        return toCampaign(row, timeZone, now);
      }
      if (
        input.action === 'approve' &&
        row.approved_revision === row.revision &&
        row.approved_by === input.actor &&
        current !== 'pending_approval'
      ) {
        return toCampaign(row, timeZone, now, open ?? null);
      }
      if (input.action === 'archive' && (current === 'active' || current === 'scheduled' || current === 'paused')) {
        throw new CampaignsError('campaign.archive_active', 'An active, paused or scheduled campaign cannot be archived; end it first');
      }
      if (input.action === 'activate' && (current === 'draft' || current === 'pending_approval')) {
        refuseGate(gateOf(row, timeZone));
        throw new CampaignsError('campaigns.approval_required', 'A second person approves this revision before it goes live');
      }
      if (!move.from.includes(current)) {
        throw new CampaignsError('campaign.invalid_transition', `A campaign that is ${current} cannot ${input.action}`);
      }
      let to = move.to;
      const set: { submitted_by?: string; approved_by?: string; approved_revision?: number } = {};
      if (input.action === 'submit' || input.action === 'activate' || input.action === 'resume') {
        refuseGate(gateOf(row, timeZone));
        if (row.ends_at && row.ends_at <= now) {
          throw new CampaignsError('campaign.invalid_transition', 'The campaign’s end time has passed');
        }
      }
      if (input.action === 'submit') set.submitted_by = input.actor;
      if (input.action === 'approve') {
        if (row.submitted_by === input.actor || row.created_by === input.actor) {
          throw new CampaignsError(
            'campaigns.second_person_required',
            'A second person approves; the one who wrote or asked for it cannot',
          );
        }
        set.approved_by = input.actor;
        set.approved_revision = row.revision;
      }
      if (input.action === 'activate' && row.starts_at && row.starts_at > now) to = 'scheduled';
      const [out] = CampaignRow.array().parse(
        await tx`
        UPDATE campaigns.campaigns SET state = ${to},
          submitted_by = ${set.submitted_by ?? row.submitted_by},
          approved_by = ${set.approved_by ?? row.approved_by},
          approved_revision = ${set.approved_revision ?? row.approved_revision},
          updated_at = now()
        WHERE id = ${input.id}
        RETURNING *, (SELECT budget_drawn FROM campaigns.campaign_rows WHERE id = ${input.id}) AS budget_drawn`,
      );
      if (input.action === 'approve') {
        await tx`
          INSERT INTO campaigns.campaign_revisions (campaign_id, revision, definition, submitted_by, approved_by)
          VALUES (${row.id}, ${row.revision}, ${tx.json(inputOfRow(row) as postgres.JSONValue)}, ${row.submitted_by!},
            ${input.actor})
          ON CONFLICT (campaign_id, revision) DO NOTHING`;
      }
      await audit(tx, input.actor, `campaign.${input.action}`, input.id, { from: current, to, revision: row.revision });
      return toCampaign(out!, timeZone, now);
    });
  }

  testRule(input: { tree: RuleGroup; fixture: string }): RuleTestResult {
    return tryRule(input.tree, input.fixture, this.ruleLimits());
  }

  async saveRule(input: { name: string; tree: RuleGroup; actor: string }): Promise<RuleLibraryEntry> {
    checkRule(input.tree, this.ruleLimits());
    const name = input.name.trim();
    return transaction(this.sql, async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`campaigns:rule:${name.toLowerCase()}`}))`;
      const [latest] = RuleRow.array().parse(
        await tx`
        SELECT * FROM campaigns.rule_library WHERE lower(name) = lower(${name}) ORDER BY revision DESC LIMIT 1`,
      );
      if (latest && canonical(latest.tree) === canonical(input.tree)) return toRuleEntry(latest);
      const [made] = RuleRow.array().parse(
        await tx`
        INSERT INTO campaigns.rule_library (name, revision, tree, created_by)
        VALUES (${latest?.name ?? name}, ${(latest?.revision ?? 0) + 1}, ${tx.json(input.tree as postgres.JSONValue)}, ${input.actor})
        RETURNING *`,
      );
      await audit(tx, input.actor, 'campaign.rule.save', made!.name, { revision: made!.revision });
      return toRuleEntry(made!);
    });
  }

  async listRules(): Promise<RuleLibraryEntry[]> {
    const rows = RuleRow.array().parse(
      await this.sql`
      SELECT DISTINCT ON (lower(name)) * FROM campaigns.rule_library ORDER BY lower(name), revision DESC`,
    );
    return rows.map(toRuleEntry).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  private async checkCampaignRule(tx: Queryable, d: Definition): Promise<void> {
    const rule = d.participation?.rule;
    if (!rule) return;
    checkRule(rule.tree, this.ruleLimits());
    const [entry] = RuleRow.array().parse(
      await tx`
      SELECT * FROM campaigns.rule_library WHERE lower(name) = lower(${rule.name}) AND revision = ${rule.revision}`,
    );
    if (!entry || canonical(entry.tree) !== canonical(rule.tree)) {
      throw new CampaignsError(
        'campaigns.rule_unknown',
        `The rule library holds no revision ${rule.revision} of ${rule.name} with this tree`,
      );
    }
  }

  async issueVoucher(input: { campaignId: string; code: string; actor: string }): Promise<CampaignVoucher> {
    const code = input.code.trim().toUpperCase();
    const key = voucherKeyOf(input.campaignId, code);
    return transaction(this.sql, async (tx) => {
      const [had] = VoucherRow.array().parse(await tx`SELECT * FROM campaigns.vouchers WHERE issue_key = ${key}`);
      if (had) return toVoucher(had);
      const { row, face, kindColumns } = await this.voucherTerms(tx, input.campaignId);
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`voucher:code:${codeHashOf(code)}`}))`;
      const [elsewhere] = CodeHolderRow.array().parse(
        await tx`
        SELECT id, campaign_id FROM campaigns.vouchers WHERE code_hash = ${codeHashOf(code)} LIMIT 1`,
      );
      if (elsewhere && elsewhere.campaign_id !== row.id) {
        throw new CampaignsError('campaigns.voucher_code_taken', 'Another campaign already issued this code');
      }
      if (elsewhere) throw new CampaignsError('campaigns.voucher_code_taken', 'This campaign already holds this code in a batch');
      const [made] = VoucherRow.array().parse(
        await tx`
        INSERT INTO campaigns.vouchers (id, campaign_id, code, code_hash, code_last4, issue_key, revision, face_asset, face_amount,
          kind, fee_discount_bps, fee_rebate_bps, fee_rebate_delay_seconds, issued_by, claim_by, use_by)
        VALUES (${`vch_${randomUUID()}`}, ${row.id}, ${code}, ${codeHashOf(code)}, ${lastFourOf(code)}, ${key}, ${row.revision},
          ${face.asset}, ${face.amount}, ${kindColumns.kind}, ${kindColumns.fee_discount_bps}, ${kindColumns.fee_rebate_bps},
          ${kindColumns.fee_rebate_delay_seconds}, ${input.actor},
          ${row.vouchers?.claimBy ?? null}, ${row.vouchers?.useBy ?? null})
        ON CONFLICT DO NOTHING
        RETURNING *`,
      );
      if (!made) {
        const [raced] = VoucherRow.array().parse(await tx`SELECT * FROM campaigns.vouchers WHERE issue_key = ${key}`);
        if (raced) return toVoucher(raced);
        throw new CampaignsError('campaigns.voucher_code_taken', 'This campaign already holds this code in a batch');
      }
      await audit(tx, input.actor, 'campaign.voucher.issue', row.id, { voucher: made.id, code, revision: made.revision });
      return toVoucher(made);
    });
  }

  async voucherTerms(
    tx: Queryable,
    campaignId: string,
  ): Promise<{
    row: CampaignRow;
    face: { asset: string; amount: string };
    feeSaver: { discountBps: number; orders: number } | null;
    kindColumns: VoucherKindColumns;
  }> {
    const [row] = CampaignRow.array().parse(await tx`SELECT * FROM campaigns.campaigns WHERE id = ${campaignId} FOR SHARE`);
    if (!row) throw new CampaignsError('campaign.unknown', 'No such campaign');
    if (row.type !== 'voucher') throw new CampaignsError('campaigns.not_voucher', 'Only a voucher campaign issues vouchers');
    const now = this.now();
    const state = effectiveState(row, now);
    const ended = row.ends_at !== null && row.ends_at <= now;
    if (ended || !REVISABLE.includes(state)) {
      throw new CampaignsError(
        'campaign.invalid_transition',
        `A campaign that is ${ended ? 'ended' : state} issues no voucher: it must be approved and not ended`,
      );
    }
    const feeSaver = row.vouchers?.feeSaver ?? null;
    if (!feeSaver && (!row.reward_asset || row.reward_amount === null)) {
      throw new CampaignsError('campaigns.reward_unset', 'The live revision has no reward, so a voucher would have no face value');
    }
    const face = feeSaver ? { asset: 'ORDERS', amount: String(feeSaver.orders) } : { asset: row.reward_asset!, amount: row.reward_amount! };
    if (row.approved_by && row.submitted_by && row.approved_revision === row.revision) {
      await tx`
        INSERT INTO campaigns.campaign_revisions (campaign_id, revision, definition, submitted_by, approved_by)
        VALUES (${row.id}, ${row.revision}, ${tx.json(inputOfRow(row) as postgres.JSONValue)}, ${row.submitted_by},
          ${row.approved_by})
        ON CONFLICT (campaign_id, revision) DO NOTHING`;
    }
    const feeRebate = row.vouchers?.feeRebate ?? null;
    const kindColumns: VoucherKindColumns = {
      kind: feeSaver ? 'fee_saver' : feeRebate ? 'fee_rebate' : 'cash',
      fee_discount_bps: feeSaver?.discountBps ?? null,
      fee_rebate_bps: feeRebate?.rebateBps ?? null,
      fee_rebate_delay_seconds: feeRebate?.delaySeconds ?? null,
    };
    return { row, face, feeSaver, kindColumns };
  }

  async listVouchers(input: { campaignId: string }): Promise<CampaignVoucher[]> {
    const [row] = IdRow.array().parse(await this.sql`SELECT id FROM campaigns.campaigns WHERE id = ${input.campaignId}`);
    if (!row) throw new CampaignsError('campaign.unknown', 'No such campaign');
    const rows = VoucherRow.array().parse(
      await this.sql`
      SELECT * FROM campaigns.vouchers WHERE campaign_id = ${input.campaignId} ORDER BY created_at DESC, id DESC LIMIT ${VOUCHER_LIST_LIMIT}`,
    );
    return rows.map(toVoucher);
  }

  async evaluateEarning(input: EarningEvaluateInput): Promise<EarningEvaluation> {
    const campaign = await this.getForOps({ id: input.id });
    const rules = campaign.pendingChange ? parseEarning(campaign.pendingChange.definition.earning ?? []) : campaign.earning;
    const asset = campaign.pendingChange ? (campaign.pendingChange.definition.reward?.asset ?? null) : (campaign.reward?.asset ?? null);
    return {
      campaignId: campaign.id,
      trigger: input.trigger,
      results: evaluateEarning(rules, asset, input.trigger, input.values),
    };
  }

  async getForOps(input: { id: string }): Promise<Campaign> {
    const [row] = CampaignRow.array().parse(await this.sql`SELECT * FROM campaigns.campaign_rows WHERE id = ${input.id}`);
    if (!row) throw new CampaignsError('campaign.unknown', 'No such campaign');
    const [open] = ChangeRow.array().parse(await this.sql`SELECT * FROM campaigns.campaign_changes WHERE campaign_id = ${input.id}`);
    return toCampaign(row, this.timeZone(), this.now(), open ?? null);
  }

  async listForOps(): Promise<Campaign[]> {
    const rows = CampaignRow.array().parse(await this.sql`SELECT * FROM campaigns.campaign_rows ORDER BY created_at DESC LIMIT 200`);
    const ids = rows.map((r) => r.id);
    const changes = ids.length
      ? ChangeRow.array().parse(await this.sql`SELECT * FROM campaigns.campaign_changes WHERE campaign_id IN ${this.sql(ids)}`)
      : [];
    const byId = new Map(changes.map((c) => [c.campaign_id, c]));
    const now = this.now();
    return rows.map((r) => toCampaign(r, this.timeZone(), now, byId.get(r.id) ?? null));
  }

  async calendar(): Promise<CampaignCalendar> {
    const rows = CampaignRow.array().parse(
      await this.sql`
      SELECT * FROM campaigns.campaign_rows
      WHERE state <> 'archived' AND starts_at IS NOT NULL AND ends_at IS NOT NULL
      ORDER BY starts_at ASC, id ASC LIMIT 500`,
    );
    const now = this.now();
    return {
      timeZone: this.timeZone(),
      entries: rows.map((r) => ({
        id: r.id,
        name: r.name,
        type: r.type,
        state: effectiveState(r, now),
        startsAt: iso(r.starts_at!),
        endsAt: iso(r.ends_at!),
      })),
    };
  }

  private customerZone(): string {
    const timeZone = this.timeZone();
    if (!timeZone) throw new CampaignsError('campaigns.timezone_unset', 'The platform time zone is not set');
    return timeZone;
  }

  async catalogue(accountId: string): Promise<CampaignCatalogue> {
    const now = this.now();
    const timeZone = this.customerZone();
    const [rows, mine] = await Promise.all([
      this.sql`
        SELECT * FROM campaigns.campaign_rows
        WHERE state IN ('scheduled', 'active', 'paused') AND (ends_at IS NULL OR ends_at > ${now})
        ORDER BY starts_at ASC, id ASC LIMIT 200`.then((r) => CampaignRow.array().parse(r)),
      this.mine(accountId),
    ]);
    const joined = new Map(mine.map((p) => [p.campaignId, p]));
    return {
      types: CAMPAIGN_TYPES.map((type) => ({ type, blocker: isParked(type) ? ('owner.decision' as const) : null })),
      campaigns: rows.flatMap((r) => toView(r, timeZone, now, joined.get(r.id) ?? null) ?? []),
    };
  }

  async get(input: { id: string; accountId: string }): Promise<CampaignView> {
    const timeZone = this.customerZone();
    const [[row], [mine], [review]] = await Promise.all([
      this.sql`SELECT * FROM campaigns.campaign_rows WHERE id = ${input.id}`.then((r) => CampaignRow.array().parse(r)),
      this.sql`
        SELECT * FROM campaigns.participations WHERE participation_key = ${participationKeyOf(input.id, input.accountId)}`.then((r) =>
        ParticipationRow.array().parse(r),
      ),
      this.sql`
        SELECT * FROM campaigns.eligibility_reviews WHERE review_key = ${reviewKeyOf(input.id, input.accountId)}`.then((r) =>
        ReviewRow.array().parse(r),
      ),
    ]);
    const now = this.now();
    if (!row || !toView(row, timeZone, now, null)) throw new CampaignsError('campaign.unknown', 'No such campaign');
    const eligibility =
      mine || !isOpen(effectiveState(row, now))
        ? null
        : {
            state: await this.eligibility(row.participation!, input.accountId),
            review: review ? { requestedAt: iso(review.created_at) } : null,
          };
    return toView(row, timeZone, now, mine ? toParticipation(mine) : null, eligibility)!;
  }

  async requestReview(input: { campaignId: string; accountId: string }): Promise<CampaignReviewResult> {
    const key = reviewKeyOf(input.campaignId, input.accountId);
    const timeZone = this.customerZone();
    const [existing] = ReviewRow.array().parse(await this.sql`SELECT * FROM campaigns.eligibility_reviews WHERE review_key = ${key}`);
    if (existing) return { review: { campaignId: existing.campaign_id, requestedAt: iso(existing.created_at) }, created: false };
    const [row] = CampaignRow.array().parse(await this.sql`SELECT * FROM campaigns.campaign_rows WHERE id = ${input.campaignId}`);
    const now = this.now();
    if (!row || !toView(row, timeZone, now, null)) throw new CampaignsError('campaign.unknown', 'No such campaign');
    const current = effectiveState(row, now);
    if (!isOpen(current)) throw new CampaignsError('campaign.not_active', `This campaign is ${current}; there is nothing to review`);
    const state = await this.eligibility(row.participation!, input.accountId);
    if (state === 'eligible') throw new CampaignsError('campaigns.review_not_needed', 'Your account can already take part');
    if (state === 'unread') throw new CampaignsError(...ELIGIBILITY_REFUSAL.unread);
    return transaction(this.sql, async (tx) => {
      const [made] = ReviewRow.array().parse(
        await tx`
        INSERT INTO campaigns.eligibility_reviews (review_key, campaign_id, account_id, reason)
        VALUES (${key}, ${input.campaignId}, ${input.accountId}, ${state})
        -- No target: the key and (campaign, account) are both unique and name the same review. With only review_key as
        -- the arbiter, two requests at once could meet on the other index first and raise instead (#6337, #6398).
        ON CONFLICT DO NOTHING
        RETURNING *`,
      );
      if (!made) {
        const [first] = ReviewRow.array().parse(await tx`SELECT * FROM campaigns.eligibility_reviews WHERE review_key = ${key}`);
        return { review: { campaignId: first!.campaign_id, requestedAt: iso(first!.created_at) }, created: false };
      }
      await audit(tx, input.accountId, 'campaign.review_request', input.campaignId, { reviewKey: key, reason: state });
      return { review: { campaignId: made.campaign_id, requestedAt: iso(made.created_at) }, created: true };
    });
  }

  async eligibility(rules: ParticipationRules, accountId: string): Promise<CampaignEligibility['state']> {
    return eligibilityOf(rules, needsParticipant(rules) ? await this.participants.read(accountId) : null);
  }

  async join(input: { campaignId: string; accountId: string }): Promise<CampaignJoinResult> {
    const key = participationKeyOf(input.campaignId, input.accountId);
    const timeZone = this.customerZone();
    const [[ahead], [joined]] = await Promise.all([
      this.sql`
        SELECT participation, state, starts_at, ends_at FROM campaigns.campaigns WHERE id = ${input.campaignId}`.then((r) =>
        AheadRow.array().parse(r),
      ),
      this.sql`SELECT * FROM campaigns.participations WHERE participation_key = ${key}`.then((r) => ParticipationRow.array().parse(r)),
    ]);
    if (joined) return { participation: toParticipation(joined), created: false };
    const readRules = ahead?.participation ?? null;
    const answer = readRules && effectiveState(ahead!, this.now()) === 'active' ? await this.eligibility(readRules, input.accountId) : null;
    return transaction(this.sql, async (tx) => {
      const [row] = CampaignRow.array().parse(await tx`SELECT * FROM campaigns.campaigns WHERE id = ${input.campaignId} FOR SHARE`);
      const now = this.now();
      const [existing] = ParticipationRow.array().parse(await tx`SELECT * FROM campaigns.participations WHERE participation_key = ${key}`);
      if (existing) return { participation: toParticipation(existing), created: false };
      if (!row || !toView(row, timeZone, now, null)) throw new CampaignsError('campaign.unknown', 'No such campaign');
      if (row.type === 'welcome') {
        throw new CampaignsError('campaign.type_locked', 'A welcome campaign is not joined: it applies to accounts from their sign-up');
      }
      const state = effectiveState(row, now);
      if (state !== 'active') throw new CampaignsError('campaign.not_active', `This campaign is ${state}, not active`);
      if (JSON.stringify(row.participation) !== JSON.stringify(readRules) || answer === null) {
        throw new CampaignsError('campaign.revision_conflict', 'The campaign changed while it was read; try again');
      }
      if (answer !== 'eligible') {
        const [code, message] = ELIGIBILITY_REFUSAL[answer];
        throw new CampaignsError(code, message);
      }
      const outside = outsideWindow(row, now, timeZone);
      if (outside === 'day') throw new CampaignsError('campaign.outside_window', 'This campaign does not run today');
      if (outside === 'hour') throw new CampaignsError('campaign.outside_window', 'This campaign does not run at this hour');
      let seat: number | null = null;
      if (row.type === 'competition') {
        await tx`SELECT pg_advisory_xact_lock(hashtext(${`campaigns:competition-seats:${row.id}`}))`;
        const [mineNow] = ParticipationRow.array().parse(await tx`SELECT * FROM campaigns.participations WHERE participation_key = ${key}`);
        if (mineNow) return { participation: toParticipation(mineNow), created: false };
        const seats = row.competition?.seats ?? null;
        if (seats === null) throw new CampaignsError('campaigns.competition_unset', 'This competition has no seat count set');
        const [taken] = CountRow.array().parse(
          await tx`
          SELECT count(*)::int AS n FROM campaigns.competition_entries WHERE campaign_id = ${row.id}`,
        );
        if (taken!.n >= seats) throw new CampaignsError('campaigns.seats_full', 'Every seat in this competition is taken');
        seat = taken!.n + 1;
      }
      const [made] = ParticipationRow.array().parse(
        await tx`
        INSERT INTO campaigns.participations (participation_key, campaign_id, account_id, revision)
        VALUES (${key}, ${input.campaignId}, ${input.accountId}, ${row.revision})
        ON CONFLICT (participation_key) DO NOTHING
        RETURNING *`,
      );
      if (!made) {
        const [first] = ParticipationRow.array().parse(await tx`SELECT * FROM campaigns.participations WHERE participation_key = ${key}`);
        return { participation: toParticipation(first!), created: false };
      }
      if (seat !== null) {
        await tx`
          INSERT INTO campaigns.competition_entries (campaign_id, account_id, seat, joined_at)
          VALUES (${row.id}, ${input.accountId}, ${seat}, ${made.created_at})`;
      }
      await audit(tx, input.accountId, 'campaign.join', input.campaignId, { participationKey: key, revision: row.revision });
      return { participation: toParticipation(made), created: true };
    });
  }

  async myCampaigns(accountId: string): Promise<MyCampaigns> {
    const rows = JoinedCampaignRow.array().parse(
      await this.sql`
      SELECT c.*, p.participation_key AS p_key, p.revision AS p_revision, p.created_at AS p_created_at
      FROM campaigns.participations p JOIN campaigns.campaign_rows c ON c.id = p.campaign_id
      WHERE p.account_id = ${accountId}
      ORDER BY p.created_at DESC LIMIT 200`,
    );
    const now = this.now();
    const timeZone = this.customerZone();
    return {
      campaigns: rows.flatMap((r) => {
        const participation = toParticipation({
          participation_key: r.p_key,
          campaign_id: r.id,
          revision: r.p_revision,
          created_at: r.p_created_at,
        });
        const campaign = toView(r, timeZone, now, participation);
        return campaign ? [{ campaign, participation }] : [];
      }),
    };
  }

  private async mine(accountId: string): Promise<Participation[]> {
    const rows = ParticipationRow.array().parse(
      await this.sql`
      SELECT * FROM campaigns.participations WHERE account_id = ${accountId} ORDER BY created_at DESC LIMIT 500`,
    );
    return rows.map(toParticipation);
  }

  private async lock(tx: Queryable, id: string, revision: number): Promise<CampaignRow> {
    const [row] = CampaignRow.array().parse(await tx`SELECT * FROM campaigns.campaigns WHERE id = ${id} FOR UPDATE`);
    if (!row) throw new CampaignsError('campaign.unknown', 'No such campaign');
    if (row.revision !== revision) {
      throw new CampaignsError('campaign.revision_conflict', `The campaign is at revision ${row.revision}, not ${revision}`);
    }
    return row;
  }
}

async function audit(tx: Queryable, actor: string, action: string, target: string, detail: Record<string, unknown>): Promise<void> {
  await tx`INSERT INTO campaigns.audit_log (actor, action, target, detail) VALUES (${actor}, ${action}, ${target}, ${tx.json(detail as postgres.JSONValue)})`;
}
