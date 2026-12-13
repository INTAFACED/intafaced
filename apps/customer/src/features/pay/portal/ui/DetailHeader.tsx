import type { ReactNode } from 'react';

export function DetailHeader({
  back,
  title,
  status,
  subtitle,
  action,
}: {
  back: { href: string; label: string };
  title: ReactNode;
  status?: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <header className="pp-detail-head">
      <a className="lt-link" href={back.href}>
        {back.label}
      </a>
      <div className="pp-detail-title">
        <div>
          <h2>
            {title}
            {status && <> {status}</>}
          </h2>
          {subtitle && <p className="lt-muted">{subtitle}</p>}
        </div>
        {action}
      </div>
    </header>
  );
}
