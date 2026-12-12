import { Icon, Panel, Row, Rows } from '@intafaced/ui/app';
import '@intafaced/ui/app/app.css';
import '@intafaced/ui/app/parts.css';
import '@intafaced/ui/app/parts-shared.css';
import '@intafaced/ui/app/parts-wayin.css';
import { useSession } from '../../session';
import { useAppStoreLink } from '../app-store-link';
import { helpCopy } from '../help-copy';
import { pagesCopy } from '../public-pages-copy';

export function GetAppArticle() {
  const { t, languageFor } = pagesCopy.useCopy();
  const help = helpCopy.useCopy();
  const { session } = useSession();
  const store = useAppStoreLink();
  return (
    <div data-room="help" data-testid="get-app" lang={languageFor('appTitle')}>
      <div data-system="app" className="app-shell">
        <div className="app-cols">
          <div className="app-c8 app-col">
            <Panel>
              <div className="app-panel__body">
                <nav aria-label={help.t('breadcrumbs')} lang={help.languageFor('libraryHome')}>
                  <a href="/help" className="app-link">
                    {help.t('libraryHome')}
                  </a>
                </nav>
                <article className="app-art__words">
                  <h1 className="app-title">{t('appTitle')}</h1>
                  <section className="app-art__words" role="status">
                    <h2 className="app-head">{t(store ? 'appStoreTitle' : 'appNoneTitle')}</h2>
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
                    <h2 className="app-head">{t('appHomeTitle')}</h2>
                    <p>{t('appIphone')}</p>
                    <p>{t('appAndroid')}</p>
                    <p>
                      <a className="app-link" href="/money">
                        {t('appOpen')}
                      </a>
                    </p>
                  </section>
                </article>
              </div>
            </Panel>
          </div>
          <div className="app-c4 app-col">
            <Panel title={t('stuckTitle')}>
              <Rows>
                <li>
                  <Row lead={<Icon name="help" small />} name={t('stuckSend')} sub={t('stuckSendNote')} href="/support/new" chevron />
                </li>
                {session && (
                  <li>
                    <Row size="one" lead={<Icon name="book" small />} name={t('stuckMine')} href="/support/tickets" chevron />
                  </li>
                )}
              </Rows>
            </Panel>
          </div>
        </div>
      </div>
    </div>
  );
}
