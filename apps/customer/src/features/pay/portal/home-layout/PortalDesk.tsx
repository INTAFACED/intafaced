import type { ReactNode } from 'react';
import '@intafaced/ui/app/rooms/leftover.css';
import { layoutCopy as c } from './copy';

export function PortalDesk({
  here,
  heading,
  title,
  purpose,
  action,
  children,
}: {
  here: string;
  heading: boolean;
  title: ReactNode;
  purpose?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  const { t } = c.useCopy();
  return (
    <div className="lf-portal">
      <div data-testid="pp" className="lf-portal__main">
        {!heading ? null : here === '/pay/merchant' ? (
          <h1 className="app-sr">{t('overviewHeading')}</h1>
        ) : (
          <header data-testid="plo-heading" className="lf-portal__head">
            <h1 className="app-title">{title}</h1>
            {purpose ? <p className="lf-portal__purpose">{purpose}</p> : null}
            {action ? <div className="lf-portal__action">{action}</div> : null}
          </header>
        )}
        {children}
      </div>
    </div>
  );
}
