import { useMemo, useRef, useState, type FormEvent } from 'react';
import type { ApiKeyRecord } from '@intafaced/contracts/api-keys';
import type { ApiResult } from '../../shared/api';
import { useSession } from '../session';
import { useResource } from '../../shared/resource';
import {
  Col,
  Grid,
  Icon,
  Key,
  Note,
  Panel,
  PFoot,
  PLine,
  Row,
  Rows,
  Sheet as AppSheet,
  Skel,
  StatusWord,
  Tag,
  TextField,
  type IconName,
} from '@intafaced/ui/app';
import '@intafaced/ui/app/parts-account.css';
import { AppScope } from '../../shared/app-system';
import { apiKeysCopy as copy, type ApiKeysPlainKey } from './api-keys-copy';
import { Failure } from './kit-parts';
import { capRefusal, changeRefusal, readDeveloperKeys, readKeySubaccounts, revokeDeveloperKey } from './developer-keys-api';
import { OrgKeys } from './OrgKeys';
import { ApiVersionPanel } from './ApiVersionPanel';
import { RevokeAllKeys } from './ApiKeysRevokeAll';
import { dateTimeFormatter } from '@intafaced/i18n/display';

export function KeySafety() {
  const { t } = copy.useCopy();
  return (
    <section data-testid="security__card" aria-labelledby="api-keys-safety">
      <h2 id="api-keys-safety">{t('safetyTitle')}</h2>
      <ul>
        <li>{t('safetyOnePurpose')}</li>
        <li>{t('safetyLeast')}</li>
        <li>{t('safetySource')}</li>
        <li>{t('safetyIps')}</li>
        <li>{t('safetyAgents')}</li>
        <li>{t('safetyWithdraw')}</li>
      </ul>
      <p>
        <a className="lt-link lt-link-alone" href="/developers/permissions">
          {t('permissionsTableLink')} <span className="lt-arrow lt-arrow-go" aria-hidden="true" />
        </a>
      </p>
      <p>
        <a className="lt-link lt-link-alone" href="/developers/idempotency">
          {t('idempotencyGuideLink')} <span className="lt-arrow lt-arrow-go" aria-hidden="true" />
        </a>
      </p>
    </section>
  );
}

const SAFETY: readonly [ApiKeysPlainKey, IconName][] = [
  ['safetyOnePurpose', 'key'],
  ['safetyLeast', 'eye'],
  ['safetySource', 'lock'],
  ['safetyIps', 'compass'],
  ['safetyAgents', 'agent'],
  ['safetyWithdraw', 'shield'],
];

function KeySafetyPanel() {
  const { t } = copy.useCopy();
  return (
    <Panel title={t('safetyTitle')} headingId="api-keys-safety" testId="security__card">
      <Rows>
        {SAFETY.map(([words, icon]) => (
          <li key={words}>
            <Row size="one" lead={<Icon name={icon} small />} name={t(words)} />
          </li>
        ))}
      </Rows>
      <PFoot col>
        <a className="app-link" href="/developers/permissions">
          {t('permissionsTableLink')}
          <Icon name="chev" small />
        </a>
        <a className="app-link" href="/developers/idempotency">
          {t('idempotencyGuideLink')}
          <Icon name="chev" small />
        </a>
      </PFoot>
    </Panel>
  );
}

function ConnectedApps() {
  const { t } = copy.useCopy();
  return (
    <Panel title={t('appsTitle')} headingId="api-keys-apps" testId="security__card">
      <Note name={t('appsEmpty')} />
    </Panel>
  );
}

export function stateOf(key: ApiKeyRecord, now: number): 'stateRevoked' | 'stateEnded' | 'stateActive' {
  if (key.revoked) return 'stateRevoked';
  if (key.expiresAt !== null && Date.parse(key.expiresAt) <= now) return 'stateEnded';
  return 'stateActive';
}

function revokedByKey(key: ApiKeyRecord): ApiKeysPlainKey {
  return key.revokedBy ? `revokedBy_${key.revokedBy}` : 'revokedBy_unknown';
}

export function RevokedReason({ apiKey }: { apiKey: ApiKeyRecord }) {
  const { t } = copy.useCopy();
  return (
    <span>
      {t(revokedByKey(apiKey))}
      {apiKey.revokeReason && (
        <>
          {': '}
          <bdi lang="und">{apiKey.revokeReason}</bdi>
        </>
      )}
    </span>
  );
}

export type Sheet = {
  key: ApiKeyRecord;
  busy: boolean;
  refusal: ApiKeysPlainKey | null;
  failure: Extract<ApiResult<unknown>, { ok: false }> | null;
};

