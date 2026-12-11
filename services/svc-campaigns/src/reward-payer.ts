import type postgres from 'postgres';
import { transaction } from '@intafaced/db';
import { LedgerError, REWARD_ASSET, classifyPostOutcome, formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import type { CampaignsLedger } from './ledger-client.js';
import { ledgerRewardId } from './payouts.js';

type Sql = postgres.Sql;

export const WALLET_SHORT = 'campaigns.reward_wallet_short';
export const NO_WALLET = 'campaigns.no_connected_wallet';
export const PAYMENT_UNCONFIRMED = 'campaigns.reward_payment_unconfirmed';
const PAYMENT_REVERTED = 'campaigns.reward_payment_reverted';
const AMOUNT_UNPAYABLE = 'campaigns.reward_amount_unpayable';
export const SEND_UNANSWERED = 'campaigns.reward_send_unanswered';
const WAITS_ON_UNKNOWN_PAYMENT = 'campaigns.reward_waits_on_unknown_payment';
const LEDGER_WORDS = { postingFrozen: 'ledger.frozen' } as const;
export const FROZEN = LEDGER_WORDS.postingFrozen;

const LOST_PAYMENT_AFTER_MS = 60_000;

export interface RewardChain {
  head(): Promise<bigint>;
  holds(from: string): Promise<bigint>;
  send(from: string, to: string, units: bigint, ref?: { rewardKey: string }): Promise<string>;
  receipt(hash: string): Promise<boolean | null>;
  find(from: string, to: string, units: bigint, fromBlock: bigint): Promise<readonly string[]>;
  networkFee?(hash: string): Promise<bigint | null>;
}

const NETWORK_FEE_ASSET = 'ETH';
const NETWORK_FEE_DECIMALS = 18;

export interface RewardWallet {
  readonly walletId: string;
  readonly address: string;
  readonly tokenDecimals: number;
}

export interface RewardPayerOptions {
  sql: Sql;
  ledger: CampaignsLedger;
  chain: RewardChain;
  wallet: RewardWallet;
  postingEnabled: () => Promise<boolean | null>;
  /**
   * The payee's account status as svc-identity reads it now (`active`, `frozen`, ...), null when unread. Given, it is read
   * before every send: an account that is not active is not paid, and the reward stays owed with reason
   * `account.<status>` until it is active again (J-campaigns-06 #3: a frozen invitee at pay time keeps it owed).
   */
  standing?: (accountId: string) => Promise<string | null>;
  now?: () => Date;
}

type DueRow = {
  reward_key: string;
  campaign_id: string;
  account_id: string;
  amount: string;
  pay_to_wallet: string | null;
  reason: string | null;
};
type PaymentRow = {
  reward_key: string;
  campaign_id: string;
  to_wallet: string;
  amount: string;
  units: string;
  from_block: string;
  sent_at: Date;
  chain_tx: string | null;
  state: 'sending' | 'sent';
  reason: string | null;
};

export function unitsOf(amount: Amount, decimals: number): bigint | null {
  const scale = 10n ** BigInt(18 - decimals);
  return amount % scale === 0n ? amount / scale : null;
}

export function rewardsPaidToWallet(sql: Sql): (wallet: string) => Promise<Amount> {
  return async (wallet) => {
    const [row] = await sql<{ paid: string | null }[]>`
      SELECT sum(amount)::text AS paid FROM campaigns.reward_payments
      WHERE to_wallet = ${wallet.toLowerCase()} AND asset = ${REWARD_ASSET} AND state <> 'failed'`;
    return row?.paid ? parseAmount(row.paid) : 0n;
  };
}

export class RewardPayer {
  private readonly sql: Sql;
  private readonly ledger: CampaignsLedger;
  private readonly chain: RewardChain;
  private readonly wallet: RewardWallet;
  private readonly postingEnabled: () => Promise<boolean | null>;
  private readonly standing: ((accountId: string) => Promise<string | null>) | null;
  private readonly now: () => Date;

  constructor(options: RewardPayerOptions) {
    this.sql = options.sql;
    this.ledger = options.ledger;
    this.chain = options.chain;
    this.wallet = { ...options.wallet, address: options.wallet.address.toLowerCase() };
    this.postingEnabled = options.postingEnabled;
    this.standing = options.standing ?? null;
    this.now = options.now ?? (() => new Date());
  }

  async pass(limit = 50): Promise<{ sent: number; paid: number }> {
    let paid = await this.settleOpen(limit);
    const sent = await this.payDue(limit);
    if (sent > 0) paid += await this.settleOpen(limit);
    return { sent, paid };
  }

  private due(limit: number) {
    return this.sql<DueRow[]>`
      SELECT i.reward_key, i.campaign_id, i.account_id, i.amount::text AS amount, i.pay_to_wallet, i.reason
      FROM campaigns.reward_intents i
      WHERE i.state = 'owed' AND i.form = 'paid' AND i.asset = ${REWARD_ASSET}
        AND (i.reason IS NULL OR i.reason NOT LIKE 'account.%' OR ${this.standing !== null})
        AND (i.hold_until IS NULL
          OR EXISTS (SELECT 1 FROM campaigns.redemption_attempts a WHERE a.reward_key = i.reward_key AND a.outcome = 'released'))
        AND NOT EXISTS (SELECT 1 FROM campaigns.reward_payments p WHERE p.reward_key = i.reward_key)
      ORDER BY (i.reason IS NOT NULL), CASE WHEN i.reason IS NULL THEN i.owed_at ELSE i.updated_at END, i.reward_key
      LIMIT ${limit}`;
  }

  private async payDue(limit: number): Promise<number> {
    const due = await this.due(limit);
    if (due.length === 0) return 0;
    const posting = await this.postingEnabled();
    if (posting === null) return 0;
    if (!posting) {
      for (const r of due) await this.waitWith(r, FROZEN, 'refused');
      return 0;
    }
    let sent = 0;
    for (const r of due) {
      if (this.standing) {
        // Read at pay time: an account frozen (or closed) since the reward was owed is not paid while it is so. Unread:
        // nothing is sent and nothing is said; the next pass reads again.
        const status = await this.standing(r.account_id).catch(() => null);
        if (status === null) continue;
        if (status !== 'active') {
          await this.waitWith(r, `account.${status}`, 'withheld');
          continue;
        }
      }
      if (!r.pay_to_wallet) {
        await this.waitWith(r, NO_WALLET, null);
        continue;
      }
      const amount = parseAmount(r.amount);
      const units = unitsOf(amount, this.wallet.tokenDecimals);
      if (units === null || units <= 0n) {
        await this.waitWith(r, AMOUNT_UNPAYABLE, null);
        continue;
      }
      if ((await this.chain.holds(this.wallet.address)) < units) {
        await this.waitWith(r, WALLET_SHORT, null);
        continue;
      }
      const fromBlock = await this.chain.head();
      const made = await transaction(this.sql, async (tx) => {
        const [still] = await tx<{ reward_key: string }[]>`
          SELECT reward_key FROM campaigns.reward_intents WHERE reward_key = ${r.reward_key} AND state = 'owed' FOR UPDATE`;
        if (!still) return null;
        await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`campaigns.reward-pay:${this.wallet.walletId}:${r.pay_to_wallet}:${units}`}, 0))`;
        const unknown = await tx`
          SELECT 1 FROM campaigns.reward_payments
          WHERE from_place = ${this.wallet.walletId} AND to_wallet = ${r.pay_to_wallet} AND units = ${units.toString()}
            AND state = 'sending' AND chain_tx IS NULL AND reward_key <> ${r.reward_key}
          LIMIT 1`;
        if (unknown.length > 0) return 'wait' as const;
        const [row] = await tx<{ reward_key: string }[]>`
          INSERT INTO campaigns.reward_payments (reward_key, from_place, to_wallet, asset, amount, units, from_block, sent_at)
          VALUES (${r.reward_key}, ${this.wallet.walletId}, ${r.pay_to_wallet}, ${REWARD_ASSET}, ${r.amount}, ${units.toString()},
            ${fromBlock.toString()}, ${this.now()})
          ON CONFLICT (reward_key) DO NOTHING RETURNING reward_key`;
        if (!row) return null;
        await tx`
          UPDATE campaigns.reward_intents SET reason = NULL, updated_at = now()
          WHERE reward_key = ${r.reward_key} AND reason = ${WAITS_ON_UNKNOWN_PAYMENT}`;
        return row;
      });
      if (made === 'wait') {
        await this.waitWith(r, WAITS_ON_UNKNOWN_PAYMENT, null);
        continue;
      }
      if (!made) continue;
      sent += 1;
      let hash: string;
      try {
        hash = (await this.chain.send(this.wallet.address, r.pay_to_wallet, units, { rewardKey: r.reward_key })).toLowerCase();
      } catch {
        await this.sql`
          INSERT INTO campaigns.redemption_attempts (reward_key, outcome, reason) VALUES (${r.reward_key}, 'unknown', ${SEND_UNANSWERED})`;
        continue;
      }
      await this.sql`
        UPDATE campaigns.reward_payments SET chain_tx = ${hash}, updated_at = now()
        WHERE reward_key = ${r.reward_key} AND chain_tx IS NULL`;
    }
    return sent;
  }

  private async waitWith(r: DueRow, reason: string, outcome: 'refused' | 'withheld' | null): Promise<void> {
    if (r.reason === reason) {
      await this.sql`
        UPDATE campaigns.reward_intents SET updated_at = now()
        WHERE reward_key = ${r.reward_key} AND state = 'owed' AND reason = ${reason}`;
      return;
    }
    await transaction(this.sql, async (tx) => {
      const changed = await tx`
        UPDATE campaigns.reward_intents SET reason = ${reason}, updated_at = now()
        WHERE reward_key = ${r.reward_key} AND state = 'owed' AND reason IS NOT DISTINCT FROM ${r.reason}`;
      if (changed.count > 0 && outcome) {
        await tx`INSERT INTO campaigns.redemption_attempts (reward_key, outcome, reason) VALUES (${r.reward_key}, ${outcome}, ${reason})`;
      }
    });
  }

  private async settleOpen(limit: number): Promise<number> {
    const open = await this.sql<PaymentRow[]>`
      SELECT p.reward_key, i.campaign_id, p.to_wallet, p.amount::text AS amount, p.units::text AS units,
        p.from_block::text AS from_block, p.sent_at, p.chain_tx, p.state, i.reason
      FROM campaigns.reward_payments p JOIN campaigns.reward_intents i ON i.reward_key = p.reward_key
      WHERE p.state IN ('sending', 'sent') ORDER BY p.updated_at, p.created_at LIMIT ${limit}`;
    let paid = 0;
    for (const p of open) {
      try {
        if (await this.settle(p)) paid += 1;
      } catch {}
    }
    return paid;
  }

  private async settle(p: PaymentRow): Promise<boolean> {
    let hash = p.chain_tx;
    if (p.state === 'sending') {
      if (hash === null) {
        const units = BigInt(p.units);
        const taken = await this.sql<{ chain_tx: string }[]>`
          SELECT chain_tx FROM campaigns.reward_payments WHERE chain_tx IS NOT NULL`;
        const claimed = new Set(taken.map((t) => t.chain_tx));
        const found = (await this.chain.find(this.wallet.address, p.to_wallet, units, BigInt(p.from_block)))
          .map((h) => h.toLowerCase())
          .find((h) => !claimed.has(h));
        if (found === undefined) {
          if (this.now().getTime() - p.sent_at.getTime() < LOST_PAYMENT_AFTER_MS) return false;
          await this.unconfirmed(p);
          return false;
        }
        hash = found;
        const set = await this.sql`
          UPDATE campaigns.reward_payments SET chain_tx = ${hash}, updated_at = now()
          WHERE reward_key = ${p.reward_key} AND chain_tx IS NULL`;
        if (set.count === 0) return false;
      }
      const ok = await this.chain.receipt(hash);
      if (ok === null) return false;
      if (!ok) {
        await this.fail(p, PAYMENT_REVERTED);
        return false;
      }
      await this.sql`UPDATE campaigns.reward_payments SET state = 'sent', updated_at = now() WHERE reward_key = ${p.reward_key}`;
    }
    return this.book(p, hash!);
  }

  private async unconfirmed(p: PaymentRow): Promise<void> {
    await transaction(this.sql, async (tx) => {
      const looked = await tx`
        UPDATE campaigns.reward_payments SET reason = ${PAYMENT_UNCONFIRMED}, updated_at = now()
        WHERE reward_key = ${p.reward_key} AND state = 'sending' AND chain_tx IS NULL`;
      if (looked.count === 0 || p.reason === PAYMENT_UNCONFIRMED) return;
      const changed = await tx`
        UPDATE campaigns.reward_intents SET reason = ${PAYMENT_UNCONFIRMED}, updated_at = now()
        WHERE reward_key = ${p.reward_key} AND state = 'owed' AND reason IS NOT DISTINCT FROM ${p.reason}`;
      if (changed.count > 0) {
        await tx`
          INSERT INTO campaigns.redemption_attempts (reward_key, outcome, reason)
          VALUES (${p.reward_key}, 'unknown', ${PAYMENT_UNCONFIRMED})`;
      }
    });
  }

  private async fail(p: PaymentRow, reason: string): Promise<void> {
    await transaction(this.sql, async (tx) => {
      const moved = await tx`
        UPDATE campaigns.reward_payments SET state = 'failed', reason = ${reason}, updated_at = now()
        WHERE reward_key = ${p.reward_key} AND state = 'sending'`;
      if (moved.count === 0) return;
      await tx`UPDATE campaigns.reward_intents SET reason = ${reason}, updated_at = now() WHERE reward_key = ${p.reward_key} AND state = 'owed'`;
      await tx`INSERT INTO campaigns.redemption_attempts (reward_key, outcome, reason) VALUES (${p.reward_key}, 'refused', ${reason})`;
    });
  }

  private async book(p: PaymentRow, chainTx: string): Promise<boolean> {
    let txId: string;
    try {
      const tx = await this.ledger.postRecipe({
        recipe: 'rewardPayOut',
        input: {
          rewardId: ledgerRewardId(p.campaign_id, p.reward_key),
          from: { kind: 'treasury-wallet', walletId: this.wallet.walletId },
          toWallet: p.to_wallet,
          chainTx,
          assetId: REWARD_ASSET,
          amount: formatAmount(parseAmount(p.amount)),
        },
      });
      txId = tx.id;
    } catch (err) {
      const reason = err instanceof LedgerError ? err.code : 'ledger.answer_lost';
      const refused = err instanceof LedgerError && classifyPostOutcome(err) === 'refused';
      if (p.reason !== reason) {
        await transaction(this.sql, async (tx) => {
          const changed = await tx`
            UPDATE campaigns.reward_intents SET reason = ${reason}, updated_at = now()
            WHERE reward_key = ${p.reward_key} AND state = 'owed' AND reason IS NOT DISTINCT FROM ${p.reason}`;
          if (changed.count > 0) {
            await tx`
              INSERT INTO campaigns.redemption_attempts (reward_key, outcome, reason)
              VALUES (${p.reward_key}, ${refused ? 'refused' : 'unknown'}, ${reason})`;
          }
        });
      }
      return false;
    }
    const feeUnits = this.chain.networkFee ? await this.chain.networkFee(chainTx).catch(() => null) : null;
    const fee = feeUnits === null ? null : formatAmount(feeUnits * 10n ** BigInt(18 - NETWORK_FEE_DECIMALS));
    return transaction(this.sql, async (tx) => {
      await tx`
        UPDATE campaigns.reward_payments SET state = 'booked', paid_tx_id = ${txId}, reason = NULL, updated_at = now()
        WHERE reward_key = ${p.reward_key} AND state = 'sent'`;
      const paid = await tx`
        UPDATE campaigns.reward_intents SET state = 'paid', ledger_tx_id = ${txId}, paid_at = now(), paid_chain_tx = ${chainTx},
          paid_network_fee = ${fee}, paid_network_fee_asset = ${fee === null ? null : NETWORK_FEE_ASSET},
          reason = NULL, updated_at = now()
        WHERE reward_key = ${p.reward_key} AND state = 'owed' AND pay_to_wallet = ${p.to_wallet}`;
      if (paid.count === 0) return false;
      await tx`INSERT INTO campaigns.redemption_attempts (reward_key, outcome) VALUES (${p.reward_key}, 'paid')`;
      return true;
    });
  }
}
