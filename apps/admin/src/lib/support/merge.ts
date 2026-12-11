import { SUPPORT_MERGE_REASON_MAX, supportMergePreviewSchema, type SupportMergePreview } from '@intafaced/contracts/support-merge';
import { isTicketId, type ActionGate } from './model';

export const MERGE_REASON_MAX = SUPPORT_MERGE_REASON_MAX;

export function readMergePreview(raw: unknown): SupportMergePreview | null {
  const parsed = supportMergePreviewSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export interface MergeForm {
  readonly survivorId: string;
  readonly reason: string;
}

export const emptyMergeForm: MergeForm = { survivorId: '', reason: '' };

export function mergeTargetGate(sourceId: string, form: MergeForm): ActionGate {
  const id = form.survivorId.trim();
  if (!isTicketId(id)) return { ok: false, why: 'Paste the id of the request that stays (the full ticket id).' };
  if (id === sourceId) return { ok: false, why: 'A request cannot be merged into itself.' };
  return { ok: true };
}

export function mergeGate(sourceId: string, form: MergeForm, preview: SupportMergePreview | null, busy: boolean): ActionGate {
  if (busy) return { ok: false, why: 'A step is already in progress.' };
  const target = mergeTargetGate(sourceId, form);
  if (!target.ok) return target;
  const reason = form.reason.trim();
  if (reason === '') return { ok: false, why: 'A reason is required. It is kept in the log of both requests.' };
  if (reason.length > MERGE_REASON_MAX) return { ok: false, why: `The reason can be at most ${MERGE_REASON_MAX} characters.` };
  if (!preview || preview.survivorId !== form.survivorId.trim() || preview.sourceId !== sourceId) {
    return { ok: false, why: 'Read what would move first.' };
  }
  if (preview.refusal !== null) return { ok: false, why: 'svc-support would refuse this merge. Nothing can be sent.' };
  return { ok: true };
}

export function mergeConsequence(preview: SupportMergePreview): string {
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  const stays = [preview.staysOnSource.rating ? 'its rating' : null, preview.staysOnSource.caseFile ? 'its case file' : null].filter(
    (v): v is string => v !== null,
  );
  return [
    `${n(preview.commentsToMove, 'message', 'messages')} and ${n(preview.attachmentsToMove, 'file', 'files')} move under the request that stays.`,
    'The duplicate is closed and links to it.',
    stays.length > 0 ? `The duplicate keeps ${stays.join(' and ')}.` : 'The duplicate has no rating or case file to keep.',
    'This cannot be undone.',
  ].join(' ');
}

export const MERGE_REFUSAL_WORDS: Readonly<Record<string, string>> = {
  'support.merge_not_allowed':
    'Both requests must be open, pending or on hold and belong to the same customer account. One of them is not, or the duplicate was already merged elsewhere.',
  'support.merge_same_ticket': 'A request cannot be merged into itself.',
};
