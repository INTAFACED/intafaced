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

/**
 * The reward saga (CM-payouts-ledger-02, ENGINE RW-1 to RW-8): the only place svc-campaigns moves value, and only
 * by naming a ledger-client recipe and its inputs on svc-ledger's `postRecipe` door: the ledger builds each post.
 *
 * - `rewardPay` pays a claimed reward from the one reward pot to the customer's available balance, under the ledger key
 *   `reward:<reward_key>` (`reward_key` is `task:<campaign>:<account>:<period>`, a business key, never a clock or a
 *   random id).
 * - A reward the campaign gives locked or as a bonus goes into its own campaigns pot with `campaignRewardLock`, under
 *   `campaigns:lock:<reward_key>`, never to the customer's balance; its outcome is `campaignRewardUnlock` (to the
 *   customer) or `campaignRewardForfeit` (back to the reward pot), each under its own key (`settle`).
 * - `sweepFeesToRewards` funds that pot from fee revenue the platform earned, once two operators agree, under
 *   `token.fee.sweep:campaigns:<reference>:<module>:<asset>`.
 *
 * - A USDC reward paid in full is the launch path (docs/adr/2026-11-10-launch-money-model.md, OWNER 288): it is never
 *   credited to a customer balance. Our money is set aside for it from the rewards engine into its campaign's budget
 *   (`campaignBudgetFund`, keyed by this reward's claim, our decision), and then it is owed from that budget
 *   (`rewardOwe`, `campaigns:owe:<reward id>`), and the intent is `owed`. Owe is refused while the owner's reward ceiling
 *   is unset (`ledger.reward_ceiling_unset`) or would be passed (`ledger.reward_ceiling_exceeded`): both leave it
 *   `pending_retry` and nothing booked. Paying an owed reward to the customer's own wallet is the payer's
 *   (`reward-payer.ts`): until it pays, an owed reward stays owed (`campaigns.reward_payout_unavailable`).
 *
 * Order, every time: the intent row (and its terms) is written and committed first; then the row is moved to `posting`
 * by one conditional UPDATE, so of two attempts at once only one posts; then the post, with no transaction open; then the
 * answer is written. A retry always posts the SAME key with the SAME stored terms, so the ledger answers a post that had
 * landed with its original transaction and books nothing twice.
 *
 * Answers: booked is `posted`. The pot not covering it (`ledger.insufficient_funds`) is `pending_funding`; the platform
 * posting freeze (`ledger.frozen`) is `pending_retry`; both post again later under the same key, and both are read only
 * from a call that made one attempt (`refusedWith`): after the client retried, either is `unknown`. Another definite
 * refusal of a first single attempt proves nothing was booked and is `failed` (the budget it held is released). Anything
 * else is `unknown`: the intent and its budget stay, and only the reconciler posts the same key again. Nothing marks an
 * intent posted except the ledger's own answer, and no person can.
 */

type Sql = postgres.Sql;

export const REWARD_REASON = 'campaigns.task.reward';
/** States the reconciler may post again. `posting` only once its last attempt is older than the interval (a crash). */
const RETRYABLE = ['qualified', 'pending_funding', 'pending_retry', 'unknown'] as const;
const OPEN = [...RETRYABLE, 'posting'] as const;

/** Why an owed reward is not in the customer's wallet yet: it has not been paid to their own wallet (`reward-payer.ts`). */
export const PAYOUT_UNAVAILABLE = 'campaigns.reward_payout_unavailable';

/** True for a reward on the launch path: paid in full, in USDC. Every other reward keeps the custodial recipes. */
export const owesReward = (row: { form: string; asset: string }) => row.form === 'paid' && row.asset === REWARD_ASSET;

/** The reward key as one reference: its segments joined by `-`, any character the ledger refuses in one written `_`. */
const referenceOf = (rewardKey: string) => rewardKey.replace(/[^A-Za-z0-9_:-]/g, '_').replaceAll(':', '-');

/**
 * The reward's id as the ledger's decision record: `campaign:<campaign id>:<the whole reward key>`, so it names its own
 * campaign as `rewardOwe` requires (a voucher's key names the voucher, not the campaign) and keeps every segment of the
 * reward key, so two rewards never share one.
 */
export const ledgerRewardId = (campaignId: string, rewardKey: string) => {
  const head = `campaign:${campaignId}:`;
  return `${head}${boundedReference(rewardKey, OWE_KEY_MAX - OWE_KEY_PREFIX.length - head.length)}`;
};

/** The claim decision a budget funding is keyed by: the whole reward key, as one reference. */
export const fundingDecisionOf = (rewardKey: string) => `claim-${boundedReference(rewardKey, DECISION_MAX - 'claim-'.length)}`;

/** The ledger's limits: a decision reference is at most 128 characters, a post key at most 200 (`reward-owed.ts`). */
const DECISION_MAX = 128;
const OWE_KEY_MAX = 200;
const OWE_KEY_PREFIX = 'campaigns:owe:';

/**
 * The reward key as one reference that fits `room` characters. A key that fits is written whole, as before, so every
 * reward already owed keeps its keys. A longer one (an earning rule's long name, a UUID event id such as a card
 * authorisation's) is written as `h-` and the SHA-256 of the whole key: still one per reward, and the same on every retry.
 */
