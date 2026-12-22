import '@intafaced/ui/app/rooms/security.css';
import { useState, type ReactNode } from 'react';
import type { ApiKeyList, ApiKeyRecord } from '@intafaced/contracts/api-keys';
import { IDENTITY_DEVELOPER_KEYS_CALLS } from '@intafaced/contracts/identity-developer-keys-procedures';
import { Icon, Key, Pairs, Pane, PaneEmpty, PaneRow, Skel, Stats, Tag, Workspace, type Pair, type Stat } from '@intafaced/ui/app';
import { num } from '../../data';
import { NO_FIGURE } from '../../shared/money';
import { useResource, type Resource } from '../../shared/resource';
import { Failure } from '../../shared/app-feedback';
import { useSession } from '../session';
import { apiKeysCopy as copy, scopeWords, type ApiKeysPlainKey } from './api-keys-copy';
import { apiKeysDeskCopy } from './api-keys-desk-copy';
import { CanDoPanel, ConnectedApps, KeySafetyPanel, RevokedReason, SandboxPanel, StateWord, canDoOf, stateOf } from './ApiKeys';
import { RevokeAllKeys } from './ApiKeysRevokeAll';
import { ApiKeysCallLog } from './ApiKeysCallLog';
import { ApiKeysLimits } from './ApiKeysLimits';
import { ApiKeysUsage } from './ApiKeysUsage';
import { ApiVersionPanel } from './ApiVersionPanel';
import { OrgKeys } from './OrgKeys';
import { capRefusal } from './developer-keys-api';

const SOON = 30 * 24 * 60 * 60 * 1000;

function CallsOnRecord({ keyId }: { keyId: string }) {
  const k = apiKeysDeskCopy.useCopy().t;
  const { api, userId } = useSession();
  const { resource } = useResource(
    (signal) => api.call(IDENTITY_DEVELOPER_KEYS_CALLS, { keyId, limit: 1 }, { signal }),
    `api-key-calls-total:${userId}:${keyId}`,
  );
  if (resource.status === 'loading') return <Skel rows={1} label={k('calls')} />;
  if (resource.status === 'failed' || !Number.isInteger(resource.data.total))
    return (
      <span className="app-t3">
        {NO_FIGURE}
        <span className="app-sr"> {k('callsUnread')}</span>
      </span>
    );
  return <>{num.count(resource.data.total)}</>;
}

function ChosenKey({
  apiKey,
  now,
  at,
  accountOf,
  busy,
  onRevoke,
}: {
  apiKey: ApiKeyRecord;
  now: number;
  at: (iso: string, year?: boolean) => ReactNode;
  accountOf: (key: ApiKeyRecord) => ReactNode;
  busy: boolean;
  onRevoke: (key: ApiKeyRecord) => void;
}) {
  const { t } = copy.useCopy();
  const k = apiKeysDeskCopy.useCopy().t;
  const state = stateOf(apiKey, now);
  const facts: Pair[] = [
    { key: 'can', label: k('canDo'), value: t(canDoOf(apiKey.scopes)) },
    {
      key: 'from',
      label: k('from'),
      value: apiKey.ipAllowlist.length === 0 ? t('anyIp') : <bdi lang="und">{k('onlyFrom', { ips: apiKey.ipAllowlist.join(', ') })}</bdi>,
    },
    { key: 'account', label: k('account'), value: accountOf(apiKey) },
    { key: 'mode', label: t('colMode'), value: t(apiKey.mode === 'live' ? 'modeLive' : 'modeSandbox') },
    { key: 'signature', label: t('fieldSignature'), value: t(apiKey.requireSignature ? 'signatureOn' : 'signatureOff') },
    { key: 'created', label: t('colCreated'), value: at(apiKey.createdAt, true) },
    { key: 'used', label: t('colLastUsed'), value: apiKey.lastUsedAt === null ? t('neverUsed') : at(apiKey.lastUsedAt) },
    { key: 'ends', label: t('colEnds'), value: apiKey.expiresAt === null ? t('noEnd') : at(apiKey.expiresAt, true) },
    { key: 'calls', label: k('calls'), value: <CallsOnRecord keyId={apiKey.id} /> },
  ];
  return (
    <section className="ws-pane ak-chosen" aria-labelledby="api-keys-chosen" data-testid="api-keys__chosen">
      <header className="ws-head">
        <h2 className="app-head" id="api-keys-chosen">
          <Icon name={apiKey.kind === 'agent' ? 'agent' : 'key'} small />
          <bdi lang="und">{apiKey.name}</bdi>
        </h2>
        <div className="ws-tools">
          <StateWord apiKey={apiKey} state={state} />
        </div>
      </header>
      <div className="ws-body">
        <p className="ak-chosen__id">
          <code lang="und">{apiKey.prefix}</code>
          {apiKey.kind === 'agent' && <Tag>{t('agentBadge')}</Tag>}
        </p>
        <Pairs items={facts} label={apiKey.name} />
        <h3 className="ak-chosen__sub">{k('rights')}</h3>
        <ul className="ak-rights">
          {apiKey.scopes.map((scope) => (
            <li key={scope}>
              <span aria-hidden="true">{scope.endsWith(':read') ? '◦' : '•'}</span>
              <span>{scopeWords(t, scope)}</span>
              <code lang="und">{scope}</code>
            </li>
          ))}
          <li data-never="">
            <span aria-hidden="true">×</span>
            <span>
              <b>{t('canNever')}</b> {t('safetyWithdraw')}
            </span>
          </li>
        </ul>
        {state === 'stateRevoked' && (
          <p className="app-t2">
            <RevokedReason apiKey={apiKey} />
          </p>
        )}
        <div className="ak-chosen__acts">
          <Key variant="grey" href={`/uc/safe/api-keys/${apiKey.id}`}>
            {k('open')}
          </Key>
          {state === 'stateActive' && (
            <Key variant="quiet" aria-disabled={busy || undefined} onClick={() => !busy && onRevoke(apiKey)}>
              {k('revokeThis')}
            </Key>
          )}
        </div>
      </div>
    </section>
  );
}

