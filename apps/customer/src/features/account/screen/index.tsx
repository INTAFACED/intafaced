import './account.css';
import type { ScreenProps } from '../../../app/screen-types';
import { AccountRoutes } from '../AccountRoutes';
import { accountScreenCopy } from './copy';
import { sectionFor, sections } from './sections';
import { isHiddenPath } from '../../../app/feature-registry';
import { useProduct } from '../../../shared/product';
import { AccountDesk, FRAMES_ITSELF, deskAreaOf } from '../desk/AccountDesk';
const clean = (path: string) => path.split('?')[0]!.replace(/\/+$/, '') || '/';
const isAccountRoot = (path: string) => ['/uc/account', '/uc', '/account', '/uc/sub-accounts'].includes(clean(path));
const APP_SYSTEM_PAGES = new Set([
  '/uc/safe',
  '/uc/safe/all',
  '/uc/safe/api-keys',
  '/uc/safe/compromised',
  '/uc/safe/post-quantum',
  '/uc/safe/staff-access',
  '/view',
  '/uc/trade',
  '/verification',
]);
const DESKTOP_KEY_ROOMS = /^\/uc\/safe\/api-keys\/(new|[0-9a-fA-F-]{36})$/;

export default function AccountScreen({ path, search }: ScreenProps) {
  const { t } = accountScreenCopy.useCopy();
  const here = sectionFor(path);
  const desktop = useProduct() === 'desktop';
  const area = desktop ? deskAreaOf(path) : null;
  if (area !== null && !FRAMES_ITSELF.has(area))
    return (
      <div data-testid="acct" data-section={here} data-system="app">
        <AccountDesk here={area}>
          <AccountRoutes path={`${path}${search}`} />
        </AccountDesk>
      </div>
    );
  if (APP_SYSTEM_PAGES.has(clean(path)) || (desktop && DESKTOP_KEY_ROOMS.test(clean(path))))
    return (
      <div data-testid="acct" data-section={here}>
        <AccountRoutes path={`${path}${search}`} />
      </div>
    );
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
