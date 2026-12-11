import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { OPS_ALERT_HEALTH, OPS_ALERT_STATES } from './ops-alert-rules.js';
import { cursorSchema, rule, stateSchema } from './ops-call-schemas.js';

const base = { service: 'svc-ops', module: 'ops', transport: 'trpc' } as const;

export const OPS_ALERT_RULES_STATES = defineProcedure({
  ...base,
  name: 'ops.alertRules.states',
  kind: 'query',
  path: 'alertRules.states',
  access: { caller: 'scope', scope: 'admin:read', module: 'core-ops', plane: 'fiat' },
  refusals: {},
  input: z.object({
    limit: z.number().int().min(1).max(200).optional(),
    folder: z.string().optional(),
    group: z.string().optional(),
    name: z.string().max(120).optional(),
    label: z.object({ key: z.string(), value: z.string() }).optional(),
    state: z.enum(OPS_ALERT_STATES).optional(),
    health: z.enum(OPS_ALERT_HEALTH).optional(),
    cursor: cursorSchema.optional(),
  }),
  output: z.object({ items: z.array(z.object({ rule, status: stateSchema.nullable() })), nextCursor: z.string().nullable() }),
  outputChecks: {
    ops_alert_labels_holds: { at: 'output.items[].rule.labels', says: 'at most 20 labels' },
    ops_alert_annotations_holds: {
      at: 'output.items[].rule.annotations',
      says: 'ops.panel_link_incomplete — a panel link needs both the dashboard and the panel',
    },
    runbook_url_holds: { at: 'output.items[].rule.annotations.runbookUrl', says: 'runbook link is an https address' },
  },
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});
