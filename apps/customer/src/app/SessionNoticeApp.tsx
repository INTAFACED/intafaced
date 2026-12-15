import { useState } from 'react';
import { Key, Notice } from '@intafaced/ui/app';
import { AppScope } from '../shared/app-system';
import { useSession } from '../features/session/session';
import { shellCopy } from './shell-copy';

export default function SessionNoticeApp() {
  const { t } = shellCopy.useCopy();
  const { notice, session } = useSession();
  if (session?.subAccountId) return <SubaccountBar />;
  if (session) {
    return notice === 'subaccount_ended' ? (
      <AppScope>
        <Notice
          icon="alert"
          role="alert"
          name={t('This tab is back on your main account: the sub-account could not be confirmed again. Use it again from Account.')}
        />
      </AppScope>
    ) : null;
  }
  if (notice === 'reused')
    return (
      <AppScope>
        <Notice icon="alert" role="status" name={t('You were signed out because your sign-in was used elsewhere.')} />
      </AppScope>
    );
  if (notice === 'idle')
    return (
      <AppScope>
        <Notice
          icon="alert"
          role="status"
          name={t('You were signed out because this device was not used for longer than its idle sign-out.')}
        />
      </AppScope>
    );
  if (notice === 'frozen')
    return (
      <AppScope>
        <Notice icon="alert" role="status" name={t('This account is frozen, so you were signed out. Contact support to find out why.')} />
      </AppScope>
    );
  return null;
}

function SubaccountBar() {
  const { t } = shellCopy.useCopy();
  const { session, subAccountWaiting, leaveSubAccount } = useSession();
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  async function leave() {
    setState('busy');
    const outcome = await leaveSubAccount();
    setState(outcome.kind === 'session' || outcome.kind === 'signed_out' ? 'idle' : 'failed');
  }
  return (
    <AppScope>
      <section role="region" aria-label={t('Sub-account in use')}>
        <Notice
          icon="people"
          role="status"
          name={
            <>
              {t('You are using sub-account {label} in this tab.', { label: session?.subAccountLabel || session?.subAccountId || '' })}{' '}
              <span lang="zxx">{session?.subAccountId}</span>
            </>
          }
          sub={
            subAccountWaiting
              ? t('Confirming the sub-account again. Actions are refused until it answers; nothing runs as your main account.')
              : undefined
          }
          action={
            <Key variant="quiet" disabled={state === 'busy'} onPress={() => void leave()}>
              {t('Switch back to the main account')}
            </Key>
          }
        />
        {state === 'failed' && <Notice icon="alert" role="alert" name={t('The main account could not be reached. Try again.')} />}
      </section>
    </AppScope>
  );
}