function boundedReference(rewardKey: string, room: number): string {
  const whole = referenceOf(rewardKey);
  return whole.length <= room ? whole : `h-${createHash('sha256').update(rewardKey).digest('hex')}`;
}

/** A `posting` row is taken again only once its attempt can no longer be waiting on the ledger. */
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

/** The ledger's code for a refusal, or a plain name for a lost answer. */
function codeOf(err: unknown): string {
  return err instanceof LedgerError ? err.code : 'ledger.answer_lost';
}

/** How one failed post is recorded. `firstAttempt`: this is the first post ever made under the key. */
export function answerOf(err: unknown, firstAttempt: boolean): PostAnswer {
  const code = codeOf(err);
  // A refusal after the client retried proves nothing (an earlier attempt may still book): it is `unknown`.
  if (refusedWith(err, ['ledger.insufficient_funds'])) return { state: 'pending_funding', reason: code };
  if (refusedWith(err, ['ledger.frozen'])) return { state: 'pending_retry', reason: code };
  if (firstAttempt && classifyPostOutcome(err) === 'refused' && provesPostNotCommitted(err)) return { state: 'failed', reason: code };
  return { state: 'unknown', reason: code };
}

export interface PayoutSagaOptions {
  sql: Sql;
  ledger: CampaignsLedger;
  /** Owner value: seconds after an attempt before the reconciler posts the same key again. Null: no reconciler. */
  reconcileAfterSeconds: number | null;
  /** Owner value: the most INTAFACED may owe in rewards, per campaign and in total. Unset refuses every Owe. */
  rewardCeiling?: RewardCeiling;
  /**
   * The account checks every reward passes before anything is owed or posted (J-campaigns-18, `risk.ts`): a frozen account's
   * reward is withheld, one whose own risk signals reached the owner's threshold is held for review, and one with signals
   * while the threshold is blank waits. Absent: no check (unit tests of the saga alone).
   */
  gate?: RewardGate;
}

/** What the account check says of one reward before it is owed or posted. */
export type GateVerdict =
  { kind: 'pass' } | { kind: 'hold'; reason: string } | { kind: 'withhold'; reason: string } | { kind: 'wait'; reason: string };

export interface RewardGate {
  judge(accountId: string): Promise<GateVerdict>;
}

/** Where each verdict leaves the reward, and its redemption log line. */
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

  /**
   * One attempt at one intent. `retry` lets the reconciler take a retryable intent (and a `posting` one whose attempt
   * is older than the interval); a claim takes only a fresh `qualified` one. Returns false when another attempt holds it.
   */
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
      // Judged before anything is owed or posted; a check that could not be made waits, and the reconciler tries again.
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
      // A locked reward or a bonus goes into its own campaigns pot, never to the customer's balance.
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

  /** Leaves a reward the account check stopped where its verdict says, with no ledger call; one log line per new reason. */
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

  /**
   * The launch path's one attempt: set our money aside for this reward, then owe it. The ceiling is checked against
   * what is owed so far: every reward owed and not yet paid, and every other one being posted now (counted as if it
   * booked, so two at once can never both fit the last room; one waits for the next pass instead).
   */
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
      // Built with the door's own builder before anything posts, so a refused Owe books no budget either.
      postRecipeRequest(owe);
    } catch (err) {
      // Refused before any post: nothing was booked. The ceiling may be set or have room later; a malformed reward never.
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
      // The budget funding may have booked before Owe was refused: it stays set aside under its own key, and the next
      // attempt's funding returns that same transaction, so nothing is set aside twice.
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
        // The ledger booked it: that answer stands over any open state an overlapping attempt wrote first. A lock's
        // booking makes the reward `locked` until its condition ends, counted from now.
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

  /**
   * One attempt at the decided outcome of a locked reward or bonus (`settling`, with `settle` written first): an unlock
   * pays its pot to the customer and the reward is `posted`; a forfeit returns its pot to the reward pot and the reward
   * is `forfeited`, never given again. Each outcome has its own key, so a retry books nothing twice. Any refusal or a
   * lost answer leaves it `settling` with the reason (logged as `refused` or `unknown`, once per new answer), and the
   * reconciler posts the same outcome again: the value never leaves the reward's pot until an outcome books.
   */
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
        // The value stays in the reward's own pot either way, so the same outcome is posted again; the log gets a line
        // when the answer changes, not on every pass, and a refusal reads as one so an operator can see it.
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

  /** One approved pot funding. Only `posting` rows post; a refusal is final for that reference. */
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
      // A proven refusal ends this funding, the fee account not covering it too, but only on the first post under the
      // reference: a later one's refusal says nothing of an earlier post still in flight. Anything else stays open.
      const final = answer.state === 'failed' || (answer.state === 'pending_funding' && row.attempts === 1);
      await this.sql`
        UPDATE campaigns.pot_fundings SET state = ${final ? 'refused' : 'unknown'}, reason = ${answer.reason}, updated_at = now()
        WHERE reference = ${reference} AND state = 'posting'`;
    }
    return true;
  }

  /**
   * The reconciler (ENGINE RW-6, RW-7): every open intent and funding whose last attempt is older than the interval is
   * posted again under its own key. Two reconcilers at once take each row once (the conditional UPDATE above).
   */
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
    // A decided outcome whose post failed or whose answer was lost.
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
