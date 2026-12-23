import { z } from 'zod';

export const OPS_RESTORE_ARCHIVE_UNCONFIGURED = 'ops.restore_archive_unconfigured' as const;
export const OPS_RESTORE_ARCHIVE_UNPROBED = 'ops.restore_archive_unprobed' as const;
export const OPS_RESTORE_STORAGE_UNCONFIGURED = 'ops.restore_storage_unconfigured' as const;
export const OPS_RESTORE_WATERMARKS_DISAGREE = 'ops.restore_watermarks_disagree' as const;
export const OPS_RESTORE_TARGET_UNSET = 'ops.restore_target_unset' as const;
export const OPS_RESTORE_STEP_OUT_OF_ORDER = 'ops.restore_step_out_of_order' as const;

export const RESTORE_SERVICES = ['ledger', 'identity', 'bank', 'pay'] as const;
export type RestoreService = (typeof RESTORE_SERVICES)[number];

export const restoreWatermarkReadSchema = z.object({
  service: z.enum(RESTORE_SERVICES),
  kind: z.string().min(1),
  position: z.string().regex(/^\d+$/),
  integrity: z.string().min(1).nullable(),
  lastWriteAt: z.string().datetime({ offset: true }).nullable(),
  readAt: z.string().datetime({ offset: true }),
  asOf: z.string().datetime({ offset: true }).optional(),
});
export type RestoreWatermarkRead = z.infer<typeof restoreWatermarkReadSchema>;

export const restoreWatermarkReadInputSchema = z.object({ asOf: z.string().datetime({ offset: true }) }).strict();
export type RestoreWatermarkReadInput = z.infer<typeof restoreWatermarkReadInputSchema>;

export interface RestoreStampView {
  readonly service: string;
  readonly watermark: string;
  readonly integrity?: string | null;
}

export type RestoreDisagreeReason =
  | 'stamp_missing'
  | 'position_differs'
  | 'integrity_differs'
  | 'written_after_cutoff'
  | 'read_missing'
  | 'cutoff_invalid'
  | 'read_not_as_of'
  | 'read_before_cutoff';

export interface RestoreServiceVerdict {
  readonly service: RestoreService;
  readonly ok: boolean;
  readonly reason: RestoreDisagreeReason | null;
  readonly stamp: string | null;
  readonly position: string | null;
}

export interface JointWatermark {
  readonly agree: boolean;
  readonly cutOff: string;
  readonly services: readonly RestoreServiceVerdict[];
}

type JointInput = {
  readonly cutOff: string;
  readonly stamps: readonly RestoreStampView[];
  readonly reads: readonly RestoreWatermarkRead[];
};

function joint(
  input: JointInput,
  cutValid: boolean,
  judge: (read: RestoreWatermarkRead, stamp: string, stamped: RestoreStampView) => RestoreDisagreeReason | null,
): JointWatermark {
  const services = RESTORE_SERVICES.map((service): RestoreServiceVerdict => {
    const stamped = input.stamps.findLast((s) => s.service === service) ?? null;
    const stamp = stamped?.watermark ?? null;
    const read = input.reads.findLast((r) => r.service === service) ?? null;
    const position = read?.position ?? null;
    const fail = (reason: RestoreDisagreeReason): RestoreServiceVerdict => ({ service, ok: false, reason, stamp, position });
    if (!cutValid) return fail('cutoff_invalid');
    if (stamped === null || stamp === null) return fail('stamp_missing');
    if (read === null) return fail('read_missing');
    const reason = judge(read, stamp, stamped);
    return reason === null ? { service, ok: true, reason: null, stamp, position } : fail(reason);
  });
  return { agree: services.every((s) => s.ok), cutOff: input.cutOff, services };
}

