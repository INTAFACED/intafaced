'use client';

import { useStaffHeartbeat } from '@/lib/hooks/use-staff-heartbeat';

/**
 * On every console page, so a person who works anywhere in it keeps the availability they chose. svc-support ignores the
 * heartbeat of someone who set themselves offline.
 */
export function StaffHeartbeat() {
  useStaffHeartbeat();
  return null;
}
