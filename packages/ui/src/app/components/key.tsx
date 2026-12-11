import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type KeyProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'style'> & { children: ReactNode; href?: string } & (
    { variant: 'lime'; wide?: 'money-last-step' } | { variant: 'grey'; wide?: 'receipt-back' } | { variant: 'line' | 'quiet'; wide?: never }
  );

const VARIANT = { lime: 'app-key--lime', grey: 'app-key--grey', line: 'app-key--line', quiet: 'app-key--quiet' } as const;

export function Key({ variant, wide, children, href, type = 'button', ...rest }: KeyProps) {
  const cls = ['app-key', VARIANT[variant], wide ? 'app-key--wide' : ''].filter(Boolean).join(' ');
  if (href)
    return (
      <a className={cls} href={href}>
        {children}
      </a>
    );
  return (
    <button {...rest} type={type} className={cls} data-wide={wide}>
      {children}
    </button>
  );
}
