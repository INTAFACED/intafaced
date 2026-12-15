import { useMemo, useState, type FormEvent } from 'react';
import type { ApiKeyCreateOutput, ApiKeyList, ApiKeyScopeEntry } from '@intafaced/contracts/api-keys';
import {
  ChooseField,
  Choice,
  Col,
  Fields,
  Grid,
  Icon,
  Key,
  PageHead,
  Panel,
  PFoot,
  Row,
  Rows,
  Secret,
  TextAreaField,
  TextField,
} from '@intafaced/ui/app';
import '@intafaced/ui/app/parts-account.css';
import { leaveTo } from '../../app/location';
import type { ApiResult } from '../../shared/api';
import { AppScope } from '../../shared/app-system';
import { useObjectUrls } from '../../shared/media-element';
import { useMounted } from '../../shared/outside';
import { useResource } from '../../shared/resource';
import { useSession } from '../session';
import { KeySafety } from './ApiKeys';
import { apiKeysCopy as copy, scopeWords, type ApiKeysPlainKey } from './api-keys-copy';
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
import { Failure, Loading } from './app-parts';
import type { Subaccount } from './subaccount-guards';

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
    <Panel title={t('createdTitle')} headingId="api-key-secret" testId="security__card">
      <div className="app-panel__body app-stack app-stack--col">
        <p role="alert">{t('createdOnce')}</p>
        <p className="app-label app-t2">
          <bdi lang="und">{made.record.name}</bdi> · <code lang="und">{made.record.prefix}</code>
        </p>
        <output data-testid="api-keys__key" aria-label={t('createdTitle')}>
          <Secret value={made.key} />
        </output>
        {made.signingSecret && (
          <>
            <h3 id="api-key-signing-secret" className="app-head">
              {t('signingTitle')}
            </h3>
            <p className="app-label app-t2">{t('signingOnce')}</p>
            <output data-testid="api-keys__signing-secret" aria-labelledby="api-key-signing-secret">
              <Secret value={made.signingSecret} />
            </output>
          </>
        )}
        <div className="app-keyrow">
          <Key
            variant="grey"
            onClick={() => {
              const write = navigator.clipboard?.writeText(made.key) ?? Promise.reject(new Error('no clipboard'));
              write.then(
                () => setCopied('yes'),
                () => setCopied('failed'),
              );
            }}
          >
            {copied === 'yes' ? t('copied') : t('copy')}
          </Key>
          {href && (
            <a
              className="app-key app-key--grey"
              href={href}
              download={`${made.record.name.replace(/[^A-Za-z0-9_-]+/g, '-') || 'api-key'}.env`}
            >
              {t('download')}
            </a>
          )}
        </div>
        {copied === 'failed' && <p className="app-label app-t2">{t('copyFailed')}</p>}
        <Choice checked={stored} onChange={setStored}>
          {t('stored')}
        </Choice>
      </div>
      <PFoot>
        <Key variant="lime" disabled={!stored} onClick={onDone}>
          {t('done')}
        </Key>
      </PFoot>
    </Panel>
  );
}

