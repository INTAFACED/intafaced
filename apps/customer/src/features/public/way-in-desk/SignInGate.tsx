import { Key } from '@intafaced/ui/app';
import { appCopy } from '../../../app/app-copy';
import { useReturnLocation } from '../../../app/location';
import { safeReturnTo } from '../../../app/navigation';
import { WayInNote } from './WayInNote';

/** External: A room that needs an account, opened by someone who isn't signed in: the live markets, and the way in beside them. */
export function SignInGate({ title, description }: { title: string; description?: string }) {
  const { t } = appCopy.useCopy();
  const back = encodeURIComponent(safeReturnTo(useReturnLocation()));
  return (
    <WayInNote
      title={title}
      sub={description}
      room="sign-in-gate"
      keys={
        <>
          <Key variant="lime" href={`/login?redirect=${back}`}>
            {t('Sign in')}
          </Key>
          <Key variant="line" href={`/register?redirect=${back}`}>
            {t('Create account')}
          </Key>
        </>
      }
    >
      <h2 className="app-head">{t('Sign in to continue')}</h2>
      <p>{t('Your account context is needed before this room can show private information.')}</p>
    </WayInNote>
  );
}
