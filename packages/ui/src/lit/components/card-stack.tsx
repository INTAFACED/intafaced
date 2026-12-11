import * as React from 'react';
import { clsx } from 'clsx';

export type StackCard = {
  label: string;
  value: React.ReactNode;
  href: string;
  mark?: React.ReactNode;
};

export type CardStackProps = Omit<React.HTMLAttributes<HTMLElement>, 'children'> & {
  label: string;
  front: StackCard;
  back: StackCard;
};

export function CardStack({ label, front, back, className, ...rest }: CardStackProps) {
  return (
    <section {...rest} className={clsx('lit-stack', className)} aria-label={label}>
      <a className="lit-stack__card" data-card="back" href={back.href}>
        <span data-part="label">{back.label}</span>
        <span data-part="peek">{back.value}</span>
      </a>
      <a className="lit-stack__card" data-card="front" href={front.href}>
        <span data-part="top">
          {front.mark ? <span data-part="mark">{front.mark}</span> : null}
          <span data-part="label">{front.label}</span>
        </span>
        <span data-part="figure">{front.value}</span>
      </a>
    </section>
  );
}

export function CardStackLoading({ className }: { className?: string }) {
  return (
    <section className={clsx('lit-stack', className)} aria-hidden="true" data-loading="">
      <span className="lit-stack__card" data-card="back" />
      <span className="lit-stack__card" data-card="front">
        <span data-part="skeleton" />
      </span>
    </section>
  );
}