export function ApiKeyCreate() {
  const { t, languageFor } = copy.useCopy();
  const { api, userId } = useSession();
  const { resource, reload } = useResource((signal) => readForm(api, signal), `developer-key-form:${userId}`);
  const [preset, setPreset] = useState<Preset>('custom');
  const [ticked, setTicked] = useState<string[]>([]);
  const [accountId, setAccountId] = useState('');
  const [agent, setAgent] = useState(false);
  const [ipsText, setIpsText] = useState('');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<ApiKeysPlainKey | null>(null);
  const [failure, setFailure] = useState<Extract<ApiResult<unknown>, { ok: false }> | null>(null);
  const [made, setMade] = useState<(ApiKeyCreateOutput & { key: string }) | null>(null);
  const mounted = useMounted();

  const back = (
    <a className="app-link" href="/uc/safe/api-keys">
      <Icon name="back" small />
      {t('backToKeys')}
    </a>
  );
  const safety = <KeySafety />;
  const frame = (main: React.ReactNode, side?: React.ReactNode) => (
    <div lang={languageFor('formTitle')}>
      <AppScope label={t('formTitle')}>
        <div data-room="api-keys">
          <Grid>
            <PageHead title={t('formTitle')} words={t('formIntro')} aside={back} />
            <Col span={side ? 8 : 12} stack="col">
              {main}
            </Col>
            {side && (
              <Col span={4} stack="col">
                {side}
              </Col>
            )}
          </Grid>
        </div>
      </AppScope>
    </div>
  );

  if (resource.status === 'loading')
    return frame(
      <Panel title={t('formTitle')}>
        <Loading label={t('scopesLoading')} />
      </Panel>,
      safety,
    );
  if (resource.status === 'failed')
    return frame(
      <Panel title={t('formTitle')}>
        <Failure result={resource.failure} retry={reload} />
      </Panel>,
      safety,
    );
  if (made) return frame(<ShownOnce made={made} onDone={() => leaveTo('/uc/safe/api-keys')} />);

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
    const ips = ipLines(ipsText);
    const chosenAccountId = accountId;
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
  return frame(
    <Panel title={t('formTitle')} testId="security__card">
      <form
        noValidate
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          void submit(event.currentTarget, 'code');
        }}
      >
        <div className="app-panel__body app-stack app-stack--col">
          {capped && (
            <p id={cappedBy} className="app-label app-t2" role="status">
              {t(capped)}
            </p>
          )}
          {passkey === false && (
            <p className="app-label app-t2" role="status" data-testid="api-keys__needs-passkey">
              {t('needsPasskey')}{' '}
              <a className="app-link" href="/uc/safe">
                {t('needsPasskeyLink')}
              </a>
            </p>
          )}
          <Fields>
            <TextField label={t('name')} hint={t('nameHint')} formName="name" autoComplete="off" maxLength={64} />
            <ChooseField
              label={t('subaccount')}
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
          </Fields>
          <div className="app-stack app-stack--col">
            <Choice name="agent" checked={agent} onChange={setAgent}>
              {t('agentKey')}
            </Choice>
            <small id="api-key-agent-hint" className="app-label app-t2">
              {t('agentKeyHint')}
            </small>
          </div>
          <fieldset className="app-stack app-stack--col">
            <legend className="app-head">{t('permissions')}</legend>
            <div className="app-keyrow" role="radiogroup" aria-label={t('permissions')}>
              {PRESETS.map((choice) => (
                <Choice key={choice} type="radio" name="preset" checked={preset === choice} onChange={() => choose(choice)}>
                  {t(PRESET_LABEL[choice])}
                </Choice>
              ))}
            </div>
            <p className="app-label app-t2" role="status">
              {t(summary)} {ticked.length === 0 ? t('noScopes') : ''}
            </p>
            <Rows label={t('permissions')}>
              {offered.map((entry) => (
                <li key={entry.scope}>
                  <Choice
                    name="scope"
                    value={entry.scope}
                    checked={ticked.includes(entry.scope)}
                    onChange={(on) => {
                      setPreset('custom');
                      setTicked((current) => (on ? [...current, entry.scope] : current.filter((scope) => scope !== entry.scope)));
                    }}
                  >
                    {scopeWords(t, entry.scope)}{' '}
                    <code lang="und" className="app-mono app-t2">
                      {entry.scope}
                    </code>{' '}
                    <span className="app-label app-t2">{t(entry.access === 'read' ? 'accessRead' : 'accessWrite')}</span>
                  </Choice>
                </li>
              ))}
            </Rows>
            {blocked.length > 0 && (
              <div className="app-stack app-stack--col" data-testid="api-keys__blocked">
                <h3 className="app-subhead">{t('blockedTitle')}</h3>
                <Rows>
                  {blocked.map((entry) => (
                    <li key={entry.scope}>
                      <Row size="one" name={scopeWords(t, entry.scope)} sub={t(`blocked_${entry.blockedBy ?? 'interactive_only'}`)} />
                    </li>
                  ))}
                </Rows>
              </div>
            )}
          </fieldset>
          <Fields>
            <TextAreaField
              label={t('ips')}
              rows={3}
              spellCheck={false}
              value={ipsText}
              onChange={(event) => setIpsText(event.target.value)}
              hint={t('ipsHint')}
            />
            <TextField label={t('ends')} hint={t('endsHint')} formName="ends" type="date" />
          </Fields>
          <fieldset className="app-stack app-stack--col">
            <legend className="app-head">{t('confirmTitle')}</legend>
            <Fields>
              <TextField label={t('otp')} formName="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} />
            </Fields>
          </fieldset>
          {refusal && <p role="alert">{t(refusal)}</p>}
          {failure && <Failure result={failure} />}
        </div>
        <PFoot>
          <Key variant="lime" type="submit" disabled={busy || capped !== null} aria-describedby={cappedBy}>
            {busy ? t('working') : t('submit')}
          </Key>
          <Key
            variant="grey"
            disabled={busy || capped !== null}
            aria-describedby={cappedBy}
            onClick={(event) => {
              const form = event.currentTarget.form;
              if (form) void submit(form, 'passkey');
            }}
          >
            {t('submitPasskey')}
          </Key>
        </PFoot>
      </form>
    </Panel>,
    safety,
  );
}
