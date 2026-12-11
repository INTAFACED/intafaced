import type { Queryable } from '@intafaced/db';
import type { Sql } from 'postgres';
import { formatAmount, parseAmount, POST_IN_FLIGHT_BOUND_SECONDS, type Amount } from '@intafaced/ledger-client';
import type {
  PayCustodyDepositReason,
  PayCustodyDepositRecord,
  PayCustodyDepositRecordsInput,
  PayCustodyDepositRecordsReply,
  PayCustodyDepositStatus,
} from '@intafaced/contracts';
import { PAY_CUSTODY_DEPOSIT_PENDING_STATUSES } from '@intafaced/contracts/pay-custody-deposit';
import { payDepositCreditPostedPayloadSchema, type PayDepositCreditPostedPayload } from '@intafaced/events';
import type { RegistryReader } from '../../registries/read-api.js';

export interface ChainDeposit {
  readonly address: string;
  readonly txHash: string;
  readonly outputIndex: number;
  readonly assetId: string;
  readonly amount: Amount;
  readonly confirmations: number;
}

export interface ChainReorg {
  readonly address: string;
  readonly txHash: string;
  readonly outputIndex: number;
}

export type ChainReorgOutcome =
  | { readonly state: 'unmatched' }
  | { readonly state: 'unknown' }
  | { readonly state: 'recorded'; readonly status: PayCustodyDepositStatus; readonly reason: PayCustodyDepositReason | null };

export type ChainDepositOutcome =
  | { readonly state: 'unmatched' }
  | { readonly state: 'recorded'; readonly status: PayCustodyDepositStatus; readonly reason: PayCustodyDepositReason | null };

export interface CustodyDepositBookDeps {
  readonly sql: Sql;
  readonly postDeposit: (input: {
    userId: string;
    assetId: string;
    amount: Amount;
    networkId: string;
    txHash: string;
    outputIndex: number;
  }) => Promise<{ id: string }>;
  readonly reverseDeposit?: (input: {
    userId: string;
    assetId: string;
    amount: Amount;
    networkId: string;
    txHash: string;
    outputIndex: number;
    again: boolean;
  }) => Promise<{ state: 'reversed'; id: string } | { state: 'unfunded' } | { state: 'unsure'; why: ReversalUnsureWhy }>;
  readonly registries: Pick<RegistryReader, 'listRoutableNetworks'>;
  readonly announceCredit?: (credit: DepositCreditAnnouncement) => Promise<void>;
  readonly log?: (msg: string, extra?: Record<string, unknown>) => void;
}

export type DepositCreditAnnouncement = PayDepositCreditPostedPayload;

const ANNOUNCE_BATCH = 200;

interface Row {
  id: string;
  user_id: string;
  asset_id: string;
  network_id: string;
  address: string;
  tx_hash: string;
  output_index: number;
  amount: string;
  confirmations: number;
  confirmations_required: number | null;
  minimum_deposit: string | null;
  status: PayCustodyDepositStatus;
  reason: PayCustodyDepositReason | null;
  detected_at: Date;
  credited_at: Date | null;
  credit_started_at: Date | null;
  reversal_started_at: Date | null;
}

interface AddressOwner {
  user_id: string;
  asset_id: string;
  network_id: string;
  address: string;
  expired: boolean;
}

const COLUMNS =
  'id, user_id, asset_id, network_id, address, tx_hash, output_index, amount, confirmations, confirmations_required, minimum_deposit, status, reason, detected_at, credited_at, credit_started_at, reversal_started_at';
const ASSET_RE = /^[A-Za-z0-9]{1,16}$/;
const OPEN = new Set<PayCustodyDepositStatus>(PAY_CUSTODY_DEPOSIT_PENDING_STATUSES);
const HELD = new Set<PayCustodyDepositStatus>(['on_hold', 'held_travel_rule']);
const TRAVEL_RULE_REASON: Record<string, PayCustodyDepositReason> = {
  awaiting_declaration: 'travel_rule_declaration',
  under_review: 'travel_rule_review',
  counterparty_pending: 'travel_rule_counterparty',
  blocking_time_expired: 'travel_rule_expired',
};
export type ReversalUnsureWhy = 'frozen' | 'refused' | 'retried';

const REVERSAL_UNSURE_ALERT_SECONDS = 3 * POST_IN_FLIGHT_BOUND_SECONDS;

export class CustodyDepositBook {
  private readonly settled = new Map<string, { readonly id: string; readonly outcome: ChainDepositOutcome & { state: 'recorded' } }>();

  private announcing: Promise<number> | null = null;
  private announceAgain = false;

