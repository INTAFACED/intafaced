import { createHash } from 'node:crypto';
import {
  POST_IN_FLIGHT_BOUND_SECONDS,
  LedgerError,
  classifyPostOutcome,
  formatAmount,
  provesPostNotCommitted,
  refusedWith,
  parseAmount,
  type PostRequest,
} from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall, type RecipePoster } from '@intafaced/ledger-client/post-recipe';
import type {
  StaffHold,
  StaffHoldConfirmInput,
  StaffHoldList,
  StaffHoldPlaceInput,
  StaffHoldReleaseInput,
  StaffHoldResult,
  StaffHoldState,
} from '@intafaced/contracts';
import { asAssetId } from '@intafaced/contracts/asset-id';
import {
  STAFF_HOLD_TARGET_SERVICE,
  normaliseStaffHoldAmount,
  staffHoldConfirmFields,
  staffHoldReleaseFields,
  staffHoldTargetId,
} from '@intafaced/contracts/ops-staff-holds';
import {
  OPS_IDEMPOTENCY_CONFLICT,
  OpsError,
  STAFF_HOLD_AMOUNT_EXCEEDS_REMAINING,
  STAFF_HOLD_CONFIRM_ACCOUNT_UNSET,
  STAFF_HOLD_EXPIRY_TOO_LONG,
  STAFF_HOLD_EXPIRY_UNSET,
  STAFF_HOLD_LEDGER_UNCONFIGURED,
  STAFF_HOLD_NOT_FOUND,
  STAFF_HOLD_STATE_ILLEGAL,
  STAFF_HOLD_STORAGE_UNCONFIGURED,
} from '../codes.js';
import { consumeFounderApproval, type ApprovalConsumer } from '../operator-desks.js';
import {
  expiryBlocked,
  retryDue,
  type AttemptOutcome,
  type HoldRow,
  type LockedHold,
  type MovementRow,
  type StaffHoldStore,
} from './store.js';

export interface StaffHoldLedgerKey {
  readonly txId: string;
  readonly module: string;
  readonly reason: string;
}

export interface StaffHoldLedger extends RecipePoster {
  findByKey(idempotencyKey: string): Promise<StaffHoldLedgerKey | null>;
}

export interface StaffHoldSettings {
  readonly confirmAccount: string | null;
  readonly expiryMaxHours: number | null;
}

export interface StaffHoldDeskDeps {
  readonly store: StaffHoldStore | undefined;
  readonly ledger: StaffHoldLedger | undefined;
  readonly approvals: ApprovalConsumer | undefined;
  readonly settings: StaffHoldSettings;
  readonly now: () => Date;
  readonly onWorkerError?: (holdNo: string, err: unknown) => void;
}

const LEDGER_POST_LOST = 'ledger.post_lost' as const;
const LEDGER_POST_UNSENT = 'ledger.post_unsent' as const;
const LEDGER_KEY_TAKEN = 'ledger.idempotency_conflict' as const;

const LOST_RECHECK_FOR_MS = 24 * 3_600_000;
const LOST_RECHECK_EVERY_MS = 10 * 60_000;

const HOLDING: readonly StaffHoldState[] = ['active', 'partially_released'];

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const inFlight = (movements: readonly MovementRow[]) => movements.some((m) => m.status === 'settling' || m.status === 'pending_retry');
const inDoubt = (m: MovementRow) => m.status === 'settling' && (m.uncertain || m.attempts > 0);
const isLost = (m: MovementRow) => m.status === 'refused' && m.code === LEDGER_POST_LOST && m.uncertain;
const isOwnPost = (found: StaffHoldLedgerKey, request: PostRequest) => found.module === request.module && found.reason === request.reason;

function view(hold: HoldRow, movements: readonly MovementRow[]): StaffHold {
  return {
    holdNo: hold.holdNo,
    userId: hold.userId,
    assetId: asAssetId(hold.assetId),
    amount: hold.amount,
    remaining: hold.remaining,
    state: hold.state,
    reason: hold.reason,
    expiresAt: hold.expiresAt,
    placedBy: hold.placedBy,
    placedAt: hold.placedAt,
    movements: movements.map((m) => ({
      kind: m.kind,
      no: m.no,
      amount: m.amount,
      status: m.status,
      cause: m.cause,
      idempotencyKey: m.ledgerKey,
      requesterId: m.requesterId,
      approverId: m.approverId,
      txId: m.txId,
      code: m.code,
      at: m.at,
    })),
  };
}

