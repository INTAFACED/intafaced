import { useCallback, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { observeResize } from '../../../../shared/outside';
import { Button } from '../deps';

export interface PaneLabel {
  id: string;
  name: string;
  color?: string;
  values: ReadonlyArray<{ name: string; text: string; color?: string }>;
  params?: string;
  keys?: ReactNode;
  off?: boolean;
}

const PANE_SEPARATOR_PX = 1;
const LEGEND_ROW_PX = 20;
const LEGEND_SHARE_OF_PLOT = 0.25;
const FOLDED_ROWS = 2;
const LEGEND_STARTS_PX = 60;

export function legendRowsShown(rows: number, plotHeight: number | undefined): number {
  const block = (rows + 1) * LEGEND_ROW_PX;
  const crowded = plotHeight !== undefined && block > plotHeight * LEGEND_SHARE_OF_PLOT;
  return crowded && rows > FOLDED_ROWS + 1 ? FOLDED_ROWS : rows;
}

function KeyedLabel({ label, top }: { label: PaneLabel; top?: number }) {
  return (
    <p
      className="st-pane-label"
      data-study={label.id}
      data-on={top === undefined ? 'price' : undefined}
      data-off={label.off ? '' : undefined}
      style={top === undefined ? undefined : { insetBlockStart: `${top}px` }}
    >
      <span className="st-pane-label-mark" style={{ backgroundColor: label.color }} aria-hidden="true" />
      <span className="st-pane-label-name">
        {label.name}
        {label.params ? (
          <>
            {' '}
            <span className="st-pane-label-params">{label.params}</span>
          </>
        ) : null}
      </span>
      {label.values.length > 0 ? (
        <span className="st-pane-label-values">
          {label.values.map((value) => (
            <span key={value.name} className="st-pane-label-value" style={{ color: value.color === label.color ? undefined : value.color }}>
              {label.values.length > 1 ? `${value.name} ` : ''}
              {value.text}
            </span>
          ))}
        </span>
      ) : null}
      <span className="st-pane-label-keys">{label.keys}</span>
    </p>
  );
}

function Label({ label, top }: { label: PaneLabel; top?: number }) {
  if (label.keys) return <KeyedLabel label={label} top={top} />;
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
  more,
}: {
  element: HTMLElement;
  heights: () => readonly number[];
  labels: readonly PaneLabel[];
  onPrice?: readonly PaneLabel[];
  more?: (count: number) => string;
}) {
  const [, setSized] = useState(0);
  const [unfolded, setUnfolded] = useState(false);
  const watch = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) return;
      return observeResize(element, () => setSized((n) => n + 1));
    },
    [element],
  );
  const heights = heightsNow();
  const topOf = (pane: number) => heights.slice(0, pane).reduce((sum, h) => sum + h + PANE_SEPARATOR_PX, 0);
  const fits = more ? legendRowsShown(onPrice.length, heights[0]) : onPrice.length;
  const rest = onPrice.length - fits;
  return createPortal(
    <div className="st-pane-labels" ref={watch} data-testid="study-pane-labels">
      {onPrice.length > 0 ? (
        <div
          className="st-price-labels"
          data-testid="study-price-labels"
          style={{ maxBlockSize: more && heights[0] ? heights[0] - LEGEND_STARTS_PX : heights[0] }}
        >
          {onPrice.slice(0, unfolded ? undefined : fits).map((label) => (
            <Label key={label.id} label={label} />
          ))}
          {more && rest > 0 ? (
            <Button
              tone="bare"
              type="button"
              className="st-price-more"
              data-testid="study-price-more"
              aria-expanded={unfolded}
              onClick={() => setUnfolded((now) => !now)}
            >
              {more(rest)}
            </Button>
          ) : null}
        </div>
      ) : null}
      {labels.map((label, n) => (heights[n + 1] === undefined ? null : <Label key={label.id} label={label} top={topOf(n + 1)} />))}
    </div>,
    element,
  );
}
