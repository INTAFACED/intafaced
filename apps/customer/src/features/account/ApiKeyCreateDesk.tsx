import '@intafaced/ui/app/rooms/security.css';
import type { FormEvent, ReactNode } from 'react';
import type { ApiKeyScopeEntry } from '@intafaced/contracts/api-keys';
import { AppScope, Icon, Pairs, PaneRow, Skel, Workspace } from '@intafaced/ui/app';
import type { ApiResult } from '../../shared/api';
import { Failure } from '../../shared/app-feedback';
import { apiKeysCopy as copy, scopeWords } from './api-keys-copy';
import { apiKeysDeskCopy } from './api-keys-desk-copy';
import { KeySafety } from './ApiKeys';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;

const DeskSafety = () => (
  <div className="ws-pane ak-safety">
    <div className="ws-body">
      <KeySafety />
    </div>
  </div>
);

export function ApiKeyCreateFrame({ side, children }: { side?: ReactNode; children: ReactNode }) {
  const { t, languageFor } = copy.useCopy();
  const k = apiKeysDeskCopy.useCopy().t;
  return (
    <div lang={languageFor('formTitle')}>
      <AppScope label={t('formTitle')}>
        <div data-room="api-keys" className="ak-room">
          <Workspace testId="api-key-create-desk" side={side ?? <DeskSafety />} sideLabel={k('formSide')}>
            <section className="ws-pane ak-head" aria-labelledby="api-key-create-title">
              <header className="ws-head">
                <h1 className="app-title" id="api-key-create-title">
                  {t('formTitle')}
                </h1>
                <span className="ws-sub">{t('formIntro')}</span>
                <div className="ws-tools">
                  <a className="app-link" href="/uc/safe/api-keys">
                    <Icon name="back" small />
                    {t('backToKeys')}
                  </a>
                </div>
              </header>
            </section>
            {children}
          </Workspace>
        </div>
      </AppScope>
    </div>
  );
}

export function CreateDeskPane({
  waiting,
  failure,
  retry,
  children,
}: {
  waiting: string | null;
  failure: Failed | null;
  retry: () => void;
  children: ReactNode;
}) {
  return (
    <div className="ws-pane ak-once">
      <div className="ws-body">
        {waiting !== null && <Skel rows={6} label={waiting} />}
        {failure && <Failure result={failure} retry={retry} />}
        {children}
      </div>
    </div>
  );
}

export function CreateDeskForm({
  onSubmit,
  notices,
  fields,
  perms,
  confirm,
}: {
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  notices: ReactNode;
  fields: ReactNode;
  perms: ReactNode;
  confirm: ReactNode;
}) {
  const k = apiKeysDeskCopy.useCopy().t;
  return (
    <form className="ak-form" data-testid="security__card" noValidate onSubmit={onSubmit}>
      {notices !== null && <div className="sd-notes ak-notes">{notices}</div>}
      <PaneRow cols="minmax(0, 0.8fr) minmax(0, 1.2fr)">
        <section className="ws-pane ak-step" aria-labelledby="api-key-step-key">
          <header className="ws-head">
            <h2 className="app-head" id="api-key-step-key">
              {k('stepKey')}
            </h2>
          </header>
          <div className="ws-body ak-fields">{fields}</div>
        </section>
        <div className="ws-pane ak-step ak-perms">
          <div className="ws-body">{perms}</div>
        </div>
      </PaneRow>
      <div className="ws-pane ak-step ak-confirm">
        <div className="ws-body">{confirm}</div>
      </div>
    </form>
  );
}

export function CreateWill({
  offered,
  ticked,
  blocked,
  ips,
  reaches,
}: {
  offered: readonly ApiKeyScopeEntry[];
  ticked: readonly string[];
  blocked: readonly ApiKeyScopeEntry[];
  ips: readonly string[];
  reaches: string | null;
}) {
  const { t } = copy.useCopy();
  const k = apiKeysDeskCopy.useCopy().t;
  const notTicked = offered.filter((entry) => !ticked.includes(entry.scope));
  return (
    <>
      <section className="ws-pane ak-will" aria-labelledby="api-key-will" data-testid="api-keys__will">
        <header className="ws-head">
          <h2 className="app-head" id="api-key-will">
            {k('willTitle')}
          </h2>
          <span className="ws-sub">{k('ticked', { count: ticked.length })}</span>
        </header>
        <div className="ws-body">
          <h3 className="ak-chosen__sub">{k('willCan')}</h3>
          {ticked.length === 0 ? (
            <p className="ak-none">{t('noScopes')}</p>
          ) : (
            <ul className="ak-rights">
              {offered
                .filter((entry) => ticked.includes(entry.scope))
                .map((entry) => (
                  <li key={entry.scope} data-on="">
                    <span aria-hidden="true">✓</span>
                    <span>{scopeWords(t, entry.scope)}</span>
                    <code lang="und">{entry.scope}</code>
                  </li>
                ))}
            </ul>
          )}
          {notTicked.length > 0 && (
            <>
              <h3 className="ak-chosen__sub">{k('willCannot')}</h3>
              <ul className="ak-rights">
                {notTicked.map((entry) => (
                  <li key={entry.scope}>
                    <span aria-hidden="true">○</span>
                    <span>{scopeWords(t, entry.scope)}</span>
                    <code lang="und">{entry.scope}</code>
                  </li>
                ))}
              </ul>
            </>
          )}
          <h3 className="ak-chosen__sub">{t('blockedTitle')}</h3>
          <ul className="ak-rights">
            {blocked.map((entry) => (
              <li key={entry.scope} data-never="">
                <span aria-hidden="true">×</span>
                <span>
                  {scopeWords(t, entry.scope)} <span className="app-t3">{t(`blocked_${entry.blockedBy ?? 'interactive_only'}`)}</span>
                </span>
              </li>
            ))}
            <li data-never="">
              <span aria-hidden="true">×</span>
              <span>{t('safetyWithdraw')}</span>
            </li>
          </ul>
          <Pairs
            items={[
              { key: 'from', label: t('colIps'), value: ips.length === 0 ? t('anyIp') : <bdi lang="und">{ips.join(', ')}</bdi> },
              { key: 'reaches', label: k('reaches'), value: reaches === null ? t('accountOwn') : <bdi lang="und">{reaches}</bdi> },
            ]}
          />
        </div>
      </section>
      <DeskSafety />
    </>
  );
}