function afterPosted(hold: HoldRow, movement: MovementRow, late = false): { remaining: string; state: StaffHoldState } {
  if (movement.kind === 'place') return { remaining: late ? movement.amount : hold.remaining, state: 'active' };
  const left = parseAmount(hold.remaining) - parseAmount(movement.amount);
  const remaining = formatAmount(left < 0n ? 0n : left);
  if (movement.kind === 'confirm') return { remaining, state: 'confirmed' };
  if (left > 0n) return { remaining, state: 'partially_released' };
  return { remaining, state: movement.cause === 'expiry' ? 'expired' : 'released' };
}

export class StaffHoldDesk {
  constructor(private readonly deps: StaffHoldDeskDeps) {}

  private store(): StaffHoldStore {
    if (!this.deps.store)
      throw new OpsError(
        STAFF_HOLD_STORAGE_UNCONFIGURED,
        'No durable storage is configured for staff holds, so none can be read or placed.',
      );
    return this.deps.store;
  }

  private ledger(): StaffHoldLedger {
    if (!this.deps.ledger)
      throw new OpsError(
        STAFF_HOLD_LEDGER_UNCONFIGURED,
        'The ledger is not wired to this service, so nothing can be held, released or confirmed.',
      );
    return this.deps.ledger;
  }

  private iso(): string {
    return this.deps.now().toISOString();
  }

  async list(userId: string): Promise<StaffHoldList> {
    const rows = await this.store().list(userId);
    return {
      holds: rows.map((r) => view(r.hold, r.movements)),
      settings: { expiryMaxHours: this.deps.settings.expiryMaxHours, confirmAccountSet: this.deps.settings.confirmAccount !== null },
      asOf: this.iso(),
    };
  }

  async place(requesterId: string, input: StaffHoldPlaceInput): Promise<StaffHoldResult> {
    const store = this.store();
    this.ledger();
    const amount = normaliseStaffHoldAmount(input.amount);
    const hours = input.expiresInHours ?? null;
    const placeKey = `ops.hold.place:${input.idempotencyKey}`;
    const same = (h: HoldRow) =>
      h.userId === input.userId &&
      h.assetId === input.assetId &&
      h.amount === amount &&
      h.reason === input.reason &&
      h.placedBy === requesterId &&
      (h.expiresAt === null ? hours === null : hours !== null && Date.parse(h.expiresAt) - Date.parse(h.placedAt) === hours * 3_600_000);
    const prior = await store.findByRequestKey(placeKey);
    if (prior) {
      if (!same(prior.hold)) throw new OpsError(OPS_IDEMPOTENCY_CONFLICT, 'this key already placed a different hold');
      return this.finish(prior.hold.holdNo, placeKey, true);
    }
    if (hours !== null) {
      const max = this.deps.settings.expiryMaxHours;
      if (max === null)
        throw new OpsError(STAFF_HOLD_EXPIRY_UNSET, 'The owner has set no longest hold expiry, so a hold cannot be given one.');
      if (hours > max) throw new OpsError(STAFF_HOLD_EXPIRY_TOO_LONG, `A hold may expire in at most ${max} hours.`);
    }
    const now = this.deps.now();
    const placed = await store.placeIntent({
      placeKey,
      userId: input.userId,
      assetId: input.assetId,
      amount,
      reason: input.reason,
      expiresAt: hours === null ? null : new Date(now.getTime() + hours * 3_600_000).toISOString(),
      placedBy: requesterId,
      at: now.toISOString(),
    });
    if (!placed.created && !same(placed.hold)) throw new OpsError(OPS_IDEMPOTENCY_CONFLICT, 'this key already placed a different hold');
    return this.finish(placed.hold.holdNo, placed.movement.requestKey, !placed.created);
  }

