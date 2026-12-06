'use client';

/**
 * The text a decimal box keeps as typed instead of redrawing it from the value. Text that is not an amount the
 * field takes (a second mark, "1e2", "1,000") is kept with the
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

/** One keystroke: how the box reads after it, its text, what it showed before, and where the caret stands after it. */
export interface Keystroke {
  read: TypedDecimal;
  raw: string;
  shown: string;
  caret: number;
}

/** Where a whole-number field refused a decimal mark: the text it kept, and where the mark would have gone. */
export interface RefusedMark {
  shown: string;
  at: number;
}

/**
 * Digits finer than the field's precision cannot be typed (J-cex-spot-04 #3: "finer digits cannot be typed"): the
 * keystroke that adds one ("20.15" where the tick is 0.1) is refused and the box keeps exactly what it showed, so it
 * never stands for a different number. Every later digit typed after it is finer still, so none joins on. In a field of
 * whole numbers the decimal mark is that keystroke ("1." where the lot is 1), and the digits typed where it would have
 * gone are its fraction, finer still: refused too, so "2.5" typed key by key keeps 2 and never becomes 25. Only a
 * keystroke that adds text is refused: a deletion is never undone, so a refused draft can always be emptied, and it
 * ends the refused mark, as does any keystroke elsewhere or a value set from outside.
 * `mark` is the refused mark the keystroke before left.
 */
function finerThanPrecision(key: Keystroke, mark: RefusedMark | null): { refuse: boolean; mark: RefusedMark | null } {
  const { read, raw, shown, caret } = key;
  const added = raw.length - shown.length;
  if (added <= 0) return { refuse: false, mark: null };
  const at = Math.max(0, caret - added);
  const refused = 'refused' in read ? read.refused : null;
  if (refused === 'whole' && !/[.,]/.test(shown)) return { refuse: true, mark: { shown, at } };
  if (
    mark !== null &&
    mark.shown === shown &&
    mark.at === at &&
    raw.slice(0, at) + raw.slice(caret) === shown &&
    /^[0-9]+$/.test(raw.slice(at, caret))
  ) {
    return { refuse: true, mark };
  }
  // A box can already show more than its precision takes ("20.15" once a market's tick moves from 0.01 to 0.1, or
  // "2.5" once its lot becomes 1). A key that makes it no finer than it was ("120.15", "12.5") is not the keystroke
  // that adds the finer digit: it is kept and refused in words, so the person sees why it holds no value.
  if (refused === 'decimals') return { refuse: fractionDigits(raw) > fractionDigits(shown), mark: null };
  return { refuse: false, mark: null };
}

/** How many digits the text has after its decimal mark: 0 when it has none. */
function fractionDigits(text: string): number {
  const mark = Math.max(text.lastIndexOf('.'), text.lastIndexOf(','));
  return mark < 0 ? 0 : text.length - mark - 1;
}

/** Puts the caret back where the person typed once React has drawn the refused keystroke's box back to `shown`. */
export function keepCaretAfterRefusedKey(box: HTMLInputElement, raw: string, shown: string): void {
  const at = Math.max(0, (box.selectionStart ?? raw.length) - (raw.length - shown.length));
  queueMicrotask(() => {
    if (box.isConnected && box.value === shown) {
      const pos = Math.min(at, shown.length);
      box.setSelectionRange(pos, pos);
    }
  });
}

export function useDecimalDraft(value: string): {
  /** The draft the box shows, or null when it shows `value`. */
  draft: DecimalDraft | null;
  setDraft: (draft: DecimalDraft | null) => void;
  /** Whether a keystroke adds digits finer than the field takes (finerThanPrecision), remembering a refused mark. */
  refusesKey: (key: Keystroke) => boolean;
} {
  const [draft, setDraft] = React.useState<DecimalDraft | null>(null);
  const mark = React.useRef<RefusedMark | null>(null);
  const refusesKey = React.useCallback((key: Keystroke) => {
    const verdict = finerThanPrecision(key, mark.current);
    mark.current = verdict.mark;
    return verdict.refuse;
  }, []);
  const [seen, setSeen] = React.useState(value);
  if (seen !== value) {
    setSeen(value);
    if (draft !== null && draft.value !== value) setDraft(null);
  }
  return { draft: draft !== null && draft.value === value ? draft : null, setDraft, refusesKey };
}
