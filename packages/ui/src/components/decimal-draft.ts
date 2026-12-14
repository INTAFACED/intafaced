'use client';

import * as React from 'react';
import type { DecimalOptions, DecimalRefusal, TypedDecimal } from './input-logic.js';

export interface DecimalDraft {
  text: string;
  value: string;
  refused: DecimalRefusal | null;
}

export function draftAfterTyping(raw: string, read: TypedDecimal, opts: DecimalOptions): DecimalDraft | null {
  if ('refused' in read) return { text: raw, value: '', refused: read.refused };
  const otherMark = (opts.decimalSeparator ?? '.') === '.' ? ',' : '.';
  return raw.includes(otherMark) ? { text: raw, value: read.value, refused: null } : null;
}

export interface Keystroke {
  read: TypedDecimal;
  raw: string;
  shown: string;
  caret: number;
}

interface RefusedMark {
  shown: string;
  at: number;
}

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
  if (refused === 'decimals') return { refuse: fractionDigits(raw) > fractionDigits(shown), mark: null };
  return { refuse: false, mark: null };
}

function fractionDigits(text: string): number {
  const mark = Math.max(text.lastIndexOf('.'), text.lastIndexOf(','));
  return mark < 0 ? 0 : text.length - mark - 1;
}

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
  draft: DecimalDraft | null;
  setDraft: (draft: DecimalDraft | null) => void;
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
