import { UI_VIEW_NAMESPACE, uiViewValueSchema, type UiViewValue } from '@intafaced/contracts/ui-view-preferences';
import { PREFERENCES_VALUE_INVALID } from './preference-codes.js';

export { UI_VIEW_NAMESPACE };
export type { UiViewValue };

function invalid(): never {
  const error = new Error(PREFERENCES_VALUE_INVALID);
  (error as Error & { code: string }).code = PREFERENCES_VALUE_INVALID;
  throw error;
}

export function parseUiView(value: unknown): UiViewValue {
  const parsed = uiViewValueSchema.safeParse(value);
  if (!parsed.success) return invalid();
  return parsed.data;
}