export function RevokeSheet({ sheet, onClose, onSubmit }: { sheet: Sheet; onClose: () => void; onSubmit: (reason: string) => void }) {
  const { t } = copy.useCopy();
  const formId = `revoke-${sheet.key.id}`;
  return (
    <AppSheet
      title={t('revokeTitle')}
      test={false}
      onClose={onClose}
      foot={
        <>
          <Key variant="lime" type="submit" form={formId} aria-disabled={sheet.busy || undefined}>
            {sheet.busy ? t('revoking') : t('revokeConfirm')}
          </Key>
          <Key variant="grey" aria-disabled={sheet.busy || undefined} onClick={onClose}>
            {t('revokeKeep')}
          </Key>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          if (sheet.busy) return;
          onSubmit(String(new FormData(event.currentTarget).get('reason') ?? ''));
        }}
      >
        <p className="app-label app-t2">
          <bdi lang="und">{sheet.key.name}</bdi> · <code lang="und">{sheet.key.prefix}</code>
        </p>
        <p>{t('revokeBody')}</p>
        <TextField label={t('revokeReason')} hint={t('revokeReasonHint')} formName="reason" autoComplete="off" />
        {sheet.refusal && <p role="alert">{t(sheet.refusal)}</p>}
        {sheet.failure && <Failure result={sheet.failure} />}
      </form>
    </AppSheet>
  );
}

function StateWord({ apiKey, state }: { apiKey: ApiKeyRecord; state: ReturnType<typeof stateOf> }) {
  const { t } = copy.useCopy();
  if (state === 'stateRevoked')
    return (
      <StatusWord>
        <RevokedReason apiKey={apiKey} />
      </StatusWord>
    );
  return <StatusWord tone={state === 'stateActive' ? 'done' : 'plain'}>{t(state)}</StatusWord>;
}

