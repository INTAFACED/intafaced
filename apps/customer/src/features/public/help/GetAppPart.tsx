import { useId, type Ref } from 'react';
import { DeadEnd, Key } from '@intafaced/ui/app';
import { useAppStoreLink } from '../app-store-link';
import { pagesCopy } from '../public-pages-copy';

export function GetAppPart({ headingRef }: { headingRef?: Ref<HTMLHeadingElement> }) {
  const { t, languageFor } = pagesCopy.useCopy();
  const heading = useId();
  const store = useAppStoreLink();
  return (
    <section id="get-app" className="app-art__words" aria-labelledby={heading} data-testid="get-app" lang={languageFor('appTitle')}>
      <h2 id={heading} className="app-head" ref={headingRef} tabIndex={-1}>
        {t('appTitle')}
      </h2>
      {store ? (
        <section aria-labelledby="app-store" className="app-art__words">
          <h3 id="app-store" className="app-head">
            {t('appStoreTitle')}
          </h3>
          <p>{t('appStoreBody')}</p>
          <div className="app-keys">
            <a className="app-key" href={store} rel="noopener noreferrer">
              {t('appStoreOpen')}
            </a>
          </div>
        </section>
      ) : (
        <div role="status">
          <DeadEnd title={t('appNoneTitle')} icon="help" headingLevel={3}>
            <p>{t('appNoneBody')}</p>
          </DeadEnd>
        </div>
      )}
      <section aria-labelledby="app-home" className="app-art__words">
        <h3 id="app-home" className="app-head">
          {t('appHomeTitle')}
        </h3>
        <ul>
          <li>{t('appIphone')}</li>
          <li>{t('appAndroid')}</li>
        </ul>
        <div className="app-keys">
          <Key variant="grey" href="/money">
            {t('appOpen')}
          </Key>
        </div>
      </section>
    </section>
  );
}
