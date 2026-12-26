/**
 * The two buttons between Home and the desk: Desk on Home, Home on the desk. They are one button that says where it leads, so both stand in the same place
 * (`door-face.css`), are pressed the same way (`usePress`), and turn from one into the other under the hand that pressed (`desk-way.ts`). Each shows
 * five plates, one for each part of what waits there: the desk in the order in which it loads (enter/load.ts), and Home as it stands.
 */
import { useRef, type CSSProperties, type JSX, type MouseEvent } from 'react';
import './door-face.css';

type Plate = readonly [x: number, y: number, X: number, Y: number, light: number];
/** What they say and show. Of every plate: where it begins and ends across and down, and how light it is at rest. */
export const DOORS: Readonly<
  Record<'desk' | 'home', { word: string; opens: string; waits: string; also: string; plates: readonly Plate[] }>
> = {
  desk: {
    word: 'Desk',
    opens: 'Open the desk',
    waits: 'Your trading desk',
    also: '',
    // the chart, the book, the order, the lists, and the trades below
    plates: [
      [7, 0, 24, 18, 0.95],
      [24, 0, 30, 18, 0.5],
      [30, 0, 37, 26, 0.7],
      [0, 0, 7, 18, 0.32],
      [0, 18, 30, 26, 0.42],
    ],
  },
  home: {
    word: 'Home',
    opens: 'Open Home',
    waits: 'Everything you have',
    also: 'Markets, money and activity',
    // what you have, two of its cards, the list, and what needs you at the side
    plates: [
      [0, 0, 26, 13, 0.95],
      [0, 13, 9, 26, 0.42],
      [26, 0, 37, 26, 0.5],
      [9, 13, 18, 26, 0.32],
      [18, 13, 26, 26, 0.7],
    ],
  },
};
/** On whole dots at any sharpness, so every gap between two plates is equally wide. */
function dots(): { at(v: number): number; gap: number } {
  const d = window.devicePixelRatio || 1;
  return { at: (v) => Math.round(v * d) / d, gap: Math.max(1, Math.round(d)) / d };
}
/** `x`: that of the plates here. `from`: the same plate on the other button, from where it turns. */
function Plates({ to }: { to: 'desk' | 'home' }): JSX.Element {
  const { at, gap } = dots(),
    from = DOORS[to === 'desk' ? 'home' : 'desk'].plates;
  const place = ([x, y, X, Y]: Plate, name: string): Record<string, string> => ({
    [`--${name}x`]: `${at(x)}px`,
    [`--${name}y`]: `${at(y)}px`,
    [`--${name}w`]: `${at(X) - at(x) - gap}px`,
    [`--${name}h`]: `${at(Y) - at(y) - gap}px`,
  });
  return (
    <>
      {DOORS[to].plates.map((one, i) => (
        <rect key={i} style={{ '--i': i, '--o': one[4], ...place(one, ''), ...place(from[i]!, 'from-') } as CSSProperties} />
      ))}
    </>
  );
}
export function DoorFace({ to }: { to: 'desk' | 'home' }): JSX.Element {
  return (
    <span className="d-face">
      <svg shapeRendering="crispEdges" aria-hidden>
        <g transform="translate(11 13)">
          <Plates to={to} />
        </g>
      </svg>
      <em>{DOORS[to].word}</em>
    </span>
  );
}
/** The same plates, as small as a letter. */
export function DoorSign({ to }: { to: 'desk' | 'home' }): JSX.Element {
  return (
    <svg className="d-sign" viewBox="0 0 37 26" aria-hidden>
      <Plates to={to} />
    </svg>
  );
}
/** It goes when the finger comes down, not when it leaves. What presses without a finger, such as a key, still counts. */
export function usePress(go: () => void): {
  onMouseDown(e: MouseEvent): void;
  onClick(e: MouseEvent): void;
  drop(): void;
} {
  const took = useRef(false);
  return {
    onMouseDown: (e) => {
      took.current = false;
      if (
        e.button ||
        (e.nativeEvent as MouseEvent['nativeEvent'] & { sourceCapabilities?: { firesTouchEvents?: boolean } }).sourceCapabilities
          ?.firesTouchEvents
      )
        return;
      e.preventDefault();
      took.current = true;
      go();
    },
    onClick: (e) => {
      if (e.detail === 0 || !took.current) go();
      took.current = false;
    },
    drop: () => {
      took.current = false;
    },
  };
}
