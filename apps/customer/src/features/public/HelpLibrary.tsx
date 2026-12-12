import { SUPPORT_KB_LIBRARY } from '@intafaced/contracts/support-desk-settings-procedures';
import { useResource } from '../../shared/resource';
import { Key } from '@intafaced/ui/app';
import { useSession } from '../session';
import { helpCopy as copy } from './help-copy';
import { helpCategoryHref, helpSectionHref } from './help-library';

export function HelpLibraryNav() {
  const { t, languageFor } = copy.useCopy();
  const { api, userId } = useSession();
  const library = useResource((signal) => api.call(SUPPORT_KB_LIBRARY, undefined, { signal }), `help-library:${userId ?? 'public'}`);
  const read = library.resource;
  return (
    <nav className="app-panel" aria-label={t('libraryTitle')} data-testid="help-library">
      {read.status === 'ready' && read.data.categories.length === 0 ? null : (
        <div className="app-panel__head">
          <h2 className="app-head" lang={languageFor('libraryTitle')}>
            {t('libraryTitle')}
          </h2>
        </div>
      )}
      {read.status === 'loading' ? (
        <div className="app-panel__body">
          <p className="app-label app-t2">{t('loadingLibrary')}</p>
        </div>
      ) : read.status === 'failed' ? (
        <div className="app-panel__body">
          <p className="app-label app-t2" lang={languageFor('libraryUnread')}>
            {t('libraryUnread')}
          </p>
          <div className="app-keys">
            <Key variant="grey" onClick={library.reload}>
              {t('retry')}
            </Key>
          </div>
        </div>
      ) : read.data.categories.length === 0 ? (
        <div className="app-panel__body">
          <p className="app-label app-t2" role="status" lang={languageFor('libraryEmpty')}>
            {t('libraryEmpty')}
          </p>
        </div>
      ) : (
        <ul className="app-topics">
          {read.data.categories.map((category) => (
            <li key={category.id}>
              <div className="app-topic">
                <a className="app-topic__name" href={helpCategoryHref(category.id)} lang="und">
                  {category.name}
                </a>
                {category.sections.length > 0 && (
                  <ul className="app-topic__sections">
                    {category.sections.map((section) => (
                      <li key={section.id}>
                        <a href={helpSectionHref(section.id)} lang="und">
                          {section.name}
                        </a>{' '}
                        <span className="app-t3">
                          {t('answersLabel')} <span lang="zxx">{section.articleCount}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}
