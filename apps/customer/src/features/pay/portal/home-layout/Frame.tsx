import type { ReactNode } from 'react';
import { useAppProduct } from '@intafaced/ui/product';
import { layoutCopy as c } from './copy';
import { PortalDesk } from './PortalDesk';
import { LayoutNavigation } from './Navigation';
import './home-layout.css';
import '../../pay-rooms.css';

export function LayoutFrame({
  here,
  heading = true,
  desk: deskWanted = false,
  title,
  purpose,
  action,
  children,
}: {
  here: string;
  heading?: boolean;
  desk?: boolean;
  title: ReactNode;
  purpose?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  const { t } = c.useCopy();
  const desk = useAppProduct() === 'desktop' && deskWanted;
  const dashboard = here === '/pay/merchant';
  if (desk)
    return (
      <PortalDesk here={here} heading={heading} title={title} purpose={purpose} action={action}>
        {children}
      </PortalDesk>
    );
  return (
    <div
      className={`plo pfo-tabs pay-portal ${dashboard ? 'plo--dashboard' : 'plo--list'} ${here === '/pay/payments' ? 'plo--payments' : ''}`}
    >
      <LayoutNavigation key={here} here={here} />
      <div data-testid="pp" className="plo-content pp">
        {!heading ? null : dashboard ? (
          <h1 className="lt-sr">{t('overviewHeading')}</h1>
        ) : (
          <header data-testid="plo-heading" className="plo-heading">
            <div>
              <h1>{title}</h1>
              {purpose && <p>{purpose}</p>}
            </div>
            {action}
          </header>
        )}
        {children}
      </div>
    </div>
  );
}
