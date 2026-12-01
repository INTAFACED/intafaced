'use client';
/**
 * A desk's unsaved edits reported to the workspace's leave guard (the CRM workspace asks before an operator leaves a record
 * with unsaved or unconfirmed work): reported whenever they change, and withdrawn when the desk leaves the screen, so the
 * guard never holds a draft nobody can see. `report` should keep its identity across renders.
 */
import { useEffect } from 'react';

export function useLeaveGuard(dirty: boolean, pending: boolean, report: (dirty: boolean, pending: boolean) => void): void {
  useEffect(() => {
    report(dirty, pending);
  }, [report, dirty, pending]);
  useEffect(() => () => report(false, false), [report]);
}
