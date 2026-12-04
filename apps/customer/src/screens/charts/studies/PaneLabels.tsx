import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { ChartHost } from '../chart-host';

/** One indicator pane's head: the study's name and each of its lines' values at the bar read. */
export interface PaneLabel {
  id: string;
  name: string;
  values: ReadonlyArray<{ name: string; text: string }>;
}

/** The library draws one pixel between panes. */
const PANE_SEPARATOR_PX = 1;

/**
 * The indicator panes' names and values, each at the top of its own pane over the chart (pane 1 is the first indicator
 * pane under the price). Drawn again when the chart's box changes size, so a label follows its pane.
 */
export function PaneLabels({ host, labels }: { host: ChartHost; labels: readonly PaneLabel[] }) {
  const [, setSized] = useState(0);
  const watch = (el: HTMLDivElement | null) => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    const seen = new ResizeObserver(() => setSized((n) => n + 1));
    seen.observe(host.element);
    return () => seen.disconnect();
  };
  const heights = host.chart.panes().map((pane) => pane.getHeight());
  const topOf = (pane: number) => heights.slice(0, pane).reduce((sum, h) => sum + h + PANE_SEPARATOR_PX, 0);
  return createPortal(
    <div className="st-pane-labels" ref={watch} data-testid="study-pane-labels">
      {labels.map((label, n) =>
        heights[n + 1] === undefined ? null : (
          <p key={label.id} className="st-pane-label" data-study={label.id} style={{ insetBlockStart: `${topOf(n + 1)}px` }}>
            <span className="st-pane-label-name">{label.name}</span>
            {label.values.map((value) => (
              <span key={value.name} className="st-pane-label-value">
                {label.values.length > 1 ? `${value.name} ` : ''}
                {value.text}
              </span>
            ))}
          </p>
        ),
      )}
    </div>,
    host.element,
  );
}