  constructor(private readonly deps: CustodyDepositBookDeps) {}

  async receive(input: ChainDeposit): Promise<ChainDepositOutcome> {
    const txHash = input.txHash.toLowerCase();
    const memoKey = `${input.address.toLowerCase()}:${txHash}:${input.outputIndex}:${input.assetId}:${input.amount}`;
    const known = this.settled.get(memoKey);
    if (known) {
      const [now] = await this.deps.sql<Array<{ status: PayCustodyDepositStatus; reason: PayCustodyDepositReason | null }>>`
        SELECT status, reason FROM pay.custody_deposits WHERE id = ${known.id}`;
      if (now && now.status === known.outcome.status && now.reason === known.outcome.reason) return known.outcome;
      this.settled.delete(memoKey);
    }

    const owner = await this.addressOwner(input.address);
    if (!owner) return { state: 'unmatched' };
    if (!ASSET_RE.test(input.assetId)) throw new Error('pay.deposit_asset_invalid');

    const unknownAsset = input.assetId !== owner.asset_id;
    const row = await this.upsert({ ...input, txHash }, owner, unknownAsset);
    if (unknownAsset && row.status === 'rejected') {
      this.deps.log?.('custody deposit rejected: asset the address was not issued for', {
        alert: true,
        depositId: row.id,
        address: input.address,
        expected: owner.asset_id,
        received: input.assetId,
      });
    }
    if (row.status === 'held_for_release' && row.reason === 'address_expired') {
      this.deps.log?.('custody deposit held for release: the address had expired', { alert: true, depositId: row.id });
    }
    const judged = await this.settle(row);
    const outcome = { state: 'recorded' as const, status: judged.status, reason: judged.reason };
    if (!OPEN.has(judged.status) && !HELD.has(judged.status) && !judged.reversal_started_at) {
      this.settled.set(memoKey, { id: judged.id, outcome });
    }
    return outcome;
  }

  async reverse(input: ChainReorg): Promise<ChainReorgOutcome> {
    const owner = await this.addressOwner(input.address);
    if (!owner) return { state: 'unmatched' };
    const txHash = input.txHash.toLowerCase();
    const { sql } = this.deps;
    await sql`
      INSERT INTO pay.custody_deposit_reorgs (network_id, address, tx_hash, output_index)
      VALUES (${owner.network_id}, ${owner.address.toLowerCase()}, ${txHash}, ${input.outputIndex})
      ON CONFLICT DO NOTHING`;
    const rows = await sql<Row[]>`
      SELECT ${sql.unsafe(COLUMNS)} FROM pay.custody_deposits
       WHERE network_id = ${owner.network_id} AND tx_hash = ${txHash} AND output_index = ${input.outputIndex}
         AND lower(address) = ${input.address.toLowerCase()}
       ORDER BY detected_at, id`;
    if (rows.length === 0) return { state: 'unknown' };
    const done: Row[] = [];
    let failure: unknown = null;
    for (const row of rows) {
      try {
        done.push(await this.reverseRow(row));
      } catch (err) {
        failure ??= err;
      }
    }
    if (failure !== null) throw failure;
    const named = done.find((row) => row.credited_at !== null) ?? done[done.length - 1]!;
    return { state: 'recorded', status: named.status, reason: named.reason };
  }

