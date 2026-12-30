/** The chart with the keyboard. A resting pointer must never retarget a command. */
export const chartInFocus = () => document.activeElement?.closest<HTMLElement>('.summit .chart');

/** Capture before the Search dialog (even its temporary field) takes focus. */
export function searchChart() {
  const chart = chartInFocus(),
    id = chart?.closest<HTMLElement>('[data-box]')?.dataset.box,
    market = chart?.dataset.market;
  return id && market ? { id, market } : null;
}
