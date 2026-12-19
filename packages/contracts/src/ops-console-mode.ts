import { z } from 'zod';

export const CONSOLE_MODE_TARGET_SERVICE = 'svc-ops' as const;
export const CONSOLE_MODE_TARGET_ID = 'console' as const;
export const CONSOLE_MODE_ACTIONS = ['ops.console_mode.on', 'ops.console_mode.off'] as const;
export type ConsoleModeAction = (typeof CONSOLE_MODE_ACTIONS)[number];

export const CONSOLE_READ_ONLY = 'ops.console_read_only' as const;
export const CONSOLE_MODE_STORAGE_UNCONFIGURED = 'ops.console_mode_storage_unconfigured' as const;

export const CONSOLE_MODE_REASON_MIN = 12;
export const CONSOLE_MODE_REASON_MAX = 500;

export function consoleModeIdempotencyKey(action: ConsoleModeAction, approvalId: string): string {
  return `${action}:${approvalId}`;
}

export function consoleModeApprovalFields(action: ConsoleModeAction, reason: string | null): Record<string, string> {
  return action === 'ops.console_mode.on'
    ? { targetId: CONSOLE_MODE_TARGET_ID, reason: reason ?? '' }
    : { targetId: CONSOLE_MODE_TARGET_ID };
}

const iso = z.string().datetime({ offset: true });

export const consoleModeSchema = z.object({
  readOnly: z.boolean(),
  reason: z.string().nullable(),
  revision: z.number().int().nonnegative(),
  changedAt: iso.nullable(),
  requesterId: z.string().nullable(),
  approverId: z.string().nullable(),
  asOf: iso,
});
export type ConsoleMode = z.infer<typeof consoleModeSchema>;

const approval = { approvalId: z.string().min(1).max(128), operationId: z.string().min(1).max(128) };

export const consoleModeSetInputSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('ops.console_mode.on'),
    reason: z.string().trim().min(CONSOLE_MODE_REASON_MIN).max(CONSOLE_MODE_REASON_MAX),
    ...approval,
  }),
  z.object({ action: z.literal('ops.console_mode.off'), ...approval }),
]);
export type ConsoleModeSetInput = z.infer<typeof consoleModeSetInputSchema>;

export const consoleModeSetOutputSchema = z.object({
  mode: consoleModeSchema,
  outcome: z.enum(['changed', 'noop', 'replayed']),
  idempotencyKey: z.string(),
});
export type ConsoleModeSetOutput = z.infer<typeof consoleModeSetOutputSchema>;