  async release(requesterId: string, input: StaffHoldReleaseInput): Promise<StaffHoldResult> {
    this.ledger();
    const amount = normaliseStaffHoldAmount(input.amount);
    const requestKey = `ops.hold.release:${input.approvalId.trim()}`;
    return this.act(
      input.holdNo,
      requestKey,
      (m) => m.kind === 'release' && m.amount === amount,
      async (locked) => {
        if (parseAmount(amount) > parseAmount(locked.hold.remaining))
          throw new OpsError(STAFF_HOLD_AMOUNT_EXCEEDS_REMAINING, `Only ${locked.hold.remaining} ${locked.hold.assetId} is still held.`);
        const consumed = await consumeFounderApproval(this.deps.approvals, {
          approvalId: input.approvalId,
          operationId: input.operationId,
          requestId: `ops-hold:${sha(requestKey)}`,
          actionType: 'ops.hold.release',
          targetService: STAFF_HOLD_TARGET_SERVICE,
          targetId: staffHoldTargetId(input.holdNo),
          fields: staffHoldReleaseFields(input.holdNo, amount),
          requesterId,
        });
        return locked.addMovement({
          kind: 'release',
          amount,
          cause: 'approval',
          requestKey,
          approvalId: consumed.approvalId,
          requesterId: consumed.requesterId,
          approverId: consumed.approverId ?? null,
          expiresAt: null,
          confirmAccount: null,
          at: this.iso(),
          ledgerKey: (no) => `ops:hold-release:${input.holdNo}:${no}`,
        });
      },
    );
  }

  async confirm(requesterId: string, input: StaffHoldConfirmInput): Promise<StaffHoldResult> {
    this.ledger();
    const confirmAccount = this.deps.settings.confirmAccount;
    const requestKey = `ops.hold.confirm:${input.approvalId.trim()}`;
    return this.act(
      input.holdNo,
      requestKey,
      (m) => m.kind === 'confirm',
      async (locked) => {
        if (confirmAccount === null)
          throw new OpsError(
            STAFF_HOLD_CONFIRM_ACCOUNT_UNSET,
            'The owner has not named the account a confirmed hold moves to. Nothing was posted.',
          );
        const consumed = await consumeFounderApproval(this.deps.approvals, {
          approvalId: input.approvalId,
          operationId: input.operationId,
          requestId: `ops-hold:${sha(requestKey)}`,
          actionType: 'ops.hold.confirm',
          targetService: STAFF_HOLD_TARGET_SERVICE,
          targetId: staffHoldTargetId(input.holdNo),
          fields: staffHoldConfirmFields(input.holdNo),
          requesterId,
        });
        return locked.addMovement({
          kind: 'confirm',
          amount: locked.hold.remaining,
          cause: 'approval',
          requestKey,
          approvalId: consumed.approvalId,
          requesterId: consumed.requesterId,
          approverId: consumed.approverId ?? null,
          expiresAt: null,
          confirmAccount,
          at: this.iso(),
          ledgerKey: (no) => `ops:hold-confirm:${input.holdNo}:${no}`,
        });
      },
    );
  }

  get active(): boolean {
    return this.deps.store !== undefined && this.deps.ledger !== undefined;
  }

  async expireDue(limit = 20): Promise<number> {
    const store = this.store();
    this.ledger();
    let released = 0;
    for (const holdNo of await store.expired(this.iso(), limit)) {
      try {
        const movement = await store.lock(holdNo, async (locked) => {
          const { hold } = locked;
          if (!HOLDING.includes(hold.state) || hold.expiresAt === null || hold.expiresAt > this.iso()) return null;
          if (inFlight(locked.movements) || parseAmount(hold.remaining) <= 0n) return null;
          if (expiryBlocked(locked.movements)) return null;
          const n = locked.movements.filter((m) => m.cause === 'expiry').length + 1;
          return locked.addMovement({
            kind: 'release',
            amount: hold.remaining,
            cause: 'expiry',
            requestKey: `expiry:${holdNo}:${n}`,
            approvalId: null,
            requesterId: null,
            approverId: null,
            expiresAt: hold.expiresAt,
            confirmAccount: null,
            at: this.iso(),
            ledgerKey: (no) => `ops:hold-release:${holdNo}:${no}`,
          });
        });
        if (movement) {
          await this.drive(holdNo, movement.requestKey);
          released += 1;
        }
      } catch (err) {
        this.deps.onWorkerError?.(holdNo, err);
      }
    }
    return released;
  }

  async resolve(limit = 20): Promise<number> {
    const store = this.store();
    this.ledger();
    let settled = 0;
    for (const holdNo of await store.unsettled(this.iso(), limit)) {
      try {
        const found = await store.lock(holdNo, async (locked) => {
          const open = locked.movements.find((m) => m.status === 'settling' || m.status === 'pending_retry');
          if (!open) return null;
          await locked.check(open.requestKey, this.iso());
          return { hold: locked.hold, open };
        });
        if (!found) continue;
        const { hold, open } = found;
        if (inDoubt(open)) await this.readBack(hold, open);
        else if (retryDue(open, this.deps.now().getTime())) await this.drive(holdNo, open.requestKey);
        else continue;
        settled += 1;
      } catch (err) {
        this.deps.onWorkerError?.(holdNo, err);
      }
    }
    return settled;
  }

