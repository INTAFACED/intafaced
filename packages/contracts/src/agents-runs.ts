import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';

export const SESSION_RUN_STATES = ['queued', 'running', 'paused', 'completed', 'stopped', 'failed'] as const;
export type SessionRunState = (typeof SESSION_RUN_STATES)[number];
export const RUN_NOTICES = ['inapp', 'email', 'sms', 'push'] as const;
export type RunNotice = (typeof RUN_NOTICES)[number];
export const STEP_STATES = ['in_flight', 'done', 'done_after_stop', 'refused'] as const;

export const sessionRunStepSchema = z.object({
  n: z.number().int(),
  state: z.enum(STEP_STATES),
  reply: z.string().nullable(),
  cost: z.string().nullable(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
});

export const stopResultSchema = z.object({
  stoppedAt: z.string(),
  billed: z.string(),
  assetId: assetIdSchema,
  settlements: z.array(z.object({ windowId: z.string(), amount: z.string(), chargeKey: z.string(), settled: z.boolean() })),
  unpaid: z.string().nullable(),
});
export type StopResult = z.infer<typeof stopResultSchema>;

export const sessionRunSchema = z.object({
  runId: z.string().guid(),
  sessionId: z.string().guid(),
  agentId: z.string(),
  task: z.string(),
  ask: z.string(),
  followUps: z.array(z.string()),
  notice: z.enum(RUN_NOTICES),
  state: z.enum(SESSION_RUN_STATES),
  stepsTotal: z.number().int(),
  failureCode: z.string().nullable(),
  resumedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  reply: z.string().nullable(),
  steps: z.array(sessionRunStepSchema),
  stop: stopResultSchema.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type SessionRun = z.infer<typeof sessionRunSchema>;

export const sessionRunStopSchema = z.object({ run: sessionRunSchema, repeated: z.boolean() });
