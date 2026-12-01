import './account.css';
import type { ScreenProps } from '../../../app/screen-types';
import { AccountRoutes } from '../AccountRoutes';
import { accountScreenCopy } from './copy';
import { sectionFor, sectionHref, sections } from './sections';
import { isHiddenPath } from '../../../app/feature-registry';
import { useLookVariant } from '../../../shared/look-variant';

/**
 * Account, Security, Trading permissions, Verification and Display (UI-SPEC 5.13): a sub-nav and a column of panels.
 * The old views keep their data calls, guards and passkey logic; they render inside `.legacy-room` here, and
 * `account.css` lays them out. The design round draws three arrangements of the same parts, words and
 * actions, chosen by `?look=` on a test or beta build (shared/look-variant.ts; a real-money build draws a):
 * a, a side rail beside a wide room column; b, a title and section tabs over the room at full width; c, one docked
 * panel with a header bar, the rail inside it beside the room. While b or c is shown, the sub-nav's links carry the
 * same `?look=`, so walking from section to section keeps the layout being judged.
 */
export default function AccountScreen({ path, search }: ScreenProps) {
  const { t } = accountScreenCopy.useCopy();
  const here = sectionFor(path);
  const layout = useLookVariant();
  return (
    <div data-testid="acct" className="acct" data-section={here} data-layout={layout}>
      <nav data-testid="acct-nav" className="acct-nav" aria-label={t('Settings sections')}>
        <p className="acct-nav__title">{t('Settings')}</p>
        <ul>
          {sections
            .filter((section) => !isHiddenPath(section.href))
            .map((section) => (
              <li key={section.id}>
                <a href={sectionHref(section.href, layout)} aria-current={section.id === here ? 'page' : undefined}>
                  {t(section.title)}
                </a>
              </li>
            ))}
        </ul>
      </nav>
      <div data-testid="acct-body" className="acct-body legacy-room">
        <AccountRoutes path={`${path}${search}`} />
      </div>
    </div>
  );
}
