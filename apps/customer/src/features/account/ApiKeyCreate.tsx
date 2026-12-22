import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import type { ApiKeyCreateOutput, ApiKeyList, ApiKeyScopeEntry } from '@intafaced/contracts/api-keys';
import type { ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { Button, Checkbox, Field, Radio } from '@intafaced/ui/lit';
import { AppScope, Pairs, PaneRow, Workspace, useAppProduct } from '@intafaced/ui/app';
import { FlowTemplate, SelectField, TextAreaField } from '@intafaced/ui/lit/templates';
import { useSession } from '../session';
import { Failure, Loading } from './kit-parts';
import { apiKeysCopy as copy, scopeWords, type ApiKeysPlainKey } from './api-keys-copy';
import { apiKeysDeskCopy } from './api-keys-desk-copy';
import { KeySafety } from './ApiKeys';
import type { Subaccount } from './subaccount-guards';
import {
  capRefusal,
  createDeveloperKey,
  createRefusal,
  endOfDayUtc,
  environmentFile,
  ipLines,
  presetScopes,
  readDeveloperKeys,
  readHasPasskey,
  readKeyScopes,
  readKeySubaccounts,
  type Factor,
  type Preset,
} from './developer-keys-api';
import { leaveTo } from '../../app/location';
import { useMounted } from '../../shared/outside';
import { useObjectUrls } from '../../shared/media-element';

const PRESETS: readonly Preset[] = ['read', 'trade', 'lead', 'copy', 'custom'];
const PRESET_LABEL: Record<Preset, ApiKeysPlainKey> = {
  read: 'presetRead',
  trade: 'presetTrade',
  lead: 'presetLead',
  copy: 'presetCopy',
  custom: 'presetCustom',
};
const PRESET_SUMMARY: Record<Preset, ApiKeysPlainKey> = {
  read: 'presetSummaryRead',
  trade: 'presetSummaryTrade',
  lead: 'presetSummaryLead',
  copy: 'presetSummaryCopy',
  custom: 'presetSummaryCustom',
};

type Ready = {
  keys: ApiKeyList['keys'];
  cap: ApiKeyList['cap'];
  scopes: ApiKeyScopeEntry[];
  subaccounts: Subaccount[] | null;
  passkey: boolean | null;
};

async function readForm(api: ReturnType<typeof useSession>['api'], signal: AbortSignal): Promise<ApiResult<Ready>> {
  const [keys, scopes, subaccounts, passkey] = await Promise.all([
    readDeveloperKeys(api, signal),
    readKeyScopes(api, signal),
    readKeySubaccounts(api, signal),
    readHasPasskey(api, signal),
  ]);
  if (!keys.ok) return keys;
  if (!scopes.ok) return scopes;
  return {
    ok: true,
    data: {
      ...keys.data,
      scopes: scopes.data.scopes,
      subaccounts: subaccounts.ok ? subaccounts.data : null,
      passkey: passkey.ok ? passkey.data : null,
    },
  };
}

const plainText = (text: string) => new Blob([text], { type: 'text/plain' });

export function ShownOnce({ made, onDone }: { made: ApiKeyCreateOutput & { key: string }; onDone: () => void }) {
  const { t } = copy.useCopy();
  const [stored, setStored] = useState(false);
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);
  const file = useMemo(() => [environmentFile(made.key, made.signingSecret)], [made.key, made.signingSecret]);
  const [href] = useObjectUrls(file, plainText);
  return (
    <section className="lt-stack" data-testid="security__card" aria-labelledby="api-key-secret">
      <h2 id="api-key-secret">{t('createdTitle')}</h2>
      <p role="alert">{t('createdOnce')}</p>
      <p>
        <bdi lang="und">{made.record.name}</bdi> · <code lang="und">{made.record.prefix}</code>
      </p>
      <output data-testid="api-keys__key" className="lt-mono" aria-label={t('createdTitle')}>
        <code lang="und">{made.key}</code>
      </output>
      {made.signingSecret && (
        <>
          <h3 id="api-key-signing-secret">{t('signingTitle')}</h3>
          <p>{t('signingOnce')}</p>
          <output data-testid="api-keys__signing-secret" className="lt-mono" aria-labelledby="api-key-signing-secret">
            <code lang="und">{made.signingSecret}</code>
          </output>
        </>
      )}
      <div className="lt-actions">
        <Button
          tone="secondary"
          onClick={() => {
            const write = navigator.clipboard?.writeText(made.key) ?? Promise.reject(new Error('no clipboard'));
            write.then(
              () => setCopied('yes'),
              () => setCopied('failed'),
            );
          }}
        >
          {copied === 'yes' ? t('copied') : t('copy')}
        </Button>
        {href && (
          <a
            className="lt-button lt-button-secondary"
            href={href}
            download={`${made.record.name.replace(/[^A-Za-z0-9_-]+/g, '-') || 'api-key'}.env`}
          >
            {t('download')}
          </a>
        )}
      </div>
      {copied === 'failed' && <p>{t('copyFailed')}</p>}
      <Checkbox checked={stored} onCheckedChange={setStored}>
        {t('stored')}
      </Checkbox>
      <div className="lt-actions">
        <Button tone="primary" disabled={!stored} onClick={onDone}>
          {t('done')}
        </Button>
      </div>
    </section>
  );
}

