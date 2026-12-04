'use client';

/**
 * The text a decimal box keeps as typed instead of redrawing it from the value. Text that is not an amount the
 * field takes ("2.5" where only whole numbers go, "0.123" past two decimals, "1e2", "1,000") is kept with the
 * reason, and while it stands the field's value is "", so nothing is ordered or sent on it. Text typed with the
 * other decimal mark ("0,02" on a "." keyboard) is kept as typed beside the value it stands for, so the next key
 * is read against what the person typed, never against a redrawn mark. A keystroke the box redraws, or a value
 * set from outside (Max, a stepper, a paste), ends it. Shared by Input, the kit's DecimalInput and AmountField.
 */
import * as React from 'react';
import type { DecimalOptions, DecimalRefusal, TypedDecimal } from './input-logic.js';

export interface DecimalDraft {
  /** Exactly what is in the box. */
  text: string;
  /** The canonical value the text stands for: "" while it is refused. */
  value: string;
  /** Why the field does not take the text, or null when it does. */
  refused: DecimalRefusal | null;
}

/** The draft a keystroke leaves: the refused text, the text typed with the other mark, or null to redraw from the value. */
export function draftAfterTyping(raw: string, read: TypedDecimal, opts: DecimalOptions): DecimalDraft | null {
  if ('refused' in read) return { text: raw, value: '', refused: read.refused };
  const otherMark = (opts.decimalSeparator ?? '.') === '.' ? ',' : '.';
  return raw.includes(otherMark) ? { text: raw, value: read.value, refused: null } : null;
}

export function useDecimalDraft(value: string): {
  /** The draft the box shows, or null when it shows `value`. */
  draft: DecimalDraft | null;
  setDraft: (draft: DecimalDraft | null) => void;
} {
  const [draft, setDraft] = React.useState<DecimalDraft | null>(null);
  const [seen, setSeen] = React.useState(value);
  if (seen !== value) {
    setSeen(value);
    if (draft !== null && draft.value !== value) setDraft(null);
  }
  return { draft: draft !== null && draft.value === value ? draft : null, setDraft };
}
