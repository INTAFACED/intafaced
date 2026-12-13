import * as React from 'react';
import { clsx } from 'clsx';

export type StatusNoteProps = {
  tone?: 'neutral' | 'warn' | 'error';
  title?: React.ReactNode;
  children?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
  'data-testid'?: string;
};

export function StatusNote({ tone = 'neutral', title, children, actions, className, 'data-testid': testId }: StatusNoteProps) {
  return (
    <div className={clsx('lit-note', className)} data-tone={tone} role={tone === 'error' ? 'alert' : 'status'} data-testid={testId}>
      {title ? <p data-part="title">{title}</p> : null}
      {children ? <div data-part="body">{children}</div> : null}
      {actions ? <div data-part="actions">{actions}</div> : null}
    </div>
  );
}
