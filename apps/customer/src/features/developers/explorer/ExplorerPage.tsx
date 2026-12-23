import { useMemo, useState, type FormEvent } from 'react';
import { API_VERSION_HEADER, LATEST_API_VERSION } from '@intafaced/contracts/api-versions';
import { Button, Field } from '@intafaced/ui/lit';
import { ReadingTemplate, SelectField } from '@intafaced/ui/lit/templates';
import { useProduct } from '../../../shared/product';
import { useSession } from '../../session';
import { DeskHead } from '../desk/DevDesk';
import { readSandboxes } from '../sandbox/sandbox-api';
import { explorerCopy } from './explorer-copy';
import { codeOfAnswer, curlOf, EXPLORER_HEADER, EXPLORER_ROUTES, isSandboxKey, type ExplorerRoute } from './explorer-model';

type Answer =
  | { kind: 'said'; key: 'needKey' | 'sandboxUnread' | 'sandboxUnset' }
  | { kind: 'answered'; status: number; code: string | null; message: string | null; text: string }
  | { kind: 'failed' };

export function ExplorerPage({ title }: { title: string }) {
  const { t } = explorerCopy.useCopy();
  const { api, userId } = useSession();
  const product = useProduct();
  const [routeId, setRouteId] = useState<ExplorerRoute['id']>('balance');
  const route = EXPLORER_ROUTES.find((r) => r.id === routeId) ?? EXPLORER_ROUTES[0]!;
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const sandbox = isSandboxKey(key);
  const base = sandbox ? '<your sandbox address>' : window.location.origin;
  const code = useMemo(() => curlOf(route, base), [route, base]);

  function choose(id: ExplorerRoute['id']) {
    setRouteId(id);
    setAnswer(null);
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!key.trim()) return setAnswer({ kind: 'said', key: 'needKey' });
    setBusy(true);
    setAnswer(null);
    try {
      let origin = '';
      if (sandbox) {
        if (!userId) return setAnswer({ kind: 'said', key: 'sandboxUnread' });
        const read = await readSandboxes(api);
        if (!read.ok) return setAnswer({ kind: 'said', key: 'sandboxUnread' });
        if (!read.data.baseUrl) return setAnswer({ kind: 'said', key: 'sandboxUnset' });
        origin = read.data.baseUrl.replace(/\/$/, '');
      }
      const headers: Record<string, string> = {
        authorization: `Bearer ${key.trim()}`,
        [EXPLORER_HEADER]: '1',
        [API_VERSION_HEADER]: LATEST_API_VERSION,
      };
      const res = await fetch(`${origin}${route.path}`, { method: route.method, headers, credentials: 'same-origin' });
      const text = await res.text();
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
      const message =
        parsed && typeof parsed === 'object' && typeof (parsed as { error?: unknown }).error === 'string'
          ? ((parsed as { error: string }).error ?? null)
          : null;
      setAnswer({
        kind: 'answered',
        status: res.status,
        code: res.ok ? null : codeOfAnswer(parsed),
        message,
        text: parsed === null ? text : JSON.stringify(parsed, null, 2),
      });
    } catch {
      setAnswer({ kind: 'failed' });
    } finally {
      setBusy(false);
    }
  }

  const fields = (
    <>
      <Field
        label={t('keyLabel')}
        hint={t('keyHint')}
        name="key"
        type="password"
        autoComplete="off"
        value={key}
        onChange={(event) => setKey(event.currentTarget.value)}
      />
      {key.trim() && (
        <p data-testid="explorer-key-mode" role="status">
          {t(sandbox ? 'keySandbox' : 'keyLive')}
        </p>
      )}
      <SelectField
        id="explorer-route"
        label={t('requestLabel')}
        name="route"
        value={routeId}
        onChange={(next) => choose(next as ExplorerRoute['id'])}
        options={EXPLORER_ROUTES.map((r) => ({
          value: r.id,
          label: `${t(`route.${r.id}`)} · ${r.method} ${r.path}`,
        }))}
      />
    </>
  );
  const asCode = (
    <>
      <h2>{t('codeTitle')}</h2>
      <pre className="lt-code" data-testid="explorer-code" dir="ltr">
        <code lang="und">{code}</code>
      </pre>
      <Button type="submit" tone="primary" disabled={busy}>
        {busy ? t('sending') : t('send')}
      </Button>
    </>
  );
  const result = answer && (
    <section data-testid="explorer-answer" aria-labelledby="explorer-answer-title">
      <h2 id="explorer-answer-title">{t('resultTitle')}</h2>
      {answer.kind === 'said' && <p role="alert">{t(answer.key)}</p>}
      {answer.kind === 'failed' && <p role="alert">{t('resultFailed')}</p>}
      {answer.kind === 'answered' && (
        <>
          <p data-testid="explorer-status" role="status">
            {t('resultStatus', { status: answer.status })}
          </p>
          {answer.code && (
            <p data-testid="explorer-refused" role="alert">
              {t('resultRefused', { code: answer.code })}
              {answer.message ? ` ${answer.message}` : ''}
            </p>
          )}
          <pre className="lt-code" data-testid="explorer-body" dir="ltr">
            <code lang="und">{answer.text}</code>
          </pre>
        </>
      )}
    </section>
  );

  if (product !== 'phone')
    return (
      <div data-testid="explorer" className="dev-explore">
        <DeskHead title={title} lead={t('lead')} />
        <form className="dev-explore__grid" noValidate onSubmit={(event) => void send(event)}>
          <div className="dev-explore__fields">{fields}</div>
          <div className="dev-explore__code">
            {asCode}
            {result}
          </div>
        </form>
      </div>
    );
  return (
    <div data-testid="explorer">
      <ReadingTemplate
        title={title}
        description={t('lead')}
        state={{ kind: 'ready' }}
        body={
          <div className="lt-stack">
            <form className="lt-stack" noValidate onSubmit={(event) => void send(event)}>
              {fields}
              {asCode}
            </form>
            {result}
          </div>
        }
      />
    </div>
  );
}
