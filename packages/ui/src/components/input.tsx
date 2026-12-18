'use client';

import * as React from 'react';
import { CircleAlert } from 'lucide-react';
import { Input as InputPrimitive } from '@base-ui/react/input';
import { cn, fieldBox } from './cn.js';
import { controlHeight, controlPadX, controlText, DEFAULT_DENSITY, type Density } from './density.js';
import { useFieldContext } from './field.js';
import type { DecimalSeparator } from './amount-input-logic.js';
import {
  blurDecimalValue,
  decimalRefusalWords,
  displayDecimal,
  pastedDecimalValue,
  readTypedDecimal,
  stepValueForKey,
  type DecimalRefusal,
} from './input-logic.js';
import { draftAfterTyping, keepCaretAfterRefusedKey, useDecimalDraft } from './decimal-draft.js';

type NativeInputProps = Omit<
  React.ComponentProps<'input'>,
  'value' | 'defaultValue' | 'onChange' | 'type' | 'inputMode' | 'size' | 'prefix' | 'children' | 'color'
>;

interface InputCommonProps extends NativeInputProps {
  density?: Density;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  loading?: boolean;
  invalid?: boolean;
  align?: 'start' | 'end';
  className?: string;
  inputClassName?: string;
}

export interface TextInputProps extends InputCommonProps {
  kind?: 'text';
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
}

export interface DecimalInputProps extends InputCommonProps {
  kind: 'decimal';
  value: string;
  onValueChange: (value: string) => void;
  precision: number;
  decimalSeparator?: DecimalSeparator;
  tick?: string;
  min?: string;
  max?: string;
  refusalWords?: (refused: DecimalRefusal, precision: number) => string;
}

export type InputProps = TextInputProps | DecimalInputProps;

