/**
 * What the customer app's `features/charts/screen/owner-values.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const count = z.number().int().positive().nullable();
export const chartOwnerValuesSchema = z.object({
  compareCap: count,
  chartCountLimit: count,
  drawingCap: count,
  brushPointCap: count,
  delayedBoundarySeconds: count,
  /** The owner's stale age (row d115): a stream whose newest trade is older reads Stale; blank judges none stale. */
  staleAgeSeconds: count,
  /** The longest main-thread task the chart may hold while ticks stream, in ms; blank while the owner has not set it. */
  renderBudgetMs: count,
  /** How far from the last price, in basis points, a chart order may be moved before the person confirms the distance. */
  orderProtectionBps: count,
  /** How far back, in seconds, traded volume is read for a resting order's fill estimate; blank shows no estimate. */
  queueFillWindowSeconds: count,
  /** The market's data class, for the `?symbol=` asked; null when ops has not set it. */
  dataClass: z.enum(['real_time', 'delayed', 'end_of_day']).nullable(),
});
