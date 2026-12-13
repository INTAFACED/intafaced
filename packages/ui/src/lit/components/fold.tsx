import * as React from 'react';
import { clsx } from 'clsx';

export type FoldProps = Omit<React.DetailsHTMLAttributes<HTMLDetailsElement>, 'onToggle' | 'title'> & {
  title: React.ReactNode;
  count?: number;
  onOpenChange?: (open: boolean) => void;
};

export function Fold({ title, count, onOpenChange, className, children, ...rest }: FoldProps) {
  return (
    <details {...rest} className={clsx('lit-fold', className)} onToggle={(e) => onOpenChange?.(e.currentTarget.open)}>
      <summary>
        <span data-part="title">{title}</span>
        {count !== undefined ? <span data-part="count">{count}</span> : null}
        <span data-part="mark" aria-hidden="true" />
      </summary>
      <div data-part="body">{children}</div>
    </details>
  );
}