export function ApiKeysDesk({
  resource,
  reload,
  notice,
  busy,
  showAccount,
  at,
  accountOf,
  onRevoke,
  onRevokedAll,
  sheet,
}: {
  resource: Resource<ApiKeyList>;
  reload: () => void;
  notice: ApiKeysPlainKey | null;
  busy: boolean;
  showAccount: boolean;
  at: (iso: string, year?: boolean) => ReactNode;
  accountOf: (key: ApiKeyRecord) => ReactNode;
  onRevoke: (key: ApiKeyRecord) => void;
  onRevokedAll: () => void;
  sheet: ReactNode;
}) {
  const { t } = copy.useCopy();
  const k = apiKeysDeskCopy.useCopy().t;
  const [chosenId, setChosenId] = useState<string | null>(null);
  const now = Date.now();
  const ready = resource.status === 'ready' ? resource.data : null;
  const keys = ready?.keys ?? [];
  const capped = ready ? capRefusal(ready.cap) : null;
  const live = keys.filter((key) => stateOf(key, now) === 'stateActive');
  const chosen = keys.find((key) => key.id === chosenId) ?? live[0] ?? keys[0] ?? null;
  const unknown = (
    <span className="app-t3">
      {NO_FIGURE}
      <span className="app-sr"> {k('unknown')}</span>
    </span>
  );
  const stats: Stat[] = [
    {
      key: 'live',
      label: k('statLive'),
      value: !ready ? unknown : ready.cap.limit === null ? live.length : k('statLiveOf', { live: live.length, limit: ready.cap.limit }),
    },
    { key: 'agents', label: k('statAgents'), value: ready ? live.filter((key) => key.kind === 'agent').length : unknown },
    { key: 'unused', label: k('statUnused'), value: ready ? live.filter((key) => key.lastUsedAt === null).length : unknown },
    {
      key: 'ending',
      label: k('statEnding'),
      value: ready ? live.filter((key) => key.expiresAt !== null && Date.parse(key.expiresAt) - now <= SOON).length : unknown,
    },
    { key: 'closed', label: k('statClosed'), value: ready ? keys.length - live.length : unknown },
  ];
  const create = capped ? null : (
    <Key variant="lime" href="/uc/safe/api-keys/new">
      <Icon name="key" small />
      {t('create')}
    </Key>
  );

  const table = (
    <table data-testid="api-keys__table" className="app-table app-keys__table ak-table" aria-label={t('capTitle')}>
      <thead>
        <tr>
          <th scope="col">{t('colName')}</th>
          <th scope="col">{t('colCanDo')}</th>
          <th scope="col">{t('colKey')}</th>
          <th scope="col">{t('colLastUsed')}</th>
          <th scope="col">{t('colEnds')}</th>
          <th scope="col">{t('colState')}</th>
          <th scope="col">
            <span className="app-sr">{t('colActions')}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {keys.map((key) => {
          const state = stateOf(key, now);
          return (
            <tr
              key={key.id}
              data-key-id={key.id}
              data-current={chosen?.id === key.id || undefined}
              data-closed={state === 'stateActive' ? undefined : ''}
              onClick={() => setChosenId(key.id)}
              onFocusCapture={() => setChosenId(key.id)}
            >
              <th scope="row">
                <span className="app-table__mk">
                  <span className="app-row__lead" aria-hidden="true">
                    <Icon name={key.kind === 'agent' ? 'agent' : 'key'} small />
                  </span>
                  <a className="app-link" href={`/uc/safe/api-keys/${key.id}`}>
                    <bdi lang="und">{key.name}</bdi>
                  </a>
                  {key.kind === 'agent' && (
                    <span data-testid="api-keys__agent">
                      <Tag>{t('agentBadge')}</Tag>
                    </span>
                  )}
                </span>
              </th>
              <td className="app-keys__wrap">
                <span className="app-keys__line" data-cell="can-do">
                  {t(canDoOf(key.scopes))}
                </span>
                <span className="app-sr" data-cell="scopes">
                  <bdi lang="und">{key.scopes.join(', ')}</bdi>
                </span>
                <span className="ak-sub" data-cell="ips">
                  {key.ipAllowlist.length === 0 ? t('anyIp') : <bdi lang="und">{key.ipAllowlist.join(', ')}</bdi>}
                </span>
                {showAccount && (
                  <span className="app-keys__line app-label app-t3" data-testid="api-keys__account">
                    {accountOf(key)}
                  </span>
                )}
              </td>
              <td>
                <span className="app-keys__line">
                  <code lang="und" className="app-t2">
                    {key.prefix}
                  </code>
                </span>
                <span className="ak-sub" data-cell="mode">
                  {t(key.mode === 'live' ? 'modeLive' : 'modeSandbox')}
                </span>
              </td>
              <td className="app-t2">{key.lastUsedAt === null ? t('neverUsed') : at(key.lastUsedAt)}</td>
              <td className="app-t2">{key.expiresAt === null ? t('noEnd') : at(key.expiresAt, true)}</td>
              <td className="app-keys__wrap">
                <StateWord apiKey={key} state={state} />
              </td>
              <td>
                {state === 'stateActive' && (
                  <span className="app-keys__acts">
                    <Key variant="quiet" href={`/uc/safe/api-keys/${key.id}`}>
                      {t('rotate')}
                    </Key>
                    <Key variant="quiet" aria-disabled={busy || undefined} onClick={() => !busy && onRevoke(key)}>
                      {t('revoke')}
                    </Key>
                  </span>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );

  const side = (
    <>
      {ready && chosen && (
        <ChosenKey key={chosen.id} apiKey={chosen} now={now} at={at} accountOf={accountOf} busy={busy} onRevoke={onRevoke} />
      )}
      {ready && keys.length === 0 && (
        <Pane title={k('chosenTitle')} label={k('pick')}>
          <PaneEmpty>{k('noKeys')}</PaneEmpty>
        </Pane>
      )}
      <KeySafetyPanel />
      <ApiKeysLimits />
      <ConnectedApps />
      <ApiVersionPanel />
    </>
  );

  return (
    <div data-room="api-keys" className="ak-room">
      <Workspace testId="api-keys-desk" side={side} sideLabel={k('side')}>
        <section className="ws-pane ak-head" aria-labelledby="api-keys-title">
          <header className="ws-head">
            <h1 className="app-title" id="api-keys-title">
              {t('title')}
            </h1>
            <span className="ws-sub">{k('sub')}</span>
            <div className="ws-tools">
              {ready && keys.length > 0 && (capped ? <RevokeAllKeys head liveKeys={live.length} onDone={onRevokedAll} /> : create)}
            </div>
          </header>
          <div className="ws-body">
            <Stats items={stats} />
          </div>
        </section>
        <section className="ws-pane ak-keys" aria-labelledby="api-keys-cap" data-testid="security__card">
          <header className="ws-head">
            <h2 className="app-head" id="api-keys-cap">
              {t('capTitle')}
            </h2>
          </header>
          <div className="ws-body">
            {ready && (
              <div id="api-keys-cap-reason" role="status" className="ak-cap">
                {ready.cap.limit !== null && <p>{t('capUsed', { live: ready.cap.live, limit: ready.cap.limit })}</p>}
                {capped === 'capFull' && ' '}
                {capped && (
                  <p>
                    <b>{t(capped)}</b>
                  </p>
                )}
              </div>
            )}
            {notice && (
              <p className="ak-notice">
                <span role="status">{t(notice)}</span>
              </p>
            )}
            {resource.status === 'loading' && <Skel rows={3} label={t('loading')} />}
            {resource.status === 'failed' && <Failure result={resource.failure} retry={reload} />}
            {ready &&
              (keys.length === 0 ? (
                <PaneEmpty action={create}>
                  <span role="status">{t('empty')}</span>
                </PaneEmpty>
              ) : (
                <div className="app-keys">{table}</div>
              ))}
            {ready && !capped && <RevokeAllKeys liveKeys={live.length} onDone={onRevokedAll} />}
          </div>
        </section>
        {ready && keys.length === 0 ? (
          <PaneRow cols="minmax(0, 1fr) minmax(0, 1fr)">
            <CanDoPanel />
            <SandboxPanel />
          </PaneRow>
        ) : (
          <PaneRow cols="minmax(0, 1fr) minmax(0, 1.3fr)">
            <ApiKeysUsage />
            <ApiKeysCallLog keys={live} />
          </PaneRow>
        )}
        <OrgKeys at={at} />
      </Workspace>
      {sheet}
    </div>
  );
}