  private async reverseRow(row: Row): Promise<Row> {
    const { sql } = this.deps;
    if (row.status === 'reversed' || row.status === 'rejected') return row;
    if (!row.credit_started_at) {
      const closed = await sql<Row[]>`
        UPDATE pay.custody_deposits SET status = 'reversed', reason = 'chain_reorg', updated_at = now()
         WHERE id = ${row.id} AND credit_started_at IS NULL AND status NOT IN ('reversed', 'rejected')
         RETURNING ${sql.unsafe(COLUMNS)}`;
      return closed[0] ?? this.reverseRow(await this.reload(row.id));
    }
    const reverseDeposit = this.deps.reverseDeposit;
    if (!reverseDeposit) throw new Error('pay.deposit_reverse_unwired');
    let current = row;
    let again = false;
    if (!current.credited_at) {
      current = await this.credit(current, current.confirmations_required ?? 0, current.minimum_deposit ?? '', false);
      if (!current.credited_at) return current;
    }
    if (!current.reversal_started_at) {
      const started = await sql<Row[]>`
        UPDATE pay.custody_deposits SET reversal_started_at = now(), reversal_attempted_at = now(), status = 'needs_review', reason = 'chain_reorg', updated_at = now()
         WHERE id = ${current.id} AND credited_at IS NOT NULL AND status <> 'reversed' AND reversal_started_at IS NULL
         RETURNING ${sql.unsafe(COLUMNS)}`;
      if (!started[0]) {
        const now = await this.reload(current.id);
        return now.status === 'reversed' || !now.reversal_started_at ? now : this.reverseRow(now);
      }
      current = started[0];
    } else {
      const claimed = await sql<Row[]>`
        UPDATE pay.custody_deposits SET reversal_attempted_at = now(), updated_at = now()
         WHERE id = ${current.id} AND reversal_started_at IS NOT NULL AND status <> 'reversed'
           AND coalesce(reversal_attempted_at, reversal_started_at) < now() - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS})
         RETURNING ${sql.unsafe(COLUMNS)}`;
      if (!claimed[0]) return this.reload(current.id);
      current = claimed[0];
      again = true;
    }
    const outcome = await reverseDeposit({
      userId: current.user_id,
      assetId: current.asset_id,
      amount: parseAmount(current.amount),
      networkId: current.network_id,
      txHash: current.tx_hash,
      outputIndex: current.output_index,
      again,
    });
    if (outcome.state === 'unsure') {
      const [age] = await sql<Array<{ stuck: boolean }>>`
        SELECT reversal_started_at <= now() - make_interval(secs => ${REVERSAL_UNSURE_ALERT_SECONDS}) AS stuck
          FROM pay.custody_deposits WHERE id = ${current.id}`;
      const stuck = age?.stuck === true;
      if (outcome.why === 'refused') {
        this.deps.log?.('custody deposit reversal refused by the ledger: nothing posted, and it will be refused again; left started', {
          alert: true,
          depositId: current.id,
        });
      } else if (outcome.why === 'frozen') {
        if (stuck) {
          this.deps.log?.('custody deposit reversal still waiting on a ledger freeze after several rounds: nothing posted', {
            alert: true,
            depositId: current.id,
          });
        } else {
          this.deps.log?.('custody deposit reversal waits: the ledger refused it under a freeze; nothing posted, left started', {
            depositId: current.id,
          });
        }
      } else if (stuck) {
        this.deps.log?.('custody deposit reversal still unsure after several rounds: check the ledger by its key', {
          alert: true,
          depositId: current.id,
        });
      } else {
        this.deps.log?.('custody deposit reversal unsure: a retried post was refused; left started', { depositId: current.id });
      }
      return this.reload(current.id);
    }
    if (outcome.state === 'unfunded') {
      const parked = await sql<Row[]>`
        UPDATE pay.custody_deposits
           SET status = 'needs_review', reason = 'reversal_unfunded', reversal_started_at = NULL, reversal_attempted_at = NULL, updated_at = now()
         WHERE id = ${current.id} AND status <> 'reversed' RETURNING ${sql.unsafe(COLUMNS)}`;
      this.deps.log?.('custody deposit reversal unfunded: the credited funds were already spent', { alert: true, depositId: current.id });
      return parked[0] ?? this.reload(current.id);
    }
    const reversed = await sql<Row[]>`
      UPDATE pay.custody_deposits
         SET status = 'reversed', reason = 'chain_reorg', reversal_ledger_tx_id = ${outcome.id}, reversed_at = now(), updated_at = now()
       WHERE id = ${current.id} AND status <> 'reversed' RETURNING ${sql.unsafe(COLUMNS)}`;
    return reversed[0] ?? this.reload(current.id);
  }

  async settleOpen(): Promise<number> {
    const started = await this.deps.sql<Row[]>`
      SELECT ${this.deps.sql.unsafe(COLUMNS)} FROM pay.custody_deposits
       WHERE reversal_started_at IS NOT NULL AND status <> 'reversed'
         AND coalesce(reversal_attempted_at, reversal_started_at) < now() - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS})
       ORDER BY reversal_started_at, id LIMIT 500`;
    for (const row of started) {
      try {
        await this.reverseRow(row);
      } catch (err) {
        this.deps.log?.('custody deposit reversal left started', {
          depositId: row.id,
          err: err instanceof Error ? err.message : String(err),
        });
      }
    }
    try {
      await this.unhold(this.deps.sql, this.deps.sql`TRUE`);
    } catch (err) {
      this.deps.log?.('custody deposits on hold could not be checked for a lifted freeze', {
        err: err instanceof Error ? err.message : String(err),
      });
    }
    const rows = await this.deps.sql<Row[]>`
      SELECT ${this.deps.sql.unsafe(COLUMNS)} FROM pay.custody_deposits
       WHERE status IN ('detected', 'confirming') ORDER BY detected_at, id LIMIT 500`;
    let credited = 0;
    for (const row of rows) {
      try {
        if ((await this.settle(row)).status === 'credited') credited += 1;
      } catch (err) {
        this.deps.log?.('custody deposit left confirming', { depositId: row.id, err: err instanceof Error ? err.message : String(err) });
      }
    }
    return credited;
  }

