import { useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { useSession } from '../features/session/session';
import type { BarParts } from '../shared/bar-slots';
import { shellCopy } from './shell-copy';

export function SessionNotice({ parts = 'tb' }: { parts?: BarParts }) {
  const { t } = shellCopy.useCopy();
  const { notice, session } = useSession();
  if (session?.subAccountId) return <SubaccountBar parts={parts} />;
  if (session) {
    return notice === 'subaccount_ended' ? (
      <p className={`${parts}-note`} role="alert">
        {t('This tab is back on your main account: the sub-account could not be confirmed again. Use it again from Account.')}
      </p>
    ) : null;
  }
  if (notice === 'reused')
    return (
      <p className={`${parts}-note`} role="status">
        {t('You were signed out because your sign-in was used elsewhere.')}
      </p>
    );
  if (notice === 'idle')
    return (
      <p className={`${parts}-note`} role="status">
        {t('You were signed out because this device was not used for longer than its idle sign-out.')}
      </p>
    );
  if (notice === 'frozen')
    return (
      <p className={`${parts}-note`} role="status">
        {t('This account is frozen, so you were signed out. Contact support to find out why.')}
      </p>
    );
  return null;
}

function SubaccountBar({ parts }: { parts: BarParts }) {
  const { t } = shellCopy.useCopy();
  const { session, subAccountWaiting, leaveSubAccount } = useSession();
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  async function leave() {
    setState('busy');
    const outcome = await leaveSubAccount();
    setState(outcome.kind === 'session' || outcome.kind === 'signed_out' ? 'idle' : 'failed');
  }
  return (
    <section className={`${parts}-note`} role="region" aria-label={t('Sub-account in use')}>
      <p>
        {t('You are using sub-account {label} in this tab.', { label: session?.subAccountLabel || session?.subAccountId || '' })}{' '}
        <span lang="zxx">{session?.subAccountId}</span>
      </p>
      {subAccountWaiting && (
        <p role="status">
          {t('Confirming the sub-account again. Actions are refused until it answers; nothing runs as your main account.')}
        </p>
      )}
      <Button tone="bare" className="lt-link" disabled={state === 'busy'} onClick={() => void leave()}>
        {t('Switch back to the main account')}
      </Button>
      {state === 'failed' && <p role="alert">{t('The main account could not be reached. Try again.')}</p>}
    </section>
  );
}
