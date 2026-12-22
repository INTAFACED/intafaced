import type { ReactNode } from 'react';
import '@intafaced/ui/app/rooms/leftover.css';
import { isHiddenPath } from '../../../../app/feature-registry';
import { layoutCopy as c } from './copy';
import { groups as allGroups, noBusinessGroup } from './groups';
import { useVisibleGroups } from './Navigation';

const covers = (prefix: string, here: string) => here === prefix || here.startsWith(prefix + '/');

function currentHref(here: string): string | undefined {
  let best: { href: string; length: number } | undefined;
  for (const group of allGroups)
    for (const [href, , options] of group.items) {
      const prefix = options?.match ?? href;
      if (covers(prefix, here) && (!best || prefix.length > best.length)) best = { href, length: prefix.length };
    }
  return best?.href;
}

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
  const visible = useVisibleGroups();
  const lone = visible.length === 1 && visible[0] === noBusinessGroup;
  const current = currentHref(here);
  return (
    <div className="lf-portal" data-nav={lone ? undefined : ''}>
      {lone ? null : (
        <nav data-testid="plo-tabs" className="lf-portal__nav" aria-label={t('portalNav')}>
          {visible.map((group) => (
            <div key={group.label} className="lf-portal__group">
              <p className="lf-portal__label">{t(group.label)}</p>
              <ul>
                {group.items
                  .filter(([href]) => !isHiddenPath(href.split('?')[0]!))
                  .map(([href, label]) => (
                    <li key={href}>
                      <a href={href} aria-current={href === current ? 'page' : undefined}>
                        {t(label)}
                      </a>
                    </li>
                  ))}
              </ul>
            </div>
          ))}
        </nav>
      )}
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