  announceOwed(): Promise<number> {
    if (!this.deps.announceCredit) return Promise.resolve(0);
    if (this.announcing) {
      this.announceAgain = true;
      return this.announcing;
    }
    const passes = async () => {
      let announced = 0;
      for (;;) {
        this.announceAgain = false;
        const pass = await this.announcePass();
        announced += pass.announced;
        if (pass.stopped || !this.announceAgain) return announced;
      }
    };
    this.announcing = passes().finally(() => {
      this.announcing = null;
    });
    return this.announcing;
  }

  private async announcePass(): Promise<{ announced: number; stopped: boolean }> {
    const { sql, announceCredit } = this.deps;
    if (!announceCredit) return { announced: 0, stopped: true };
    const owed = await sql<
      Array<{
        id: string;
        user_id: string;
        asset_id: string;
        network_id: string;
        amount: string;
        tx_hash: string;
        ledger_tx_id: string;
        credited_at: Date;
      }>
    >`
      SELECT id, user_id, asset_id, network_id, amount, tx_hash, ledger_tx_id, credited_at FROM pay.custody_deposits
       WHERE status = 'credited' AND credit_notified_at IS NULL ORDER BY credited_at, id LIMIT ${ANNOUNCE_BATCH}`;
    let announced = 0;
    for (const row of owed) {
      const credit = payDepositCreditPostedPayloadSchema.safeParse({
        depositId: row.id,
        userId: row.user_id,
        assetId: row.asset_id,
        networkId: row.network_id,
        amount: row.amount,
        txHash: row.tx_hash,
        ledgerTxId: row.ledger_tx_id,
        creditedAt: row.credited_at.toISOString(),
      });
      if (!credit.success) {
        this.deps.log?.('custody deposit credit cannot be announced', {
          depositId: row.id,
          fields: credit.error.issues.map((issue) => issue.path.join('.')),
        });
        continue;
      }
      try {
        await announceCredit(credit.data);
      } catch (err) {
        this.deps.log?.('custody deposit credit not announced yet', {
          depositId: row.id,
          waiting: owed.length - announced,
          err: err instanceof Error ? err.message : String(err),
        });
        return { announced, stopped: true };
      }
      await sql`UPDATE pay.custody_deposits SET credit_notified_at = now() WHERE id = ${row.id} AND credit_notified_at IS NULL`;
      announced += 1;
    }
    return { announced, stopped: false };
  }

  async records(input: PayCustodyDepositRecordsInput & { offset: number; limit: number }): Promise<PayCustodyDepositRecordsReply> {
    const { sql } = this.deps;
    const where = sql`user_id = ${input.userId}
      ${input.assetId ? sql`AND asset_id = ${input.assetId}` : sql``}
      ${input.networkId ? sql`AND network_id = ${input.networkId}` : sql``}
      ${input.statuses ? sql`AND status IN ${sql([...input.statuses])}` : sql``}
      ${input.txHash ? sql`AND tx_hash = ${input.txHash.toLowerCase()}` : sql``}
      ${input.address ? sql`AND lower(address) = ${input.address.toLowerCase()}` : sql``}`;
    const [rows, count] = await Promise.all([
      sql<Row[]>`SELECT ${sql.unsafe(COLUMNS)} FROM pay.custody_deposits WHERE ${where}
                  ORDER BY detected_at DESC, id LIMIT ${input.limit} OFFSET ${input.offset}`,
      sql<Array<{ n: string }>>`SELECT count(*)::text AS n FROM pay.custody_deposits WHERE ${where}`,
    ]);
    return { items: rows.map(toRecord), total: Number(count[0]?.n ?? '0') };
  }

  private async addressOwner(address: string): Promise<AddressOwner | null> {
    const rows = await this.deps.sql<AddressOwner[]>`
      SELECT user_id, asset_id, network_id, address, (expires_at IS NOT NULL AND expires_at <= now()) AS expired
        FROM pay.custody_deposit_addresses
       WHERE lower(address) = ${address.toLowerCase()} LIMIT 2`;
    if (rows.length > 1) throw new Error('pay.deposit_address_ambiguous');
    return rows[0] ?? null;
  }

