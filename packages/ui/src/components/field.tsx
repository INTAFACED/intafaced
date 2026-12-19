'use client';

import * as React from 'react';
import { Field as FieldPrimitive } from '@base-ui/react/field';
import { CircleAlert } from 'lucide-react';
import { cn } from './cn.js';
import { DEFAULT_DENSITY, type Density } from './density.js';

export interface FieldContextValue {
  density: Density;
  invalid: boolean;
  required: boolean;
  disabled: boolean;
  describedBy: string | undefined;
}

const FieldContext = React.createContext<FieldContextValue | null>(null);

export function useFieldContext(): FieldContextValue | null {
  return React.useContext(FieldContext);
}

export interface FieldProps {
  label?: React.ReactNode;
  hint?: React.ReactNode;
  error?: string;
  required?: boolean;
  requiredLabel?: string;
  disabled?: boolean;
  density?: Density;
  orientation?: 'vertical' | 'horizontal';
  labelAction?: React.ReactNode;
  className?: string;
  children?: React.ReactNode;
}

export function Field({
  label,
  hint,
  error,
  required = false,
  requiredLabel = 'required',
  disabled = false,
  density = DEFAULT_DENSITY,
  orientation = 'vertical',
  labelAction,
  className,
  children,
}: FieldProps) {
  const uid = React.useId();
  const hintId = `${uid}-hint`;
  const errorId = `${uid}-error`;
  const hasError = Boolean(error);
  const hasHint = hint !== undefined && hint !== null && hint !== false && hint !== '';
  const horizontal = orientation === 'horizontal';
  const describedBy = [hasHint ? hintId : null, hasError ? errorId : null].filter(Boolean).join(' ') || undefined;

  const ctx = React.useMemo<FieldContextValue>(
    () => ({ density, invalid: hasError, required, disabled, describedBy }),
    [density, hasError, required, disabled, describedBy],
  );

  const hasLabelRow = label !== undefined && label !== null && label !== false && label !== '';

  return (
    <FieldContext.Provider value={ctx}>
      <FieldPrimitive.Root
        invalid={hasError}
        disabled={disabled}
        data-slot="field"
        data-density={density}
        data-orientation={orientation}
        className={cn(
          horizontal ? 'grid grid-cols-[8rem_minmax(0,1fr)] items-start gap-x-3 gap-y-1' : 'flex min-w-0 flex-col gap-2',
          className,
        )}
      >
        {hasLabelRow || labelAction ? (
          <div
            data-slot="field-label-row"
            className={cn(
              'flex min-w-0 items-center justify-between gap-2',
              horizontal &&
                cn('flex-col items-start justify-center gap-0.5', density === 'dense' ? 'min-h-(--if-ctl-h-dense)' : 'min-h-(--if-ctl-h)'),
            )}
          >
            {hasLabelRow ? (
              <FieldPrimitive.Label
                data-slot="field-label"
                className={cn('min-w-0 font-normal text-fg-2 data-disabled:opacity-40', density === 'dense' ? 'text-xs' : 'text-sm')}
              >
                {label}
                {required ? (
                  <>
                    <span aria-hidden="true" className="ms-0.5 text-fg-2">
                      *
                    </span>
                    <span className="sr-only"> {requiredLabel}</span>
                  </>
                ) : null}
              </FieldPrimitive.Label>
            ) : null}
            {labelAction ? (
              <span data-slot="field-label-action" className="shrink-0 text-xs">
                {labelAction}
              </span>
            ) : null}
          </div>
        ) : null}
        <div className={cn('min-w-0', horizontal && 'col-start-2')}>{children}</div>
        {hasHint ? (
          <FieldPrimitive.Description id={hintId} data-slot="field-hint" className={cn('text-xs text-fg-2', horizontal && 'col-start-2')}>
            {hint}
          </FieldPrimitive.Description>
        ) : null}
        <FieldPrimitive.Error
          match={hasError}
          id={errorId}
          role="alert"
          data-slot="field-error"
          className={cn('flex items-start gap-1 text-xs text-error-text', horizontal && 'col-start-2')}
        >
          {hasError ? (
            <>
              <CircleAlert aria-hidden="true" size={14} strokeWidth={2} className="mt-px shrink-0" />
              <span>{error}</span>
            </>
          ) : null}
        </FieldPrimitive.Error>
      </FieldPrimitive.Root>
    </FieldContext.Provider>
  );
}
