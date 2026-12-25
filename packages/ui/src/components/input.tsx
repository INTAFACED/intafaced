'use client';

import * as React from 'react';
import { CircleAlert } from 'lucide-react';
import { Input as InputPrimitive } from '@base-ui/react/input';
import { cn, fieldBox } from './cn.js';
import { controlHeight, controlPadX, controlText, DEFAULT_DENSITY, type Density } from './density.js';
import { useFieldContext } from './field.js';

type NativeInputProps = Omit<
  React.ComponentProps<'input'>,
  'value' | 'defaultValue' | 'onChange' | 'type' | 'inputMode' | 'size' | 'prefix' | 'children' | 'color'
>;

export interface InputProps extends NativeInputProps {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  density?: Density;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  loading?: boolean;
  invalid?: boolean;
  align?: 'start' | 'end';
  className?: string;
  inputClassName?: string;
}

function Spinner() {
  return (
    <span
      data-slot="input-spinner"
      aria-hidden="true"
      className="size-3.5 shrink-0 rounded-full border-2 border-current border-t-transparent text-fg-2 opacity-70 motion-safe:animate-spin"
    />
  );
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    value,
    defaultValue,
    onValueChange,
    density: densityProp,
    leading,
    trailing,
    loading = false,
    invalid: invalidProp,
    align = 'start',
    className,
    inputClassName,
    disabled: disabledProp,
    readOnly,
    required: requiredProp,
    'aria-describedby': describedByProp,
    ...domRest
  },
  ref,
) {
  const field = useFieldContext();
  const density = densityProp ?? field?.density ?? DEFAULT_DENSITY;
  const invalid = invalidProp ?? field?.invalid ?? false;
  const disabled = disabledProp ?? field?.disabled ?? false;
  const required = requiredProp ?? field?.required ?? false;
  const describedBy = [describedByProp, field?.describedBy].filter(Boolean).join(' ') || undefined;

  return (
    <div
      data-slot="input"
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
        {...domRest}
        type="text"
        {...(value !== undefined ? { value } : { defaultValue })}
        onChange={(e) => onValueChange?.(e.currentTarget.value)}
        ref={ref}
        disabled={disabled}
        readOnly={readOnly}
        required={required}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={describedBy}
        aria-busy={loading ? true : undefined}
        data-slot="input-control"
        className={cn(
          'min-w-0 flex-1 bg-transparent text-fg outline-none placeholder:text-fg-3 disabled:cursor-not-allowed',
          align === 'end' ? 'text-end' : 'text-start',
          inputClassName,
        )}
      />
      {loading ? <Spinner /> : null}
      {invalid ? (
        <CircleAlert data-slot="input-invalid-icon" size={16} strokeWidth={2} aria-hidden="true" className="shrink-0 text-error-text" />
      ) : null}
      {trailing ? (
        <span data-slot="input-trailing" className="flex shrink-0 items-center font-medium text-fg-2 [&_svg]:shrink-0">
          {trailing}
        </span>
      ) : null}
    </div>
  );
});
