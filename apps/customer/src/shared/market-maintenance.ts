import { z } from 'zod';
import { upcomingMaintenanceSchema } from '@intafaced/contracts/customer-shared-market-maintenance';
export { upcomingMaintenanceSchema } from '@intafaced/contracts/customer-shared-market-maintenance';

export interface MaintenanceWindowSoon {
  readonly status: 'scheduled' | 'in_progress';
  readonly startsAt: number | null;
  readonly endsAt: number | null;
}

const instant = (value: string | null | undefined): number | null => {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
};

export function maintenanceOf(raw: z.infer<typeof upcomingMaintenanceSchema>): MaintenanceWindowSoon | null {
  if (!raw || (raw.status !== 'scheduled' && raw.status !== 'in_progress')) return null;
  return { status: raw.status, startsAt: instant(raw.startsAt), endsAt: instant(raw.endsAt) };
}

export type MaintenanceWhen = { kind: 'now' } | { kind: 'hours'; n: number } | { kind: 'minutes'; n: number };

export function maintenanceWhen(window: MaintenanceWindowSoon, nowMs: number): MaintenanceWhen {
  if (window.status === 'in_progress' || window.startsAt === null || window.startsAt <= nowMs) return { kind: 'now' };
  const minutes = Math.max(1, Math.round((window.startsAt - nowMs) / 60_000));
  return minutes >= 60 ? { kind: 'hours', n: Math.round(minutes / 60) } : { kind: 'minutes', n: minutes };
}
