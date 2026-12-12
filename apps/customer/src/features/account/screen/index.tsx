import './account.css';
import type { ScreenProps } from '../../../app/screen-types';
import { AccountRoutes } from '../AccountRoutes';
import { accountScreenCopy } from './copy';
import { sectionFor, sections } from './sections';
import { isHiddenPath } from '../../../app/feature-registry';
import { AccountOverview } from '../overview/AccountOverview';
const isAccountRoot = (path: string) => ['/uc/account', '/uc', '/account'].includes(path.split('?')[0]!.replace(/\/+$/, '') || '/');

export default function AccountScreen({ path, search }: ScreenProps) {
  const { t } = accountScreenCopy.useCopy();
  if (path.split('?')[0] === '/account/investing') return <AccountOverview />;
  const here = sectionFor(path);
  if (isAccountRoot(path))
    return (
      <div data-testid="acct" data-section="account">
        <AccountRoutes path={`${path}${search}`} />
      </div>
    );
  return (
    <div data-testid="acct" className="acct" data-section={here}>
      <nav data-testid="acct-nav" className="acct-nav" aria-label={t('Settings sections')}>
        <p className="acct-nav__title">{t('Settings')}</p>
        <ul>
          {sections
            .filter((section) => !isHiddenPath(section.href))
            .map((section) => (
              <li key={section.id}>
                <a href={section.href} aria-current={section.id === here ? 'page' : undefined}>
                  {t(section.title)}
                </a>
              </li>
            ))}
        </ul>
      </nav>
      <div data-testid="acct-body" className="acct-body">
        <AccountRoutes path={`${path}${search}`} />
      </div>
    </div>
  );
}
