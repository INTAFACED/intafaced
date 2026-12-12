import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import type { ApiKeyCreateOutput, ApiKeyList, ApiKeyScopeEntry } from '@intafaced/contracts/api-keys';
import type { ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { Button, Checkbox, Field, Radio } from '@intafaced/ui/lit';
import { SelectField, TextAreaField } from '@intafaced/ui/lit/templates';
import { Sheet as AppSheet } from '@intafaced/ui/app';
import { useSession } from '../session';
import { Failure, Loading } from './kit-parts';
import { apiKeysCopy as copy, scopeWords, type ApiKeysPlainKey } from './api-keys-copy';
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

function KeySafety() {
  const { t } = copy.useCopy();
  return (
    <section aria-labelledby="api-key-create-safety">
      <h3 id="api-key-create-safety">{t('safetyTitle')}</h3>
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

function CreateFrame({ onClose, children, safety = true }: { onClose: () => void; children: ReactNode; safety?: boolean }) {
  const { t, languageFor } = copy.useCopy();
  return (
    <AppSheet title={t('formTitle')} test={false} onClose={onClose}>
      <div className="lt-stack" lang={languageFor('formTitle')} data-testid="api-keys__create">
        <p className="app-label app-t2">{t('formIntro')}</p>
        {children}
        {safety && <KeySafety />}
      </div>
    </AppSheet>
  );
}

const plainText = (text: string) => new Blob([text], { type: 'text/plain' });

export function ShownOnce({
  made,
  onDone,
  nested = false,
}: {
  made: ApiKeyCreateOutput & { key: string };
  onDone: () => void;
  nested?: boolean;
}) {
  const Title = nested ? 'h3' : 'h2';
  const Sub = nested ? 'h4' : 'h3';
  const { t } = copy.useCopy();
  const [stored, setStored] = useState(false);
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);
  const file = useMemo(() => [environmentFile(made.key, made.signingSecret)], [made.key, made.signingSecret]);
  const [href] = useObjectUrls(file, plainText);
  return (
    <section className="lt-stack" data-testid="security__card" aria-labelledby="api-key-secret">
      <Title id="api-key-secret">{t('createdTitle')}</Title>
      <p role="alert">{t('createdOnce')}</p>
      <p>
        <bdi lang="und">{made.record.name}</bdi> · <code lang="und">{made.record.prefix}</code>
      </p>
      <output data-testid="api-keys__key" className="lt-mono" aria-label={t('createdTitle')}>
        <code lang="und">{made.key}</code>
      </output>
      {made.signingSecret && (
        <>
          <Sub id="api-key-signing-secret">{t('signingTitle')}</Sub>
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

export function ApiKeyCreateSheet({ onClose }: { onClose: () => void }) {
  const { t } = copy.useCopy();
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

  if (resource.status === 'loading')
    return (
      <CreateFrame onClose={onClose}>
        <Loading label={t('scopesLoading')} />
      </CreateFrame>
    );
  if (resource.status === 'failed')
    return (
      <CreateFrame onClose={onClose}>
        <Failure result={resource.failure} retry={reload} />
      </CreateFrame>
    );
  if (made)
    return (
      <CreateFrame onClose={() => leaveTo('/uc/safe/api-keys')} safety={false}>
        <ShownOnce nested made={made} onDone={() => leaveTo('/uc/safe/api-keys')} />
      </CreateFrame>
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
  return (
    <CreateFrame onClose={onClose}>
      <form
        className="lt-stack"
        data-testid="security__card"
        noValidate
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          void submit(event.currentTarget, 'code');
        }}
      >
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
        <Field label={t('name')} hint={t('nameHint')} name="name" autoComplete="off" maxLength={64} />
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
        <div className="lt-stack-tight">
          <Checkbox name="agent" aria-describedby="api-key-agent-hint">
            {t('agentKey')}
          </Checkbox>
          <small id="api-key-agent-hint" className="lt-hint">
            {t('agentKeyHint')}
          </small>
        </div>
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
              <h4>{t('blockedTitle')}</h4>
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
        <TextAreaField label={t('ips')} name="ips" rows={3} spellCheck={false} value={ipsText} onChange={setIpsText} hint={t('ipsHint')} />
        <Field label={t('ends')} hint={t('endsHint')} name="ends" type="date" />
        <fieldset className="lt-stack">
          <legend>{t('confirmTitle')}</legend>
          <Field label={t('otp')} name="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} />
        </fieldset>
        {refusal && <p role="alert">{t(refusal)}</p>}
        {failure && <Failure result={failure} />}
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
      </form>
    </CreateFrame>
  );
}
