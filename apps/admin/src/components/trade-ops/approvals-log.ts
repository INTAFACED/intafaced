'use client';

import { useSyncExternalStore } from 'react';
import { APPROVAL_LOG_KEY, appendLog, loadLog, parseLog, saveLog, type ApprovalLogEntry } from '@/lib/trade-ops/approvals';

const EVENT = 'trops-approval-log';

export function recordApproval(entry: ApprovalLogEntry): void {
  try {
    saveLog(window.sessionStorage, appendLog(loadLog(window.sessionStorage), entry));
    window.dispatchEvent(new Event(EVENT));
  } catch {
  }
}

const NO_LOG: ApprovalLogEntry[] = [];
let lastRead: { raw: string | null; log: ApprovalLogEntry[] } | null = null;

function readLog(): ApprovalLogEntry[] {
  try {
    const raw = window.sessionStorage.getItem(APPROVAL_LOG_KEY);
    if (lastRead?.raw !== raw) lastRead = { raw, log: parseLog(raw) };
    return lastRead.log;
  } catch {
    return NO_LOG;
  }
}

function onRecorded(changed: () => void): () => void {
  window.addEventListener(EVENT, changed);
  return () => window.removeEventListener(EVENT, changed);
}

export function useApprovalLog(): ApprovalLogEntry[] {
  return useSyncExternalStore(onRecorded, readLog, () => NO_LOG);
}
