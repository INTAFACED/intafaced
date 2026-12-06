/** Browser hop for the changelog desk. Same-origin BFF only; changes go through the notify desks' change hop. */
import { isRecord } from '@intafaced/contracts/guards';
import type { Part } from '@/lib/part';
import { readChangelogEntries, type ChangelogDeskView } from './changelog-model';
import { publishApprovalOf, type PublishApproval } from './incidents-model';

/** One part of the desk's reply, read whole or not at all: a failed part as sent, an ok part only through `read`. */
function partOf<T>(raw: unknown, read: (data: unknown) => T | null): Part<T> | null {
  if (!isRecord(raw)) return null;
  if (raw.kind === 'failed')
    return typeof raw.message === 'string' && typeof raw.notBuilt === 'boolean' && typeof raw.forbidden === 'boolean'
      ? {
          kind: 'failed',
          message: raw.message,
          code: typeof raw.code === 'string' ? raw.code : null,
          notBuilt: raw.notBuilt,
          forbidden: raw.forbidden,
        }
      : null;
  if (raw.kind !== 'ok') return null;
  const data = read(raw.data);
  return data === null ? null : { kind: 'ok', data };
}

function readApprovals(raw: unknown): PublishApproval[] | null {
  if (!Array.isArray(raw)) return null;
  const out: PublishApproval[] = [];
  for (const row of raw) {
    const approval = publishApprovalOf(row);
    if (!approval) return null;
    out.push(approval);
  }
  return out;
}

export async function fetchChangelogDesk(): Promise<ChangelogDeskView | null> {
  try {
    const res = await fetch('/api/notify-changelog', { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    if (!isRecord(body) || typeof body.asOf !== 'string' || typeof body.me !== 'string') return null;
    const entries = partOf(body.entries, readChangelogEntries);
    const approvals = partOf(body.approvals, readApprovals);
    return entries && approvals ? { entries, approvals, me: body.me, asOf: body.asOf } : null;
  } catch {
    return null;
  }
}
