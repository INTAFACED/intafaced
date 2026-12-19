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
  PageHead,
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
  OnlyOn,
} from '@intafaced/ui/app';
import '@intafaced/ui/app/parts-account.css';
import { AppScope } from '../../shared/app-system';
import { apiKeysCopy as copy, type ApiKeysPlainKey } from './api-keys-copy';
import { Failure } from '../../shared/app-feedback';
import { capRefusal, changeRefusal, readDeveloperKeys, readKeySubaccounts, revokeDeveloperKey } from './developer-keys-api';
import { OrgKeys } from './OrgKeys';
import { ApiVersionPanel } from './ApiVersionPanel';
import { RevokeAllKeys } from './ApiKeysRevokeAll';
import { ApiKeysCallLog } from './ApiKeysCallLog';
import { usePreferences } from '../../shared/preferences';
import { dayDate } from '../../shared/time';
import { ApiKeysLimits } from './ApiKeysLimits';
import { ApiKeysUsage } from './ApiKeysUsage';
import { IDENTITY_DEVELOPER_SANDBOXES_LIST } from '@intafaced/contracts/identity-developer-sandboxes-procedures';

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
  ['safeOneKey', 'key'],
  ['safeReadOnly', 'eye'],
  ['safeIps', 'compass'],
  ['safeRevokeUnused', 'refresh'],
];

function KeySafetyPanel() {
  const { t } = copy.useCopy();
  return (
    <Panel surface="ledger" title={t('safetyTitle')} headingId="api-keys-safety" testId="security__card">
      <Rows>
        {SAFETY.map(([words, icon]) => (
          <li key={words}>
            <Row size="one" lead={<Icon name={icon} small />} name={t(words)} />
          </li>
        ))}
      </Rows>
    </Panel>
  );
}

const CAN_DO: readonly [ApiKeysPlainKey, ApiKeysPlainKey, IconName][] = [
  ['canRead', 'canReadWhat', 'eye'],
  ['canTrade', 'canTradeWhat', 'trade'],
  ['canNever', 'safetyWithdraw', 'lock'],
];

function CanDoPanel() {
  const { t } = copy.useCopy();
  return (
    <Panel surface="ledger" title={t('canTitle')} headingId="api-keys-can">
      <Rows>
        {CAN_DO.map(([name, what, icon]) => (
          <li key={name}>
            <Row lead={<Icon name={icon} small />} name={t(name)} sub={t(what)} />
          </li>
        ))}
      </Rows>
    </Panel>
  );
}

function SandboxPanel() {
  const { t } = copy.useCopy();
  const { api, userId } = useSession();
  const { resource } = useResource(
    (signal) => api.call(IDENTITY_DEVELOPER_SANDBOXES_LIST, undefined, { signal }),
    `developer-sandboxes:${userId}`,
  );
  const address =
    resource.status === 'ready' && resource.data.baseUrl ? (
      <code lang="und" data-testid="api-keys__sandbox-address">
        {new URL(resource.data.baseUrl).host}
      </code>
    ) : resource.status === 'ready' ? (
      t('sandboxAddressUnset')
    ) : resource.status === 'failed' ? (
      t('sandboxAddressFailed')
    ) : (
      t('loading')
    );
  return (
    <Panel surface="ledger" title={t('sandboxTitle')} headingId="api-keys-sandbox">
      <Rows>
        <li>
          <Row lead={<Icon name="globe" small />} name={t('sandboxAddress')} sub={address} href="/developers/sandbox" chevron />
        </li>
        <li>
          <Row lead={<Icon name="pulse" small />} name={t('sandboxMoney')} sub={t('sandboxMoneyWhat')} />
        </li>
        <li>
          <Row
            lead={<Icon name="code" small />}
            name={t('sandboxGuide')}
            sub={t('sandboxGuideWhat')}
            href="/developers/reference"
            chevron
          />
        </li>
      </Rows>
    </Panel>
  );
}

function ConnectedApps() {
  const { t } = copy.useCopy();
  return (
    <Panel surface="ledger" title={t('appsTitle')} headingId="api-keys-apps" testId="security__card">
      <details className="app-keys__choice">
        <summary className="app-row">
          <span className="app-row__main">{t('appsEmpty')}</span>
          <span className="app-row__chev">
            <Icon name="chev" small />
          </span>
        </summary>
        <PLine>{t('outsideApps')}</PLine>
        <PLine>{t('ownPrograms')}</PLine>
      </details>
    </Panel>
  );
}

const READ_AND_TRADE = new Set(['trade:read', 'trade:write']);

