/** Whoever was paid before, by name: one press fills in the account, and the same press again empties it. */
import { useState, type JSX } from 'react';

const FEW = 6;
export interface PaidOnce {
  readonly id: string;
  readonly name: string;
  readonly tail: string;
  /** Its account can be told for certain. Otherwise it has to be typed. */
  readonly sure: boolean;
}
export function PaidBefore({
  of,
  on,
  off,
  pick,
}: {
  of: readonly PaidOnce[];
  on: string | null;
  off: boolean;
  pick(id: string | null): void;
}): JSX.Element | null {
  const [all, show] = useState(false);
  if (!of.length) return null;
  // The one that is chosen is never among those that are put away.
  const shown = all ? of : of.filter((p, i) => i < FEW || p.id === on);
  return (
    <div className="wide pd-past" role="group" aria-label="Paid before">
      <span>Paid before</span>
      {shown.map((p) => (
        <button
          key={p.id}
          type="button"
          aria-pressed={p.id === on}
          disabled={off || !p.sure}
          onClick={() => pick(p.id === on ? null : p.id)}
        >
          {p.name} <small>•••• {p.tail}</small>
        </button>
      ))}
      {shown.length < of.length ? (
        <button type="button" onClick={() => show(true)}>
          {of.length - shown.length} more
        </button>
      ) : null}
    </div>
  );
}
