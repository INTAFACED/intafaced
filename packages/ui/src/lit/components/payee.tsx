import * as React from 'react';
import { clsx } from 'clsx';

export type PayeeProps = {
  face: string;
  name?: React.ReactNode;
  handle?: React.ReactNode;
  badge?: React.ReactNode;
  confirmed?: boolean;
  className?: string;
  'data-testid'?: string;
};

const initial = (words: string) => ([...words.trim().replace(/^@/, '')][0] ?? '#').toLocaleUpperCase();

export function Payee({ face, name, handle, badge, confirmed, className, 'data-testid': testId }: PayeeProps) {
  return (
    <span className={clsx('lit-payee', className)} data-slot="payee" data-confirmed={confirmed ? '' : undefined} data-testid={testId}>
      <span data-part="face" aria-hidden="true">
        {initial(face)}
      </span>
      <span data-part="who">
        {name ? <span data-part="name">{name}</span> : null}
        {handle ? <span data-part="handle">{handle}</span> : null}
      </span>
      {badge ? <span data-part="badge">{badge}</span> : null}
      {confirmed ? (
        <svg
          data-part="tick"
          viewBox="0 0 24 24"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      ) : null}
    </span>
  );
}
