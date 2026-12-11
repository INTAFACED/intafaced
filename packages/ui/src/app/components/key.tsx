import type { ButtonHTMLAttributes, ReactNode } from 'react';

/**
 * A key. One lime key per screen. Full width only on a money flow's last step, lime, and on its
 * receipt's key back, grey: the type refuses any other wide key. With an address it is a link drawn as a key.
 */
export type KeyProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'style'> & { children: ReactNode; href?: string } & (
    { variant: 'lime'; wide?: 'money-last-step' } | { variant: 'grey'; wide?: 'receipt-back' }
  );

export function Key({ variant, wide, children, href, type = 'button', ...rest }: KeyProps) {
  const cls = ['app-key', variant === 'lime' ? 'app-key--lime' : 'app-key--grey', wide ? 'app-key--wide' : ''].filter(Boolean).join(' ');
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
