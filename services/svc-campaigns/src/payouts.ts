import { createHash } from 'node:crypto';
import type postgres from 'postgres';
import { transaction } from '@intafaced/db';
import { POST_DEADLINE_SECONDS } from './ledger-client.js';
import {
  LedgerError,
  REWARD_ASSET,
  REWARD_CEILING_UNSET,
  classifyPostOutcome,
  formatAmount,
  parseAmount,
  provesPostNotCommitted,
  refusedWith,
  type Amount,
  type RewardCeiling,
} from '@intafaced/ledger-client';
import { POST_RECIPE_INPUT_INVALID, postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import type { CampaignsLedger } from './ledger-client.js';

type Sql = postgres.Sql;

export const REWARD_REASON = 'campaigns.task.reward';
const RETRYABLE = ['qualified', 'pending_funding', 'pending_retry', 'unknown'] as const;
const OPEN = [...RETRYABLE, 'posting'] as const;

export const PAYOUT_UNAVAILABLE = 'campaigns.reward_payout_unavailable';

export const owesReward = (row: { form: string; asset: string }) => row.form === 'paid' && row.asset === REWARD_ASSET;

const referenceOf = (rewardKey: string) => rewardKey.replace(/[^A-Za-z0-9_:-]/g, '_').replaceAll(':', '-');

export const ledgerRewardId = (campaignId: string, rewardKey: string) => {
  const head = `campaign:${campaignId}:`;
  return `${head}${boundedReference(rewardKey, OWE_KEY_MAX - OWE_KEY_PREFIX.length - head.length)}`;
};

export const fundingDecisionOf = (rewardKey: string) => `claim-${boundedReference(rewardKey, DECISION_MAX - 'claim-'.length)}`;

const DECISION_MAX = 128;
const OWE_KEY_MAX = 200;
const OWE_KEY_PREFIX = 'campaigns:owe:';

function boundedReference(rewardKey: string, room: number): string {
  const whole = referenceOf(rewardKey);
  return whole.length <= room ? whole : `h-${createHash('sha256').update(rewardKey).digest('hex')}`;
}

const inFlightAfter = (reconcileAfterSeconds: number | null) => Math.max(reconcileAfterSeconds ?? 0, POST_DEADLINE_SECONDS);

export type PostAnswer =
  { state: 'posted'; txId: string } | { state: 'pending_funding' | 'pending_retry' | 'unknown' | 'failed'; reason: string };

type IntentRow = {
  reward_key: string;
  campaign_id: string;
  account_id: string;
  asset: string;
  amount: string;
  attempts: number;
  form: 'paid' | 'locked' | 'bonus';
  reason: string | null;
};

type SettleRow = { reward_key: string; account_id: string; asset: string; amount: string; settle: 'unlock' | 'forfeit'; form: string };

type FundingRow = { reference: string; source_module: string; asset: string; amount: string; attempts: number };

function codeOf(err: unknown): string {
  return err instanceof LedgerError ? err.code : 'ledger.answer_lost';
}

export function answerOf(err: unknown, firstAttempt: boolean): PostAnswer {
  const code = codeOf(err);
  if (refusedWith(err, ['ledger.insufficient_funds'])) return { state: 'pending_funding', reason: code };
  if (refusedWith(err, ['ledger.frozen'])) return { state: 'pending_retry', reason: code };
  if (firstAttempt && classifyPostOutcome(err) === 'refused' && provesPostNotCommitted(err)) return { state: 'failed', reason: code };
  return { state: 'unknown', reason: code };
}

export interface PayoutSagaOptions {
  sql: Sql;
  ledger: CampaignsLedger;
  reconcileAfterSeconds: number | null;
  rewardCeiling?: RewardCeiling;
  gate?: RewardGate;
}

export type GateVerdict =
  { kind: 'pass' } | { kind: 'hold'; reason: string } | { kind: 'withhold'; reason: string } | { kind: 'wait'; reason: string };

export interface RewardGate {
  judge(accountId: string): Promise<GateVerdict>;
}

const STOPPED: Record<Exclude<GateVerdict['kind'], 'pass'>, { state: string; outcome: string }> = {
  hold: { state: 'review', outcome: 'held' },
  withhold: { state: 'withheld', outcome: 'withheld' },
  wait: { state: 'pending_retry', outcome: 'refused' },
};

export class PayoutSaga {
  readonly reconcileAfterSeconds: number | null;
  private readonly sql: Sql;
  private readonly ledger: CampaignsLedger;
  private readonly rewardCeiling: RewardCeiling;
  private readonly gate: RewardGate | null;

  constructor(options: PayoutSagaOptions) {
    this.sql = options.sql;
    this.ledger = options.ledger;
    this.reconcileAfterSeconds = options.reconcileAfterSeconds;
    this.rewardCeiling = options.rewardCeiling ?? REWARD_CEILING_UNSET;
    this.gate = options.gate ?? null;
  }

  async attempt(rewardKey: string, { retry = false }: { retry?: boolean } = {}): Promise<boolean> {
    const stale = inFlightAfter(this.reconcileAfterSeconds);
    const [row] = await this.sql<IntentRow[]>`
      UPDATE campaigns.reward_intents
      SET state = 'posting', attempts = attempts + 1, last_attempt_at = now(), updated_at = now()
      WHERE reward_key = ${rewardKey} AND (
        state = 'qualified'
        OR (${retry} AND state IN ${this.sql(RETRYABLE)})
        OR (${retry} AND state = 'posting' AND last_attempt_at < now() - make_interval(secs => ${stale}))
      )
      RETURNING reward_key, campaign_id, account_id, asset, amount::text AS amount, attempts, form, reason`;
    if (!row) return false;
    if (this.gate) {
      const verdict: GateVerdict = await this.gate
        .judge(row.account_id)
        .catch(() => ({ kind: 'wait' as const, reason: 'campaigns.risk_unread' }));
      if (verdict.kind !== 'pass') {
        await this.stop(row, verdict);
        return true;
      }
    }
    if (owesReward(row)) {
      await this.recordOwe(row.reward_key, await this.owe(row));
      return true;
    }
    let answer: PostAnswer;
    try {
      const terms = { userId: row.account_id, assetId: row.asset, amount: row.amount };
      const tx =
        row.form === 'paid'
          ? await this.ledger.postRecipe({ recipe: 'rewardPay', input: { ...terms, rewardId: row.reward_key, reason: REWARD_REASON } })
          : await this.ledger.postRecipe({ recipe: 'campaignRewardLock', input: { ...terms, rewardKey: row.reward_key } });
      answer = { state: 'posted', txId: tx.id };
    } catch (err) {
      answer = answerOf(err, row.attempts === 1);
    }
    await this.recordIntent(row.reward_key, answer);
    return true;
  }

  private async stop(row: IntentRow, verdict: Exclude<GateVerdict, { kind: 'pass' }>): Promise<void> {
    const to = STOPPED[verdict.kind];
    await transaction(this.sql, async (tx) => {
      const moved = await tx`
        UPDATE campaigns.reward_intents SET state = ${to.state}, reason = ${verdict.reason}, updated_at = now()
        WHERE reward_key = ${row.reward_key} AND state = 'posting'`;
      if (moved.count === 0 || (verdict.kind === 'wait' && row.reason === verdict.reason)) return;
      await tx`
        INSERT INTO campaigns.redemption_attempts (reward_key, outcome, reason)
        VALUES (${row.reward_key}, ${to.outcome}, ${verdict.reason})`;
    });
  }

  private async owe(row: IntentRow): Promise<PostAnswer> {
    const rewardId = ledgerRewardId(row.campaign_id, row.reward_key);
    const ceilingOf = (value: Amount | null | undefined) => (value === null || value === undefined ? null : formatAmount(value));
    let owe: PostRecipeCall;
    let amount: string;
    try {
      const [sums] = await this.sql<{ campaign: string; total: string }[]>`
        SELECT coalesce(sum(amount) FILTER (WHERE campaign_id = ${row.campaign_id}), 0)::text AS campaign,
               coalesce(sum(amount), 0)::text AS total
        FROM campaigns.reward_intents
        WHERE form = 'paid' AND asset = ${REWARD_ASSET} AND reward_key <> ${row.reward_key}
          AND (state = 'owed' OR (state IN ('posting', 'unknown') AND owe_tx_id IS NULL))`;
      amount = formatAmount(parseAmount(row.amount));
      owe = {
        recipe: 'rewardOwe',
        input: {
          campaignId: row.campaign_id,
          rewardId,
          userId: row.account_id,
          kind: 'reward',
          assetId: REWARD_ASSET,
          amount,
          ceiling: { perCampaign: ceilingOf(this.rewardCeiling.perCampaign), total: ceilingOf(this.rewardCeiling.total) },
          owedSoFar: { campaign: formatAmount(parseAmount(sums!.campaign)), total: formatAmount(parseAmount(sums!.total)) },
        },
      };
      postRecipeRequest(owe);
    } catch (err) {
      const code = codeOf(err);
      if (code === 'ledger.reward_ceiling_unset' || code === 'ledger.reward_ceiling_exceeded') {
        return { state: 'pending_retry', reason: code };
      }
      if (code === POST_RECIPE_INPUT_INVALID) return { state: 'failed', reason: 'campaigns.reward_unowable' };
      return answerOf(err, false);
    }
    try {
      await this.ledger.postRecipe({
        recipe: 'campaignBudgetFund',
        input: { campaignId: row.campaign_id, decisionId: fundingDecisionOf(row.reward_key), assetId: REWARD_ASSET, amount },
      });
      const tx = await this.ledger.postRecipe(owe);
      return { state: 'posted', txId: tx.id };
    } catch (err) {
      const code = codeOf(err);
      if (code === 'ledger.reward_ceiling_unset' || code === 'ledger.reward_ceiling_exceeded') {
        return { state: 'pending_retry', reason: code };
      }
      return answerOf(err, false);
    }
  }

  private async recordOwe(rewardKey: string, answer: PostAnswer): Promise<void> {
    await transaction(this.sql, async (tx) => {
      if (answer.state === 'posted') {
        const owed = await tx`
          UPDATE campaigns.reward_intents SET state = 'owed', owe_tx_id = ${answer.txId}, owed_at = now(),
            reason = ${PAYOUT_UNAVAILABLE}, updated_at = now()
          WHERE reward_key = ${rewardKey} AND state IN ${tx(OPEN)}`;
        if (owed.count > 0) {
          await tx`INSERT INTO campaigns.redemption_attempts (reward_key, outcome) VALUES (${rewardKey}, 'owed')`;
        }
        return;
      }
      const moved = await tx`
        UPDATE campaigns.reward_intents SET state = ${answer.state}, reason = ${answer.reason}, updated_at = now()
        WHERE reward_key = ${rewardKey} AND state = 'posting'`;
      if (moved.count === 0) return;
      const outcome = answer.state === 'unknown' ? 'unknown' : 'refused';
      await tx`
        INSERT INTO campaigns.redemption_attempts (reward_key, outcome, reason) VALUES (${rewardKey}, ${outcome}, ${answer.reason})`;
    });
  }

  private async recordIntent(rewardKey: string, answer: PostAnswer): Promise<void> {
    await transaction(this.sql, async (tx) => {
      if (answer.state === 'posted') {
        const booked = await tx<{ form: string }[]>`
          UPDATE campaigns.reward_intents SET
            state = CASE WHEN form = 'paid' THEN 'posted' ELSE 'locked' END,
            ledger_tx_id = CASE WHEN form = 'paid' THEN ${answer.txId} ELSE NULL END,
            posted_at = CASE WHEN form = 'paid' THEN now() ELSE NULL END,
            lock_tx_id = CASE WHEN form = 'paid' THEN NULL ELSE ${answer.txId} END,
            locked_at = CASE WHEN form = 'paid' THEN NULL ELSE now() END,
            lock_until = CASE WHEN form = 'paid' THEN NULL ELSE now() + make_interval(secs => lock_seconds) END,
            reason = NULL, updated_at = now()
          WHERE reward_key = ${rewardKey} AND state IN ${tx(OPEN)}
          RETURNING form`;
        if (booked[0]) {
          const outcome = booked[0].form === 'paid' ? 'posted' : 'locked';
          await tx`INSERT INTO campaigns.redemption_attempts (reward_key, outcome) VALUES (${rewardKey}, ${outcome})`;
        }
        return;
      }
      const moved = await tx`
        UPDATE campaigns.reward_intents SET state = ${answer.state}, reason = ${answer.reason}, updated_at = now()
        WHERE reward_key = ${rewardKey} AND state = 'posting'`;
      if (moved.count === 0) return;
      const outcome = answer.state === 'unknown' ? 'unknown' : 'refused';
      await tx`
        INSERT INTO campaigns.redemption_attempts (reward_key, outcome, reason) VALUES (${rewardKey}, ${outcome}, ${answer.reason})`;
    });
  }

  async settle(rewardKey: string, { retry = false }: { retry?: boolean } = {}): Promise<boolean> {
    const stale = inFlightAfter(this.reconcileAfterSeconds);
    const [row] = await this.sql<SettleRow[]>`
      UPDATE campaigns.reward_intents SET last_attempt_at = now(), updated_at = now()
      WHERE reward_key = ${rewardKey} AND state = 'settling' AND (
        last_attempt_at IS NULL OR last_attempt_at < locked_at
        OR (${retry} AND last_attempt_at < now() - make_interval(secs => ${stale}))
      )
      RETURNING reward_key, account_id, asset, amount::text AS amount, settle, form`;
    if (!row) return false;
    const terms = { rewardKey: row.reward_key, userId: row.account_id, assetId: row.asset, amount: row.amount };
    let txId: string | null = null;
    let reason: string;
    let refused = false;
    try {
      const tx =
        row.settle === 'unlock'
          ? await this.ledger.postRecipe({ recipe: 'campaignRewardUnlock', input: terms })
          : await this.ledger.postRecipe({ recipe: 'campaignRewardForfeit', input: terms });
      txId = tx.id;
      reason = row.settle === 'unlock' ? '' : row.form === 'bonus' ? 'campaigns.bonus_expired' : 'campaigns.lock_condition_failed';
    } catch (err) {
      reason = codeOf(err);
      refused = classifyPostOutcome(err) === 'refused';
    }
    await transaction(this.sql, async (tx) => {
      if (txId === null) {
        const kept = await tx`
          UPDATE campaigns.reward_intents SET reason = ${reason}, updated_at = now()
          WHERE reward_key = ${rewardKey} AND state = 'settling' AND reason IS DISTINCT FROM ${reason}`;
        if (kept.count > 0) {
          await tx`
            INSERT INTO campaigns.redemption_attempts (reward_key, outcome, reason)
            VALUES (${rewardKey}, ${refused ? 'refused' : 'unknown'}, ${reason})`;
        }
        return;
      }
      const unlock = row.settle === 'unlock';
      const booked = await tx`
        UPDATE campaigns.reward_intents SET state = ${unlock ? 'posted' : 'forfeited'}, reason = ${unlock ? null : reason},
          ledger_tx_id = ${txId}, posted_at = ${unlock ? new Date() : null}, updated_at = now()
        WHERE reward_key = ${rewardKey} AND state = 'settling'`;
      if (booked.count > 0) {
        await tx`
          INSERT INTO campaigns.redemption_attempts (reward_key, outcome, reason)
          VALUES (${rewardKey}, ${unlock ? 'unlocked' : 'forfeited'}, ${unlock ? null : reason})`;
      }
    });
    return true;
  }

  async fund(reference: string, { retry = false }: { retry?: boolean } = {}): Promise<boolean> {
    const stale = inFlightAfter(this.reconcileAfterSeconds);
    const [row] = await this.sql<FundingRow[]>`
      UPDATE campaigns.pot_fundings SET attempts = attempts + 1, last_attempt_at = now(), updated_at = now(), state = 'posting'
      WHERE reference = ${reference} AND approved_by IS NOT NULL AND (
        (state = 'posting' AND attempts = 0)
        OR (${retry} AND state = 'unknown')
        OR (${retry} AND state = 'posting' AND last_attempt_at < now() - make_interval(secs => ${stale}))
      )
      RETURNING reference, source_module, asset, amount::text AS amount, attempts`;
    if (!row) return false;
    let answer: PostAnswer;
    try {
      const tx = await this.ledger.postRecipe({
        recipe: 'sweepFeesToRewards',
        input: { windowId: `campaigns:${row.reference}`, sourceModule: row.source_module, assetId: row.asset, amount: row.amount },
      });
      answer = { state: 'posted', txId: tx.id };
    } catch (err) {
      answer = answerOf(err, row.attempts === 1);
    }
    if (answer.state === 'posted') {
      await this.sql`
        UPDATE campaigns.pot_fundings SET state = 'posted', reason = NULL, ledger_tx_id = ${answer.txId}, updated_at = now()
        WHERE reference = ${reference} AND state IN ('posting', 'unknown')`;
    } else {
      const final = answer.state === 'failed' || (answer.state === 'pending_funding' && row.attempts === 1);
      await this.sql`
        UPDATE campaigns.pot_fundings SET state = ${final ? 'refused' : 'unknown'}, reason = ${answer.reason}, updated_at = now()
        WHERE reference = ${reference} AND state = 'posting'`;
    }
    return true;
  }

  async reconcile(limit = 100): Promise<{ intents: number; fundings: number }> {
    if (this.reconcileAfterSeconds === null) return { intents: 0, fundings: 0 };
    const after = this.reconcileAfterSeconds;
    const intents = await this.sql<{ reward_key: string }[]>`
      SELECT reward_key FROM campaigns.reward_intents
      WHERE state IN ${this.sql(OPEN)}
        AND (last_attempt_at IS NULL OR last_attempt_at < now() - make_interval(secs => ${after}))
      ORDER BY created_at LIMIT ${limit}`;
    let posted = 0;
    for (const { reward_key } of intents) if (await this.attempt(reward_key, { retry: true })) posted += 1;
    const settling = await this.sql<{ reward_key: string }[]>`
      SELECT reward_key FROM campaigns.reward_intents
      WHERE state = 'settling' AND last_attempt_at < now() - make_interval(secs => ${after})
      ORDER BY updated_at LIMIT ${limit}`;
    for (const { reward_key } of settling) if (await this.settle(reward_key, { retry: true })) posted += 1;
    const fundings = await this.sql<{ reference: string }[]>`
      SELECT reference FROM campaigns.pot_fundings
      WHERE state IN ('posting', 'unknown')
        AND (last_attempt_at IS NULL OR last_attempt_at < now() - make_interval(secs => ${after}))
      ORDER BY created_at LIMIT ${limit}`;
    let funded = 0;
    for (const { reference } of fundings) if (await this.fund(reference, { retry: true })) funded += 1;
    return { intents: posted, fundings: funded };
  }
}
