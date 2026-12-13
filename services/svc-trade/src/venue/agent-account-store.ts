import type { Sql, TransactionSql } from 'postgres';
import { z } from 'zod';
import { add, formatAmount, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';

export type AgentAccountStatus = 'opening' | 'open' | 'closed' | 'abandoned';
export type AgentMoveDirection = 'into_sub_account' | 'out_of_sub_account';
export type AgentMoveState = 'pending' | 'done' | 'refused';

export interface AgentAccountLimits {
  readonly maxOrderNotional: Amount | null;
  readonly maxLeverage: number | null;
  readonly maxDailyLoss: Amount | null;
}

export const NO_LIMITS: AgentAccountLimits = { maxOrderNotional: null, maxLeverage: null, maxDailyLoss: null };

export interface AgentAccountRecord {
  readonly userId: string;
  readonly accountId: string;
  readonly venueId: string;
  readonly owner: string;
  readonly subAccount: string | null;
  readonly name: string;
  readonly asset: string;
  readonly cap: Amount;
  readonly limits: AgentAccountLimits;
  readonly agentAddress: string;
  readonly fundAmount: Amount;
  readonly status: AgentAccountStatus;
  readonly createdAt: Date;
  readonly openedAt: Date | null;
  readonly closedAt: Date | null;
}

export interface AgentMoveRecord {
  readonly userId: string;
  readonly accountId: string;
  readonly moveId: string;
  readonly direction: AgentMoveDirection;
  readonly amount: Amount;
  readonly state: AgentMoveState;
  readonly createdAt: Date;
}

export function netFunding(moves: readonly AgentMoveRecord[]): { readonly movedIn: Amount; readonly movedOut: Amount } {
  let movedIn = ZERO;
  let movedOut = ZERO;
  for (const m of moves) {
    if (m.direction === 'into_sub_account' && m.state !== 'refused') movedIn = add(movedIn, m.amount);
    if (m.direction === 'out_of_sub_account' && m.state === 'done') movedOut = add(movedOut, m.amount);
  }
  return { movedIn, movedOut };
}

export type AccountPatch = Partial<Pick<AgentAccountRecord, 'subAccount' | 'status' | 'openedAt' | 'closedAt' | 'cap' | 'limits'>>;

export interface AgentAccountStore {
  find(userId: string, accountId: string): Promise<AgentAccountRecord | null>;
  list(userId: string): Promise<readonly AgentAccountRecord[]>;
  insertOnce(account: AgentAccountRecord, firstMove: AgentMoveRecord, leftover?: AgentAccountRecord | null): Promise<AgentAccountRecord>;
  update(userId: string, accountId: string, patch: AccountPatch): Promise<AgentAccountRecord>;
  moves(userId: string, accountId: string): Promise<readonly AgentMoveRecord[]>;
  findMove(userId: string, moveId: string): Promise<AgentMoveRecord | null>;
  lockedUpdate(
    userId: string,
    accountId: string,
    decide: (account: AgentAccountRecord, moves: readonly AgentMoveRecord[]) => Promise<AccountPatch | null>,
  ): Promise<AgentAccountRecord>;
  reserveMove(
    move: AgentMoveRecord,
    check: (account: AgentAccountRecord, moves: readonly AgentMoveRecord[]) => void,
  ): Promise<{ readonly move: AgentMoveRecord; readonly created: boolean }>;
  settleMove(userId: string, moveId: string, state: 'done' | 'refused'): Promise<void>;
}

export class InMemoryAgentAccountStore implements AgentAccountStore {
  private readonly accounts = new Map<string, AgentAccountRecord>();
  private readonly moveRows = new Map<string, AgentMoveRecord>();
  private lock: Promise<unknown> = Promise.resolve();

  private id(userId: string, key: string) {
    return `${userId}\u0000${key}`;
  }

  async find(userId: string, accountId: string) {
    return this.accounts.get(this.id(userId, accountId)) ?? null;
  }

  async list(userId: string) {
    return [...this.accounts.values()].filter((a) => a.userId === userId).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  insertOnce(account: AgentAccountRecord, firstMove: AgentMoveRecord, leftover: AgentAccountRecord | null = null) {
    const run = this.lock.then(async () => {
      const id = this.id(account.userId, account.accountId);
      const existing = this.accounts.get(id);
      if (existing) return existing;
      if (this.moveRows.has(this.id(firstMove.userId, firstMove.moveId))) throw new Error(`move ${firstMove.moveId} is already stored`);
      let stored = account;
      const left = leftover ? this.accounts.get(this.id(leftover.userId, leftover.accountId)) : undefined;
      if (left && left.status === 'abandoned' && left.subAccount !== null && left.subAccount === leftover?.subAccount) {
        this.accounts.set(this.id(left.userId, left.accountId), { ...left, subAccount: null });
        stored = { ...account, subAccount: left.subAccount, name: left.name };
      }
      this.accounts.set(id, stored);
      this.moveRows.set(this.id(firstMove.userId, firstMove.moveId), firstMove);
      return stored;
    });
    this.lock = run.catch(() => undefined);
    return run;
  }

  async update(userId: string, accountId: string, patch: AccountPatch) {
    const id = this.id(userId, accountId);
    const row = this.accounts.get(id);
    if (!row) throw new Error(`no agent account ${accountId}`);
    const next = { ...row, ...patch };
    this.accounts.set(id, next);
    return next;
  }

  async moves(userId: string, accountId: string) {
    return [...this.moveRows.values()]
      .filter((m) => m.userId === userId && m.accountId === accountId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  async findMove(userId: string, moveId: string) {
    return this.moveRows.get(this.id(userId, moveId)) ?? null;
  }

  lockedUpdate(
    userId: string,
    accountId: string,
    decide: (account: AgentAccountRecord, moves: readonly AgentMoveRecord[]) => Promise<AccountPatch | null>,
  ) {
    const run = this.lock.then(async () => {
      const account = await this.find(userId, accountId);
      if (!account) throw new Error(`no agent account ${accountId}`);
      const patch = await decide(account, await this.moves(userId, accountId));
      return patch ? this.update(userId, accountId, patch) : account;
    });
    this.lock = run.catch(() => undefined);
    return run;
  }

  reserveMove(move: AgentMoveRecord, check: (account: AgentAccountRecord, moves: readonly AgentMoveRecord[]) => void) {
    const run = this.lock.then(async () => {
      const existing = this.moveRows.get(this.id(move.userId, move.moveId));
      if (existing) return { move: existing, created: false };
      const account = await this.find(move.userId, move.accountId);
      if (!account) throw new Error(`no agent account ${move.accountId}`);
      check(account, await this.moves(move.userId, move.accountId));
      this.moveRows.set(this.id(move.userId, move.moveId), move);
      return { move, created: true };
    });
    this.lock = run.catch(() => undefined);
    return run;
  }

  async settleMove(userId: string, moveId: string, state: 'done' | 'refused') {
    const id = this.id(userId, moveId);
    const row = this.moveRows.get(id);
    if (row && row.state === 'pending') this.moveRows.set(id, { ...row, state });
  }
}

interface AccountRow {
  user_id: string;
  account_id: string;
  venue_id: string;
  owner: string;
  sub_account: string | null;
  name: string;
  asset: string;
  cap: string;
  max_order_notional: string | null;
  max_leverage: number | null;
  max_daily_loss: string | null;
  agent_address: string;
  fund_amount: string;
  status: AgentAccountStatus;
  created_at: Date;
  opened_at: Date | null;
  closed_at: Date | null;
}

interface MoveRow {
  user_id: string;
  account_id: string;
  move_id: string;
  direction: AgentMoveDirection;
  amount: string;
  state: AgentMoveState;
  created_at: Date;
}

const accountOf = (r: AccountRow): AgentAccountRecord => ({
  userId: r.user_id,
  accountId: r.account_id,
  venueId: r.venue_id,
  owner: r.owner,
  subAccount: r.sub_account,
  name: r.name,
  asset: r.asset,
  cap: parseAmount(r.cap),
  limits: {
    maxOrderNotional: r.max_order_notional === null ? null : parseAmount(r.max_order_notional),
    maxLeverage: r.max_leverage,
    maxDailyLoss: r.max_daily_loss === null ? null : parseAmount(r.max_daily_loss),
  },
  agentAddress: r.agent_address,
  fundAmount: parseAmount(r.fund_amount),
  status: r.status,
  createdAt: r.created_at,
  openedAt: r.opened_at,
  closedAt: r.closed_at,
});

const moveOf = (r: MoveRow): AgentMoveRecord => ({
  userId: r.user_id,
  accountId: r.account_id,
  moveId: r.move_id,
  direction: r.direction,
  amount: parseAmount(r.amount),
  state: r.state,
  createdAt: r.created_at,
});

const ACCOUNT_COLUMNS =
  'user_id, account_id, venue_id, owner, sub_account, name, asset, cap, max_order_notional, max_leverage, max_daily_loss, agent_address, fund_amount, status, created_at, opened_at, closed_at';
const MOVE_COLUMNS = 'user_id, account_id, move_id, direction, amount, state, created_at';

const TakenRow = z.object({ sub_account: z.string(), name: z.string() });

export class SqlAgentAccountStore implements AgentAccountStore {
  constructor(private readonly sql: Sql) {}

  async find(userId: string, accountId: string) {
    const rows = await this.sql<AccountRow[]>`
      SELECT ${this.sql.unsafe(ACCOUNT_COLUMNS)} FROM trade.user_venue_agent_accounts
      WHERE user_id = ${userId} AND account_id = ${accountId}`;
    return rows[0] ? accountOf(rows[0]) : null;
  }

  async list(userId: string) {
    const rows = await this.sql<AccountRow[]>`
      SELECT ${this.sql.unsafe(ACCOUNT_COLUMNS)} FROM trade.user_venue_agent_accounts
      WHERE user_id = ${userId} ORDER BY created_at, account_id`;
    return rows.map(accountOf);
  }

  async insertOnce(account: AgentAccountRecord, m: AgentMoveRecord, leftover: AgentAccountRecord | null = null) {
    const beaten = new Error('the account was stored by another call first');
    await this.sql
      .begin(async (tx) => {
        let a = account;
        let took = false;
        const already = await tx`
        SELECT 1 FROM trade.user_venue_agent_accounts WHERE user_id = ${a.userId} AND account_id = ${a.accountId}`;
        if (leftover && leftover.subAccount !== null && already.length === 0) {
          const taken = TakenRow.array().parse(
            await tx`
          WITH old AS (
            SELECT sub_account, name FROM trade.user_venue_agent_accounts
            WHERE user_id = ${leftover.userId} AND account_id = ${leftover.accountId}
              AND status = 'abandoned' AND sub_account = ${leftover.subAccount}
            FOR UPDATE
          )
          UPDATE trade.user_venue_agent_accounts t SET sub_account = NULL FROM old
          WHERE t.user_id = ${leftover.userId} AND t.account_id = ${leftover.accountId}
          RETURNING old.sub_account, old.name`,
          );
          if (taken[0]) {
            a = { ...a, subAccount: taken[0].sub_account, name: taken[0].name };
            took = true;
          }
        }
        const inserted = await tx<{ account_id: string }[]>`
        INSERT INTO trade.user_venue_agent_accounts
          (user_id, account_id, venue_id, owner, sub_account, name, asset, cap, agent_address, fund_amount, status, created_at)
        VALUES (${a.userId}, ${a.accountId}, ${a.venueId}, ${a.owner}, ${a.subAccount}, ${a.name}, ${a.asset},
          ${formatAmount(a.cap)}, ${a.agentAddress}, ${formatAmount(a.fundAmount)}, ${a.status}, ${a.createdAt})
        ON CONFLICT DO NOTHING
        RETURNING account_id`;
        if (inserted.length === 0 && took) throw beaten;
        if (inserted.length === 0) return;
        await tx`
        INSERT INTO trade.user_venue_agent_moves (user_id, account_id, move_id, direction, amount, state, created_at)
        VALUES (${m.userId}, ${m.accountId}, ${m.moveId}, ${m.direction}, ${formatAmount(m.amount)}, ${m.state}, ${m.createdAt})`;
      })
      .catch((error: unknown) => {
        if (error !== beaten) throw error;
      });
    const stored = await this.find(account.userId, account.accountId);
    if (!stored) throw new Error(`the agent account ${account.accountId} was not stored`);
    return stored;
  }

  async update(userId: string, accountId: string, patch: AccountPatch) {
    await this.write(this.sql, userId, accountId, patch);
    const row = await this.find(userId, accountId);
    if (!row) throw new Error(`no agent account ${accountId}`);
    return row;
  }

  private async write(sql: Sql | TransactionSql, userId: string, accountId: string, patch: AccountPatch) {
    const columns: Record<string, unknown> = {};
    if ('subAccount' in patch) columns.sub_account = patch.subAccount;
    if ('status' in patch) columns.status = patch.status;
    if ('openedAt' in patch) columns.opened_at = patch.openedAt;
    if ('closedAt' in patch) columns.closed_at = patch.closedAt;
    if (patch.cap !== undefined) columns.cap = formatAmount(patch.cap);
    if (patch.limits !== undefined) {
      columns.max_order_notional = patch.limits.maxOrderNotional === null ? null : formatAmount(patch.limits.maxOrderNotional);
      columns.max_leverage = patch.limits.maxLeverage;
      columns.max_daily_loss = patch.limits.maxDailyLoss === null ? null : formatAmount(patch.limits.maxDailyLoss);
    }
    const names = Object.keys(columns);
    if (names.length === 0) return;
    const updated = await sql`
      UPDATE trade.user_venue_agent_accounts SET ${sql(columns as Record<string, string>, names)}
      WHERE user_id = ${userId} AND account_id = ${accountId}`;
    if (updated.count === 0) throw new Error(`no agent account ${accountId}`);
  }

  async findMove(userId: string, moveId: string) {
    const rows = await this.sql<MoveRow[]>`
      SELECT ${this.sql.unsafe(MOVE_COLUMNS)} FROM trade.user_venue_agent_moves WHERE user_id = ${userId} AND move_id = ${moveId}`;
    return rows[0] ? moveOf(rows[0]) : null;
  }

  async lockedUpdate(
    userId: string,
    accountId: string,
    decide: (account: AgentAccountRecord, moves: readonly AgentMoveRecord[]) => Promise<AccountPatch | null>,
  ) {
    await this.sql.begin(async (tx) => {
      const locked = await tx<AccountRow[]>`
        SELECT ${tx.unsafe(ACCOUNT_COLUMNS)} FROM trade.user_venue_agent_accounts
        WHERE user_id = ${userId} AND account_id = ${accountId} FOR UPDATE`;
      if (!locked[0]) throw new Error(`no agent account ${accountId}`);
      const rows = await tx<MoveRow[]>`
        SELECT ${tx.unsafe(MOVE_COLUMNS)} FROM trade.user_venue_agent_moves
        WHERE user_id = ${userId} AND account_id = ${accountId} ORDER BY created_at, move_id`;
      const patch = await decide(accountOf(locked[0]), rows.map(moveOf));
      if (patch) await this.write(tx, userId, accountId, patch);
    });
    const row = await this.find(userId, accountId);
    if (!row) throw new Error(`no agent account ${accountId}`);
    return row;
  }

  async moves(userId: string, accountId: string) {
    const rows = await this.sql<MoveRow[]>`
      SELECT ${this.sql.unsafe(MOVE_COLUMNS)} FROM trade.user_venue_agent_moves
      WHERE user_id = ${userId} AND account_id = ${accountId} ORDER BY created_at, move_id`;
    return rows.map(moveOf);
  }

  async reserveMove(move: AgentMoveRecord, check: (account: AgentAccountRecord, moves: readonly AgentMoveRecord[]) => void) {
    return this.sql.begin(async (tx) => {
      const locked = await tx<AccountRow[]>`
        SELECT ${tx.unsafe(ACCOUNT_COLUMNS)} FROM trade.user_venue_agent_accounts
        WHERE user_id = ${move.userId} AND account_id = ${move.accountId} FOR UPDATE`;
      if (!locked[0]) throw new Error(`no agent account ${move.accountId}`);
      const existing = await tx<MoveRow[]>`
        SELECT ${tx.unsafe(MOVE_COLUMNS)} FROM trade.user_venue_agent_moves
        WHERE user_id = ${move.userId} AND move_id = ${move.moveId}`;
      if (existing[0]) return { move: moveOf(existing[0]), created: false };
      const rows = await tx<MoveRow[]>`
        SELECT ${tx.unsafe(MOVE_COLUMNS)} FROM trade.user_venue_agent_moves
        WHERE user_id = ${move.userId} AND account_id = ${move.accountId}`;
      check(accountOf(locked[0]), rows.map(moveOf));
      await tx`
        INSERT INTO trade.user_venue_agent_moves (user_id, account_id, move_id, direction, amount, state, created_at)
        VALUES (${move.userId}, ${move.accountId}, ${move.moveId}, ${move.direction}, ${formatAmount(move.amount)}, ${move.state}, ${move.createdAt})`;
      return { move, created: true };
    });
  }

  async settleMove(userId: string, moveId: string, state: 'done' | 'refused') {
    await this.sql`
      UPDATE trade.user_venue_agent_moves SET state = ${state}
      WHERE user_id = ${userId} AND move_id = ${moveId} AND state = 'pending'`;
  }
}
