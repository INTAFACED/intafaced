import { z } from 'zod';

export const count = z.number().int().positive().nullable();
export const chartOwnerValuesSchema = z.object({
  compareCap: count,
  chartCountLimit: count,
  drawingCap: count,
  brushPointCap: count,
  delayedBoundarySeconds: count,
  staleAgeSeconds: count,
  renderBudgetMs: count,
  orderProtectionBps: count,
  queueFillWindowSeconds: count,
  dataClass: z.enum(['real_time', 'delayed', 'end_of_day']).nullable(),
});
