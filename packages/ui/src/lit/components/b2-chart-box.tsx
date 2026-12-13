import type * as React from 'react';
import type { DataMarks } from './b2-table.js';

export function ChartBox({ marks, children }: { marks?: DataMarks; children: React.ReactNode }) {
  return (
    <div className="lt-chart-box" {...marks}>
      {children}
    </div>
  );
}

export function ChartCanvas({
  label,
  host,
  marks,
  hostMarks,
}: {
  label: string;
  host: React.Ref<HTMLDivElement>;
  marks?: DataMarks;
  hostMarks?: DataMarks;
}) {
  return (
    <div className="lt-chart-canvas" role="figure" aria-label={label} {...marks}>
      <div ref={host} className="lt-chart-canvas-host" {...hostMarks} />
    </div>
  );
}
