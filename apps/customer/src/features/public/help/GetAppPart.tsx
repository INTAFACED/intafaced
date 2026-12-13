import { useId, type Ref } from 'react';
import { useAppStoreLink } from '../app-store-link';
import { pagesCopy } from '../public-pages-copy';

export function GetAppPart({ headingRef }: { headingRef?: Ref<HTMLHeadingElement> }) {
  const { t, languageFor } = pagesCopy.useCopy();
  const store = useAppStoreLink();
  const heading = useId();
  return (
    <section className="app-art__words" aria-labelledby={heading} data-testid="get-app" lang={languageFor('appTitle')}>
      <h2 id={heading} className="app-head" ref={headingRef} tabIndex={-1}>
        {t('appTitle')}
      </h2>
      <section className="app-art__words" role="status">
        <h3 className="app-head">{t(store ? 'appStoreTitle' : 'appNoneTitle')}</h3>
        <p>{t(store ? 'appStoreBody' : 'appNoneBody')}</p>
        {store && (
          <div className="app-keys">
            <a className="app-key" href={store} rel="noopener noreferrer">
              {t('appStoreOpen')}
            </a>
          </div>
        )}
      </section>
      <section className="app-art__words">
        <h3 className="app-head">{t('appHomeTitle')}</h3>
        <p>{t('appIphone')}</p>
        <p>{t('appAndroid')}</p>
        <p>
          <a className="app-link" href="/money">
            {t('appOpen')}
          </a>
        </p>
      </section>
    </section>
  );
}
