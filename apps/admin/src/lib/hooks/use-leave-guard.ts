'use client';
import { useEffect } from 'react';

export function useLeaveGuard(dirty: boolean, pending: boolean, report: (dirty: boolean, pending: boolean) => void): void {
  useEffect(() => {
    report(dirty, pending);
  }, [report, dirty, pending]);
  useEffect(() => () => report(false, false), [report]);
}
