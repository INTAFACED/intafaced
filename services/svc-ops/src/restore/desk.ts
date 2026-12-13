import type { JointWatermark, RestoreStep, RestoreStepDetail } from '@intafaced/contracts';
import { jointWatermark, nextRestoreStep, RESTORE_SERVICES, RESTORE_STEPS } from '@intafaced/contracts/ops-restore-watermarks';
import {
  assertIdempotencyKey,
  archivePosture,
  consumeFounderApproval,
  type ApprovalConsumer,
  type WatermarkStamp,
} from '../operator-desks.js';
import {
  OPS_RESTORE_ARCHIVE_UNCONFIGURED,
  OPS_RESTORE_RUN_NOT_FOUND,
  OPS_RESTORE_STEP_OUT_OF_ORDER,
  OPS_RESTORE_TARGET_UNSET,
  OPS_RESTORE_WATERMARKS_DISAGREE,
  OpsError,
  type OpsRefuseCode,
} from '../codes.js';
import type { RestoreStampStore } from '../restore-store.js';
import { runFingerprint, type RestoreOutboxEntry, type RestoreRun, type RestoreRunStore, type RestoreStepRow } from './run-store.js';
import type { PlatformHalt, PlatformHaltReader } from './platform-halt.js';
import type { WatermarkReader, WatermarkReadResult } from './watermark-reader.js';

export interface RestoreDeskDeps {
  readonly store: RestoreRunStore;
  readonly stamps: RestoreStampStore;
  readonly reader: WatermarkReader;
  readonly halt: PlatformHaltReader;
  readonly approvals: ApprovalConsumer | undefined;
  readonly archiveUrl: () => string | null | undefined;
  readonly target: () => string | null;
  readonly now: () => string;
}

export interface JointView {
  readonly joint: JointWatermark;
  readonly halt: PlatformHalt;
  readonly reads: ReadonlyArray<{ service: string; ok: boolean; code: string | null; message: string | null }>;
}

export interface RunView {
  readonly run: RestoreRun;
  readonly steps: readonly RestoreStepRow[];
  readonly restored: boolean;
  readonly next: RestoreStep | null;
  readonly finalizeOffered: boolean;
}

const approvalFields = (run: RestoreRun) => ({ restoreNo: run.restoreNo, cutOff: run.cutOff });

const stampService = (service: string) => service.replace(/^svc-/, '');

