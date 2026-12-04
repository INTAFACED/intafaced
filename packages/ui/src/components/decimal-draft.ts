'use client';

/**
 * The text a decimal box keeps as typed when it is not an amount the field takes ("2.5" where only whole numbers go,
 * "0.123" past two decimals, "1e2"). While it stands the field's value is "", so nothing is ordered or sent on it,
 * and the box says why (issue 13397). A keystroke that makes it an amount again, or a value set from outside (Max, a
 * stepper, a paste), ends it. Shared by Input, the kit's DecimalInput and AmountField.
 */
import * as React from 'react';
import type { DecimalRefusal } from './input-logic.js';

export interface DecimalDraft {
  /** Exactly what is in the box. */
  text: string;
  refused: DecimalRefusal;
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
    if (value !== '' && draft !== null) setDraft(null);
  }
  return { draft: value === '' ? draft : null, setDraft };
}