export function jointWatermark(input: JointInput): JointWatermark {
  const cut = Date.parse(input.cutOff);
  return joint(input, !Number.isNaN(cut), (read, stamp, stamped) => {
    if (read.position !== stamp) return 'position_differs';
    if (stamped.integrity != null && read.integrity !== stamped.integrity) return 'integrity_differs';
    if (read.lastWriteAt !== null && !(Date.parse(read.lastWriteAt) <= cut)) return 'written_after_cutoff';
    return null;
  });
}

const MILLIS_INSTANT = /^[^.]*(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/;

export function jointWatermarkAsOf(input: JointInput): JointWatermark {
  const cutValid = restoreWatermarkReadInputSchema.safeParse({ asOf: input.cutOff }).success && MILLIS_INSTANT.test(input.cutOff);
  const cut = Date.parse(input.cutOff);
  return joint(input, cutValid, (read, stamp) => {
    if (read.asOf === undefined || !MILLIS_INSTANT.test(read.asOf) || Date.parse(read.asOf) !== cut) return 'read_not_as_of';
    if (!(Date.parse(read.readAt) >= cut)) return 'read_before_cutoff';
    if (read.position !== stamp) return 'position_differs';
    return null;
  });
}

export const RESTORE_STEPS = ['restore_clean', 'validate', 'preview', 'finalize'] as const;
export type RestoreStep = (typeof RESTORE_STEPS)[number];

export function nextRestoreStep(done: readonly RestoreStep[]): RestoreStep | null {
  for (let i = 0; i < done.length; i += 1) if (done[i] !== RESTORE_STEPS[i]) return null;
  return RESTORE_STEPS[done.length] ?? null;
}

export interface RestoreStepDetail {
  readonly attested: true;
  readonly joint?: JointWatermark;
}

const restoreServiceVerdictSchema = z.object({
  service: z.enum(RESTORE_SERVICES),
  ok: z.boolean(),
  reason: z
    .enum([
      'stamp_missing',
      'position_differs',
      'integrity_differs',
      'written_after_cutoff',
      'read_missing',
      'cutoff_invalid',
      'read_not_as_of',
      'read_before_cutoff',
    ])
    .nullable(),
  stamp: z.string().nullable(),
  position: z.string().nullable(),
});

export const jointWatermarkSchema = z.object({
  agree: z.boolean(),
  cutOff: z.string(),
  services: z.array(restoreServiceVerdictSchema).readonly(),
});

export const restoreRunSchema = z.object({ restoreNo: z.string(), cutOff: z.string(), startedBy: z.string(), startedAt: z.string() });

export const restoreRunListSchema = z.object({ asOf: z.string(), runs: z.array(restoreRunSchema).readonly() });

export const restoreRunDetailSchema = z.object({
  run: restoreRunSchema,
  steps: z
    .array(
      z.object({
        restoreNo: z.string(),
        step: z.enum(RESTORE_STEPS),
        actor: z.string(),
        approverId: z.string().nullable(),
        detail: z.object({ attested: z.literal(true), joint: jointWatermarkSchema.optional() }),
        at: z.string(),
      }),
    )
    .readonly(),
  restored: z.boolean(),
  next: z.enum(RESTORE_STEPS).nullable(),
  finalizeOffered: z.boolean(),
  live: z.object({
    joint: jointWatermarkSchema,
    halt: z.union([z.object({ halted: z.literal(true) }), z.object({ halted: z.literal(false), code: z.string(), message: z.string() })]),
    reads: z
      .array(z.object({ service: z.string(), ok: z.boolean(), code: z.string().nullable(), message: z.string().nullable() }))
      .readonly(),
  }),
});

export const restoreBackupListSchema = z.object({
  asOf: z.string(),
  archive: z.object({
    configured: z.boolean(),
    probed: z.boolean(),
    code: z.enum([OPS_RESTORE_ARCHIVE_UNCONFIGURED, OPS_RESTORE_ARCHIVE_UNPROBED]).nullable(),
  }),
  backups: z
    .array(z.object({ id: z.string(), kind: z.enum(['full', 'incremental']), sequence: z.string(), takenAt: z.string() }))
    .readonly(),
  reason: z.string(),
});
