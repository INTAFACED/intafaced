import { type Amount, type EntryInput, type PostRequest } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { futuresLossCall, futuresReleaseCall } from './close-calls.js';

export type RungKind = 'partial' | 'closing' | 'matched';
export type RungState = 'planned' | 'posted' | 'applied' | 'abandoned' | 'resolved';

export interface RungPlan {
  calls: PostRecipeCall[];
  bodiesNotCalls?: string[];
  sizeClosed: Amount;
  marginRemaining: Amount;
  marginTaken: Amount;
  releaseShort: Amount;
  lossShort: Amount;
  reason: string;
  fromInsurance: Amount;
  marginAsset: string;
  markPrice?: Amount;
  fee?: Amount;
  feeState?: 'fee_unset' | 'ledger_job_pending';
  plannedFee?: Amount;
}

export interface RungRecord {
  rungId: string;
  positionId: string;
  liquidationId: string;
  kind: RungKind;
  fromSize: Amount;
  fromMargin: Amount;
  plan: RungPlan;
  state: RungState;
  planVersion: number;
  marginDrift: Amount;
}

export interface BeginRungInput {
  rungId: string;
  positionId: string;
  liquidationId: string;
  kind: RungKind;
  fromSize: Amount;
  fromMargin: Amount;
  plan: RungPlan;
}

export type BeginRungResult =
  | { status: 'created'; rung: RungRecord }
  | { status: 'live'; rung: RungRecord }
  | { status: 'changed' };

export interface RungAlert {
  code: 'trade.liquidation_margin_drift' | 'trade.liquidation_margin_clipped';
  amount: Amount;
}

export type ApplyRungResult =
  | { status: 'applied'; alert?: RungAlert }
  | { status: 'already_applied' }
  | { status: 'abandoned'; reason: 'row_changed' | 'row_missing' | 'reduction_no_op' }
  | { status: 'not_live' };

export interface LiquidationRungStore {
  findLive(positionId: string): Promise<RungRecord | null>;
  begin(input: BeginRungInput): Promise<BeginRungResult>;
  markPosted(rungId: string): Promise<void>;
  amendPlan(rungId: string, plan: RungPlan, expectedVersion: number): Promise<number | null>;
  apply(positionId: string, rungId: string): Promise<ApplyRungResult>;
  finishMatched(positionId: string, rungId: string): Promise<'applied' | 'already_applied' | 'not_live'>;
  isParked(positionId: string): Promise<boolean>;
  listUnannounced(limit: number): Promise<RungRecord[]>;
  markAnnounced(rungId: string): Promise<void>;
}

export type RungIdFactory = () => string;

export interface EncodedRungPlan {
  calls?: PostRecipeCall[];
  recipes?: (Omit<PostRequest, 'entries'> & {
    entries: { account: EntryInput['account']; direction: EntryInput['direction']; amount: string }[];
  })[];
  bodiesNotCalls?: string[];
  sizeClosed: string;
  marginRemaining: string;
  marginTaken: string;
  releaseShort: string;
  lossShort: string;
  reason: string;
  fromInsurance: string;
  marginAsset: string;
  markPrice?: string;
  fee?: string;
  feeState?: string;
  plannedFee?: string;
}

export const RUNG_BODY_NOT_A_CALL = 'trade.liquidation_rung_body_not_a_call' as const;

export function encodeRungPlan(plan: RungPlan): EncodedRungPlan {
  return {
    calls: [...plan.calls],
    recipes: plan.calls.map((c) => {
      const built = postRecipeRequest(c).request;
      return { ...built, entries: built.entries.map((e) => ({ account: e.account, direction: e.direction, amount: e.amount.toString() })) };
    }),
    ...(plan.bodiesNotCalls?.length ? { bodiesNotCalls: [...plan.bodiesNotCalls] } : {}),
    sizeClosed: plan.sizeClosed.toString(),
    marginRemaining: plan.marginRemaining.toString(),
    marginTaken: plan.marginTaken.toString(),
    releaseShort: plan.releaseShort.toString(),
    lossShort: plan.lossShort.toString(),
    reason: plan.reason,
    fromInsurance: plan.fromInsurance.toString(),
    marginAsset: plan.marginAsset,
    ...(plan.markPrice != null ? { markPrice: plan.markPrice.toString() } : {}),
    ...(plan.fee != null ? { fee: plan.fee.toString() } : {}),
    ...(plan.feeState != null ? { feeState: plan.feeState } : {}),
    ...(plan.plannedFee != null ? { plannedFee: plan.plannedFee.toString() } : {}),
  };
}

