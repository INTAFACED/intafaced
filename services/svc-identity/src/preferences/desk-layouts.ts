import {
  DESK_LAYOUTS_NAMESPACE,
  deskLayoutCount,
  deskLayoutsValueSchema,
  type DeskLayoutsValue,
} from '@intafaced/contracts/desk-layouts-preferences';
import { PREFERENCES_VALUE_INVALID } from './trade-views.js';

export { DESK_LAYOUTS_NAMESPACE };
export type { DeskLayoutsValue };

export const DESK_LAYOUT_CAP_UNSET = 'identity.desk_layout_cap_unset' as const;
export const DESK_LAYOUT_CAP_EXCEEDED = 'identity.desk_layout_cap_exceeded' as const;
export const DESK_LAYOUT_RESTORE_UNSET = 'identity.desk_layout_restore_unset' as const;
export const DESK_LAYOUT_RESTORE_FULL = 'identity.desk_layout_restore_full' as const;
export const DESK_LAYOUT_RESTORE_EXPIRED = 'identity.desk_layout_restore_expired' as const;

export interface DeskLayoutLimits {
  readonly layoutCap: number | null;
  readonly restoreCap: number | null;
  readonly restoreDays: number | null;
}
export const NO_DESK_LAYOUT_LIMITS: DeskLayoutLimits = { layoutCap: null, restoreCap: null, restoreDays: null };

function refuse(code: string): never {
  const error = new Error(code);
  (error as Error & { code: string }).code = code;
  throw error;
}

export function parseDeskLayoutsShape(value: unknown): DeskLayoutsValue {
  const parsed = deskLayoutsValueSchema.safeParse(value);
  if (!parsed.success) refuse(PREFERENCES_VALUE_INVALID);
  return parsed.data;
}

const DAY_MS = 86_400_000;

export function checkDeskLayoutGrowth(
  next: DeskLayoutsValue,
  stored: DeskLayoutsValue | null,
  limits: DeskLayoutLimits,
  now: Date = new Date(),
): void {
  const before = stored ?? { layouts: [], active: null, deleted: [] };
  const storedIds = new Set(before.layouts.map((layout) => layout.id));
  const storedDeleted = new Map(before.deleted.map((layout) => [layout.id, layout]));

  for (const layout of next.layouts) {
    if (storedIds.has(layout.id)) continue;
    const deleted = storedDeleted.get(layout.id);
    if (!deleted) continue;
    if (limits.restoreDays === null) refuse(DESK_LAYOUT_RESTORE_UNSET);
    if (Date.parse(deleted.deletedAt) + limits.restoreDays * DAY_MS < now.getTime()) refuse(DESK_LAYOUT_RESTORE_EXPIRED);
  }

  const count = deskLayoutCount(next);
  if (count > deskLayoutCount(before)) {
    if (limits.layoutCap === null) refuse(DESK_LAYOUT_CAP_UNSET);
    if (count > limits.layoutCap) refuse(DESK_LAYOUT_CAP_EXCEEDED);
  }

  const newlyDeleted = next.deleted.filter((layout) => !storedDeleted.has(layout.id));
  if (newlyDeleted.length > 0) {
    if (limits.restoreCap === null || limits.restoreDays === null) refuse(DESK_LAYOUT_RESTORE_UNSET);
    if (next.deleted.length > limits.restoreCap) refuse(DESK_LAYOUT_RESTORE_FULL);
  }
}
