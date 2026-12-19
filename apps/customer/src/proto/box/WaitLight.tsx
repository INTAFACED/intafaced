import './light.css';
import type { CSSProperties } from 'react';

const GLOW_STEPS = [5, 4, 3, 2, 1, 0];

export function WaitLight({ on }: { on: boolean }) {
  return (
    <div className="bx-light" data-busy-line data-on={on || undefined} aria-hidden="true">
      {GLOW_STEPS.map((steps) => (
        <span key={steps} style={steps ? ({ '--bx-glow-steps': steps } as CSSProperties) : undefined} />
      ))}
    </div>
  );
}
