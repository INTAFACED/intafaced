import * as React from 'react';
import { clsx } from 'clsx';

export type SearchFieldProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> & {
  label: string;
  icon?: React.ReactNode;
  after?: React.ReactNode;
};

export function SearchField({ label, icon, after, id, className, ...rest }: SearchFieldProps) {
  const auto = React.useId();
  const inputId = id ?? auto;
  return (
    <div className={clsx('lit-field-control', className)}>
      <label htmlFor={inputId} className="lt-sr">
        {label}
      </label>
      <div data-part="box">
        {icon ? (
          <span data-part="before" aria-hidden="true">
            {icon}
          </span>
        ) : null}
        <input {...rest} id={inputId} type="text" />
        {after}
      </div>
    </div>
  );
}