function Spinner() {
  return (
    <span
      data-slot="input-spinner"
      aria-hidden="true"
      className="size-3.5 shrink-0 rounded-full border-2 border-current border-t-transparent text-fg-2 opacity-70 motion-safe:animate-spin"
    />
  );
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(function Input(props, ref) {
  const field = useFieldContext();
  const {
    density: densityProp,
    leading,
    trailing,
    loading = false,
    invalid: invalidProp,
    align,
    className,
    inputClassName,
    disabled: disabledProp,
    readOnly,
    required: requiredProp,
    onBlur,
    onKeyDown,
    onPaste,
    'aria-describedby': describedByProp,
  } = props;
  const isDecimal = props.kind === 'decimal';
  const { draft, setDraft, refusesKey } = useDecimalDraft(props.kind === 'decimal' ? props.value : '');
  const refusal =
    draft?.refused && props.kind === 'decimal' ? (props.refusalWords ?? decimalRefusalWords)(draft.refused, props.precision) : undefined;
  const refusalId = React.useId();

  const density = densityProp ?? field?.density ?? DEFAULT_DENSITY;
  const invalid = Boolean(refusal) || (invalidProp ?? field?.invalid ?? false);
  const disabled = disabledProp ?? field?.disabled ?? false;
  const required = requiredProp ?? field?.required ?? false;
  const describedBy = [describedByProp, field?.describedBy, refusal ? refusalId : null].filter(Boolean).join(' ') || undefined;
  const alignEnd = (align ?? (isDecimal ? 'end' : 'start')) === 'end';

  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const pendingCaret = React.useRef<number | null>(null);
  React.useImperativeHandle(ref, () => inputRef.current as HTMLInputElement);

  React.useLayoutEffect(() => {
    if (pendingCaret.current !== null && inputRef.current) {
      const pos = Math.max(0, Math.min(pendingCaret.current, inputRef.current.value.length));
      inputRef.current.setSelectionRange(pos, pos);
      pendingCaret.current = null;
    }
  });

  let kindProps: React.ComponentProps<'input'> & { onValueChange?: undefined };
  if (props.kind === 'decimal') {
    const {
      value,
      onValueChange,
      precision,
      decimalSeparator = '.',
      tick,
      min,
      max,
      refusalWords: _rw,
      kind: _k,
      density: _d,
      leading: _l,
      trailing: _t,
      loading: _lo,
      invalid: _i,
      align: _a,
      className: _c,
      inputClassName: _ic,
      disabled: _di,
      readOnly: _ro,
      required: _re,
      onBlur: _ob,
      onKeyDown: _ok,
      onPaste: _op,
      'aria-describedby': _ad,
      ...domRest
    } = props;
    const opts = { precision, decimalSeparator };

    kindProps = {
      ...domRest,
      type: 'text',
      inputMode: 'decimal',
      autoComplete: 'off',
      autoCorrect: 'off',
      spellCheck: false,
      value: draft?.text ?? displayDecimal(value, decimalSeparator),
      onChange: (e) => {
        const raw = e.currentTarget.value;
        const caret = e.currentTarget.selectionStart ?? raw.length;
        const read = readTypedDecimal(raw, opts);
        const before = draft?.text ?? displayDecimal(value, decimalSeparator);
        if (refusesKey({ read, raw, shown: before, caret })) {
          keepCaretAfterRefusedKey(e.currentTarget, raw, before);
          return;
        }
        const kept = draftAfterTyping(raw, read, opts);
        setDraft(kept);
        if ('refused' in read) {
          if (value !== '') onValueChange('');
          return;
        }
        const next = read.value;
        const shown = kept?.text ?? displayDecimal(next, decimalSeparator);
        pendingCaret.current = Math.max(0, caret - (raw.length - shown.length));
        if (next !== value) onValueChange(next);
      },
      onPaste: (e) => {
        onPaste?.(e);
        if (e.defaultPrevented || readOnly || disabled) return;
        e.preventDefault();
        setDraft(null);
        const next = pastedDecimalValue(value, e.clipboardData.getData('text'), opts);
        pendingCaret.current = displayDecimal(next, decimalSeparator).length;
        if (next !== value) onValueChange(next);
      },
      onKeyDown: (e) => {
        onKeyDown?.(e);
        if (e.defaultPrevented || tick === undefined || disabled || readOnly) return;
        const next = stepValueForKey(value, tick, e.key, e.shiftKey, { precision, min, max });
        if (next === null) return;
        e.preventDefault();
        if (next !== value) onValueChange(next);
      },
      onBlur: (e) => {
        const cleaned = blurDecimalValue(value);
        if (cleaned !== value) onValueChange(cleaned);
        onBlur?.(e);
      },
    };
  } else {
    const {
      value,
      defaultValue,
      onValueChange,
      kind: _k,
      density: _d,
      leading: _l,
      trailing: _t,
      loading: _lo,
      invalid: _i,
      align: _a,
      className: _c,
      inputClassName: _ic,
      disabled: _di,
      readOnly: _ro,
      required: _re,
      onBlur: _ob,
      onKeyDown: _ok,
      onPaste: _op,
      'aria-describedby': _ad,
      ...domRest
    } = props;
    kindProps = {
      ...domRest,
      type: 'text',
      ...(value !== undefined ? { value } : { defaultValue }),
      onChange: (e) => onValueChange?.(e.currentTarget.value),
      onPaste,
      onKeyDown,
      onBlur,
    };
  }

  return (
    <div
      data-slot="input"
      data-kind={isDecimal ? 'decimal' : 'text'}
      data-density={density}
      data-invalid={invalid ? '' : undefined}
      data-disabled={disabled ? '' : undefined}
      data-readonly={readOnly ? '' : undefined}
      data-loading={loading ? '' : undefined}
      className={cn(
        'flex w-full min-w-0 items-center gap-2 text-fg',
        fieldBox,
        controlHeight[density],
        controlText[density],
        controlPadX[density],
        invalid && 'border-error has-[input:focus]:border-error',
        !disabled && !readOnly && 'hover:bg-raised',
        readOnly && !disabled && 'bg-panel',
        'has-[input:focus-visible]:outline-solid has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-focus',
        disabled && 'cursor-not-allowed opacity-40',
        className,
      )}
    >
      {leading ? (
        <span data-slot="input-leading" className="flex shrink-0 items-center text-fg-2 [&_svg]:shrink-0">
          {leading}
        </span>
      ) : null}
      <InputPrimitive
        {...kindProps}
        ref={inputRef}
        disabled={disabled}
        readOnly={readOnly}
        required={required}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={describedBy}
        aria-busy={loading ? true : undefined}
        data-slot="input-control"
        className={cn(
          'min-w-0 flex-1 bg-transparent text-fg outline-none placeholder:text-fg-3 disabled:cursor-not-allowed',
          alignEnd ? 'text-end' : 'text-start',
          isDecimal && 'tabular-nums',
          inputClassName,
        )}
      />
      {loading ? <Spinner /> : null}
      {invalid ? (
        <CircleAlert data-slot="input-invalid-icon" size={16} strokeWidth={2} aria-hidden="true" className="shrink-0 text-error-text" />
      ) : null}
      {refusal ? (
        <span id={refusalId} data-slot="input-refusal" role="alert" className="sr-only">
          {refusal}
        </span>
      ) : null}
      {trailing ? (
        <span data-slot="input-trailing" className="flex shrink-0 items-center font-medium text-fg-2 [&_svg]:shrink-0">
          {trailing}
        </span>
      ) : null}
    </div>
  );
});