export function decodeRungPlan(encoded: EncodedRungPlan, ownerId?: string): RungPlan {
  const stored = encoded.calls
    ? []
    : (encoded.recipes ?? []).map((body) => ({ key: body.idempotencyKey, call: callOfStoredBody(body, encoded.marginAsset, ownerId) }));
  const notCalls = [...(encoded.bodiesNotCalls ?? []), ...stored.flatMap((s) => (s.call ? [] : [s.key]))];
  return {
    calls: encoded.calls ?? stored.flatMap((s) => (s.call ? [s.call] : [])),
    ...(notCalls.length > 0 ? { bodiesNotCalls: notCalls } : {}),
    sizeClosed: BigInt(encoded.sizeClosed),
    marginRemaining: BigInt(encoded.marginRemaining),
    marginTaken: BigInt(encoded.marginTaken),
    releaseShort: BigInt(encoded.releaseShort ?? '0'),
    lossShort: BigInt(encoded.lossShort ?? '0'),
    reason: encoded.reason,
    fromInsurance: BigInt(encoded.fromInsurance),
    marginAsset: encoded.marginAsset,
    ...(encoded.markPrice != null ? { markPrice: BigInt(encoded.markPrice) } : {}),
    ...(encoded.fee != null ? { fee: BigInt(encoded.fee) } : {}),
    ...(encoded.feeState === 'fee_unset' || encoded.feeState === 'ledger_job_pending' ? { feeState: encoded.feeState } : {}),
    ...(encoded.plannedFee != null ? { plannedFee: BigInt(encoded.plannedFee) } : {}),
  };
}

type StoredBody = NonNullable<EncodedRungPlan['recipes']>[number];

function canonical(body: StoredBody | PostRequest): string {
  const sorted = (v: unknown): unknown =>
    typeof v === 'bigint'
      ? v.toString()
      : Array.isArray(v)
        ? v.map(sorted)
        : v !== null && typeof v === 'object'
          ? Object.fromEntries(
              Object.entries(v)
                .filter(([, x]) => x !== undefined)
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([k, x]) => [k, sorted(x)]),
            )
          : v;
  return JSON.stringify(sorted(body));
}

function callOfStoredBody(body: StoredBody, assetId: string, ownerId: string | undefined): PostRecipeCall | null {
  const amountOf = (direction: 'credit' | 'debit', kind: string): bigint | undefined => {
    const e = body.entries.find((x) => x.direction === direction && x.account.kind === kind);
    return e ? BigInt(e.amount) : undefined;
  };
  const user = body.entries.find((e) => e.account.ownerType === 'user')?.account.ownerId ?? ownerId;
  const positionId = typeof body.meta?.positionId === 'string' ? body.meta.positionId : undefined;
  let call: PostRecipeCall | undefined;
  try {
    if (user !== undefined && positionId !== undefined) {
      if (body.reason === 'futures.loss.realized' && body.idempotencyKey.startsWith('futures.loss:')) {
        call = futuresLossCall({
          lossId: body.idempotencyKey.slice('futures.loss:'.length),
          positionId,
          userId: user,
          assetId,
          fromMargin: amountOf('credit', 'collateral') ?? 0n,
          fromInsurance: BigInt(String(body.meta?.fromInsurance ?? '0')),
        });
      }
      const releasePrefix = `futures.margin.release:${positionId}:`;
      if (body.reason === 'futures.margin.release' && body.idempotencyKey.startsWith(releasePrefix)) {
        call = futuresReleaseCall({
          releaseId: body.idempotencyKey.slice(releasePrefix.length),
          positionId,
          userId: user,
          assetId,
          amount: amountOf('debit', 'available') ?? 0n,
        });
      }
    }
    if (call && canonical(postRecipeRequest(call).request) === canonical(body)) return call;
  } catch {
  }
  return null;
}

export interface RungRowBook {
  read(positionId: string): { status: 'open' | 'closed' | 'liquidated' | 'closing'; size: Amount; margin: Amount; userId?: string } | null;
  reduce(positionId: string, sizeClosed: Amount, newMargin: Amount): void;
  close(positionId: string): void;
}

