import { REASON_MAX, isTicketId, type ActionGate, type Priority } from './model';
import type { TicketStatus } from './types';
import { isRecord } from '@intafaced/contracts/guards';

export type BulkKind = 'status' | 'priority' | 'assign';

export interface BulkForm {
  readonly kind: BulkKind;
  readonly status: TicketStatus | '';
  readonly priority: Priority | 'none' | '';
  readonly assigneeId: string;
  readonly reason: string;
}

export const emptyBulkForm: BulkForm = { kind: 'status', status: '', priority: '', assigneeId: '', reason: '' };

export type BulkChange =
  | { readonly kind: 'status'; readonly status: TicketStatus }
  | { readonly kind: 'priority'; readonly priority: Priority | null }
  | { readonly kind: 'assign'; readonly assigneeId: string };

export function bulkChangeOf(form: BulkForm): BulkChange | null {
  if (form.kind === 'status') return form.status === '' ? null : { kind: 'status', status: form.status };
  if (form.kind === 'priority') {
    if (form.priority === '') return null;
    return { kind: 'priority', priority: form.priority === 'none' ? null : form.priority };
  }
  return isTicketId(form.assigneeId) ? { kind: 'assign', assigneeId: form.assigneeId } : null;
}

export interface BulkPolicyView {
  readonly cap: number | null;
}

type BulkOutcome = 'changed' | 'unchanged' | 'refused';

export interface BulkRow {
  readonly ticketId: string;
  readonly outcome: BulkOutcome;
  readonly code: string | null;
}

const OUTCOMES: readonly string[] = ['changed', 'unchanged', 'refused'];

export interface BulkExpected {
  readonly batchKey: string;
  readonly ticketIds: readonly string[];
}

export function readBulkResults(raw: unknown, expected: BulkExpected): BulkRow[] | null {
  if (!isRecord(raw) || raw.batchKey !== expected.batchKey || !Array.isArray(raw.results)) return null;
  const out: BulkRow[] = [];
  for (const row of raw.results) {
    if (!isRecord(row) || !isTicketId(row.ticketId)) return null;
    if (typeof row.outcome !== 'string' || !OUTCOMES.includes(row.outcome)) return null;
    if (row.code !== null && typeof row.code !== 'string') return null;
    out.push({ ticketId: row.ticketId, outcome: row.outcome as BulkOutcome, code: row.code });
  }
  const sent = new Set(expected.ticketIds);
  const seen = new Set(out.map((r) => r.ticketId));
  if (out.length !== expected.ticketIds.length || seen.size !== out.length || ![...seen].every((id) => sent.has(id))) return null;
  return out;
}

export interface BulkSelectionLimits {
  readonly selected: number;
  readonly policy: BulkPolicyView | null;
}

export function bulkGate(limits: BulkSelectionLimits, form: BulkForm, busy: boolean): ActionGate {
  if (busy) return { ok: false, why: 'A change is being sent.' };
  if (limits.policy === null) return { ok: false, why: 'The batch size could not be read from svc-support, so nothing is sent.' };
  if (limits.policy.cap === null) {
    return { ok: false, why: 'The owner has not set the batch size (support.bulk_cap), so svc-support refuses bulk changes.' };
  }
  if (limits.selected === 0) return { ok: false, why: 'Tick at least one request.' };
  if (limits.selected > limits.policy.cap) {
    return { ok: false, why: `The owner allows ${limits.policy.cap} requests at a time; ${limits.selected} are ticked.` };
  }
  if (bulkChangeOf(form) === null) {
    return {
      ok: false,
      why: form.kind === 'assign' ? 'Choose who to assign the requests to.' : `Choose the ${form.kind} to set.`,
    };
  }
  if (form.reason.length > REASON_MAX) return { ok: false, why: `The reason can be at most ${REASON_MAX} characters.` };
  return { ok: true };
}

const CODE_WORDS: Readonly<Record<string, string>> = {
  'support.not_found': 'no such request',
  'support.transition_illegal': 'that status change is not allowed from where it is',
  'support.hold_reason_required': 'a request on hold needs a reason',
  'support.not_lead': 'only a lead can assign',
  'support.not_staff': 'that person is not on the desk staff',
  'support.idempotency_conflict': 'this batch key was already used for a different change',
};

export function bulkCodeWords(code: string | null): string {
  if (code === null) return '';
  return CODE_WORDS[code] ?? code;
}

export interface BulkTally {
  readonly changed: number;
  readonly unchanged: number;
  readonly refused: number;
}

export function bulkTally(rows: readonly BulkRow[]): BulkTally {
  return {
    changed: rows.filter((r) => r.outcome === 'changed').length,
    unchanged: rows.filter((r) => r.outcome === 'unchanged').length,
    refused: rows.filter((r) => r.outcome === 'refused').length,
  };
}

export function bulkSummary(rows: readonly BulkRow[]): string {
  const t = bulkTally(rows);
  return `svc-support changed ${t.changed}, found ${t.unchanged} already there and refused ${t.refused} of ${rows.length} requests.`;
}
