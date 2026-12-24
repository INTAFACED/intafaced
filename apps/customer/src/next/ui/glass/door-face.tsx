/** What the button to the desk looks like: five plates, one for each part of the desk, in the order in which it loads (enter/load.ts). `on`: the hand is on it. */
import type { CSSProperties, JSX } from 'react';
import './door-face.css';

/** Where it begins and ends across and down, and how light it is at rest: the chart, the book, the order, the lists, and the trades below. */
const PLATES = [
  [7, 0, 24, 18, 0.95],
  [24, 0, 30, 18, 0.5],
  [30, 0, 37, 26, 0.7],
  [0, 0, 7, 18, 0.32],
  [0, 18, 30, 26, 0.42],
] as const;
/** On whole dots at any sharpness, so every gap between two plates is equally wide. */
function dots(): { at(v: number): number; gap: number } {
  const d = window.devicePixelRatio || 1;
  return { at: (v) => Math.round(v * d) / d, gap: Math.max(1, Math.round(d)) / d };
}

export function DoorFace({ on }: { on: boolean }): JSX.Element {
  const { at, gap } = dots();
  return (
    <span className={`d-face${on ? ' d-on' : ''}`}>
      <svg shapeRendering="crispEdges" aria-hidden>
        <g transform="translate(11 13)">
          {PLATES.map(([x, y, X, Y, o], i) => (
            <rect
              key={i}
              x={at(x)}
              y={at(y)}
              width={at(X) - at(x) - gap}
              height={at(Y) - at(y) - gap}
              style={{ '--i': i, '--o': o } as CSSProperties}
            />
          ))}
        </g>
      </svg>
      <em>Desk</em>
    </span>
  );
}