  async recheckLost(limit = 20): Promise<number> {
    const store = this.store();
    const ledger = this.ledger();
    const now = this.deps.now().getTime();
    const due = await store.lost(
      new Date(now - LOST_RECHECK_FOR_MS).toISOString(),
      new Date(now - LOST_RECHECK_EVERY_MS).toISOString(),
      limit,
    );
    let found = 0;
    for (const { holdNo, requestKey } of due) {
      try {
        const read = await store.lock(holdNo, async (locked) => {
          const m = locked.movements.find((r) => r.requestKey === requestKey);
          if (!m || !isLost(m)) return null;
          await locked.check(requestKey, this.iso());
          return { request: this.request(locked.hold, m), m };
        });
        if (!read) continue;
        const booked = await ledger.findByKey(read.m.ledgerKey);
        if (!booked) continue;
        const outcome: Omit<AttemptOutcome, 'at'> = isOwnPost(booked, read.request)
          ? { status: 'posted', uncertain: true, txId: booked.txId, code: null }
          : { status: 'refused', uncertain: true, txId: null, code: LEDGER_KEY_TAKEN };
        await this.record(holdNo, requestKey, outcome, undefined, true);
        if (outcome.status === 'posted') found += 1;
      } catch (err) {
        this.deps.onWorkerError?.(holdNo, err);
      }
    }
    return found;
  }

  private async act(
    holdNo: string,
    requestKey: string,
    sameRequest: (m: MovementRow) => boolean,
    write: (locked: LockedHold) => Promise<MovementRow>,
  ): Promise<StaffHoldResult> {
    const store = this.store();
    const stored = await store.lock(holdNo, async (locked) => {
      const prior = locked.movements.find((m) => m.requestKey === requestKey);
      if (prior) {
        if (!sameRequest(prior))
          throw new OpsError(OPS_IDEMPOTENCY_CONFLICT, 'this approval was already used for a different action on the hold');
        return { movement: prior, replay: true };
      }
      if (!HOLDING.includes(locked.hold.state))
        throw new OpsError(
          STAFF_HOLD_STATE_ILLEGAL,
          `The hold is ${locked.hold.state.replace(/_/g, ' ')}; nothing is left to release or confirm.`,
        );
      if (inFlight(locked.movements))
        throw new OpsError(STAFF_HOLD_STATE_ILLEGAL, 'Another action on this hold is still settling with the ledger. Read the hold again.');
      return { movement: await write(locked), replay: false };
    });
    if (stored === null) {
      if (await store.findByRequestKey(requestKey))
        throw new OpsError(OPS_IDEMPOTENCY_CONFLICT, 'this approval was already used on another hold');
      throw new OpsError(STAFF_HOLD_NOT_FOUND, `No hold has number ${holdNo}.`);
    }
    return this.finish(holdNo, stored.movement.requestKey, stored.replay);
  }

  private async finish(holdNo: string, requestKey: string, replay: boolean): Promise<StaffHoldResult> {
    const found = await this.store().findByRequestKey(requestKey);
    const open = found && (found.movement.status === 'settling' || found.movement.status === 'pending_retry');
    if (open && !inDoubt(found.movement) && retryDue(found.movement, this.deps.now().getTime())) {
      await this.drive(holdNo, requestKey);
    }
    const after = await this.store().lock(holdNo, async (locked) => ({
      hold: locked.hold,
      movements: locked.movements,
      movement: locked.movements.find((m) => m.requestKey === requestKey)!,
    }));
    if (!after) throw new OpsError(STAFF_HOLD_NOT_FOUND, `No hold has number ${holdNo}.`);
    const { movement } = after;
    if (movement.status === 'refused')
      throw new OpsError((movement.code ?? LEDGER_POST_LOST) as `ledger.${string}`, `The ledger refused the post (${movement.code}).`);
    const outcome = movement.status === 'posted' ? (replay ? 'replayed' : 'done') : 'settling';
    return { hold: view(after.hold, after.movements), outcome };
  }

