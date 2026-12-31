import { formatAmount, type Amount } from '@intafaced/ledger-client/money';

export type LiveRunState = 'signing' | 'running' | 'unknown' | 'stopped' | 'flat' | 'ended' | 'abandoned';

export type LiveRunEndReason =
  | 'user_stop'
  | 'liquidated'
  | 'attempts_exhausted'
  | 'account_frozen'
  /** A run that trades on signals (`signal-runs.ts`): it reached a limit, stood without a stop, broke, or nobody ran it for too long. */
  | 'daily_loss'
  | 'total_loss'
  | 'unprotected'
  | 'person_daily_loss'
  | 'strategy_failed'
  | 'day_unread'
  | 'service_away'
  | 'trader_over'
  | 'trader_unread'
  | 'end_time';

export type LiveRunPermission = 'signing' | 'active' | 'revoked';

export type LiveRunStatePolicy = 'keep' | 'drop';

export interface LiveRunPlanBlock {
  readonly side: 'buy' | 'sell';
  readonly symbol: string;
  readonly qty: Amount;
}

export interface LiveRunRecord {
  readonly userId: string;
  readonly runId: string;
  readonly strategyId: string;
  readonly strategyVersion: number;
  readonly strategyName: string;
  readonly venueId: string;
  readonly region: string;
  readonly owner: string;
  readonly subAccount: string;
  readonly agentAddress: string;
  readonly asset: string;
  readonly cap: Amount;
  readonly plan: readonly LiveRunPlanBlock[];
  readonly restartAttempts: number;
  readonly statePolicy: LiveRunStatePolicy;
  readonly liveControl: boolean;
  readonly state: LiveRunState;
  readonly endReason: LiveRunEndReason | null;
  readonly permission: LiveRunPermission;
  /** Until when the exchange takes what it signs. Null: it never began. */
  readonly permissionUntil: Date | null;
  /** The how manieth permission this is: 0 is the one it began with. Each has a key of its own. */
  readonly permissionNo: number;
  readonly restarts: number;
  readonly nextSeq: number;
  readonly strategyState: { readonly ticks: number };
  readonly heartbeatAt: Date | null;
  readonly createdAt: Date;
  readonly startedAt: Date | null;
  readonly stoppedAt: Date | null;
  readonly stopSeq: number | null;
}

export type LiveOrderKind = 'strategy' | 'manual' | 'liquidate';
export type LiveOrderState = 'admitted' | 'accepted' | 'refused' | 'unknown';

export interface LiveOrderRecord {
  readonly userId: string;
  readonly runId: string;
  readonly seq: number;
  readonly actionKey: string;
  readonly kind: LiveOrderKind;
  readonly block: number | null;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly type: 'market' | 'limit';
  readonly size: Amount;
  readonly price: Amount;
  readonly reduceOnly: boolean;
  readonly state: LiveOrderState;
  readonly createdAt: Date;
}

export interface LiveRunEvent {
  readonly n: number;
  readonly at: Date;
  readonly kind: string;
  readonly detail: string;
}

export type LiveRunPatch = Partial<
  Pick<
    LiveRunRecord,
    | 'state'
    | 'endReason'
    | 'agentAddress'
    | 'permission'
    | 'permissionUntil'
    | 'permissionNo'
    | 'restarts'
    | 'strategyState'
    | 'heartbeatAt'
    | 'startedAt'
    | 'stoppedAt'
    | 'stopSeq'
  >
>;

export interface LiveRunStore {
  find(userId: string, runId: string): Promise<LiveRunRecord | null>;
  listForUser(userId: string): Promise<readonly LiveRunRecord[]>;
  listActive(): Promise<readonly LiveRunRecord[]>;
  insertOnce(run: LiveRunRecord): Promise<LiveRunRecord>;
  move(userId: string, runId: string, from: readonly LiveRunState[], patch: LiveRunPatch): Promise<{ run: LiveRunRecord; moved: boolean }>;
  beat(userId: string, runId: string, at: Date, strategyState: { readonly ticks: number }): Promise<boolean>;
  admitOrder(
    order: LiveOrderRecord,
    states: readonly LiveRunState[],
  ): Promise<{ admitted: LiveOrderRecord } | { existing: LiveOrderRecord } | { refused: 'seq' | 'state'; run: LiveRunRecord }>;
  orders(userId: string, runId: string): Promise<readonly LiveOrderRecord[]>;
  setOrderState(userId: string, runId: string, seq: number, state: LiveOrderState): Promise<void>;
  log(userId: string, runId: string, at: Date, kind: string, detail: string): Promise<void>;
  events(userId: string, runId: string): Promise<readonly LiveRunEvent[]>;
}

