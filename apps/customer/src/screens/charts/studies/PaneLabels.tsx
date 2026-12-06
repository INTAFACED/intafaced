import { useCallback, useState } from 'react';
import { createPortal } from 'react-dom';

/** One indicator's label: its name and each of its lines' values at the bar read, in the colour each line is drawn in. */
export interface PaneLabel {
  id: string;
  name: string;
  /** A colour is a CSS colour; absent for bars, which are drawn in the up and down pair. */
  color?: string;
  values: ReadonlyArray<{ name: string; text: string; color?: string }>;
}

/** The library draws one pixel between panes. */
const PANE_SEPARATOR_PX = 1;

function Label({ label, top }: { label: PaneLabel; top?: number }) {
  return (
    <p
      className="st-pane-label"
      data-study={label.id}
      data-on={top === undefined ? 'price' : undefined}
      style={top === undefined ? undefined : { insetBlockStart: `${top}px` }}
    >
      <span className="st-pane-label-name" style={{ color: label.color }}>
        {label.name}
      </span>
      {label.values.map((value) => (
        <span key={value.name} className="st-pane-label-value" style={{ color: value.color }}>
          {label.values.length > 1 ? `${value.name} ` : ''}
          {value.text}
        </span>
      ))}
    </p>
  );
}

/**
 * The indicators' names and values over the chart: those drawn over the price in a list at the top of the price pane, the
 * others each at the top of its own pane (pane 1 is the first indicator pane under the price). Drawn again when the chart's box changes size, so a label follows its pane.
 */
export function PaneLabels({
  element,
  heights: heightsNow,
  labels,
  onPrice = [],
}: {
  /** The element the chart draws in. */
  element: HTMLElement;
  /** Each pane's height now, the price pane first. */
  heights: () => readonly number[];
  labels: readonly PaneLabel[];
  /** The indicators drawn over the price. */
  onPrice?: readonly PaneLabel[];
}) {
  const [, setSized] = useState(0);
  const watch = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el || typeof ResizeObserver === 'undefined') return;
      const seen = new ResizeObserver(() => setSized((n) => n + 1));
      seen.observe(element);
      return () => seen.disconnect();
    },
    [element],
  );
  const heights = heightsNow();
  const topOf = (pane: number) => heights.slice(0, pane).reduce((sum, h) => sum + h + PANE_SEPARATOR_PX, 0);
  return createPortal(
    <div className="st-pane-labels" ref={watch} data-testid="study-pane-labels">
      {onPrice.length > 0 ? (
        <div className="st-price-labels" data-testid="study-price-labels" style={{ maxBlockSize: heights[0] }}>
          {onPrice.map((label) => (
            <Label key={label.id} label={label} />
          ))}
        </div>
      ) : null}
      {labels.map((label, n) => (heights[n + 1] === undefined ? null : <Label key={label.id} label={label} top={topOf(n + 1)} />))}
    </div>,
    element,
  );
}