export function memoryLiquidationRungStore(rows: RungRowBook): LiquidationRungStore & { all(): RungRecord[] } {
  type Entry = { rec: Omit<RungRecord, 'plan'>; plan: EncodedRungPlan; announced: boolean };
  const rungs = new Map<string, Entry>();
  const view = (e: Entry): RungRecord => ({ ...e.rec, plan: decodeRungPlan(e.plan, rows.read(e.rec.positionId)?.userId) });
  const live = (positionId: string) =>
    [...rungs.values()].find((e) => e.rec.positionId === positionId && (e.rec.state === 'planned' || e.rec.state === 'posted'));

  return {
    all: () => [...rungs.values()].map(view),
    async findLive(positionId) {
      const e = live(positionId);
      return e ? view(e) : null;
    },
    async begin(input) {
      const existing = live(input.positionId);
      if (existing) return { status: 'live', rung: view(existing) };
      const row = rows.read(input.positionId);
      if (!row || row.status !== 'open' || row.size !== input.fromSize || row.margin !== input.fromMargin) return { status: 'changed' };
      const entry: Entry = {
        rec: {
          rungId: input.rungId,
          positionId: input.positionId,
          liquidationId: input.liquidationId,
          kind: input.kind,
          fromSize: input.fromSize,
          fromMargin: input.fromMargin,
          state: 'planned',
          planVersion: 0,
          marginDrift: 0n,
        },
        plan: encodeRungPlan(input.plan),
        announced: false,
      };
      rungs.set(input.rungId, entry);
      return { status: 'created', rung: view(entry) };
    },
    async markPosted(rungId) {
      const e = rungs.get(rungId);
      if (e && e.rec.state === 'planned') e.rec.state = 'posted';
    },
    async amendPlan(rungId, plan, expectedVersion) {
      const e = rungs.get(rungId);
      if (!e || e.rec.state !== 'planned' || e.rec.planVersion !== expectedVersion) return null;
      e.plan = encodeRungPlan(plan);
      e.rec.planVersion += 1;
      return e.rec.planVersion;
    },
    async apply(positionId, rungId) {
      const e = rungs.get(rungId);
      if (!e || e.rec.positionId !== positionId) return { status: 'not_live' };
      if (e.rec.state === 'applied') return { status: 'already_applied' };
      if (e.rec.state === 'abandoned' || e.rec.state === 'resolved') return { status: 'not_live' };
      const abandon = (reason: 'row_changed' | 'row_missing' | 'reduction_no_op'): ApplyRungResult => {
        e.rec.state = 'abandoned';
        return { status: 'abandoned', reason };
      };
      if (e.rec.kind === 'matched') throw new Error(`rung ${rungId} is worked in the book: finish it with finishMatched, never apply`);
      const row = rows.read(positionId);
      if (!row) return abandon('row_missing');
      if (row.status !== 'open') return abandon('row_changed');
      const plan = decodeRungPlan(e.plan);
      if (e.rec.kind === 'partial') {
        if (plan.sizeClosed <= 0n || row.size <= plan.sizeClosed) return abandon('reduction_no_op');
        const margin = row.margin - plan.marginTaken;
        rows.reduce(positionId, plan.sizeClosed, margin < 0n ? 0n : margin);
        if (margin < 0n) {
          e.rec.marginDrift = margin;
          e.rec.state = 'applied';
          return { status: 'applied', alert: { code: 'trade.liquidation_margin_clipped', amount: margin } };
        }
      } else {
        if (row.size !== e.rec.fromSize) return abandon('row_changed');
        rows.close(positionId);
        const drift = row.margin - e.rec.fromMargin;
        if (drift !== 0n) {
          e.rec.marginDrift = drift;
          e.rec.state = 'applied';
          return { status: 'applied', alert: { code: 'trade.liquidation_margin_drift', amount: drift } };
        }
      }
      e.rec.state = 'applied';
      return { status: 'applied' };
    },
    async finishMatched(positionId, rungId) {
      const e = rungs.get(rungId);
      if (!e || e.rec.positionId !== positionId) return 'not_live';
      if (e.rec.kind !== 'matched')
        throw new Error(`rung ${rungId} is ${e.rec.kind}: only a matched rung is finished without moving the row`);
      if (e.rec.state === 'applied') return 'already_applied';
      if (e.rec.state !== 'planned' && e.rec.state !== 'posted') return 'not_live';
      e.rec.state = 'applied';
      return 'applied';
    },
    async isParked(positionId) {
      const mine = [...rungs.values()].filter((e) => e.rec.positionId === positionId);
      return mine.length > 0 && mine[mine.length - 1]!.rec.state === 'abandoned';
    },
    async listUnannounced(limit) {
      return [...rungs.values()]
        .filter((e) => e.rec.kind === 'closing' && e.rec.state === 'applied' && !e.announced)
        .slice(0, limit)
        .map(view);
    },
    async markAnnounced(rungId) {
      const e = rungs.get(rungId);
      if (e) e.announced = true;
    },
  };
}
