/** The person's own checklist beside an order that adds risk: the same lines in the review of the desk, of Home and of the phone. */
import type { JSX } from 'react';
import type { Checks } from '../../base/use-checklist.ts';
import './checklist.css';

/** Beside a button that waits for the rest. */
export const TICK_FIRST = 'Tick your checklist first';
/** `keys`: the numbers that tick a line from the keyboard. */
export function Checklist({ of, still, keys }: { of: Checks; still: boolean; keys?: boolean }): JSX.Element {
  return (
    <fieldset className="ck" disabled={still} data-waits={of.waits || undefined}>
      <legend>
        <span>Checklist</span>{' '}
        <small>
          {of.count}/{of.lines.length}
        </small>
      </legend>
      {of.lines.map((line, i) => (
        <label key={line}>
          <input type="checkbox" checked={of.done.has(line)} onChange={() => of.tick(line)} />
          <span translate="no">{line}</span>
          {keys ? <kbd aria-hidden>{i + 1}</kbd> : null}
        </label>
      ))}
    </fieldset>
  );
}
