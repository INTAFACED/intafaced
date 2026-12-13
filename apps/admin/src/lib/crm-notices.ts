export const RESTORED_EDITS_NOTICE = 'Restored your unsaved edits from before the reload.';
export const SAVED_NOTICE = 'Saved to the enquiry history.';
export const RETAINED_EDITS_NOTICE = 'Unsaved edits are retained while you review this enquiry.';

export const RETENTION_BLOCKED_NOTICE = 'A retention review result is unconfirmed. Retry that same request before leaving this enquiry.';

export type DetailNoticeKind = 'error' | 'blocked' | 'stale' | 'stale_refused' | 'notice' | 'retained';
type DetailErrorKind = 'session' | 'conflict' | 'refused' | 'unconfigured' | 'other';
export type DetailNoticeInput = {
  error: string;
  errorKind?: DetailErrorKind;
  notice: string;
  blocked?: boolean;
  stale: boolean;
  dirty: boolean;
};

export function detailNotices({
  error,
  errorKind = 'other',
  notice,
  stale,
  dirty,
  blocked = false,
}: DetailNoticeInput): DetailNoticeKind[] {
  const shown: DetailNoticeKind[] = [];
  const refusedWhileStale = Boolean(error) && stale && errorKind === 'conflict';
  if (error && !refusedWhileStale) shown.push('error');
  if (blocked) shown.push('blocked');
  if (stale) shown.push(refusedWhileStale ? 'stale_refused' : 'stale');
  else if (!error && notice) shown.push('notice');
  else if (!error && dirty) shown.push('retained');
  return shown;
}
