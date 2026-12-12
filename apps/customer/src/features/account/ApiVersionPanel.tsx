import { useRef, useState, type FormEvent } from 'react';
import { API_DEPRECATIONS, API_VERSIONS, LATEST_API_VERSION } from '@intafaced/contracts/api-versions';
import { IDENTITY_API_VERSION_GET, IDENTITY_API_VERSION_SET } from '@intafaced/contracts/identity-api-version-procedures';
import type { ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { ChooseField, Icon, Key, Panel, PLine, Row, Rows, Skel } from '@intafaced/ui/app';
import { useSession } from '../session';
import { apiVersionCopy as copy } from './api-version-copy';
import { apiKeysCopy } from './api-keys-copy';
import { Failure } from './kit-parts';

type Refused = 'refused.version.unknown' | 'refused.identity.api_version_session_only';
const NAMED: Readonly<Record<string, Refused>> = {
  'version.unknown': 'refused.version.unknown',
  'identity.api_version_session_only': 'refused.identity.api_version_session_only',
};

type Outcome =
  | { kind: 'saved' | 'unchanged'; version: string }
  | { kind: 'refused'; key: Refused }
  | { kind: 'failed'; failure: Extract<ApiResult<unknown>, { ok: false }> };

export function ApiVersionPanel({ onApps }: { onApps?: () => void }) {
  const { t } = copy.useCopy();
  const keysCopy = apiKeysCopy.useCopy();
  const { api, userId } = useSession();
  const { resource, reload } = useResource((signal) => api.call(IDENTITY_API_VERSION_GET, undefined, { signal }), `api-version:${userId}`);
  const [choice, setChoice] = useState<string>(LATEST_API_VERSION);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const sending = useRef(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || resource.status !== 'ready') return;
    sending.current = true;
    setBusy(true);
    setOutcome(null);
    try {
      const answer = await api.call(IDENTITY_API_VERSION_SET, { version: choice });
      if (answer.ok) {
        setOutcome({ kind: answer.data.changed ? 'saved' : 'unchanged', version: answer.data.version ?? choice });
        reload();
        return;
      }
      const named = answer.code ? NAMED[answer.code] : undefined;
      setOutcome(named ? { kind: 'refused', key: named } : { kind: 'failed', failure: answer });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const versions = [...API_VERSIONS].reverse();
  return (
    <Panel title={t('title')} headingId="api-version-title" testId="api-version">
      {resource.status === 'loading' && <Skel rows={1} label={t('loading')} />}
      {resource.status === 'failed' && <Failure result={resource.failure} retry={reload} />}
      <Rows>
        <li>
          <details className="app-keys__choice" onToggle={(event) => setOpen(event.currentTarget.open)}>
            <summary className="app-row">
              <span className="app-row__lead" aria-hidden="true">
                <Icon name="sliders" small />
              </span>
              <span className="app-row__main">
                <span className="app-row__name">{t('choose')}</span>
                <span className="app-row__sub">
                  {resource.status === 'ready' && (
                    <span data-testid="api-version__default">
                      {t('defaultLabel')}: {resource.data.version === null ? t('notSet') : <code>{resource.data.version}</code>}
                    </span>
                  )}
                  {resource.status === 'ready' && resource.data.version !== null && resource.data.setAt
                    ? ` · ${t('setAt', { when: `${resource.data.setAt.slice(0, 16).replace('T', ' ')} UTC` })}`
                    : null}
                </span>
              </span>
              <span className="app-row__chev">
                <Icon name="chev" small />
              </span>
            </summary>
            {open && (
              <form className="app-optrow" onSubmit={(event) => void save(event)}>
                <ChooseField
                  label={t('choose')}
                  value={choice}
                  onChange={setChoice}
                  disabled={busy}
                  options={versions.map((version) => ({
                    value: version,
                    label: version === LATEST_API_VERSION ? `${version}, ${t('newest')}` : version,
                  }))}
                />
                <Key variant="grey" type="submit" aria-disabled={busy || resource.status !== 'ready' || undefined}>
                  {busy ? t('saving') : t('save')}
                </Key>
              </form>
            )}
            {outcome?.kind === 'saved' || outcome?.kind === 'unchanged' ? (
              <p className="app-pline" role="status" data-testid="api-version__outcome">
                {t(outcome.kind, { version: outcome.version })}
              </p>
            ) : null}
            {outcome?.kind === 'refused' ? (
              <p className="app-pline" role="alert" data-testid="api-version__outcome">
                {t(outcome.key)}
              </p>
            ) : null}
            {outcome?.kind === 'failed' ? <Failure result={outcome.failure} /> : null}
            <div className="app-keys__more">
              <PLine>{t('intro')}</PLine>
              <h3 className="app-subhead app-label app-t2">{t('versionsTitle')}</h3>
              <ul className="app-cando" data-testid="api-version__versions">
                {versions.map((version) => (
                  <li key={version}>
                    <code>{version}</code>
                    {version === LATEST_API_VERSION ? ` · ${t('newest')}` : ''}
                  </li>
                ))}
              </ul>
              <h3 className="app-subhead app-label app-t2">{t('deprecationsTitle')}</h3>
              {API_DEPRECATIONS.length === 0 ? (
                <PLine>{t('deprecationsNone')}</PLine>
              ) : (
                <ul className="app-cando" data-testid="api-version__deprecations">
                  {API_DEPRECATIONS.map((d) => (
                    <li key={d.id}>
                      <span>
                        <code>
                          {d.method} {d.path} {d.field}
                        </code>{' '}
                        · {t('colReplacement')}: <code>{d.replacement}</code> · {t('colSince')} {d.deprecatedIn} · {t('colRemoval')}:{' '}
                        {d.sunset ?? t('removalNotSet')}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <PLine>{t('deprecationsNote')}</PLine>
            </div>
          </details>
        </li>
        <li>
          <Row lead={<Icon name="code" small />} name={t('developers')} sub={t('developersWhat')} href="/developers/permissions" chevron />
        </li>
        {onApps && (
          <li>
            <Row
              lead={<Icon name="plug" small />}
              name={keysCopy.t('appsRow')}
              label={keysCopy.t('appsRow')}
              sub={keysCopy.t('appsNone')}
              onPress={onApps}
              chevron
            />
          </li>
        )}
      </Rows>
    </Panel>
  );
}
