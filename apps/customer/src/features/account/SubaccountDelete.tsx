import { useState, type FormEvent } from 'react';
import { IDENTITY_SUB_ACCOUNTS_DELETE, IDENTITY_SUB_ACCOUNTS_DELETE_CHECK } from '@intafaced/contracts/identity-sub-accounts-procedures';
import { Fields, Key, PFoot, PLine, TextField } from '@intafaced/ui/app';
import type { ApiResult } from '../../shared/api';
import { useMounted } from '../../shared/outside';
import { useResource } from '../../shared/resource';
import { useSession } from '../session';
import { Failure } from './app-parts';
import { confirmWithStepUp } from './security-step-up';
import { BLOCKER_KEYS, DELETE_REFUSAL_KEYS, deleteStepUp, isSixDigits } from './sub-account-delete';
import { subAccountDeleteCopy as copy } from './sub-account-delete-copy';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;

export function SubaccountDelete({ subAccountId, onDeleted }: { subAccountId: string; onDeleted: () => void }) {
  const { t } = copy.useCopy();
  const { api, userId } = useSession();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failed | null>(null);
  const [problem, setProblem] = useState(false);
  const mounted = useMounted();
  const check = useResource(
    (signal) =>
      userId && asking
        ? api.call(IDENTITY_SUB_ACCOUNTS_DELETE_CHECK, { subAccountId }, { signal })
        : Promise.resolve({ ok: true as const, data: null }),
    `subaccount-delete-check:${userId}:${subAccountId}:${asking}`,
  );

  async function run(code: string) {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const requestId = crypto.randomUUID();
      const approved = await confirmWithStepUp(api, deleteStepUp(subAccountId, requestId), { totpCode: code });
      if (!mounted.current) return;
      if (!approved.ok) return setFailure(approved);
      const answer = await api.call(IDENTITY_SUB_ACCOUNTS_DELETE, {
        subAccountId,
        stepUpApprovalId: approved.data.stepUpApprovalId,
        clientRequestId: requestId,
      });
      if (!mounted.current) return;
      if (!answer.ok) {
        check.reload();
        return setFailure(answer);
      }
      setAsking(false);
      onDeleted();
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get('delete-code') ?? '');
    if (!isSixDigits(code)) return setProblem(true);
    setProblem(false);
    event.currentTarget.reset();
    void run(code.trim());
  }

  if (!asking) {
    return (
      <PLine>
        <Key variant="quiet" aria-label={`${t('title')} ${subAccountId}`} onClick={() => setAsking(true)}>
          {t('open')}
        </Key>
      </PLine>
    );
  }
  const refusal = failure && failure.code ? DELETE_REFUSAL_KEYS[failure.code] : undefined;
  const data = check.resource.status === 'ready' ? check.resource.data : null;
  return (
    <div className="app-panel__body app-stack app-stack--col" role="group" aria-label={t('title')}>
      <h3 className="app-head">{t('title')}</h3>
      <p className="app-label app-t2">{t('body')}</p>
      {check.resource.status === 'loading' && <p className="app-label app-t2">{t('checking')}</p>}
      {check.resource.status === 'failed' &&
        (check.resource.failure.code && DELETE_REFUSAL_KEYS[check.resource.failure.code] ? (
          <p role="status">{t(DELETE_REFUSAL_KEYS[check.resource.failure.code] as 'refusedCheck')}</p>
        ) : (
          <Failure result={check.resource.failure} retry={check.reload} />
        ))}
      {data && (
        <>
          {data.blockers.length === 0 ? (
            <p className="app-label app-t2">{t('allClear')}</p>
          ) : (
            <>
              <p className="app-label app-t2">{t('stillOpen')}</p>
              <ul className="app-rows" data-testid="security__rows">
                {data.blockers.map((blocker) => (
                  <li key={blocker.code} className="app-pline" data-testid="security__row">
                    {t((BLOCKER_KEYS[blocker.code] ?? 'blockOther') as 'blockOrder', { count: blocker.count })}
                  </li>
                ))}
              </ul>
            </>
          )}
          {data.balances.length > 0 && (
            <>
              <h3 className="app-subhead">{t('balancesTitle')}</h3>
              <ul className="app-rows" data-testid="security__rows">
                {data.balances.map((balance) => (
                  <li key={balance.assetId} className="app-pline" data-testid="security__row">
                    {balance.amount} {balance.assetId}
                  </li>
                ))}
              </ul>
            </>
          )}
          {data.blockers.length === 0 && (
            <form className="app-stack app-stack--col" method="post" onSubmit={submit} noValidate>
              <h3 className="app-head">{t('confirmTitle')}</h3>
              <p className="app-label app-t2">{t('confirmBody')}</p>
              <Fields>
                <TextField
                  label={t('codeField')}
                  formName="delete-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                  disabled={busy}
                  bad={problem}
                  hint={problem ? t('invalidCode') : undefined}
                  data-security-sensitive="true"
                />
              </Fields>
              <Key type="submit" variant="lime" disabled={busy}>
                {busy ? t('working') : t('delete')}
              </Key>
            </form>
          )}
        </>
      )}
      {failure && (refusal ? <p role="alert">{t(refusal as 'refusedBlocked')}</p> : <Failure result={failure} />)}
      <PFoot bare>
        <Key variant="quiet" onClick={check.reload}>
          {t('recheck')}
        </Key>
        <Key variant="quiet" disabled={busy} onClick={() => setAsking(false)}>
          {t('cancel')}
        </Key>
      </PFoot>
    </div>
  );
}
