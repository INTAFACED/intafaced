/**
 * What the customer app's `shared/notify-reads.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const impact = z.enum(['none', 'minor', 'major', 'critical']);
export const STATUS_COMPONENT_IDS = ['api', 'webhooks', 'console'] as const;
export const component = z.enum(STATUS_COMPONENT_IDS);
export const statusFeedSchema = z.object({
  asOf: z.string(),
  components: z.array(
    z.object({
      component,
      state: z.enum(['unknown', 'maintenance', 'degraded', 'partial_outage', 'major_outage']),
      basis: z.enum(['incident', 'maintenance', 'no_measurement']),
      since: z.string().nullable(),
    }),
  ),
  incidents: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      impact: impact.nullable(),
      components: z.array(component),
      openedAt: z.string(),
      resolvedAt: z.string().nullable(),
      updates: z.array(
        z.object({ id: z.string(), body: z.string(), impact: impact.nullable(), publishedAt: z.string(), resolves: z.boolean() }),
      ),
    }),
  ),
  maintenance: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      components: z.array(component),
      startsAt: z.string().nullable(),
      endsAt: z.string().nullable(),
    }),
  ),
  history: z.object({
    basis: z.literal('incident_notices_only'),
    days: z.array(
      z.object({
        date: z.string(),
        components: z.array(z.object({ component, incidentMinutes: z.number().int().min(0), worstImpact: impact.nullable() })),
      }),
    ),
  }),
});
