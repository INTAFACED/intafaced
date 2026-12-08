import { useSession } from '../session';
import type { ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { Button } from '@intafaced/ui/lit';
import { codesHelpCopy as copy } from './codes-help-copy';
import { DRIFT_LIMIT_SECONDS, clockDriftSeconds, clockVerdict, type ClockVerdict } from './codes-help';
import { IDENTITY_SERVER_TIME } from '@intafaced/contracts/identity-server-time-procedures';

type Check = { kind: 'checking' } | { kind: 'failed' } | { kind: 'done'; verdict: ClockVerdict };

/**
 * "My codes do not work" on the authenticator card (slice I-signin-sessions-13): compares this device's clock with the
 * service's and says by how many seconds it is off, or that codes should work and offers Replace; warns about apps that
 * sync codes; and walks a move to a new phone, which is the card's own Replace. A failed time read makes no drift claim.
 */
export function CodesHelp({ onReplace, onClose }: { onReplace: () => void; onClose: () => void }) {
  const { t, languageFor } = copy.useCopy();
  const { api } = useSession();
  // The check runs when the panel opens and on "Check again", not when the session's client changes (a token refresh);
  // only the newest run may show its answer.
  const { resource, reload: run } = useResource(async (): Promise<ApiResult<Check>> => {
    const sentAt = Date.now();
    const answer = await api.call(IDENTITY_SERVER_TIME, undefined);
    const receivedAt = Date.now();
    if (!answer.ok) return { ok: true, data: { kind: 'failed' } };
    try {
      return { ok: true, data: { kind: 'done', verdict: clockVerdict(clockDriftSeconds(answer.data.now, sentAt, receivedAt)) } };
    } catch {
      return { ok: true, data: { kind: 'failed' } };
    }
  }, 'codes-help');
  const check: Check =
    resource.status === 'ready' ? resource.data : resource.status === 'failed' ? { kind: 'failed' } : { kind: 'checking' };

  return (
    <section aria-label={t('title')} lang={languageFor('title')}>
      <h3>{t('title')}</h3>
      <p>{t('why')}</p>
      {check.kind === 'checking' && <p role="status">{t('checking')}</p>}
      {check.kind === 'failed' && (
        <div>
          <p role="alert">{t('checkFailed')}</p>
          <div className="lt-actions">
            <Button tone="secondary" onClick={() => run()}>
              {t('checkAgain')}
            </Button>
          </div>
        </div>
      )}
      {check.kind === 'done' && check.verdict.kind !== 'in-sync' && (
        <p role="status">{t(check.verdict.kind, { seconds: check.verdict.seconds })}</p>
      )}
      {check.kind === 'done' && check.verdict.kind === 'in-sync' && (
        <div>
          <p role="status">{t('inSync', { limit: DRIFT_LIMIT_SECONDS })}</p>
          <div className="lt-actions">
            <Button tone="secondary" onClick={onReplace}>
              {t('replace')}
            </Button>
          </div>
        </div>
      )}
      <h4>{t('syncTitle')}</h4>
      <p>{t('sync')}</p>
      <h4>{t('moveTitle')}</h4>
      <ol>
        <li>{t('move1')}</li>
        <li>{t('move2')}</li>
        <li>{t('move3')}</li>
        <li>{t('move4')}</li>
      </ol>
      <div className="lt-actions">
        <Button tone="primary" onClick={onReplace}>
          {t('moveStart')}
        </Button>
        <Button tone="quiet" onClick={onClose}>
          {t('close')}
        </Button>
      </div>
    </section>
  );
}
