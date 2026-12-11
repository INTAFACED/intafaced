export function deadManChoices(published: readonly number[] | null | undefined): number[] {
  return [...new Set((published ?? []).filter((s) => Number.isSafeInteger(s) && s > 0))].sort((a, b) => a - b);
}

export function otherSeconds(text: string): number | null {
  const trimmed = text.trim();
  if (!/^[1-9][0-9]{0,6}$/.test(trimmed)) return null;
  return [...trimmed].reduce((n, d) => n * 10 + (d.charCodeAt(0) - 48), 0);
}

export type DeadManRefusal = 'timeout' | 'session' | 'unset' | 'other';

export function deadManRefusal(code: string | undefined, timeout: number, published: readonly number[] | null | undefined): DeadManRefusal {
  if (code === 'trade.cancel_all_after_unset') return 'unset';
  if (code === 'trade.cancel_all_after_rejected') return deadManChoices(published).includes(timeout) ? 'session' : 'timeout';
  return 'other';
}

export function refreshEveryMs(timeout: number): number {
  return Math.max(1000, Math.floor((timeout * 1000) / 3));
}
