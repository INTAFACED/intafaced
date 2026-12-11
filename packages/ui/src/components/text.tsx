import * as React from 'react';
import { cn } from './cn.js';
import type { TypeRole } from '../lit/contracts.js';

export interface TextProps extends React.HTMLAttributes<HTMLElement> {
  variant: TypeRole;
  as?: 'p' | 'span' | 'div' | 'h1' | 'h2' | 'h3' | 'h4' | 'strong' | 'small' | 'dt' | 'dd' | 'label' | 'figcaption';
}

const FACE: Partial<Record<TypeRole, string>> = {
  hero: 'var(--lit-font-figure)',
  figure: 'var(--lit-font-figure)',
  micro: 'var(--lit-font-mono)',
};

export function Text({ variant, as: Tag = 'p', className, style, ...rest }: TextProps) {
  const v = `--lit-type-${variant}`;
  return (
    <Tag
      {...rest}
      data-type-role={variant}
      className={cn('m-0', (variant === 'hero' || variant === 'figure') && 'tabular-nums', className)}
      style={{
        fontFamily: FACE[variant],
        fontSize: `var(${v}-size)`,
        lineHeight: `var(${v}-line)`,
        fontWeight: `var(${v}-weight)`,
        letterSpacing: `var(${v}-tracking)`,
        ...style,
      }}
    />
  );
}