export function ApiKeys() {
  const { t, languageFor, requestedLocale } = copy.useCopy();
  const { api, userId } = useSession();
  const { resource, reload } = useResource((signal) => readDeveloperKeys(api, signal), `developer-keys:${userId}`);
  const { resource: subaccounts } = useResource((signal) => readKeySubaccounts(api, signal), `developer-key-subaccounts:${userId}`);
  const labels = useMemo(
    () => new Map(subaccounts.status === 'ready' ? subaccounts.data.map((row) => [row.id, row.nickname ?? row.label]) : []),
    [subaccounts],
  );
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [notice, setNotice] = useState<ApiKeysPlainKey | null>(null);
  const sending = useRef(false);
  const showAccount = labels.size > 0 || (resource.status === 'ready' && resource.data.keys.some((key) => key.accountId !== null));
  const when = useMemo(
    () => dateTimeFormatter({ dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }, requestedLocale),
    [requestedLocale],
  );
  const at = (iso: string) => (
    <time dateTime={iso} dir="auto">
      {when.format(new Date(iso))} UTC
    </time>
  );
  const now = Date.now();
  const capped = resource.status === 'ready' ? capRefusal(resource.data.cap) : null;
  const keys = resource.status === 'ready' ? resource.data.keys : [];

  async function revoke(reason: string) {
    if (!sheet || sending.current) return;
    sending.current = true;
    const target = sheet.key;
    setSheet({ ...sheet, busy: true, refusal: null, failure: null });
    try {
      const answer = await revokeDeveloperKey(api, target.id, reason);
      if (answer.ok) {
        setSheet(null);
        setNotice('revokeDone');
        reload();
        return;
      }
      const named = changeRefusal(answer);
      if (answer.reason === 'uncertain') {
        setSheet(null);
        setNotice('revokeUncertain');
        reload();
        return;
      }
      setSheet({ key: target, busy: false, refusal: named, failure: named ? null : answer });
    } finally {
      sending.current = false;
    }
  }

  const create = capped ? (
    <Key variant="line" disabled aria-describedby="api-keys-cap-reason">
      {t('create')}
    </Key>
  ) : keys.length === 0 ? (
    <Key variant="lime" href="/uc/safe/api-keys/new">
      {t('create')}
    </Key>
  ) : (
    <a className="app-link" href="/uc/safe/api-keys/new">
      <Icon name="key" small />
      {t('create')}
    </a>
  );

  const keysPanel = (
    <Panel
      title={t('capTitle')}
      headingId="api-keys-cap"
      testId="security__card"
      action={resource.status === 'ready' && keys.length > 0 ? create : undefined}
    >
      {notice && (
        <PLine top>
          <span role="status">{t(notice)}</span>
        </PLine>
      )}
      {resource.status === 'loading' && <Skel rows={3} label={t('loading')} />}
      {resource.status === 'failed' && <Failure result={resource.failure} retry={reload} />}
      {resource.status === 'ready' && (
        <>
          <PLine top>
            <span id="api-keys-cap-reason" role="status">
              {resource.data.cap.limit !== null && t('capUsed', { live: resource.data.cap.live, limit: resource.data.cap.limit })}
              {capped === 'capFull' && ' '}
              {capped && t(capped)}
            </span>
          </PLine>
          {keys.length === 0 ? (
            <>
              <Note name={<span role="status">{t('empty')}</span>} />
              <PFoot>{create}</PFoot>
            </>
          ) : (
            <div className="app-keys">
              <table data-testid="api-keys__table" className="app-table app-keys__table">
                <thead>
                  <tr>
                    <th scope="col">{t('colName')}</th>
                    <th scope="col">{t('colPrefix')}</th>
                    <th scope="col">{t('colMode')}</th>
                    {showAccount && <th scope="col">{t('colAccount')}</th>}
                    <th scope="col">{t('colScopes')}</th>
                    <th scope="col">{t('colIps')}</th>
                    <th scope="col">{t('colCreated')}</th>
                    <th scope="col">{t('colEnds')}</th>
                    <th scope="col">{t('colLastUsed')}</th>
                    <th scope="col">{t('colState')}</th>
                    <th scope="col">{t('colActions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {keys.map((key) => {
                    const state = stateOf(key, now);
                    return (
                      <tr key={key.id} data-key-id={key.id}>
                        <th scope="row">
                          <span className="app-table__mk">
                            <Icon name={key.kind === 'agent' ? 'agent' : 'key'} small />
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
                        <td>
                          <code lang="und" className="app-mono app-t2">
                            {key.prefix}
                          </code>
                        </td>
                        <td>{t(key.mode === 'live' ? 'modeLive' : 'modeSandbox')}</td>
                        {showAccount && (
                          <td data-testid="api-keys__account">
                            {key.accountId === null ? (
                              t('accountOwn')
                            ) : (
                              <>
                                {t('subaccount')}: <bdi lang="und">{labels.get(key.accountId) ?? key.accountId}</bdi>
                              </>
                            )}
                          </td>
                        )}
                        <td className="app-keys__wrap">
                          <bdi lang="und">{key.scopes.join(', ')}</bdi>
                        </td>
                        <td className="app-keys__wrap">
                          {key.ipAllowlist.length === 0 ? t('anyIp') : <bdi lang="und">{key.ipAllowlist.join(', ')}</bdi>}
                        </td>
                        <td>{at(key.createdAt)}</td>
                        <td>{key.expiresAt === null ? t('noEnd') : at(key.expiresAt)}</td>
                        <td>{key.lastUsedAt === null ? t('neverUsed') : at(key.lastUsedAt)}</td>
                        <td className="app-keys__wrap">
                          <StateWord apiKey={key} state={state} />
                        </td>
                        <td>
                          {!key.revoked && (
                            <Key
                              variant="line"
                              aria-disabled={sheet !== null || undefined}
                              onClick={() => {
                                if (sheet !== null) return;
                                setNotice(null);
                                setSheet({ key, busy: false, refusal: null, failure: null });
                              }}
                            >
                              {t('revoke')}
                            </Key>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <RevokeAllKeys
            liveKeys={keys.filter((key) => stateOf(key, now) === 'stateActive').length}
            onDone={() => {
              setNotice(null);
              reload();
            }}
          />
          <PLine ruled>{t('explain')}</PLine>
        </>
      )}
    </Panel>
  );

  return (
    <div lang={languageFor('title')}>
      <AppScope label={t('title')}>
        <div data-room="api-keys">
          <Grid>
            <header className="app-c12 app-pagehead">
              <h1 className="app-title">{t('title')}</h1>
              <p className="app-label app-t2">{t('intro')}</p>
            </header>
            {keys.length > 0 ? (
              <>
                <Col span={12}>{keysPanel}</Col>
                <Col span={8} stack="col">
                  <ApiVersionPanel />
                  <OrgKeys at={at} />
                </Col>
                <Col span={4} stack="col">
                  <KeySafetyPanel />
                  <ConnectedApps />
                </Col>
              </>
            ) : (
              <>
                <Col span={8} stack="col">
                  {keysPanel}
                  <ApiVersionPanel />
                  <OrgKeys at={at} />
                </Col>
                <Col span={4} stack="col">
                  <KeySafetyPanel />
                  <ConnectedApps />
                </Col>
              </>
            )}
          </Grid>
        </div>
        {sheet && <RevokeSheet sheet={sheet} onClose={() => !sheet.busy && setSheet(null)} onSubmit={(reason) => void revoke(reason)} />}
      </AppScope>
    </div>
  );
}