export function createRestoreDesk(deps: RestoreDeskDeps) {
  const { store } = deps;

  const requireArchive = () => {
    if (!archivePosture(deps.archiveUrl()).configured) {
      throw new OpsError(OPS_RESTORE_ARCHIVE_UNCONFIGURED, 'No joint-restore archive is configured. Nothing was started or recorded.');
    }
  };
  const requireTarget = () => {
    const target = deps.target();
    if (!target) {
      throw new OpsError(OPS_RESTORE_TARGET_UNSET, 'The owner has not set a restore storage target. Nothing is restored.');
    }
    return target;
  };
  const requireRun = async (restoreNo: string): Promise<RestoreRun> => {
    const run = await store.get(restoreNo);
    if (!run) throw new OpsError(OPS_RESTORE_RUN_NOT_FOUND, `No restore run ${restoreNo}.`);
    return run;
  };
  const doneSteps = (rows: readonly RestoreStepRow[]) => RESTORE_STEPS.filter((s) => rows.some((r) => r.step === s));

  async function refuse(run: RestoreRun, step: RestoreStep, actor: string, code: OpsRefuseCode, message: string): Promise<never> {
    await store.recordFailure(
      event('coreOpsRestoreFailed', `ops:restore:failed:${run.restoreNo}:${step}:${code}`, {
        restoreNo: run.restoreNo,
        actor,
        step,
        code,
        failedAt: deps.now(),
      }),
    );
    throw new OpsError(code, message);
  }

  async function requireHalted(run: RestoreRun, step: RestoreStep, actor: string): Promise<void> {
    const halt = await deps.halt.read();
    if (!halt.halted) {
      await refuse(run, step, actor, halt.code, `The stamps were not checked against the services because ${halt.message}`);
    }
  }

  async function haltedJoint(run: RestoreRun, step: RestoreStep, actor: string): Promise<JointView> {
    await requireHalted(run, step, actor);
    const live = await jointFor(run);
    if (!live.halt.halted) {
      await refuse(run, step, actor, live.halt.code, `The stamps were not checked against the services because ${live.halt.message}`);
    }
    if (!live.joint.agree) {
      const reasons = live.joint.services
        .filter((s) => !s.ok)
        .map((s) => `${s.service}: ${s.reason}`)
        .join(', ');
      await refuse(
        run,
        step,
        actor,
        OPS_RESTORE_WATERMARKS_DISAGREE,
        step === 'finalize' ? `Nothing was restored: ${reasons}.` : `The stamps and the services do not agree (${reasons}).`,
      );
    }
    return live;
  }

  async function jointFor(run: RestoreRun): Promise<JointView> {
    const [halt, stamps, results] = await Promise.all([
      deps.halt.read(),
      deps.stamps.list(),
      Promise.all(
        RESTORE_SERVICES.map(async (service): Promise<[string, WatermarkReadResult]> => [service, await deps.reader.read(service)]),
      ),
    ]);
    const oldestFirst: WatermarkStamp[] = [...stamps].reverse();
    const joint = jointWatermark({
      cutOff: run.cutOff,
      stamps: oldestFirst.map((s) => ({ service: stampService(s.service), watermark: s.watermark, integrity: s.integrity })),
      reads: results.flatMap(([, r]) => (r.ok ? [r.value] : [])),
    });
    return {
      joint,
      halt,
      reads: results.map(([service, r]) => ({ service, ok: r.ok, code: r.ok ? null : r.code, message: r.ok ? null : r.message })),
    };
  }

  const event = (name: RestoreOutboxEntry['event'], key: string, payload: Record<string, unknown>): RestoreOutboxEntry => ({
    event: name,
    idempotencyKey: key,
    payload,
    createdAt: deps.now(),
  });

  async function view(run: RestoreRun): Promise<RunView> {
    const steps = await store.steps(run.restoreNo);
    const done = doneSteps(steps);
    const next = nextRestoreStep(done);
    return {
      run,
      steps,
      restored: RESTORE_STEPS.every((s) => steps.some((r) => r.step === s)),
      next,
      finalizeOffered: next === 'finalize' && deps.target() !== null,
    };
  }

  return {
    async start(input: { restoreNo: string; cutOff: string; idempotencyKey: string; actor: string }): Promise<RunView> {
      requireArchive();
      requireTarget();
      const key = assertIdempotencyKey(input.idempotencyKey);
      const cut = new Date(input.cutOff);
      if (Number.isNaN(cut.getTime()))
        throw new OpsError(OPS_RESTORE_WATERMARKS_DISAGREE, 'The cut-off is not a date. Nothing was started.');
      const run: RestoreRun = { restoreNo: input.restoreNo, cutOff: cut.toISOString(), startedBy: input.actor, startedAt: deps.now() };
      const kept = await store.start(
        key,
        runFingerprint({ restoreNo: run.restoreNo, cutOff: run.cutOff }),
        run,
        event('coreOpsRestoreStarted', `ops:restore:started:${run.restoreNo}`, {
          restoreNo: run.restoreNo,
          actor: run.startedBy,
          cutOff: run.cutOff,
          startedAt: run.startedAt,
        }),
      );
      return view(kept);
    },

    async list(): Promise<readonly RestoreRun[]> {
      return store.list();
    },

    async get(restoreNo: string): Promise<RunView & { live: JointView }> {
      const run = await requireRun(restoreNo);
      const [base, live] = await Promise.all([view(run), jointFor(run)]);
      return { ...base, finalizeOffered: base.finalizeOffered && live.halt.halted, live };
    },

    async step(input: {
      restoreNo: string;
      step: Exclude<RestoreStep, 'finalize'>;
      idempotencyKey: string;
      actor: string;
    }): Promise<RunView> {
      requireArchive();
      const key = assertIdempotencyKey(input.idempotencyKey);
      const run = await requireRun(input.restoreNo);
      const body = { restoreNo: run.restoreNo, step: input.step };
      const fingerprint = runFingerprint(body);
      const before = await store.steps(run.restoreNo);
      const existing = before.find((r) => r.step === input.step);
      const expected = nextRestoreStep(doneSteps(before));
      if (!existing && expected !== input.step) {
        await store.recordFailure(
          event('coreOpsRestoreFailed', `ops:restore:failed:${run.restoreNo}:${input.step}`, {
            restoreNo: run.restoreNo,
            actor: input.actor,
            step: input.step,
            code: OPS_RESTORE_STEP_OUT_OF_ORDER,
            failedAt: deps.now(),
          }),
        );
        throw new OpsError(OPS_RESTORE_STEP_OUT_OF_ORDER, `The next step is ${expected ?? 'none (finished)'}, not ${input.step}.`);
      }
      let detail: RestoreStepDetail = { attested: true };
      if (!existing && input.step !== 'restore_clean') {
        const live = await haltedJoint(run, input.step, input.actor);
        detail = { attested: true, joint: live.joint };
        await requireHalted(run, input.step, input.actor);
      }
      await store.appendStep(
        key,
        fingerprint,
        { restoreNo: run.restoreNo, step: input.step, actor: input.actor, approverId: null, detail, at: deps.now() },
        null,
      );
      return view(run);
    },

    async finalize(input: {
      restoreNo: string;
      idempotencyKey: string;
      approvalId: string;
      operationId: string;
      actor: string;
    }): Promise<RunView> {
      requireArchive();
      requireTarget();
      const key = assertIdempotencyKey(input.idempotencyKey);
      const run = await requireRun(input.restoreNo);
      const before = await store.steps(run.restoreNo);
      const stored = before.find((r) => r.step === 'finalize');
      if (stored) {
        await store.appendStep(
          key,
          runFingerprint({ restoreNo: run.restoreNo, step: 'finalize', approvalId: input.approvalId, operationId: input.operationId }),
          stored,
          null,
        );
        return view(run);
      }
      const expected = nextRestoreStep(doneSteps(before));
      if (expected !== 'finalize') {
        throw new OpsError(OPS_RESTORE_STEP_OUT_OF_ORDER, `The next step is ${expected ?? 'none (finished)'}, not finalize.`);
      }
      const live = await haltedJoint(run, 'finalize', input.actor);
      const consumed = await consumeFounderApproval(deps.approvals, {
        approvalId: input.approvalId,
        operationId: input.operationId,
        actionType: 'ops.restore.finalize',
        targetService: 'svc-ops',
        targetId: `restore:${run.restoreNo}`,
        fields: approvalFields(run),
        requesterId: input.actor,
        requestId: key.slice(0, 128),
      });
      await requireHalted(run, 'finalize', input.actor);
      const at = deps.now();
      await store.appendStep(
        key,
        runFingerprint({ restoreNo: run.restoreNo, step: 'finalize', approvalId: input.approvalId, operationId: input.operationId }),
        {
          restoreNo: run.restoreNo,
          step: 'finalize',
          actor: input.actor,
          approverId: consumed.approverId ?? null,
          detail: { attested: true, joint: live.joint },
          at,
        },
        event('coreOpsRestoreCompleted', `ops:restore:completed:${run.restoreNo}`, {
          restoreNo: run.restoreNo,
          actor: input.actor,
          approverId: consumed.approverId ?? '',
          completedAt: at,
        }),
      );
      return view(run);
    },
  };
}

export type RestoreDesk = ReturnType<typeof createRestoreDesk>;