export const liveOrderKey = (runId: string, seq: number) => `algo:order:${runId}:${seq}`;
export const liveLiquidateKey = (runId: string, seq: number) => `algo:liquidate:${runId}:${seq}`;
export const liveStopKey = (runId: string, seq: number) => `algo:stop:${runId}:${seq}`;
export const liveApproveKey = (strategyId: string, runId: string) => `algo:deploy:${strategyId}:${runId}:approve`;
/** The one after it, and so on: `algo:deploy:<strategy>:<run>:approve:<no>`. */
export const liveRenewKey = (strategyId: string, runId: string, no: number) => `${liveApproveKey(strategyId, runId)}:${no}`;
export const liveFundKey = (strategyId: string, runId: string, seq = 1) => `algo:fund:${strategyId}:${runId}:${seq}`;

export class InMemoryLiveRunStore implements LiveRunStore {
  private readonly runs = new Map<string, LiveRunRecord>();
  private readonly orderRows = new Map<string, LiveOrderRecord[]>();
  private readonly eventRows = new Map<string, LiveRunEvent[]>();

  private id(userId: string, runId: string) {
    return `${userId}:${runId}`;
  }

  async find(userId: string, runId: string) {
    return this.runs.get(this.id(userId, runId)) ?? null;
  }

  async listForUser(userId: string) {
    return [...this.runs.values()]
      .filter((r) => r.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.runId < b.runId ? -1 : 1));
  }

  async listActive() {
    return [...this.runs.values()].filter((r) => r.state === 'running' || r.state === 'unknown');
  }

  async insertOnce(run: LiveRunRecord) {
    const k = this.id(run.userId, run.runId);
    const existing = this.runs.get(k);
    if (existing) return existing;
    if ([...this.runs.values()].some((r) => r.agentAddress === run.agentAddress)) throw new Error('agent address reused');
    this.runs.set(k, run);
    return run;
  }

  async move(userId: string, runId: string, from: readonly LiveRunState[], patch: LiveRunPatch) {
    const k = this.id(userId, runId);
    const run = this.runs.get(k);
    if (!run) throw new Error(`no live run ${runId}`);
    if (!from.includes(run.state)) return { run, moved: false };
    const next = { ...run, ...patch };
    this.runs.set(k, next);
    return { run: next, moved: true };
  }

  async beat(userId: string, runId: string, at: Date, strategyState: { readonly ticks: number }) {
    const k = this.id(userId, runId);
    const run = this.runs.get(k);
    if (!run || run.state !== 'running') return false;
    this.runs.set(k, { ...run, heartbeatAt: at, strategyState });
    return true;
  }

  async admitOrder(order: LiveOrderRecord, states: readonly LiveRunState[]) {
    const k = this.id(order.userId, order.runId);
    const run = this.runs.get(k);
    if (!run) throw new Error(`no live run ${order.runId}`);
    const rows = this.orderRows.get(k) ?? [];
    const existing = rows.find((o) => o.actionKey === order.actionKey);
    if (existing) return { existing };
    if (!states.includes(run.state)) return { refused: 'state' as const, run };
    if (order.seq !== run.nextSeq) return { refused: 'seq' as const, run };
    rows.push(order);
    this.orderRows.set(k, rows);
    this.runs.set(k, { ...run, nextSeq: run.nextSeq + 1 });
    return { admitted: order };
  }

  async orders(userId: string, runId: string) {
    return [...(this.orderRows.get(this.id(userId, runId)) ?? [])].sort((a, b) => a.seq - b.seq);
  }

  async setOrderState(userId: string, runId: string, seq: number, state: LiveOrderState) {
    const rows = this.orderRows.get(this.id(userId, runId)) ?? [];
    const i = rows.findIndex((o) => o.seq === seq);
    if (i >= 0) rows[i] = { ...rows[i]!, state };
  }

  async log(userId: string, runId: string, at: Date, kind: string, detail: string) {
    const k = this.id(userId, runId);
    const rows = this.eventRows.get(k) ?? [];
    rows.push({ n: rows.length + 1, at, kind, detail });
    this.eventRows.set(k, rows);
  }

  async events(userId: string, runId: string) {
    return [...(this.eventRows.get(this.id(userId, runId)) ?? [])];
  }
}

export const planOnWire = (plan: readonly LiveRunPlanBlock[]) =>
  plan.map((b) => ({ side: b.side, symbol: b.symbol, qty: formatAmount(b.qty) }));
