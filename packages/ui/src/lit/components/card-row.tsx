import * as React from 'react';
import { clsx } from 'clsx';

export type CardRowProps = React.HTMLAttributes<HTMLElement> & {
  min?: string;
  as?: 'div' | 'section';
};

export function CardRow({ min = '16rem', as: Tag = 'div', className, style, ...rest }: CardRowProps) {
  return (
    <Tag
      {...rest}
      className={clsx('lt-grid', className)}
      style={{ gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${min}), 1fr))`, gap: 'var(--lit-gap-item)', ...style }}
    />
  );
}
