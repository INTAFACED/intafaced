/** The chart with the keyboard. A resting pointer must never retarget a command. */
export const chartInFocus = () => document.activeElement?.closest<HTMLElement>('.summit .chart');
/** A letter or a digit. On a selected chart it begins an interval or a market, and never reaches the order. */
export const begins = (e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>): boolean =>
  !e.ctrlKey && !e.metaKey && !e.altKey && /^[\p{L}\p{N}]$/u.test(e.key);

/** Capture before the Search dialog (even its temporary field) takes focus. */
export function searchChart() {
  const chart = chartInFocus(),
    id = chart?.closest<HTMLElement>('[data-box]')?.dataset.box,
    market = chart?.dataset.market;
  return id && market ? { id, market } : null;
}