  private async upsert(input: ChainDeposit & { txHash: string }, owner: AddressOwner, unknownAsset: boolean): Promise<Row> {
    const { sql } = this.deps;
    const amount = formatAmount(input.amount);
    const conf = Math.max(0, Math.trunc(input.confirmations));
    return sql.begin(async (tx) => {
      const reorged =
        (
          await tx`
            SELECT 1 FROM pay.custody_deposit_reorgs
             WHERE network_id = ${owner.network_id} AND address = ${owner.address.toLowerCase()} AND tx_hash = ${input.txHash}
               AND output_index = ${input.outputIndex}`
        ).length > 0;
      const first = unknownAsset
        ? 'rejected'
        : reorged
          ? 'needs_review'
          : owner.expired
            ? 'held_for_release'
            : conf > 0
              ? 'confirming'
              : 'detected';
      const firstReason = unknownAsset ? 'unknown_asset' : reorged ? 'chain_reorg' : owner.expired ? 'address_expired' : null;
      const inserted = await tx<Row[]>`
        INSERT INTO pay.custody_deposits (user_id, asset_id, network_id, address, tx_hash, output_index, amount, confirmations, status, reason)
        VALUES (${owner.user_id}, ${input.assetId}, ${owner.network_id}, ${owner.address}, ${input.txHash}, ${input.outputIndex},
                ${amount}, ${conf}, ${first}, ${firstReason})
        ON CONFLICT (asset_id, network_id, tx_hash, output_index) DO NOTHING
        RETURNING ${sql.unsafe(COLUMNS)}`;
      if (inserted[0]) {
        if (reorged && !unknownAsset) {
          this.deps.log?.('custody deposit first seen after a reorg took it out', { alert: true, depositId: inserted[0].id });
        }
        return inserted[0];
      }
      const existing = (
        await tx<Row[]>`
          SELECT ${sql.unsafe(COLUMNS)} FROM pay.custody_deposits
           WHERE asset_id = ${input.assetId} AND network_id = ${owner.network_id} AND tx_hash = ${input.txHash}
             AND output_index = ${input.outputIndex} FOR UPDATE`
      )[0]!;
      if (existing.status === 'reversed' && !existing.credit_started_at) {
        const flagged = await tx<Row[]>`
          UPDATE pay.custody_deposits SET status = 'needs_review', reason = 'chain_reorg', updated_at = now()
           WHERE id = ${existing.id} RETURNING ${sql.unsafe(COLUMNS)}`;
        this.deps.log?.('custody deposit seen again after a reorg took it out', { alert: true, depositId: existing.id });
        return flagged[0]!;
      }
      if (existing.status === 'reversed' || (existing.status === 'needs_review' && existing.credited_at)) {
        this.deps.log?.('custody deposit seen again after its credit was reversed or sent to review', {
          alert: true,
          depositId: existing.id,
        });
        return existing;
      }
      if ((!OPEN.has(existing.status) && !HELD.has(existing.status)) || existing.credit_started_at) return existing;
      if (parseAmount(existing.amount) !== input.amount) {
        const flagged = await tx<Row[]>`
          UPDATE pay.custody_deposits SET status = 'needs_review', reason = 'amount_mismatch', updated_at = now()
           WHERE id = ${existing.id} RETURNING ${sql.unsafe(COLUMNS)}`;
        this.deps.log?.('custody deposit amount changed between sightings', { alert: true, depositId: existing.id });
        return flagged[0]!;
      }
      if (conf <= existing.confirmations) return existing;
      const moved = await tx<Row[]>`
        UPDATE pay.custody_deposits
           SET confirmations = ${conf}, status = CASE WHEN status IN ('on_hold', 'held_travel_rule') THEN status ELSE 'confirming' END,
               updated_at = now()
         WHERE id = ${existing.id} RETURNING ${sql.unsafe(COLUMNS)}`;
      return moved[0]!;
    });
  }

  private async settle(row: Row): Promise<Row> {
    if (!OPEN.has(row.status)) return row;
    const { sql } = this.deps;
    if (row.credit_started_at) return this.credit(row, row.confirmations_required ?? 0, row.minimum_deposit ?? '');
    if (await this.frozen(row)) return this.hold(row);
    const [required, minimum] = await Promise.all([this.requiredConfirmations(row), this.minimumDeposit(row)]);

    if (required === null) return this.park(row, null, minimum, 'confirmations_unset');
    if (minimum === null) return this.park(row, required, null, 'minimum_unset');

    const amount = parseAmount(row.amount);
    if (amount < parseAmount(minimum)) {
      const done = await sql<Row[]>`
        UPDATE pay.custody_deposits
           SET status = 'below_minimum', reason = 'below_minimum', confirmations_required = ${required}, minimum_deposit = ${minimum},
               updated_at = now()
         WHERE id = ${row.id} AND status IN ('detected', 'confirming') RETURNING ${sql.unsafe(COLUMNS)}`;
      return done[0] ?? (await this.reload(row.id));
    }
    if (row.confirmations < required) {
      const waiting = await sql<Row[]>`
        UPDATE pay.custody_deposits
           SET confirmations_required = ${required}, minimum_deposit = ${minimum}, reason = NULL, updated_at = now()
         WHERE id = ${row.id} AND status IN ('detected', 'confirming') RETURNING ${sql.unsafe(COLUMNS)}`;
      return waiting[0] ?? (await this.reload(row.id));
    }

    const travel = await this.travelRuleGate(row, required, minimum);
    if (travel !== 'clear') return travel;
    return this.credit(row, required, minimum);
  }

