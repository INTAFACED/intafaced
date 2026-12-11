import { z } from 'zod';
import { OWN_AGENT_DATA_CLASSES, OWN_AGENT_RULE_CHOICES } from './agents-own.js';

export const AGENT_ALERT_MEASURES = ['refusal_rate', 'failure_rate', 'cost'] as const;
export type AgentAlertMeasure = (typeof AGENT_ALERT_MEASURES)[number];

export const agentAlertRuleSchema = z.object({
  id: z.string(),
  name: z.string(),
  measure: z.enum(AGENT_ALERT_MEASURES),
  threshold: z.string(),
  windowMinutes: z.number().int(),
  agentId: z.string().nullable(),
  createdBy: z.string(),
  createdAt: z.string(),
});
export type AgentAlertRule = z.infer<typeof agentAlertRuleSchema>;

export const agentAlertSchema = z.object({
  id: z.string(),
  ruleId: z.string(),
  ruleName: z.string(),
  measure: z.enum(AGENT_ALERT_MEASURES),
  windowStart: z.string(),
  windowEnd: z.string(),
  actionRows: z.number().int().min(1),
  value: z.string(),
  threshold: z.string(),
  delivery: z.enum(['pending', 'handed_off']),
  handedOffAt: z.string().nullable(),
  createdAt: z.string(),
});
export type AgentAlert = z.infer<typeof agentAlertSchema>;

export const agentAlertWindowSchema = z.object({
  ruleId: z.string(),
  windowStart: z.string(),
  windowEnd: z.string(),
  actionRows: z.number().int().min(0),
  value: z.string().nullable(),
  breached: z.boolean(),
  alertWritten: z.boolean(),
});
export type AgentAlertWindow = z.infer<typeof agentAlertWindowSchema>;

export const agentAlertNotificationsSchema = z.object({
  state: z.enum(['on', 'down']),
  setBy: z.string().nullable(),
  setAt: z.string().nullable(),
});
export type AgentAlertNotifications = z.infer<typeof agentAlertNotificationsSchema>;

export const agentAlertDeskSchema = z.object({
  notifications: agentAlertNotificationsSchema,
  rules: z.array(agentAlertRuleSchema),
  alerts: z.array(agentAlertSchema),
  alertsListed: z.number().int(),
});

export const agentAlertEvaluationSchema = z.object({ windows: z.array(agentAlertWindowSchema) });

export const agentPolicySchema = z.object({
  classes: z.array(
    z.object({
      dataClass: z.enum(OWN_AGENT_DATA_CLASSES),
      baseline: z.enum(OWN_AGENT_RULE_CHOICES).nullable(),
      override: z.enum(OWN_AGENT_RULE_CHOICES).nullable(),
      overrideSetBy: z.string().nullable(),
      overrideSetAt: z.string().nullable(),
      effective: z.enum(OWN_AGENT_RULE_CHOICES).nullable(),
    }),
  ),
});
export type AgentPolicy = z.infer<typeof agentPolicySchema>;

export const agentRuleCheckSchema = z.object({ verdict: z.literal('allowed'), effective: z.enum(OWN_AGENT_RULE_CHOICES) });
