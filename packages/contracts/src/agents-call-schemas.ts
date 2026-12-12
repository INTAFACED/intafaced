import { z } from 'zod';
import { AGENT_ALERT_MEASURES } from './agents-alerts.js';
import { routeChangeSchema } from './agents-routes.js';
import { actionOutcomeSchema } from './agents-review.js';

export const ALERT_MEASURES = AGENT_ALERT_MEASURES;

export const RISK_SIGNALS = ['no_owner', 'write_tool', 'no_spend_cap', 'never_run'] as const;

export const FLEET_STATUSES = ['active', 'quarantined', 'disabled_by_kind', 'disabled'] as const;

export const FLEET_KINDS = ['customer_built', 'product'] as const;

export const filterInput = {
  riskSignal: z.enum(RISK_SIGNALS).optional(),
  status: z.enum(FLEET_STATUSES).optional(),
  kind: z.enum(FLEET_KINDS).optional(),
  ownerless: z.boolean().optional(),
};

export const switchSchema = z.object({
  reason: z.string(),
  setBy: z.string(),
  setAt: z.string(),
  restoreRequestedBy: z.string().nullable(),
});

export const fleetRowSchema = z.object({
  ref: z.string(),
  name: z.string().nullable(),
  kind: z.enum(FLEET_KINDS),
  ownerId: z.string().nullable(),
  publisherId: z.string().nullable(),
  channels: z.array(z.string()).nullable(),
  riskSignals: z.array(z.enum(RISK_SIGNALS)),
  status: z.enum(FLEET_STATUSES),
  lastRunAt: z.string().nullable(),
  quarantine: switchSchema.nullable(),
  kindSwitch: switchSchema.nullable(),
});

export const FLEET_ACTIONS = [
  'export',
  'quarantine',
  'restore_request',
  'restore',
  'kill_kind',
  'restore_kind_request',
  'restore_kind',
  'reassign',
] as const;

export const requestId = z.string().min(8).max(200);

export const ref = z.string().min(1).max(120);

export const OUTCOMES = ['executed', 'refused', 'failed'] as const;

export const TOOL_MAX = 120;

export const readInput = z.object({
  userId: z.string().min(1).max(64),
  reason: z.string().max(200).optional(),
  outcome: z.enum(OUTCOMES).optional(),
  tool: z.string().min(1).max(TOOL_MAX).optional(),
  requestId: z.string().min(8).max(200),
});

export const actionView = z.object({
  id: z.string(),
  occurredAt: z.string(),
  kind: z.string(),
  tool: z.string(),
  outcome: z.enum(OUTCOMES),
  refusalCode: z.string().nullable(),
  inputDigest: z.string().nullable(),
});

export const changeSchema = routeChangeSchema;

export const idInput = z.object({ id: z.string().min(1).max(64) });

/** Whether an own agent may act: on, paused by its owner, quarantined by staff, or its whole kind switched off. */
export const ownAgentStatusSchema = z.object({ status: z.enum(['active', 'paused', 'quarantined', 'disabled_by_kind']) });

export const BACKGROUND_STATES = ['running', 'done', 'stopped'] as const;

export const ownBackgroundRunSchema = z.object({
  id: z.string().uuid(),
  ask: z.string(),
  state: z.enum(BACKGROUND_STATES),
  stepsDone: z.number().int(),
  stepsTotal: z.number().int(),
  stopCode: z.string().nullable(),
  mode: z.literal('test'),
  cost: z.literal('0'),
  label: z.literal('TEST'),
  startedAt: z.string(),
  updatedAt: z.string(),
});

export const byId = z.object({ runId: z.string().guid() }).strict();

export const actionOutput = z.object({
  id: z.string().guid(),
  sessionId: z.string().guid(),
  agentId: z.string(),
  sequence: z.number().int(),
  kind: z.enum(['session_open', 'session_close', 'completion', 'embedding', 'tool_call', 'usage_settlement']),
  status: z.enum(['executed', 'refused', 'failed']),
  tool: z.string().nullable(),
  task: z.string().nullable(),
  model: z.string().nullable(),
  inputTokens: z.string(),
  outputTokens: z.string(),
  cost: z.string(),
  refusalCode: z.string().nullable(),
  messageKey: z.string(),
  messageParams: z.record(z.string(), z.union([z.string(), z.number()])),
  occurredAt: z.string(),
});

export const sessionOutput = z.object({
  id: z.string().guid(),
  agentId: z.string(),
  guardrailVersion: z.number().int(),
  status: z.enum(['open', 'closed']),
  metered: z.boolean(),
  openedAt: z.string(),
  closedAt: z.string().nullable(),
});

export const REFUSAL_CODES = [
  'agents.tool_not_declared',
  'agents.tool_call_limit',
  'agents.module_not_allowed',
  'agents.task_not_allowed',
  'agents.action_limit',
  'agents.spend_limit',
  'agents.output_limit',
  'agents.approval_required',
  'agents.session_closed',
  'agents.mode_unknown',
  'agents.mode_forbids_write',
  'agents.withdraw_scope_required',
  'agents.place_idempotency_required',
  'agents.place_key_conflict',
  'agents.price_unset',
  'agents.funds_insufficient',
  'agents.funds_unread',
  'agents.spend.cap_exceeded',
  'agents.spend.cap_unset',
  'agents.team.allocation_exceeded',
  'agents.team.project_limit_exceeded',
  'agents.team.pool_exceeded',
  'agents.team.allocation_unset',
  'agents.usage.hard_limit_reached',
  'agents.overage_grace_exceeded',
  'agents.overage_grace_unset',
  'agents.window_sealed',
  'agents.copy_intel.returns_board_refused',
] as const;

export const outcome = actionOutcomeSchema;

export const businessId = z.string().uuid();

export const memberId = z.string().trim().min(1).max(128);

export const revision = z.number().int().positive().max(1_000_000);

export const amount = z.string().max(64).nullable().optional();

export const COACH_REFUSAL_CODES = [
  'agents.advice_forbidden',
  'agents.positions_not_decided',
  'agents.coach_curriculum_empty',
  'agents.coach_engine_unavailable',
  'agents.price_unset',
  'agents.spend_limit',
  'agents.funds_insufficient',
  'agents.request_id_replay',
  'agents.run_in_progress',
] as const;
export type CoachRefusalCode = (typeof COACH_REFUSAL_CODES)[number];