  private async travelRuleGate(row: Row, required: number, minimum: string): Promise<'clear' | Row> {
    const { sql } = this.deps;
    const [record] = await sql<Array<{ state: string }>>`
      SELECT e.state FROM pay.custody_deposit_travel_rule t
        JOIN LATERAL (SELECT state FROM pay.custody_deposit_travel_rule_events WHERE deposit_id = t.deposit_id ORDER BY seq DESC LIMIT 1) e
          ON true
       WHERE t.deposit_id = ${row.id}`;
    if (record) return record.state === 'released' ? 'clear' : this.holdForTravelRule(row, record.state);
    const [rule] = await sql<Array<{ seq: string; applies: boolean; threshold: string | null; fields: unknown }>>`
      SELECT seq::text, applies, threshold::text, fields FROM pay.travel_rule_inbound_rule_events
       WHERE asset_id = ${row.asset_id} ORDER BY seq DESC LIMIT 1`;
    if (!rule) return this.park(row, required, minimum, 'travel_rule_unset');
    if (!rule.applies || rule.threshold === null || parseAmount(row.amount) < parseAmount(rule.threshold)) return 'clear';
    const held = await sql.begin(async (tx) => {
      const rows = await tx<Row[]>`
        UPDATE pay.custody_deposits
           SET status = 'held_travel_rule', reason = 'travel_rule_declaration', confirmations_required = ${required},
               minimum_deposit = ${minimum}, updated_at = now()
         WHERE id = ${row.id} AND status IN ('detected', 'confirming') AND credit_started_at IS NULL
         RETURNING ${tx.unsafe(COLUMNS)}`;
      if (!rows[0]) return null;
      await tx`
        INSERT INTO pay.custody_deposit_travel_rule (deposit_id, user_id, rule_seq, threshold, required_fields)
        VALUES (${row.id}, ${row.user_id}, ${rule.seq}::bigint, ${rule.threshold}::numeric, ${tx.json(rule.fields as never)})`;
      await tx`
        INSERT INTO pay.custody_deposit_travel_rule_events (deposit_id, state, source, actor, reason)
        VALUES (${row.id}, 'awaiting_declaration', 'system', 'svc-pay', 'at or above the owner travel-rule threshold')`;
      return rows[0];
    });
    return held ?? (await this.reload(row.id));
  }

  private async holdForTravelRule(row: Row, state: string): Promise<Row> {
    const { sql } = this.deps;
    const reason = TRAVEL_RULE_REASON[state] ?? 'travel_rule_declaration';
    const held = await sql<Row[]>`
      UPDATE pay.custody_deposits SET status = 'held_travel_rule', reason = ${reason}, updated_at = now()
       WHERE id = ${row.id} AND status IN ('detected', 'confirming') AND credit_started_at IS NULL RETURNING ${sql.unsafe(COLUMNS)}`;
    return held[0] ?? (await this.reload(row.id));
  }

  async releaseTravelRule<T>(depositId: string, record: (tx: Queryable) => Promise<T>): Promise<{ recorded: T; credited: boolean }> {
    const { recorded, row } = await this.deps.sql.begin(async (tx) => {
      const recorded = await record(tx);
      const rows = await tx<Row[]>`
        UPDATE pay.custody_deposits
           SET status = CASE WHEN confirmations > 0 THEN 'confirming' ELSE 'detected' END, reason = NULL, updated_at = now()
         WHERE id = ${depositId} AND status = 'held_travel_rule' RETURNING ${tx.unsafe(COLUMNS)}`;
      if (!rows[0]) throw new Error('pay.deposit_travel_rule_not_held');
      return { recorded, row: rows[0] };
    });
    try {
      return { recorded, credited: (await this.settle(row)).status === 'credited' };
    } catch (err) {
      this.deps.log?.('custody deposit released from the travel rule but not credited yet', {
        depositId,
        err: err instanceof Error ? err.message : String(err),
      });
      return { recorded, credited: false };
    }
  }

