import * as React from 'react';
import { cn } from './cn.js';

export interface SkeletonProps extends React.ComponentProps<'div'> {
  width?: number | string;
  height?: number | string;
  circle?: boolean;
}

export function Skeleton({ className, width, height, circle = false, style, ...props }: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      data-slot="skeleton"
      style={{ width, height, ...style }}
      className={cn(
        'shrink-0 bg-panel',
        circle ? 'rounded-pill' : 'rounded-sm',
        'motion-safe:animate-[if-shimmer_1.6s_ease-in-out_infinite]',
        className,
      )}
      {...props}
    />
  );
}
