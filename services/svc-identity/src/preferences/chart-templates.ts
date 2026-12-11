import {
  CHART_TEMPLATES_NAMESPACE,
  chartTemplatesValueSchema,
  type ChartTemplatesValue,
} from '@intafaced/contracts/chart-templates-preferences';
import { PREFERENCES_VALUE_INVALID } from './trade-views.js';

export { CHART_TEMPLATES_NAMESPACE };
export type { ChartTemplatesValue };

export function parseChartTemplates(value: unknown): ChartTemplatesValue {
  const parsed = chartTemplatesValueSchema.safeParse(value);
  if (!parsed.success) {
    const error = new Error(PREFERENCES_VALUE_INVALID);
    (error as Error & { code: string }).code = PREFERENCES_VALUE_INVALID;
    throw error;
  }
  return parsed.data;
}