  async markTravelRuleReason(tx: Queryable, depositId: string, state: string): Promise<void> {
    const reason = TRAVEL_RULE_REASON[state];
    if (!reason) return;
    await tx`UPDATE pay.custody_deposits SET reason = ${reason}, updated_at = now() WHERE id = ${depositId} AND status = 'held_travel_rule'`;
  }

  async expireTravelRuleWaits(): Promise<number> {
    const { sql } = this.deps;
    return sql.begin(async (tx) => {
      const due = await tx<Array<{ deposit_id: string }>>`
        SELECT t.deposit_id FROM pay.custody_deposit_travel_rule t
          JOIN LATERAL (SELECT state, wait_deadline FROM pay.custody_deposit_travel_rule_events
                         WHERE deposit_id = t.deposit_id ORDER BY seq DESC LIMIT 1) e ON true
         WHERE e.state = 'counterparty_pending' AND e.wait_deadline < now()
         ORDER BY t.deposit_id LIMIT 500
         FOR UPDATE OF t SKIP LOCKED`;
      let expired = 0;
      for (const { deposit_id } of due) {
        const [now] = await tx<Array<{ state: string; due: boolean }>>`
          SELECT state, wait_deadline < now() AS due FROM pay.custody_deposit_travel_rule_events
           WHERE deposit_id = ${deposit_id} ORDER BY seq DESC LIMIT 1`;
        if (now?.state !== 'counterparty_pending' || !now.due) continue;
        await tx`
          INSERT INTO pay.custody_deposit_travel_rule_events (deposit_id, state, source, actor, reason)
          VALUES (${deposit_id}, 'blocking_time_expired', 'system', 'svc-pay', 'the counterparty wait ran out; still held')`;
        await this.markTravelRuleReason(tx, deposit_id, 'blocking_time_expired');
        expired += 1;
      }
      return expired;
    });
  }

  private async credit(row: Row, required: number, minimum: string, announce = true): Promise<Row> {
    const { sql } = this.deps;
    const amount = parseAmount(row.amount);
    if (!row.credit_started_at) {
      const started = await sql<Row[]>`
        UPDATE pay.custody_deposits
           SET credit_started_at = now(), reason = NULL, confirmations_required = ${required}, minimum_deposit = ${minimum}, updated_at = now()
         WHERE id = ${row.id} AND status IN ('detected', 'confirming')
           AND NOT EXISTS (
             SELECT 1 FROM pay.custody_deposit_address_freezes f
              WHERE f.network_id = custody_deposits.network_id AND f.address = lower(custody_deposits.address) AND f.unfrozen_at IS NULL)
         RETURNING ${sql.unsafe(COLUMNS)}`;
      if (!started[0]) {
        const now = await this.reload(row.id);
        return OPEN.has(now.status) && !now.credit_started_at && (await this.frozen(now)) ? this.hold(now) : now;
      }
    }
    const tx = await this.deps.postDeposit({
      userId: row.user_id,
      assetId: row.asset_id,
      amount,
      networkId: row.network_id,
      txHash: row.tx_hash,
      outputIndex: row.output_index,
    });
    const credited = await sql<Row[]>`
      UPDATE pay.custody_deposits
         SET status = 'credited', reason = NULL, confirmations_required = ${required}, minimum_deposit = ${minimum},
             ledger_tx_id = ${tx.id}, credited_at = now(), updated_at = now()
       WHERE id = ${row.id} AND status IN ('detected', 'confirming') RETURNING ${sql.unsafe(COLUMNS)}`;
    if (credited[0]) {
      if (announce && this.deps.announceCredit) {
        this.announceOwed().catch((err: unknown) =>
          this.deps.log?.('custody deposit credits not announced', { err: err instanceof Error ? err.message : String(err) }),
        );
      }
      return credited[0];
    }
    return this.reload(row.id);
  }

  private async frozen(row: Pick<Row, 'network_id' | 'address'>): Promise<boolean> {
    const rows = await this.deps.sql`
      SELECT 1 FROM pay.custody_deposit_address_freezes
       WHERE network_id = ${row.network_id} AND address = ${row.address.toLowerCase()} AND unfrozen_at IS NULL`;
    return rows.length > 0;
  }