function canDoOf(scopes: readonly string[]): 'canRead' | 'canTrade' | 'canChosen' {
  if (scopes.length > 0 && scopes.every((scope) => scope.endsWith(':read'))) return 'canRead';
  if (scopes.includes('trade:write') && scopes.every((scope) => READ_AND_TRADE.has(scope) || scope.endsWith(':read'))) return 'canTrade';
  return 'canChosen';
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
  const { t, languageFor } = copy.useCopy();
  const { timeZone } = usePreferences();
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
  const now = Date.now();
  const at = (iso: string, year = false) => (
    <time dateTime={iso} dir="auto">
      {dayDate(iso, timeZone, now, { year })}
    </time>
  );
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

  const create = capped ? null : (
    <Key variant="lime" href="/uc/safe/api-keys/new">
      {t('create')}
    </Key>
  );
  const headCreate = capped ? null : (
    <OnlyOn on="desktop">
      <a className="app-link" href="/uc/safe/api-keys/new">
        <Icon name="key" small />
        {t('create')}
      </a>
    </OnlyOn>
  );
  const live = keys.filter((key) => stateOf(key, now) === 'stateActive').length;
  const revokedAll = () => {
    setNotice(null);
    reload();
  };
  const ipsOf = (key: ApiKeyRecord) => (key.ipAllowlist.length === 0 ? t('anyIp') : <bdi lang="und">{key.ipAllowlist.join(', ')}</bdi>);
  const accountOf = (key: ApiKeyRecord) =>
    key.accountId === null ? (
      t('accountOwn')
    ) : (
      <>
        {t('subaccount')}: <bdi lang="und">{labels.get(key.accountId) ?? key.accountId}</bdi>
      </>
    );

  const keysPanel = (
    <Panel
      surface="ledger"
      title={t('capTitle')}
      headingId="api-keys-cap"
      testId="security__card"
      action={
        resource.status !== 'ready' || keys.length === 0 ? undefined : capped ? (
          <RevokeAllKeys head liveKeys={live} onDone={revokedAll} />
        ) : (
          headCreate
        )
      }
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
          <div id="api-keys-cap-reason" role="status">
            {resource.data.cap.limit !== null && (
              <PLine top>{t('capUsed', { live: resource.data.cap.live, limit: resource.data.cap.limit })}</PLine>
            )}
            {capped === 'capFull' && ' '}
            {capped && <PLine>{t(capped)}</PLine>}
          </div>
          {keys.length === 0 ? (
            <>
              <Note name={<span role="status">{t('empty')}</span>} />
              {create && <PFoot>{create}</PFoot>}
            </>
          ) : (
            <>
              {create && (
                <OnlyOn on="phone">
                  <div>
                    <PFoot bare>{create}</PFoot>
                  </div>
                </OnlyOn>
              )}
              <OnlyOn on="phone">
                <div>
                  <Rows label={t('capTitle')}>
                    {keys.map((key) => {
                      const state = stateOf(key, now);
                      return (
                        <li key={key.id}>
                          <Row
                            lead={<Icon name={key.kind === 'agent' ? 'agent' : 'key'} small />}
                            name={<bdi lang="und">{key.name}</bdi>}
                            sub={<code lang="und">{key.prefix}</code>}
                            href={`/uc/safe/api-keys/${key.id}`}
                            chevron
                            value={<StatusWord tone={state === 'stateActive' ? 'done' : 'plain'}>{t(state)}</StatusWord>}
                            note={state === 'stateRevoked' ? <RevokedReason apiKey={key} /> : t(canDoOf(key.scopes))}
                          />
                        </li>
                      );
                    })}
                  </Rows>
                </div>
              </OnlyOn>
              <OnlyOn on="desktop">
                <div className="app-keys">
                  <table data-testid="api-keys__table" className="app-table app-keys__table" aria-label={t('capTitle')}>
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
                          <tr key={key.id} data-key-id={key.id}>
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
                              <span className="app-sr" data-cell="ips">
                                {ipsOf(key)}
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
                              <span className="app-sr" data-cell="mode">
                                {t(key.mode === 'live' ? 'modeLive' : 'modeSandbox')}
                              </span>
                            </td>
                            <td className="app-t2">{key.lastUsedAt === null ? t('neverUsed') : at(key.lastUsedAt)}</td>
                            <td className="app-t2">{key.expiresAt === null ? t('noEnd') : at(key.expiresAt, true)}</td>
                            <td className="app-keys__wrap">
                              <StateWord apiKey={key} state={state} />
                            </td>
                            <td>
                              {!key.revoked && (
                                <span className="app-keys__acts">
                                  <Key variant="quiet" href={`/uc/safe/api-keys/${key.id}`}>
                                    {t('rotate')}
                                  </Key>
                                  <Key
                                    variant="quiet"
                                    aria-disabled={sheet !== null || undefined}
                                    onClick={() => {
                                      if (sheet !== null) return;
                                      setNotice(null);
                                      setSheet({ key, busy: false, refusal: null, failure: null });
                                    }}
                                  >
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
                </div>
              </OnlyOn>
            </>
          )}
          {!capped && <RevokeAllKeys liveKeys={live} onDone={revokedAll} />}
        </>
      )}
    </Panel>
  );

  return (
    <div lang={languageFor('title')}>
      <AppScope label={t('title')}>
        <div data-room="api-keys">
          <Grid>
            <PageHead title={t('title')} />
            {keys.length > 0 ? (
              <>
                <Col span={8} stack="col">
                  {keysPanel}
                  <ApiKeysUsage />
                  <ApiKeysCallLog keys={keys.filter((key) => stateOf(key, now) === 'stateActive')} />
                  <OrgKeys at={at} />
                </Col>
                <Col span={4} stack="col">
                  <KeySafetyPanel />
                  <ConnectedApps />
                  <ApiKeysLimits />
                  <ApiVersionPanel />
                </Col>
              </>
            ) : (
              <>
                <Col span={8} stack="col">
                  {keysPanel}
                  {resource.status === 'ready' && (
                    <>
                      <CanDoPanel />
                      <SandboxPanel />
                    </>
                  )}
                  <OrgKeys at={at} />
                </Col>
                <Col span={4} stack="col">
                  <KeySafetyPanel />
                  <ConnectedApps />
                  <ApiKeysLimits />
                  <ApiVersionPanel />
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
