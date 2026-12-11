import { useCallback, useState } from 'react';
import { createPortal } from 'react-dom';

export interface PaneLabel {
  id: string;
  name: string;
  color?: string;
  values: ReadonlyArray<{ name: string; text: string; color?: string }>;
}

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

export function PaneLabels({
  element,
  heights: heightsNow,
  labels,
  onPrice = [],
}: {
  element: HTMLElement;
  heights: () => readonly number[];
  labels: readonly PaneLabel[];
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