function CreateFrame({ back, side, children }: { back: ReactNode; side: ReactNode; children: ReactNode }) {
  const { t, languageFor } = copy.useCopy();
  const k = apiKeysDeskCopy.useCopy().t;
  return (
    <div lang={languageFor('formTitle')}>
      <AppScope label={t('formTitle')}>
        <div data-room="api-keys" className="ak-room">
          <Workspace testId="api-key-create-desk" side={side} sideLabel={k('formSide')}>
            <section className="ws-pane ak-head" aria-labelledby="api-key-create-title">
              <header className="ws-head">
                <h1 className="app-title" id="api-key-create-title">
                  {t('formTitle')}
                </h1>
                <span className="ws-sub">{t('formIntro')}</span>
                <div className="ws-tools">{back}</div>
              </header>
            </section>
            {children}
          </Workspace>
        </div>
      </AppScope>
    </div>
  );
}

const DeskSafety = () => (
  <div className="ws-pane ak-safety">
    <div className="ws-body">
      <KeySafety />
    </div>
  </div>
);

export function ApiKeyCreate() {
  const { t, languageFor } = copy.useCopy();
  const { api, userId } = useSession();
  const { resource, reload } = useResource((signal) => readForm(api, signal), `developer-key-form:${userId}`);
  const [preset, setPreset] = useState<Preset>('custom');
  const [ticked, setTicked] = useState<string[]>([]);
  const [accountId, setAccountId] = useState('');
  const [ipsText, setIpsText] = useState('');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<ApiKeysPlainKey | null>(null);
  const [failure, setFailure] = useState<Extract<ApiResult<unknown>, { ok: false }> | null>(null);
  const [made, setMade] = useState<(ApiKeyCreateOutput & { key: string }) | null>(null);
  const mounted = useMounted();
  const desktop = useAppProduct() === 'desktop';
  const k = apiKeysDeskCopy.useCopy().t;

  const back = (
    <a className="lt-link lt-link-alone" href="/uc/safe/api-keys">
      <span className="lt-arrow lt-arrow-back" aria-hidden="true" /> {t('backToKeys')}
    </a>
  );
  const safety = <KeySafety />;

  if (desktop && (resource.status !== 'ready' || made))
    return (
      <CreateFrame back={back} side={<DeskSafety />}>
        <div className="ws-pane ak-once">
          <div className="ws-body">
            {resource.status === 'loading' ? (
              <Loading label={t('scopesLoading')} />
            ) : resource.status === 'failed' ? (
              <Failure result={resource.failure} retry={reload} />
            ) : (
              made && <ShownOnce made={made} onDone={() => leaveTo('/uc/safe/api-keys')} />
            )}
          </div>
        </div>
      </CreateFrame>
    );
  if (resource.status === 'loading')
    return (
      <div lang={languageFor('formTitle')}>
        <FlowTemplate
          title={t('formTitle')}
          description={t('formIntro')}
          roomAction={back}
          state={{ kind: 'ready' }}
          step={<Loading label={t('scopesLoading')} />}
          summary={safety}
        />
      </div>
    );
  if (resource.status === 'failed')
    return (
      <div lang={languageFor('formTitle')}>
        <FlowTemplate
          title={t('formTitle')}
          description={t('formIntro')}
          roomAction={back}
          state={{ kind: 'ready' }}
          step={<Failure result={resource.failure} retry={reload} />}
          summary={safety}
        />
      </div>
    );
  if (made)
    return (
      <div lang={languageFor('formTitle')}>
        <FlowTemplate
          title={t('formTitle')}
          description={t('formIntro')}
          roomAction={back}
          state={{ kind: 'ready' }}
          step={<ShownOnce made={made} onDone={() => leaveTo('/uc/safe/api-keys')} />}
        />
      </div>
    );

  const { keys, cap, scopes, subaccounts, passkey } = resource.data;
  const capped = capRefusal(cap);
  const cappedBy = capped ? 'api-key-capped' : undefined;
  const orgId = new URLSearchParams(window.location.search).get('org') ?? '';
  const offered = scopes.filter((entry) => entry.onKey);
  const blocked = scopes.filter((entry) => !entry.onKey);

  function choose(next: Preset) {
    setPreset(next);
    if (next !== 'custom') setTicked(presetScopes(next, scopes));
  }

  async function submit(form: HTMLFormElement, how: 'code' | 'passkey') {
    if (busy || !userId) return;
    const data = new FormData(form);
    const code = String(data.get('otp') ?? '').trim();
    const ends = String(data.get('ends') ?? '');
    const expiresAt = ends ? endOfDayUtc(ends) : undefined;
    const ips = ipLines(String(data.get('ips') ?? ''));
    const chosenAccountId = String(data.get('accountId') ?? '');
    const agent = data.get('agent') === 'on';
    const asked = {
      name: String(data.get('name') ?? ''),
      scopes: [...ticked],
      ...(ips.length > 0 ? { ips } : {}),
      ...(expiresAt ? { expiresAt } : {}),
      ...(chosenAccountId ? { accountId: chosenAccountId } : {}),
      ...(orgId ? { orgId } : {}),
      ...(agent ? { kind: 'agent' as const } : {}),
    };
    const factor: Factor = how === 'passkey' ? { passkey: true } : code ? { code } : null;
    setBusy(true);
    setRefusal(null);
    setFailure(null);
    try {
      const answer = await createDeveloperKey(api, userId, keys, asked, factor);
      if (!mounted.current) return;
      if (!answer.ok) {
        const named = createRefusal(answer);
        if (named) setRefusal(named);
        else if (answer.reason === 'uncertain') setRefusal('uncertain');
        else setFailure(answer);
        return;
      }
      if (answer.data.key === null) return setRefusal('replayed');
      setMade({ ...answer.data, key: answer.data.key });
    } finally {
      const field = form.elements.namedItem('otp');
      if (field instanceof HTMLInputElement) field.value = '';
      if (mounted.current) setBusy(false);
    }
  }

  const summary = PRESET_SUMMARY[preset];
  const notices = (
    <>
      {capped && (
        <p id={cappedBy} role="status">
          {t(capped)}
        </p>
      )}
      {passkey === false && (
        <p role="status" data-testid="api-keys__needs-passkey">
          {t('needsPasskey')}{' '}
          <a className="lt-link" href="/uc/safe">
            {t('needsPasskeyLink')}
          </a>
        </p>
      )}
    </>
  );
  const nameField = (
    <>
      <Field label={t('name')} hint={t('nameHint')} name="name" autoComplete="off" maxLength={64} />
    </>
  );
  const accountField = (
    <>
      <SelectField
        label={t('subaccount')}
        name="accountId"
        value={accountId}
        onChange={setAccountId}
        disabled={subaccounts === null}
        required={orgId !== ''}
        hint={t(subaccounts === null ? 'subaccountUnread' : orgId ? 'subaccountOrgHint' : 'subaccountHint')}
        options={[
          { value: '', label: t(orgId ? 'subaccountChoose' : 'subaccountNone'), disabled: orgId !== '' },
          ...(subaccounts ?? []).map((row) => ({ value: row.id, label: row.nickname ?? row.label })),
        ]}
      />
    </>
  );
  const agentField = (
    <>
      <div className="lt-stack-tight">
        <Checkbox name="agent" aria-describedby="api-key-agent-hint">
          {t('agentKey')}
        </Checkbox>
        <small id="api-key-agent-hint" className="lt-hint">
          {t('agentKeyHint')}
        </small>
      </div>
    </>
  );
  const perms = (
    <>
      <fieldset className="lt-stack">
        <legend>{t('permissions')}</legend>
        <div className="lt-toolbar" role="radiogroup" aria-label={t('permissions')}>
          {PRESETS.map((choice) => (
            <Radio key={choice} name="preset" checked={preset === choice} onSelect={() => choose(choice)}>
              {t(PRESET_LABEL[choice])}
            </Radio>
          ))}
        </div>
        <p className="lt-hint" role="status">
          {t(summary)} {ticked.length === 0 ? t('noScopes') : ''}
        </p>
        <ul className="lt-list">
          {offered.map((entry) => (
            <li key={entry.scope}>
              <Checkbox
                name="scope"
                value={entry.scope}
                checked={ticked.includes(entry.scope)}
                onCheckedChange={(on) => {
                  setPreset('custom');
                  setTicked((current) => (on ? [...current, entry.scope] : current.filter((scope) => scope !== entry.scope)));
                }}
              >
                {scopeWords(t, entry.scope)}{' '}
                <code lang="und" className="lt-hint">
                  {entry.scope}
                </code>{' '}
                <span className="lt-hint">{t(entry.access === 'read' ? 'accessRead' : 'accessWrite')}</span>
              </Checkbox>
            </li>
          ))}
        </ul>
        {blocked.length > 0 && (
          <div className="lt-stack-tight" data-testid="api-keys__blocked">
            <h3>{t('blockedTitle')}</h3>
            <ul className="lt-list">
              {blocked.map((entry) => (
                <li key={entry.scope} className="lt-muted">
                  {scopeWords(t, entry.scope)} — {t(`blocked_${entry.blockedBy ?? 'interactive_only'}`)}
                </li>
              ))}
            </ul>
          </div>
        )}
      </fieldset>
    </>
  );
  const ipsField = (
    <>
      <TextAreaField label={t('ips')} name="ips" rows={3} spellCheck={false} value={ipsText} onChange={setIpsText} hint={t('ipsHint')} />
    </>
  );
  const endsField = (
    <>
      <Field label={t('ends')} hint={t('endsHint')} name="ends" type="date" />
    </>
  );
  const confirm = (
    <>
      <fieldset className="lt-stack">
        <legend>{t('confirmTitle')}</legend>
        <Field label={t('otp')} name="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} />
      </fieldset>
    </>
  );
  const outcome = (
    <>
      {refusal && <p role="alert">{t(refusal)}</p>}
      {failure && <Failure result={failure} />}
    </>
  );
  const actions = (
    <>
      <div className="lt-actions">
        <Button tone="primary" type="submit" disabled={busy || capped !== null} aria-describedby={cappedBy}>
          {busy ? t('working') : t('submit')}
        </Button>
        <Button
          tone="secondary"
          disabled={busy || capped !== null}
          aria-describedby={cappedBy}
          onClick={(event) => {
            const form = event.currentTarget.form;
            if (form) void submit(form, 'passkey');
          }}
        >
          {t('submitPasskey')}
        </Button>
      </div>
    </>
  );
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submit(event.currentTarget, 'code');
  };
  if (desktop) {
    const chosenIps = ipLines(ipsText);
    const reachRow = (subaccounts ?? []).find((row) => row.id === accountId);
    const reaches = accountId === '' ? t('accountOwn') : (reachRow?.nickname ?? reachRow?.label ?? accountId);
    const notTicked = offered.filter((entry) => !ticked.includes(entry.scope));
    const side = (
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
                {
                  key: 'from',
                  label: t('colIps'),
                  value: chosenIps.length === 0 ? t('anyIp') : <bdi lang="und">{chosenIps.join(', ')}</bdi>,
                },
                { key: 'reaches', label: k('reaches'), value: <bdi lang="und">{reaches}</bdi> },
              ]}
            />
          </div>
        </section>
        <DeskSafety />
      </>
    );
    return (
      <CreateFrame back={back} side={side}>
        <form className="ak-form" data-testid="security__card" noValidate onSubmit={onSubmit}>
          {(capped !== null || passkey === false) && <div className="sd-notes ak-notes">{notices}</div>}
          <PaneRow cols="minmax(0, 0.8fr) minmax(0, 1.2fr)">
            <section className="ws-pane ak-step" aria-labelledby="api-key-step-key">
              <header className="ws-head">
                <h2 className="app-head" id="api-key-step-key">
                  {k('stepKey')}
                </h2>
              </header>
              <div className="ws-body ak-fields">
                {nameField}
                {accountField}
                {agentField}
                {ipsField}
                {endsField}
              </div>
            </section>
            <div className="ws-pane ak-step ak-perms">
              <div className="ws-body">{perms}</div>
            </div>
          </PaneRow>
          <div className="ws-pane ak-step ak-confirm">
            <div className="ws-body">
              {confirm}
              {outcome}
              {actions}
            </div>
          </div>
        </form>
      </CreateFrame>
    );
  }
  return (
    <div lang={languageFor('formTitle')}>
      <FlowTemplate
        title={t('formTitle')}
        description={t('formIntro')}
        roomAction={back}
        state={{ kind: 'ready' }}
        step={
          <form className="lt-stack" data-testid="security__card" noValidate onSubmit={onSubmit}>
            {notices}
            {nameField}
            {accountField}
            {agentField}
            {perms}
            {ipsField}
            {endsField}
            {confirm}
            {outcome}
            {actions}
          </form>
        }
        summary={safety}
      />
    </div>
  );
}