  private async hold(row: Row): Promise<Row> {
    const { sql } = this.deps;
    const held = await sql<Row[]>`
      UPDATE pay.custody_deposits SET status = 'on_hold', reason = 'address_frozen', updated_at = now()
       WHERE id = ${row.id} AND status IN ('detected', 'confirming') AND credit_started_at IS NULL RETURNING ${sql.unsafe(COLUMNS)}`;
    return held[0] ?? (await this.reload(row.id));
  }

  async holdAddress(networkId: string, address: string): Promise<number> {
    const { sql } = this.deps;
    const held = await sql`
      UPDATE pay.custody_deposits SET status = 'on_hold', reason = 'address_frozen', updated_at = now()
       WHERE network_id = ${networkId} AND lower(address) = ${address.toLowerCase()}
         AND status IN ('detected', 'confirming') AND credit_started_at IS NULL
         AND EXISTS (
           SELECT 1 FROM pay.custody_deposit_address_freezes f
            WHERE f.network_id = ${networkId} AND f.address = ${address.toLowerCase()} AND f.unfrozen_at IS NULL)
       RETURNING id`;
    return held.length;
  }

  async release<T>(
    networkId: string,
    address: string,
    lift: (tx: Queryable) => Promise<T>,
  ): Promise<{ lifted: T; released: number; credited: number }> {
    const { lifted, rows } = await this.deps.sql.begin(async (tx) => {
      const lifted = await lift(tx);
      const rows = await this.unhold(tx, tx`network_id = ${networkId} AND lower(address) = ${address.toLowerCase()}`);
      return { lifted, rows };
    });
    let credited = 0;
    for (const row of rows) {
      try {
        if ((await this.settle(row)).status === 'credited') credited += 1;
      } catch (err) {
        this.deps.log?.('custody deposit released but not credited yet', {
          depositId: row.id,
          err: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return { lifted, released: rows.length, credited };
  }

  private async unhold(sql: Queryable, where: ReturnType<Sql>): Promise<Row[]> {
    return sql<Row[]>`
      UPDATE pay.custody_deposits d
         SET status = CASE WHEN d.confirmations > 0 THEN 'confirming' ELSE 'detected' END, reason = NULL, updated_at = now()
       WHERE ${where} AND d.status = 'on_hold'
         AND NOT EXISTS (
           SELECT 1 FROM pay.custody_deposit_address_freezes f
            WHERE f.network_id = d.network_id AND f.address = lower(d.address) AND f.unfrozen_at IS NULL)
       RETURNING ${sql.unsafe(
         COLUMNS.split(', ')
           .map((c) => `d.${c}`)
           .join(', '),
       )}`;
  }

  private async park(row: Row, required: number | null, minimum: string | null, reason: PayCustodyDepositReason): Promise<Row> {
    const { sql } = this.deps;
    const parked = await sql<Row[]>`
      UPDATE pay.custody_deposits
         SET status = 'confirming', reason = ${reason}, confirmations_required = ${required}, minimum_deposit = ${minimum},
             updated_at = now()
       WHERE id = ${row.id} AND status IN ('detected', 'confirming') RETURNING ${sql.unsafe(COLUMNS)}`;
    return parked[0] ?? (await this.reload(row.id));
  }

  private async reload(id: string): Promise<Row> {
    const rows = await this.deps.sql<Row[]>`SELECT ${this.deps.sql.unsafe(COLUMNS)} FROM pay.custody_deposits WHERE id = ${id}`;
    return rows[0]!;
  }

  private async requiredConfirmations(row: Row): Promise<number | null> {
    const network = (await this.deps.registries.listRoutableNetworks()).find((n) => n.networkId === row.network_id);
    if (!network || network.confirmationsRequired === null || !network.assetCodes.includes(row.asset_id)) return null;
    return network.confirmationsRequired;
  }

  private async minimumDeposit(row: Row): Promise<string | null> {
    const rows = await this.deps.sql<Array<{ minimum_deposit: string }>>`
      SELECT minimum_deposit FROM pay.custody_deposit_settings
       WHERE asset_id = ${row.asset_id} AND network_id = ${row.network_id} AND enabled`;
    return rows[0]?.minimum_deposit ?? null;
  }
}

function toRecord(row: Row): PayCustodyDepositRecord {
  return {
    id: row.id,
    assetId: row.asset_id,
    networkId: row.network_id,
    address: row.address,
    txHash: row.tx_hash,
    outputIndex: row.output_index,
    amount: row.amount,
    confirmations: row.confirmations,
    confirmationsRequired: row.confirmations_required,
    status: row.status,
    reason: row.reason,
    minimumDeposit: row.minimum_deposit,
    detectedAt: row.detected_at.toISOString(),
    creditedAt: row.credited_at ? row.credited_at.toISOString() : null,
  };
}
