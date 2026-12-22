import '@intafaced/ui/app/rooms/security.css';
import type { ReactNode } from 'react';
import type { ApiKeyRecord } from '@intafaced/contracts/api-keys';
import { AppScope, Icon, Pairs, PaneRow, Skel, StatusWord, Workspace } from '@intafaced/ui/app';
import type { ApiResult } from '../../shared/api';
import { Failure } from '../../shared/app-feedback';
import { apiKeysCopy as copy } from './api-keys-copy';
import { apiKeysDeskCopy } from './api-keys-desk-copy';
import { RevokedReason, stateOf } from './ApiKeys';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;

const Part = ({ children, fill = false }: { children: ReactNode; fill?: boolean }) => (
  <div className="ws-pane ak-part" data-fill={fill || undefined}>
    <div className="ws-body">{children}</div>
  </div>
);

export function ApiKeyDetailDesk({
  record,
  now,
  waiting,
  failure,
  refused,
  retry,
  facts,
  rotate,
  expiry,
  request,
  usage,
  calls,
}: {
  record: ApiKeyRecord | null;
  now: number;
  waiting: boolean;
  failure: Failed | null;
  refused: string | null;
  retry: () => void;
  facts: readonly { label: string; value: ReactNode }[];
  rotate: ReactNode;
  expiry: ReactNode;
  request: ReactNode;
  usage: ReactNode;
  calls: ReactNode;
}) {
  const { t, languageFor } = copy.useCopy();
  const k = apiKeysDeskCopy.useCopy().t;
  const state = record ? stateOf(record, now) : null;
  const side = record ? (
    <section className="ws-pane ak-facts" data-testid="security__card" id="api-key-detail" aria-label={t('detailRegion')}>
      <header className="ws-head">
        <h2 className="app-head">{t('detailRegion')}</h2>
      </header>
      <div className="ws-body">
        <Pairs items={facts.map((row, index) => ({ key: String(index), label: row.label, value: row.value }))} />
      </div>
    </section>
  ) : undefined;
  return (
    <div lang={languageFor('detailTitle')}>
      <AppScope label={record ? record.name : t('detailTitle')}>
        <div data-room="api-keys" className="ak-room">
          <Workspace testId="api-key-detail-desk" side={side} sideLabel={k('detailSide')}>
            <section className="ws-pane ak-head" aria-labelledby="api-key-detail-title">
              <header className="ws-head">
                <h1 className="app-title" id="api-key-detail-title">
                  {record ? <bdi lang="und">{record.name}</bdi> : t('detailTitle')}
                </h1>
                {record && (
                  <span className="ws-sub">
                    <code lang="und">{record.prefix}</code>
                  </span>
                )}
                <div className="ws-tools">
                  {record &&
                    (record.revoked ? (
                      <StatusWord>
                        <RevokedReason apiKey={record} />
                      </StatusWord>
                    ) : (
                      <StatusWord tone={state === 'stateActive' ? 'done' : 'plain'}>{state && t(state)}</StatusWord>
                    ))}
                  <a className="app-link" href="/uc/safe/api-keys">
                    <Icon name="back" small />
                    {t('backToKeys')}
                  </a>
                </div>
              </header>
              <div className="ws-body">
                <p className="ak-cap">{t('detailExplain')}</p>
              </div>
            </section>
            {!record && (
              <Part>
                {waiting && <Skel rows={6} label={t('detailLoading')} />}
                {refused !== null && <p role="alert">{refused}</p>}
                {failure && <Failure result={failure} retry={retry} />}
              </Part>
            )}
            {record && (
              <>
                {state === 'stateActive' ? (
                  <PaneRow cols="minmax(0, 1fr) minmax(0, 1fr)">
                    <Part>
                      <h2>{k('rotateTitle')}</h2>
                      <p className="ak-cap">{k('rotateLine')}</p>
                      {rotate}
                      {request}
                    </Part>
                    <Part>{expiry}</Part>
                  </PaneRow>
                ) : (
                  <Part>
                    <p className="ak-none">{t('notLive')}</p>
                  </Part>
                )}
                <Part>{usage}</Part>
                <Part fill>{calls}</Part>
              </>
            )}
          </Workspace>
        </div>
      </AppScope>
    </div>
  );
}
