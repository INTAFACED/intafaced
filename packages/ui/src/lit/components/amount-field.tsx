import * as React from 'react';
import { clsx } from 'clsx';
import { parsePasted, toDisplay, type DecimalSeparator } from '../../components/amount-input-logic.js';
import { decimalRefusalWords, readTypedDecimal, type DecimalRefusal } from '../../components/input-logic.js';
import { draftAfterTyping, keepCaretAfterRefusedKey, useDecimalDraft } from '../../components/decimal-draft.js';

export type AmountFieldProps = {
  label: string;
  hideLabel?: boolean;
  value: string;
  onChange: (value: string) => void;
  precision: number;
  unit?: React.ReactNode;
  size?: 'md' | 'hero';
  available?: React.ReactNode;
  max?: { label: string; onSelect: () => void };
  hint?: React.ReactNode;
  error?: React.ReactNode;
  decimalSeparator?: DecimalSeparator;
  refusalWords?: (refused: DecimalRefusal, precision: number) => string;
  placeholder?: string;
  disabled?: boolean;
  readOnly?: boolean;
  id?: string;
  name?: string;
  autoFocus?: boolean;
  onBlur?: React.FocusEventHandler<HTMLInputElement>;
  className?: string;
  'data-testid'?: string;
};

export function AmountField({
  label,
  hideLabel,
  value,
  onChange,
  precision,
  unit,
  size = 'md',
  available,
  max,
  hint,
  error: callerError,
  decimalSeparator = '.',
  refusalWords = decimalRefusalWords,
  placeholder = '0',
  disabled,
  readOnly,
  id,
  name,
  autoFocus,
  onBlur,
  className,
  'data-testid': testId,
}: AmountFieldProps) {
  const auto = React.useId();
  const { draft, setDraft, refusesKey } = useDecimalDraft(value);
  const error = callerError ?? (draft?.refused ? refusalWords(draft.refused, precision) : undefined);
  const inputId = id ?? auto;
  const inputRef = React.useRef<HTMLInputElement>(null);
  const caret = React.useRef<number | null>(null);
  const display = draft?.text ?? toDisplay(value, decimalSeparator);
  const note = error || hint;
  const describedBy = [available ? `${inputId}-available` : null, note ? `${inputId}-note` : null].filter(Boolean).join(' ') || undefined;

  React.useLayoutEffect(() => {
    const input = inputRef.current;
    if (caret.current === null || !input) return;
    const at = Math.max(0, Math.min(caret.current, input.value.length));
    input.setSelectionRange(at, at);
    caret.current = null;
  });

  return (
    <div
      className={clsx('lit-amount', className)}
      data-slot="amount-field"
      data-size={size}
      data-invalid={error ? '' : undefined}
      data-disabled={disabled ? '' : undefined}
      data-testid={testId}
    >
      <label htmlFor={inputId} className={hideLabel ? 'lit-sr' : undefined}>
        {label}
      </label>
      <div data-part="box">
        <input
          ref={inputRef}
          id={inputId}
          name={name}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
          autoFocus={autoFocus}
          placeholder={placeholder}
          disabled={disabled}
          readOnly={readOnly}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          value={display}
          onChange={(e) => {
            const raw = e.currentTarget.value;
            const at = e.currentTarget.selectionStart ?? raw.length;
            const read = readTypedDecimal(raw, { precision, decimalSeparator });
            const shown = display;
            if (refusesKey({ read, raw, shown, caret: at })) {
              keepCaretAfterRefusedKey(e.currentTarget, raw, shown);
              return;
            }
            const kept = draftAfterTyping(raw, read, { precision, decimalSeparator });
            setDraft(kept);
            if ('refused' in read) {
              if (value !== '') onChange('');
              return;
            }
            const next = read.value;
            caret.current = Math.max(0, at - (raw.length - (kept?.text ?? toDisplay(next, decimalSeparator)).length));
            if (next !== value) onChange(next);
          }}
          onPaste={(e) => {
            if (readOnly) return;
            e.preventDefault();
            setDraft(null);
            const pasted = parsePasted(e.clipboardData.getData('text'), { precision, decimalSeparator });
            if (pasted === null || pasted === value) return;
            caret.current = toDisplay(pasted, decimalSeparator).length;
            onChange(pasted);
          }}
          onBlur={(e) => {
            if (value.endsWith('.')) onChange(value.slice(0, -1));
            onBlur?.(e);
          }}
        />
        {unit ? <span data-part="unit">{unit}</span> : null}
      </div>
      {available || max ? (
        <div data-part="foot">
          {available ? (
            <span id={`${inputId}-available`} data-part="available">
              {available}
            </span>
          ) : null}
          {max ? (
            <button type="button" data-part="max" disabled={disabled || readOnly} onClick={max.onSelect}>
              {max.label}
            </button>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <small id={`${inputId}-note`} data-part="error" role="alert">
          {error}
        </small>
      ) : hint ? (
        <small id={`${inputId}-note`} data-part="hint">
          {hint}
        </small>
      ) : null}
    </div>
  );
}