  private call(hold: HoldRow, m: MovementRow): PostRecipeCall {
    const base = { holdNo: hold.holdNo, userId: hold.userId, assetId: hold.assetId, amount: m.amount };
    if (m.kind === 'place') return { recipe: 'staffHoldPlace', input: base };
    if (m.kind === 'release') {
      const cause =
        m.cause === 'expiry'
          ? { kind: 'expiry' as const, expiresAt: m.expiresAt ?? '' }
          : { kind: 'approval' as const, approvalId: m.approvalId ?? '' };
      return { recipe: 'staffHoldRelease', input: { ...base, releaseNo: m.no, cause } };
    }
    return {
      recipe: 'staffHoldConfirm',
      input: { ...base, attempt: m.no, approvalId: m.approvalId ?? '', confirmAccount: m.confirmAccount ?? '', heldRemaining: m.amount },
    };
  }

  private checkedCall(hold: HoldRow, m: MovementRow): PostRecipeCall {
    const call = this.call(hold, m);
    postRecipeRequest(call);
    return call;
  }

  private request(hold: HoldRow, m: MovementRow): PostRequest {
    return postRecipeRequest(this.call(hold, m)).request;
  }

  private async drive(holdNo: string, requestKey: string): Promise<void> {
    const store = this.store();
    const ledger = this.ledger();
    const sent = await store.lock(holdNo, async (locked) => {
      const m = locked.movements.find((r) => r.requestKey === requestKey);
      if (!m || (m.status !== 'settling' && m.status !== 'pending_retry') || inDoubt(m)) return null;
      await locked.attempt(requestKey, this.iso());
      return { call: this.checkedCall(locked.hold, m), uncertain: m.uncertain };
    });
    if (!sent) return;
    let outcome: Omit<AttemptOutcome, 'at'>;
    try {
      const tx = await ledger.postRecipe(sent.call);
      outcome = { status: 'posted', uncertain: sent.uncertain, txId: tx.id, code: null };
    } catch (err) {
      const unsent = classifyPostOutcome(err, { singleAttempt: true }) === 'unsent';
      if (sent.uncertain || !provesPostNotCommitted(err, { singleAttempt: true })) {
        outcome = { status: 'settling', uncertain: true, txId: null, code: null };
      } else if (unsent || refusedWith(err, ['ledger.frozen'], { singleAttempt: true })) {
        outcome = { status: 'pending_retry', uncertain: false, txId: null, code: unsent ? LEDGER_POST_UNSENT : 'ledger.frozen' };
      } else {
        outcome = { status: 'refused', uncertain: false, txId: null, code: err instanceof LedgerError ? err.code : LEDGER_POST_LOST };
      }
    }
    await this.record(holdNo, requestKey, outcome);
  }

  private async readBack(hold: HoldRow, open: MovementRow): Promise<void> {
    const holdNo = hold.holdNo;
    const booked = await this.ledger().findByKey(open.ledgerKey);
    if (booked) {
      if (!isOwnPost(booked, this.request(hold, open))) {
        await this.record(
          holdNo,
          open.requestKey,
          { status: 'refused', uncertain: true, txId: null, code: LEDGER_KEY_TAKEN },
          open.attempts,
        );
        return;
      }
      await this.record(holdNo, open.requestKey, { status: 'posted', uncertain: true, txId: booked.txId, code: null });
      return;
    }
    const sentAt = Date.parse(open.lastAttemptAt ?? open.at);
    if (sentAt + POST_IN_FLIGHT_BOUND_SECONDS * 1000 > this.deps.now().getTime()) return;
    await this.record(holdNo, open.requestKey, { status: 'refused', uncertain: true, txId: null, code: LEDGER_POST_LOST }, open.attempts);
  }

  private async record(
    holdNo: string,
    requestKey: string,
    outcome: Omit<AttemptOutcome, 'at'>,
    sentTimes?: number,
    late = false,
  ): Promise<void> {
    await this.store().lock(holdNo, async (locked) => {
      const m = locked.movements.find((r) => r.requestKey === requestKey);
      if (!m) return;
      if (late ? !isLost(m) : m.status !== 'settling' && m.status !== 'pending_retry') return;
      if (sentTimes !== undefined && m.attempts !== sentTimes) return;
      const at = this.iso();
      if (outcome.status === 'posted') {
        await locked.settle(requestKey, { ...outcome, at }, afterPosted(locked.hold, m, late));
      } else if (outcome.status === 'refused' && m.kind === 'place' && !late) {
        await locked.settle(requestKey, { ...outcome, at }, { remaining: '0', state: 'refused' });
      } else {
        await locked.settle(requestKey, { ...outcome, at }, { remaining: locked.hold.remaining, state: locked.hold.state });
      }
    });
  }
}
