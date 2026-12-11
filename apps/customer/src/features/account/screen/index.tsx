import './account.css';
import type { ScreenProps } from '../../../app/screen-types';
import { AccountRoutes } from '../AccountRoutes';
import { accountScreenCopy } from './copy';
import { sectionFor, sections } from './sections';
import { isHiddenPath } from '../../../app/feature-registry';
import { AccountOverview } from '../overview/AccountOverview';

/**
 * Account, Security, Trading permissions, Verification and Display (UI-SPEC 5.13): one docked settings panel with a
 * header bar, the section rail on the left behind a hairline, and the room beside it (on a phone, the sections sit as
 * a wrapped row under the header bar). The rooms draw with the desk's kit parts, straight in the panel (no `.legacy-room`
 * wrapper), and `account.css` lays them out.
 */
export default function AccountScreen({ path, search }: ScreenProps) {
  const { t } = accountScreenCopy.useCopy();
  // The account overview (issue 14390, the redesign's S23) is its own page with its own links, not a settings section.
  if (path.split('?')[0] === '/account/investing') return <AccountOverview />;
  const here = sectionFor(path);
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
